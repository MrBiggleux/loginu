//! Les vues ouvertes et les commandes de l'interface, communes à l'application de bureau
//! (commandes Tauri) et au serveur Loginu (API JSON, voir [`Engine::dispatch`]).

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, RwLock};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::detect::detect_format;
use crate::error::{Error, ErrorCode, Result};
use crate::export::{ExportFormat, Span};
use crate::flame::FlameMode;
use crate::group::GroupSpec;
use crate::parser::{Column, ParserConfig};
use crate::query::Query;
use crate::view::{FolderInfo, FolderSpec, Profile, SourceInfo, SourceSpec, View, ViewStats};
use crate::{progress, remote, stream};

/// Intervalle de surveillance des fichiers par défaut.
pub const DEFAULT_POLL_MS: u64 = 500;
/// Taille maximale d'un fichier d'espace de travail (`.loginu.json`).
const MAX_WORKSPACE_SIZE: u64 = 8 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewInfo {
    pub id: u32,
    pub columns: Vec<Column>,
    pub sources: Vec<SourceInfo>,
    pub folders: Vec<FolderInfo>,
    #[serde(flatten)]
    pub stats: ViewStats,
}

impl ViewInfo {
    pub fn new(id: u32, view: &View) -> Self {
        Self {
            id,
            columns: view.columns(),
            sources: view.sources(),
            folders: view.folders(),
            stats: view.stats(),
        }
    }
}

/// Mise à jour d'une vue après lecture des ajouts (évènement `view-updated`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateEvent {
    pub id: u32,
    pub reset: bool,
    /// Première position filtrée à recharger (si `reset` est faux).
    pub first_changed: usize,
    pub columns: Vec<Column>,
    pub sources: Vec<SourceInfo>,
    pub folders: Vec<FolderInfo>,
    #[serde(flatten)]
    pub stats: ViewStats,
}

struct Tracked {
    view: Mutex<View>,
    live: AtomicBool,
}

impl Tracked {
    fn lock(&self) -> MutexGuard<'_, View> {
        self.view
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// Les vues ouvertes, et les réglages qui les concernent toutes.
pub struct Engine {
    views: RwLock<HashMap<u32, Arc<Tracked>>>,
    next_id: AtomicU32,
    poll_ms: AtomicU64,
    /// Colonnes de corrélation équivalentes, appliquées à toutes les vues.
    correlation: RwLock<Vec<String>>,
}

impl Default for Engine {
    fn default() -> Self {
        Self {
            views: RwLock::default(),
            next_id: AtomicU32::new(0),
            poll_ms: AtomicU64::new(DEFAULT_POLL_MS),
            correlation: RwLock::default(),
        }
    }
}

impl Engine {
    fn get(&self, id: u32) -> Result<Arc<Tracked>> {
        self.views
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .get(&id)
            .cloned()
            .ok_or_else(|| Error::new(ErrorCode::ViewNotFound).subject(id.to_string()))
    }

    /// Exécute `read` sur la vue `id`.
    pub fn with<T>(&self, id: u32, read: impl FnOnce(&mut View) -> T) -> Result<T> {
        Ok(read(&mut self.get(id)?.lock()))
    }

    /// Applique une modification à une vue et retourne son nouvel état.
    pub fn update(
        &self,
        id: u32,
        change: impl FnOnce(&mut View) -> Result<()>,
    ) -> Result<ViewInfo> {
        let tracked = self.get(id)?;
        let mut view = tracked.lock();
        change(&mut view)?;
        Ok(ViewInfo::new(id, &view))
    }

    pub fn open_view(&self, sources: &[SourceSpec]) -> Result<ViewInfo> {
        let mut view = View::open(sources)?;
        view.set_correlation(&self.correlation.read().unwrap_or_else(|p| p.into_inner()))?;
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let info = ViewInfo::new(id, &view);
        let tracked = Arc::new(Tracked {
            view: Mutex::new(view),
            live: AtomicBool::new(true),
        });
        self.views
            .write()
            .unwrap_or_else(|p| p.into_inner())
            .insert(id, tracked);
        Ok(info)
    }

    pub fn close_view(&self, id: u32) {
        self.views
            .write()
            .unwrap_or_else(|p| p.into_inner())
            .remove(&id);
    }

    /// Colonnes de corrélation équivalentes, pour toutes les vues ; renvoie les vues modifiées.
    pub fn set_correlation(&self, names: Vec<String>) -> Result<Vec<ViewInfo>> {
        *self.correlation.write().unwrap_or_else(|p| p.into_inner()) = names.clone();
        let mut infos = Vec::new();
        for (id, tracked) in self.all(false) {
            let mut view = tracked.lock();
            view.set_correlation(&names)?;
            infos.push(ViewInfo::new(id, &view));
        }
        Ok(infos)
    }

    pub fn set_live(&self, id: u32, live: bool) -> Result<()> {
        self.get(id)?.live.store(live, Ordering::Relaxed);
        Ok(())
    }

    pub fn set_poll_interval(&self, ms: u64) {
        self.poll_ms.store(ms.clamp(100, 60_000), Ordering::Relaxed);
    }

    pub fn poll_interval(&self) -> u64 {
        self.poll_ms.load(Ordering::Relaxed)
    }

    fn all(&self, only_live: bool) -> Vec<(u32, Arc<Tracked>)> {
        self.views
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .iter()
            .filter(|(_, t)| !only_live || t.live.load(Ordering::Relaxed))
            .map(|(id, t)| (*id, t.clone()))
            .collect()
    }

    /// Lit les ajouts de toutes les vues suivies et retourne celles qui ont changé. Une
    /// erreur (fichier momentanément absent pendant une rotation) est ignorée : on
    /// réessaie au tour suivant.
    pub fn poll(&self) -> Vec<UpdateEvent> {
        let mut events = Vec::new();
        for (id, tracked) in self.all(true) {
            let mut view = tracked.lock();
            if let Ok(change) = view.poll() {
                if change.changed {
                    events.push(UpdateEvent {
                        id,
                        reset: change.reset,
                        first_changed: change.first_changed,
                        columns: view.columns(),
                        sources: view.sources(),
                        folders: view.folders(),
                        stats: view.stats(),
                    });
                }
            }
        }
        events
    }

    /// Commande de l'interface, désignée par son nom (celui des commandes Tauri) et ses
    /// arguments JSON (en camelCase) : l'API du serveur Loginu. Les commandes propres à
    /// l'application de bureau (dialogues, réception réseau…) n'y figurent pas.
    pub fn dispatch(&self, command: &str, args: Value) -> Result<Value> {
        fn parse<T: DeserializeOwned>(args: Value) -> Result<T> {
            serde_json::from_value(args)
                .map_err(|e| Error::new(ErrorCode::InvalidArguments).detail(e))
        }
        fn json<T: Serialize>(value: T) -> Result<Value> {
            Ok(serde_json::to_value(value).unwrap_or(Value::Null))
        }

        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Id {
            id: u32,
        }
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Index {
            id: u32,
            index: usize,
        }
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Range {
            id: u32,
            start: usize,
            count: usize,
        }
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Entry {
            id: u32,
            source: usize,
            index: usize,
        }

        match command {
            "classify_paths" => {
                #[derive(Deserialize)]
                struct A {
                    paths: Vec<String>,
                }
                json(classify_paths(&parse::<A>(args)?.paths))
            }
            "paths_exist" => {
                #[derive(Deserialize)]
                struct A {
                    paths: Vec<String>,
                }
                json(paths_exist(&parse::<A>(args)?.paths))
            }
            "detect" => {
                #[derive(Deserialize)]
                struct A {
                    path: String,
                    candidates: Vec<ParserConfig>,
                }
                let a: A = parse(args)?;
                json(detect(&a.path, &a.candidates)?)
            }
            "read_workspace" => {
                #[derive(Deserialize)]
                struct A {
                    path: String,
                }
                json(read_workspace(&parse::<A>(args)?.path)?)
            }
            "write_workspace" => {
                #[derive(Deserialize)]
                struct A {
                    path: String,
                    content: String,
                }
                let a: A = parse(args)?;
                json(write_workspace(&a.path, &a.content)?)
            }
            "list_streams" => json(stream::list()),
            "progress" => json(progress::snapshot()),
            "cancel_progress" => {
                progress::cancel();
                json(())
            }
            "remove_stream" => {
                #[derive(Deserialize)]
                struct A {
                    name: String,
                }
                json(stream::remove(&parse::<A>(args)?.name))
            }
            "open_view" => {
                #[derive(Deserialize)]
                struct A {
                    sources: Vec<SourceSpec>,
                }
                json(self.open_view(&parse::<A>(args)?.sources)?)
            }
            "close_view" => {
                self.close_view(parse::<Id>(args)?.id);
                json(())
            }
            "reload_view" => json(self.update(parse::<Id>(args)?.id, View::reload)?),
            "add_source" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    source: SourceSpec,
                }
                let a: A = parse(args)?;
                json(self.update(a.id, |v| v.add_source(&a.source))?)
            }
            "remove_source" => {
                let a: Index = parse(args)?;
                json(self.update(a.id, |v| v.remove_source(a.index))?)
            }
            "set_source_parser" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    index: usize,
                    profile: Profile,
                }
                let a: A = parse(args)?;
                json(self.update(a.id, |v| v.set_source_parser(a.index, &a.profile))?)
            }
            "add_folder" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    folder: FolderSpec,
                }
                let a: A = parse(args)?;
                json(self.update(a.id, |v| v.add_folder(a.folder))?)
            }
            "update_folder" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    index: usize,
                    folder: FolderSpec,
                }
                let a: A = parse(args)?;
                json(self.update(a.id, |v| v.update_folder(a.index, a.folder))?)
            }
            "remove_folder" => {
                let a: Index = parse(args)?;
                json(self.update(a.id, |v| v.remove_folder(a.index))?)
            }
            "set_source_offset" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    index: usize,
                    minutes: i32,
                }
                let a: A = parse(args)?;
                json(self.update(a.id, |v| v.set_source_offset(a.index, a.minutes))?)
            }
            "set_query" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    query: Query,
                }
                let a: A = parse(args)?;
                let stats = self.with(a.id, |v| v.set_query(a.query).map(|()| v.stats()))?;
                json(stats?)
            }
            "get_rows" => {
                let a: Range = parse(args)?;
                json(self.with(a.id, |v| v.rows(a.start, a.count))?)
            }
            "get_entry" => {
                let a: Entry = parse(args)?;
                let detail = self.with(a.id, |v| v.entry_detail(a.source, a.index))?;
                json(detail.ok_or_else(|| {
                    Error::new(ErrorCode::EntryNotFound).subject(a.index.to_string())
                })?)
            }
            "set_correlation" => {
                #[derive(Deserialize)]
                struct A {
                    names: Vec<String>,
                }
                json(self.set_correlation(parse::<A>(args)?.names)?)
            }
            "related" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    source: usize,
                    index: usize,
                    limit: usize,
                }
                let a: A = parse(args)?;
                json(self.with(a.id, |v| v.related(a.source, a.index, a.limit))?)
            }
            "trace" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    source: usize,
                    index: usize,
                    limit: usize,
                }
                let a: A = parse(args)?;
                json(self.with(a.id, |v| v.trace(a.source, a.index, a.limit))?)
            }
            "flame" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    #[serde(default)]
                    mode: Option<FlameMode>,
                }
                let a: A = parse(args)?;
                json(self.with(a.id, |v| v.flame(a.mode))?)
            }
            "distinct_values" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    column: String,
                    limit: usize,
                    #[serde(default)]
                    filtered: bool,
                    #[serde(default)]
                    search: Option<String>,
                }
                let a: A = parse(args)?;
                json(self.with(a.id, |v| {
                    v.distinct_values_matching(&a.column, a.limit, a.filtered, a.search.as_deref())
                })?)
            }
            "histogram" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    buckets: usize,
                }
                let a: A = parse(args)?;
                json(self.with(a.id, |v| v.histogram(a.buckets))?)
            }
            "selection_text" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    spans: Vec<Span>,
                }
                let a: A = parse(args)?;
                json(self.with(a.id, |v| v.selection_text(&a.spans))?)
            }
            "export_view" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    path: String,
                    format: ExportFormat,
                    columns: Vec<String>,
                    headers: Vec<String>,
                    spans: Option<Vec<Span>>,
                }
                let a: A = parse(args)?;
                let written = self.with(a.id, |v| {
                    v.export(
                        Path::new(&a.path),
                        a.format,
                        &a.columns,
                        &a.headers,
                        a.spans.as_deref(),
                    )
                })?;
                json(written?)
            }
            "set_grouping" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    grouping: Option<GroupSpec>,
                }
                let a: A = parse(args)?;
                json(self.with(a.id, |v| {
                    v.set_grouping(a.grouping);
                    v.groups()
                })?)
            }
            "get_groups" => json(self.with(parse::<Id>(args)?.id, |v| v.groups())?),
            "get_group_rows" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    group: usize,
                    start: usize,
                    count: usize,
                }
                let a: A = parse(args)?;
                json(self.with(a.id, |v| v.group_rows(a.group, a.start, a.count))?)
            }
            "locate" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    position: usize,
                }
                let a: A = parse(args)?;
                json(self.with(a.id, |v| v.locate(a.position))?)
            }
            "position_at" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    ts: i64,
                }
                let a: A = parse(args)?;
                json(self.with(a.id, |v| v.position_at(a.ts))?)
            }
            "error_marks" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    limit: usize,
                }
                let a: A = parse(args)?;
                json(self.with(a.id, |v| v.error_marks(a.limit))?)
            }
            "next_error" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    from: Option<usize>,
                    forward: bool,
                }
                let a: A = parse(args)?;
                json(self.with(a.id, |v| v.next_error(a.from, a.forward))?)
            }
            "set_live" => {
                #[derive(Deserialize)]
                struct A {
                    id: u32,
                    live: bool,
                }
                let a: A = parse(args)?;
                json(self.set_live(a.id, a.live)?)
            }
            "set_poll_interval" => {
                #[derive(Deserialize)]
                struct A {
                    ms: u64,
                }
                self.set_poll_interval(parse::<A>(args)?.ms);
                json(())
            }
            _ => Err(Error::new(ErrorCode::UnknownCommand).subject(command)),
        }
    }
}

fn io_error(path: &str, e: &std::io::Error) -> Error {
    if remote::is_url(path) {
        return remote::url_error(path, e);
    }
    let code = match e.kind() {
        std::io::ErrorKind::NotFound => ErrorCode::FileNotFound,
        _ => ErrorCode::ReadFailed,
    };
    Error::new(code).subject(path).detail(e)
}

/// Pour chaque chemin, `true` s'il s'agit d'un dossier.
pub fn classify_paths(paths: &[String]) -> Vec<bool> {
    paths.iter().map(|p| Path::new(p).is_dir()).collect()
}

/// Pour chaque chemin, `true` s'il existe (fichier, dossier, ou flux reçu par le réseau) ;
/// une URL est supposée joignable (pas de requête pour l'accueil).
pub fn paths_exist(paths: &[String]) -> Vec<bool> {
    paths
        .iter()
        .map(|p| match stream::stream_name(p) {
            _ if remote::is_url(p) => true,
            Some(name) => stream::list().iter().any(|s| s.name == name),
            None => Path::new(p).exists(),
        })
        .collect()
}

/// Index du profil le plus adapté au fichier parmi `candidates`.
pub fn detect(path: &str, candidates: &[ParserConfig]) -> Result<Option<usize>> {
    detect_format(Path::new(path), candidates).map_err(|e| io_error(path, &e))
}

/// Contenu d'un espace de travail (`.loginu.json`), interprété par l'interface.
pub fn read_workspace(path: &str) -> Result<String> {
    let read = || -> std::io::Result<String> {
        if std::fs::metadata(path)?.len() > MAX_WORKSPACE_SIZE {
            return Err(std::io::Error::other("file too large"));
        }
        std::fs::read_to_string(path)
    };
    read().map_err(|e| io_error(path, &e))
}

pub fn write_workspace(path: &str, content: &str) -> Result<()> {
    std::fs::write(path, content)
        .map_err(|e| Error::new(ErrorCode::WriteFailed).subject(path).detail(e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn dispatches_commands_by_name() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.log");
        std::fs::write(&path, "2024-01-01T10:00:00Z INFO bonjour\n").unwrap();
        let engine = Engine::default();
        let profile = json!({ "id": "p", "name": "P", "parser": {
            "format": "regex",
            "pattern": r"^(?<timestamp>\S+) (?<level>\w+) (?<message>.*)$"
        }});
        let info = engine
            .dispatch(
                "open_view",
                json!({ "sources": [{ "path": path, "profile": profile }] }),
            )
            .unwrap();
        let id = info["id"].as_u64().unwrap();
        let rows = engine
            .dispatch("get_rows", json!({ "id": id, "start": 0, "count": 10 }))
            .unwrap();
        assert_eq!(rows[0]["cells"][2], "bonjour");

        let exist = engine
            .dispatch(
                "paths_exist",
                json!({ "paths": [path, dir.path().join("absent.log")] }),
            )
            .unwrap();
        assert_eq!(exist, json!([true, false]));

        let error = engine.dispatch("nope", Value::Null).unwrap_err();
        assert_eq!(error.code, ErrorCode::UnknownCommand);
        let error = engine
            .dispatch("get_rows", json!({ "id": id }))
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidArguments);
        engine.dispatch("close_view", json!({ "id": id })).unwrap();
        assert!(engine.dispatch("get_groups", json!({ "id": id })).is_err());
    }
}
