//! Une vue : une ou plusieurs sources fusionnées, triées par horodatage, et filtrées.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::detect::detect_format;
use crate::error::{Error, ErrorCode, Result};
use crate::folder::{scan, NamePattern};
use crate::group::{GroupInfo, GroupPosition, GroupSpec, Groups};
use crate::parser::{Column, ColumnKind, FormatKind, ParserConfig};
use crate::query::{utf16_ranges, CompiledQuery, FieldAccess, Query};
use crate::source::{Entry, Source};
use crate::stats::{align, nice_step, severity, Bucket, Histogram, Severity};
use crate::time::format_local;

/// Colonne de la source d'origine, dans une vue multi-sources.
pub const SOURCE_COLUMN: &str = "@source";
/// Colonne du format (parser) de la source d'origine, dans une vue multi-sources.
pub const PARSER_COLUMN: &str = "@parser";
/// Longueur maximale d'une cellule envoyée à l'interface (le détail reste complet).
const MAX_CELL_CHARS: usize = 2_000;
/// Intervalle minimal entre deux explorations des dossiers suivis.
const FOLDER_SCAN_INTERVAL: Duration = Duration::from_secs(2);

/// Format d'un fichier : sa configuration et l'identité du profil choisi dans l'interface.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    #[serde(default)]
    pub id: String,
    /// Nom affiché : valeur de la colonne `@parser`.
    #[serde(default)]
    pub name: String,
    pub parser: ParserConfig,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceSpec {
    pub path: String,
    pub profile: Profile,
    /// Correction d'horloge appliquée à cette source, en minutes.
    #[serde(default)]
    pub offset_minutes: i32,
}

/// Dossier suivi : ses fichiers correspondant au motif sont ajoutés à la vue, y compris
/// ceux créés plus tard (rotation des logs, nouveau fichier par jour…).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderSpec {
    pub path: String,
    /// Motifs de noms de fichiers séparés par `;` : `*.log;*.txt`.
    #[serde(default)]
    pub pattern: String,
    #[serde(default)]
    pub recursive: bool,
    #[serde(default)]
    pub offset_minutes: i32,
    /// Format imposé ; absent, il est détecté pour chaque fichier parmi `candidates`.
    #[serde(default)]
    pub profile: Option<Profile>,
    #[serde(default)]
    pub candidates: Vec<Profile>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderInfo {
    pub path: String,
    pub pattern: String,
    pub recursive: bool,
    pub offset_minutes: i32,
    /// Profil imposé, ou `None` (détection automatique).
    pub profile_id: Option<String>,
    pub files: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceInfo {
    pub path: String,
    /// Nom affiché, unique dans la vue (dossier parent ajouté si deux fichiers homonymes).
    pub name: String,
    pub profile_id: String,
    pub parser_name: String,
    /// Index du dossier suivi qui a ajouté ce fichier.
    pub folder: Option<usize>,
    pub format: FormatKind,
    pub size: u64,
    pub lines: u32,
    pub total: usize,
    pub offset_minutes: i32,
    pub first_ts: Option<i64>,
    pub last_ts: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewStats {
    pub total: usize,
    pub matched: usize,
    pub lines: u32,
    pub size: u64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ViewChange {
    pub changed: bool,
    /// Les positions ont changé (rotation, réordonnancement, nouvelles colonnes) :
    /// l'interface doit tout recharger.
    pub reset: bool,
    /// Sinon, première position filtrée à recharger.
    pub first_changed: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub source: u16,
    /// Index de l'évènement dans sa source.
    pub index: u32,
    pub line: u32,
    pub line_count: u32,
    pub ts: Option<i64>,
    pub cells: Vec<String>,
    /// Correspondances de la recherche par cellule (unités UTF-16).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub highlights: Option<Vec<Vec<[u32; 2]>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryDetail {
    pub source: u16,
    pub index: u32,
    pub line: u32,
    pub line_count: u32,
    pub ts: Option<i64>,
    pub raw: String,
    pub fields: Vec<String>,
    pub highlights: Vec<[u32; 2]>,
    /// Position dans la vue filtrée, si l'évènement y figure.
    pub position: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ValueCount {
    pub value: String,
    pub count: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Ref {
    src: u16,
    idx: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Special {
    None,
    Source,
    Parser,
    /// Horodatage recalculé : les formats diffèrent d'une source à l'autre.
    Time,
}

#[derive(Debug)]
struct ViewColumn {
    column: Column,
    special: Special,
    /// Index de la colonne dans chaque source.
    map: Vec<Option<usize>>,
}

struct Slot {
    source: Source,
    /// Nom unique dans la vue (voir `assign_names`).
    name: String,
    profile_id: String,
    parser_name: String,
    folder: Option<usize>,
    offset_ms: i64,
    offset_minutes: i32,
}

struct Folder {
    spec: FolderSpec,
    pattern: NamePattern,
    /// Fichiers retirés par l'utilisateur : ils ne sont pas réajoutés.
    excluded: HashSet<PathBuf>,
}

pub struct View {
    slots: Vec<Slot>,
    columns: Vec<ViewColumn>,
    /// Tous les évènements, triés par horodatage si la vue a plusieurs sources.
    order: Vec<Ref>,
    /// Position de chaque évènement dans `order`, par source.
    pos_of: Vec<Vec<u32>>,
    query: Query,
    compiled: CompiledQuery,
    /// Positions (triées) dans `order` des évènements correspondant à la requête.
    filtered: Vec<u32>,
    folders: Vec<Folder>,
    last_scan: Option<Instant>,
    scan_interval: Duration,
    /// Regroupement de la vue filtrée selon une colonne, s'il est demandé.
    groups: Option<Groups>,
}

struct Ctx<'a> {
    view: &'a View,
    src: usize,
    entry: &'a Entry,
}

impl FieldAccess for Ctx<'_> {
    fn field(&self, column: usize) -> Cow<'_, str> {
        self.view.cell(column, self.src, self.entry)
    }
    fn text(&self) -> &str {
        self.entry.text()
    }
    fn raw(&self) -> &str {
        self.entry.raw()
    }
    fn line(&self) -> u32 {
        self.entry.line
    }
    fn ts(&self) -> Option<i64> {
        self.entry
            .ts
            .map(|t| t + self.view.slots[self.src].offset_ms)
    }
}

fn io_error(path: &str, e: io::Error) -> Error {
    let code = match e.kind() {
        io::ErrorKind::NotFound => ErrorCode::FileNotFound,
        _ => ErrorCode::ReadFailed,
    };
    Error::new(code).subject(path).detail(e)
}

impl View {
    /// Ouvre une vue sur des sources (éventuellement aucune : onglet vide).
    pub fn open(specs: &[SourceSpec]) -> Result<Self> {
        let mut view = Self {
            slots: Vec::new(),
            columns: Vec::new(),
            order: Vec::new(),
            pos_of: Vec::new(),
            query: Query::default(),
            compiled: CompiledQuery::default(),
            filtered: Vec::new(),
            groups: None,
            folders: Vec::new(),
            last_scan: None,
            scan_interval: FOLDER_SCAN_INTERVAL,
        };
        for spec in specs {
            view.slots.push(Self::load(spec)?);
        }
        view.rebuild()?;
        Ok(view)
    }

    fn load(spec: &SourceSpec) -> Result<Slot> {
        let mut source = Source::new(&spec.path, &spec.profile.parser)?;
        source.poll().map_err(|e| io_error(&spec.path, e))?;
        Ok(Slot {
            name: source.name().to_owned(),
            source,
            profile_id: spec.profile.id.clone(),
            parser_name: spec.profile.name.clone(),
            folder: None,
            offset_ms: i64::from(spec.offset_minutes) * 60_000,
            offset_minutes: spec.offset_minutes,
        })
    }

    pub fn is_merged(&self) -> bool {
        self.slots.len() > 1
    }

    pub fn columns(&self) -> Vec<Column> {
        self.columns.iter().map(|c| c.column.clone()).collect()
    }

    pub fn sources(&self) -> Vec<SourceInfo> {
        self.slots
            .iter()
            .map(|slot| {
                let s = &slot.source;
                let ts = |e: Option<&Entry>| e.and_then(|e| e.ts).map(|t| t + slot.offset_ms);
                SourceInfo {
                    path: s.path().display().to_string(),
                    name: slot.name.clone(),
                    profile_id: slot.profile_id.clone(),
                    parser_name: slot.parser_name.clone(),
                    folder: slot.folder,
                    format: s.config().format,
                    size: s.size(),
                    lines: s.line_count(),
                    total: s.entries().len(),
                    offset_minutes: slot.offset_minutes,
                    first_ts: ts(s.entries().first()),
                    last_ts: ts(s.entries().last()),
                }
            })
            .collect()
    }

    pub fn stats(&self) -> ViewStats {
        ViewStats {
            total: self.order.len(),
            matched: self.filtered.len(),
            lines: self.slots.iter().map(|s| s.source.line_count()).sum(),
            size: self.slots.iter().map(|s| s.source.size()).sum(),
        }
    }

    // --- Modification des sources ---------------------------------------------------

    pub fn add_source(&mut self, spec: &SourceSpec) -> Result<()> {
        if self.slots.len() >= usize::from(u16::MAX) {
            return Err(ErrorCode::TooManySources.into());
        }
        self.slots.push(Self::load(spec)?);
        self.rebuild()
    }

    pub fn remove_source(&mut self, index: usize) -> Result<()> {
        if index >= self.slots.len() {
            return Err(ErrorCode::SourceNotFound.into());
        }
        let slot = self.slots.remove(index);
        // Retiré d'un dossier suivi : il ne doit pas réapparaître au prochain parcours.
        if let Some(folder) = slot.folder.and_then(|f| self.folders.get_mut(f)) {
            folder.excluded.insert(slot.source.path().to_path_buf());
        }
        self.rebuild()
    }

    pub fn set_source_parser(&mut self, index: usize, profile: &Profile) -> Result<()> {
        let slot = self.slots.get_mut(index).ok_or(ErrorCode::SourceNotFound)?;
        slot.source.set_parser(&profile.parser)?;
        slot.profile_id = profile.id.clone();
        slot.parser_name = profile.name.clone();
        let path = slot.source.path().display().to_string();
        slot.source.poll().map_err(|e| io_error(&path, e))?;
        self.rebuild()
    }

    pub fn set_source_offset(&mut self, index: usize, minutes: i32) -> Result<()> {
        let slot = self.slots.get_mut(index).ok_or(ErrorCode::SourceNotFound)?;
        slot.offset_minutes = minutes;
        slot.offset_ms = i64::from(minutes) * 60_000;
        self.rebuild()
    }

    pub fn set_query(&mut self, query: Query) -> Result<()> {
        self.compiled = self.compile(&query)?;
        self.query = query;
        self.refilter_from(0);
        self.regroup(0);
        Ok(())
    }

    /// Relit toutes les sources depuis le début (un fichier supprimé entre-temps reste vide).
    pub fn reload(&mut self) -> Result<()> {
        for slot in &mut self.slots {
            let config = slot.source.config().clone();
            slot.source.set_parser(&config)?;
            let path = slot.source.path().display().to_string();
            match slot.source.poll() {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(io_error(&path, e)),
                _ => {}
            }
        }
        self.scan_folders();
        self.rebuild()
    }

    // --- Dossiers suivis -------------------------------------------------------------

    pub fn folders(&self) -> Vec<FolderInfo> {
        self.folders
            .iter()
            .enumerate()
            .map(|(index, f)| FolderInfo {
                path: f.spec.path.clone(),
                pattern: f.spec.pattern.clone(),
                recursive: f.spec.recursive,
                offset_minutes: f.spec.offset_minutes,
                profile_id: f.spec.profile.as_ref().map(|p| p.id.clone()),
                files: self
                    .slots
                    .iter()
                    .filter(|s| s.folder == Some(index))
                    .count(),
            })
            .collect()
    }

    /// Suit un dossier : ses fichiers actuels sont ajoutés tout de suite, les suivants au
    /// fil de l'eau.
    pub fn add_folder(&mut self, spec: FolderSpec) -> Result<()> {
        if !Path::new(&spec.path).is_dir() {
            return Err(Error::new(ErrorCode::FileNotFound).subject(spec.path.as_str()));
        }
        self.folders.push(Folder {
            pattern: NamePattern::new(&spec.pattern),
            spec,
            excluded: HashSet::new(),
        });
        self.scan_folders();
        self.rebuild()
    }

    /// Change les réglages d'un dossier : ses fichiers sont retirés puis recherchés à nouveau.
    pub fn update_folder(&mut self, index: usize, spec: FolderSpec) -> Result<()> {
        let folder = self
            .folders
            .get_mut(index)
            .ok_or(ErrorCode::SourceNotFound)?;
        folder.pattern = NamePattern::new(&spec.pattern);
        folder.spec = spec;
        folder.excluded.clear();
        self.slots.retain(|s| s.folder != Some(index));
        self.scan_folders();
        self.rebuild()
    }

    /// Ne suit plus un dossier et retire ses fichiers de la vue.
    pub fn remove_folder(&mut self, index: usize) -> Result<()> {
        if index >= self.folders.len() {
            return Err(ErrorCode::SourceNotFound.into());
        }
        self.folders.remove(index);
        self.slots.retain(|s| s.folder != Some(index));
        for slot in &mut self.slots {
            if let Some(f) = slot.folder.filter(|f| *f > index) {
                slot.folder = Some(f - 1);
            }
        }
        self.rebuild()
    }

    /// Intervalle minimal entre deux parcours des dossiers (2 s par défaut).
    pub fn set_scan_interval(&mut self, interval: Duration) {
        self.scan_interval = interval;
    }

    /// Ajoute les fichiers apparus dans les dossiers suivis. Retourne `true` si la vue a
    /// de nouvelles sources (elle doit alors être reconstruite).
    fn scan_folders(&mut self) -> bool {
        self.last_scan = Some(Instant::now());
        let known: HashSet<PathBuf> = self
            .slots
            .iter()
            .map(|s| s.source.path().to_path_buf())
            .collect();
        let mut added = false;
        for (index, folder) in self.folders.iter().enumerate() {
            let files = scan(
                Path::new(&folder.spec.path),
                &folder.pattern,
                folder.spec.recursive,
            );
            for path in files {
                if known.contains(&path) || folder.excluded.contains(&path) {
                    continue;
                }
                if self.slots.len() >= usize::from(u16::MAX) {
                    return added;
                }
                let Some(profile) = folder_profile(&folder.spec, &path) else {
                    continue;
                };
                let spec = SourceSpec {
                    path: path.display().to_string(),
                    profile,
                    offset_minutes: folder.spec.offset_minutes,
                };
                // Un fichier illisible (droits, verrou) est ignoré : on réessaiera.
                if let Ok(mut slot) = Self::load(&spec) {
                    slot.folder = Some(index);
                    self.slots.push(slot);
                    added = true;
                }
            }
        }
        added
    }

    // --- Lecture incrémentale ------------------------------------------------------

    /// Lit les ajouts de toutes les sources et met à jour la vue.
    pub fn poll(&mut self) -> io::Result<ViewChange> {
        let mut changes = Vec::new();
        for (src, slot) in self.slots.iter_mut().enumerate() {
            // Un fichier momentanément absent (rotation) ou supprimé n'empêche pas de
            // suivre les autres ; ses évènements déjà lus restent affichés.
            if let Ok(Some(change)) = slot.source.poll() {
                changes.push((src, change));
            }
        }

        let scan_due = !self.folders.is_empty()
            && self
                .last_scan
                .is_none_or(|t| t.elapsed() >= self.scan_interval);
        let discovered = scan_due && self.scan_folders();
        if changes.is_empty() && !discovered {
            return Ok(ViewChange::default());
        }

        let needs_rebuild = discovered
            || changes.iter().any(|(src, c)| {
                c.reset || c.columns_changed || self.slots[*src].source.entries().len() < c.old_len
            });
        if needs_rebuild {
            self.rebuild()
                .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
            return Ok(ViewChange {
                changed: true,
                reset: true,
                first_changed: 0,
            });
        }

        // Évènements modifiés sur place (continuations) : leur position ne change pas.
        let mut modified = Vec::new();
        let mut added = Vec::new();
        for &(src, c) in &changes {
            let len = self.slots[src].source.entries().len();
            for idx in c.first_changed..c.old_len.min(len) {
                modified.push(self.pos_of[src][idx]);
            }
            for idx in c.first_changed.max(c.old_len)..len {
                added.push(Ref {
                    src: src as u16,
                    idx: idx as u32,
                });
            }
        }

        if self.is_merged() {
            added.par_sort_by_key(|r| (self.key(*r), r.src, r.idx));
            let late = match (added.first(), self.order.last()) {
                (Some(first), Some(last)) => self.key(*first) < self.key(*last),
                _ => false,
            };
            if late {
                // Une source a écrit des évènements plus anciens que la fin de la vue.
                self.rebuild_order();
                self.refilter_from(0);
                self.regroup(0);
                return Ok(ViewChange {
                    changed: true,
                    reset: true,
                    first_changed: 0,
                });
            }
        }

        let mut first_changed = self.filtered.len();
        for &pos in &modified {
            let matches = self.matches_at(pos as usize);
            match (self.filtered.binary_search(&pos), matches) {
                (Ok(i), false) => {
                    self.filtered.remove(i);
                    first_changed = first_changed.min(i);
                }
                (Ok(i), true) => first_changed = first_changed.min(i),
                (Err(i), true) => {
                    self.filtered.insert(i, pos);
                    first_changed = first_changed.min(i);
                }
                (Err(_), false) => {}
            }
        }

        let start = self.order.len();
        for r in added {
            self.pos_of[usize::from(r.src)].push(self.order.len() as u32);
            self.order.push(r);
        }
        first_changed = first_changed.min(self.filtered.len());
        self.refilter_from(start);
        self.regroup(first_changed);

        Ok(ViewChange {
            changed: true,
            reset: false,
            first_changed,
        })
    }

    // --- Reconstruction ---------------------------------------------------------------

    fn rebuild(&mut self) -> Result<()> {
        self.assign_names();
        self.rebuild_columns();
        self.compiled = self.compile(&self.query)?;
        self.rebuild_order();
        self.refilter_from(0);
        self.regroup(0);
        Ok(())
    }

    /// Noms uniques : deux fichiers homonymes sont distingués par leur dossier parent,
    /// puis par un numéro (les filtres sur `@source` portent sur ce nom).
    fn assign_names(&mut self) {
        let base: Vec<String> = self
            .slots
            .iter()
            .map(|s| s.source.name().to_owned())
            .collect();
        let mut names: Vec<String> = base
            .iter()
            .zip(&self.slots)
            .map(|(name, slot)| {
                let parent = slot
                    .source
                    .path()
                    .parent()
                    .and_then(|p| p.file_name())
                    .map(|p| p.to_string_lossy().into_owned());
                match parent {
                    Some(parent) if base.iter().filter(|b| *b == name).count() > 1 => {
                        format!("{parent}/{name}")
                    }
                    _ => name.clone(),
                }
            })
            .collect();
        for i in 0..names.len() {
            let before = names[..i].iter().filter(|n| **n == names[i]).count();
            if before > 0 {
                names[i] = format!("{} ({})", names[i], before + 1);
            }
        }
        for (slot, name) in self.slots.iter_mut().zip(names) {
            slot.name = name;
        }
    }

    /// Union des colonnes des sources : horodatage et niveau d'abord, message à la fin,
    /// puis les propriétés découvertes.
    fn rebuild_columns(&mut self) {
        let merged = self.is_merged();
        let count = self.slots.len();
        let mut names: Vec<(String, ColumnKind)> = Vec::new();
        let mut seen = HashMap::new();
        let mut add = |name: &str, kind: ColumnKind, names: &mut Vec<(String, ColumnKind)>| {
            if !seen.contains_key(name) {
                seen.insert(name.to_owned(), names.len());
                names.push((name.to_owned(), kind));
            }
        };
        let all: Vec<&Column> = self.slots.iter().flat_map(|s| s.source.columns()).collect();
        let find = |name: &str| all.iter().find(|c| c.name == name).map(|c| c.kind);

        for name in ["timestamp", "level"] {
            if let Some(kind) = find(name) {
                add(name, kind, &mut names);
            }
        }
        for c in all
            .iter()
            .filter(|c| c.kind != ColumnKind::Property && c.name != "message")
        {
            add(&c.name, c.kind, &mut names);
        }
        if let Some(kind) = find("message") {
            add("message", kind, &mut names);
        }
        for c in all.iter().filter(|c| c.kind == ColumnKind::Property) {
            add(&c.name, c.kind, &mut names);
        }

        let mut columns = Vec::with_capacity(names.len() + 1);
        if merged {
            columns.push(ViewColumn {
                column: Column {
                    name: SOURCE_COLUMN.into(),
                    kind: ColumnKind::Source,
                },
                special: Special::Source,
                map: vec![None; count],
            });
            columns.push(ViewColumn {
                column: Column {
                    name: PARSER_COLUMN.into(),
                    kind: ColumnKind::Source,
                },
                special: Special::Parser,
                map: vec![None; count],
            });
        }
        for (name, kind) in names {
            let map = self
                .slots
                .iter()
                .map(|s| s.source.column_index(&name))
                .collect();
            let special = if merged && name == "timestamp" {
                Special::Time
            } else {
                Special::None
            };
            columns.push(ViewColumn {
                column: Column { name, kind },
                special,
                map,
            });
        }
        self.columns = columns;
    }

    fn rebuild_order(&mut self) {
        let mut order: Vec<Ref> = self
            .slots
            .iter()
            .enumerate()
            .flat_map(|(src, s)| {
                (0..s.source.entries().len() as u32).map(move |idx| Ref {
                    src: src as u16,
                    idx,
                })
            })
            .collect();
        if self.is_merged() {
            order.par_sort_by_key(|r| (self.key(*r), r.src, r.idx));
        }
        let mut pos_of: Vec<Vec<u32>> = self
            .slots
            .iter()
            .map(|s| vec![0; s.source.entries().len()])
            .collect();
        for (pos, r) in order.iter().enumerate() {
            pos_of[usize::from(r.src)][r.idx as usize] = pos as u32;
        }
        self.order = order;
        self.pos_of = pos_of;
    }

    fn compile(&self, query: &Query) -> Result<CompiledQuery> {
        CompiledQuery::compile(query, |name| {
            self.columns.iter().position(|c| c.column.name == name)
        })
    }

    fn refilter_from(&mut self, start: usize) {
        let cut = self.filtered.partition_point(|&p| (p as usize) < start);
        self.filtered.truncate(cut);
        if start >= self.order.len() {
            return;
        }
        if self.compiled.is_empty() {
            self.filtered.extend(start as u32..self.order.len() as u32);
            return;
        }
        let view = &*self;
        let matched: Vec<u32> = (start..view.order.len())
            .into_par_iter()
            .filter(|&pos| view.matches_at(pos))
            .map(|pos| pos as u32)
            .collect();
        self.filtered.extend(matched);
    }

    // --- Accès ------------------------------------------------------------------------

    fn entry(&self, r: Ref) -> &Entry {
        &self.slots[usize::from(r.src)].source.entries()[r.idx as usize]
    }

    /// Clé de tri : horodatage corrigé du décalage de la source.
    fn key(&self, r: Ref) -> i64 {
        let slot = &self.slots[usize::from(r.src)];
        self.entry(r)
            .ts
            .map_or(i64::MIN, |t| t.saturating_add(slot.offset_ms))
    }

    fn matches_at(&self, pos: usize) -> bool {
        let r = self.order[pos];
        self.compiled.matches(&Ctx {
            view: self,
            src: usize::from(r.src),
            entry: self.entry(r),
        })
    }

    fn cell<'a>(&'a self, column: usize, src: usize, entry: &'a Entry) -> Cow<'a, str> {
        let Some(c) = self.columns.get(column) else {
            return Cow::Borrowed("");
        };
        match c.special {
            Special::Source => Cow::Borrowed(&self.slots[src].name),
            Special::Parser => Cow::Borrowed(&self.slots[src].parser_name),
            Special::Time => match entry.ts {
                Some(ts) => Cow::Owned(format_local(ts + self.slots[src].offset_ms)),
                None => Cow::Borrowed(""),
            },
            Special::None => match c.map[src] {
                Some(i) => Cow::Borrowed(entry.field(i)),
                None => Cow::Borrowed(""),
            },
        }
    }

    /// Lignes `[start, start + count)` de la vue filtrée.
    pub fn rows(&self, start: usize, count: usize) -> Vec<Row> {
        let end = start.saturating_add(count).min(self.filtered.len());
        self.filtered
            .get(start..end)
            .unwrap_or_default()
            .iter()
            .map(|&pos| self.row(pos))
            .collect()
    }

    fn row(&self, pos: u32) -> Row {
        let r = self.order[pos as usize];
        let src = usize::from(r.src);
        let entry = self.entry(r);
        let cells: Vec<String> = (0..self.columns.len())
            .map(|c| truncate(&self.cell(c, src, entry)))
            .collect();
        let highlights = self.compiled.search().and_then(|re| {
            let ranges: Vec<_> = cells.iter().map(|c| utf16_ranges(c, re)).collect();
            ranges.iter().any(|r| !r.is_empty()).then_some(ranges)
        });
        Row {
            source: r.src,
            index: r.idx,
            line: entry.line,
            line_count: entry.line_count,
            ts: entry.ts.map(|t| t + self.slots[src].offset_ms),
            cells,
            highlights,
        }
    }

    // --- Regroupement -----------------------------------------------------------------

    /// Regroupe la vue filtrée selon une colonne (ou cesse de regrouper).
    pub fn set_grouping(&mut self, spec: Option<GroupSpec>) {
        self.groups = spec.map(Groups::new);
        self.regroup(0);
    }

    pub fn grouping(&self) -> Option<&GroupSpec> {
        self.groups.as_ref().map(|g| &g.spec)
    }

    /// Groupes affichés, dans l'ordre demandé (vide sans regroupement).
    pub fn groups(&self) -> Vec<GroupInfo> {
        self.groups.as_ref().map(Groups::infos).unwrap_or_default()
    }

    /// Lignes `[start, start + count)` d'un groupe.
    pub fn group_rows(&self, group: usize, start: usize, count: usize) -> Vec<Row> {
        let Some(members) = self.groups.as_ref().and_then(|g| g.members(group)) else {
            return Vec::new();
        };
        let end = start.saturating_add(count).min(members.len());
        members
            .get(start..end)
            .unwrap_or_default()
            .iter()
            .map(|&i| self.row(self.filtered[i as usize]))
            .collect()
    }

    /// Groupe et rang d'une position de la vue filtrée.
    pub fn locate(&self, position: usize) -> Option<GroupPosition> {
        self.groups.as_ref()?.locate(position as u32)
    }

    /// Met les groupes à jour à partir de la position filtrée `from` (0 : tout recalculer).
    fn regroup(&mut self, from: usize) {
        let Some(mut groups) = self.groups.take() else {
            return;
        };
        match self.column_index(&groups.spec.column) {
            None => groups.clear(),
            Some(column) => {
                if from == 0 {
                    groups.clear();
                } else {
                    groups.truncate(from as u32);
                }
                let view = &*self;
                let value = |i: usize| {
                    let r = view.order[view.filtered[i] as usize];
                    view.cell(column, usize::from(r.src), view.entry(r))
                };
                let len = self.filtered.len();
                if len - from.min(len) > 50_000 {
                    // Gros volume : calcul parallèle, fusionné dans l'ordre des positions.
                    let parts: Vec<(Cow<str>, Vec<u32>)> = (from..len)
                        .into_par_iter()
                        .fold(HashMap::<Cow<str>, Vec<u32>>::new, |mut map, i| {
                            map.entry(value(i)).or_default().push(i as u32);
                            map
                        })
                        .reduce(HashMap::new, |mut a, b| {
                            for (k, v) in b {
                                a.entry(k).or_default().extend(v);
                            }
                            a
                        })
                        .into_iter()
                        .collect();
                    groups.extend(parts);
                } else {
                    for i in from..len {
                        groups.push(value(i), i as u32);
                    }
                }
                groups.finish();
            }
        }
        self.groups = Some(groups);
    }

    pub fn entry_detail(&self, source: usize, index: usize) -> Option<EntryDetail> {
        let entry = self.slots.get(source)?.source.entries().get(index)?;
        let pos = self.pos_of[source][index];
        Some(EntryDetail {
            source: source as u16,
            index: index as u32,
            line: entry.line,
            line_count: entry.line_count,
            ts: entry.ts.map(|t| t + self.slots[source].offset_ms),
            raw: entry.raw().to_owned(),
            fields: (0..self.columns.len())
                .map(|c| self.cell(c, source, entry).into_owned())
                .collect(),
            highlights: self
                .compiled
                .search()
                .map(|re| utf16_ranges(entry.raw(), re))
                .unwrap_or_default(),
            position: self.filtered.binary_search(&pos).ok(),
        })
    }

    /// Valeurs les plus fréquentes d'une colonne, sur toute la vue ou sur la vue filtrée.
    pub fn distinct_values(&self, column: &str, limit: usize, filtered: bool) -> Vec<ValueCount> {
        let Some(index) = self.column_index(column) else {
            return Vec::new();
        };
        let counts = if filtered {
            let refs = self
                .filtered
                .par_iter()
                .map(|&pos| self.order[pos as usize]);
            self.count_values(index, refs)
        } else {
            self.count_values(index, self.order.par_iter().copied())
        };
        let mut values: Vec<ValueCount> = counts
            .into_iter()
            .map(|(value, count)| ValueCount {
                value: truncate(&value),
                count,
            })
            .collect();
        values.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.value.cmp(&b.value)));
        values.truncate(limit);
        values
    }

    /// Répartition dans le temps de la vue filtrée, en `max_buckets` intervalles au plus,
    /// avec le nombre d'erreurs et d'avertissements de chacun (colonne `level`).
    pub fn histogram(&self, max_buckets: usize) -> Histogram {
        let level = self.column_index("level");
        let classify = |r: Ref| match level {
            Some(c) => severity(&self.cell(c, usize::from(r.src), self.entry(r))),
            None => Severity::Other,
        };
        let ts = |r: Ref| {
            self.entry(r)
                .ts
                .map(|t| t.saturating_add(self.slots[usize::from(r.src)].offset_ms))
        };

        let (first, last) = self
            .filtered
            .par_iter()
            .filter_map(|&pos| ts(self.order[pos as usize]))
            .fold(
                || (i64::MAX, i64::MIN),
                |(lo, hi), t| (lo.min(t), hi.max(t)),
            )
            .reduce(|| (i64::MAX, i64::MIN), |a, b| (a.0.min(b.0), a.1.max(b.1)));
        let timed = first <= last;
        let (start, step, len) = if timed {
            let step = nice_step(last - first + 1, max_buckets);
            let start = align(first, step);
            (start, step, ((last - start) / step + 1) as usize)
        } else {
            (0, 0, 0)
        };

        let (buckets, totals, untimed) = self
            .filtered
            .par_iter()
            .fold(
                || (vec![Bucket::default(); len], Bucket::default(), 0usize),
                |(mut buckets, mut totals, mut untimed), &pos| {
                    let r = self.order[pos as usize];
                    let severity = classify(r);
                    totals.add(severity);
                    match ts(r) {
                        Some(t) => buckets[((t - start) / step) as usize].add(severity),
                        None => untimed += 1,
                    }
                    (buckets, totals, untimed)
                },
            )
            .reduce(
                || (vec![Bucket::default(); len], Bucket::default(), 0usize),
                |(mut a, mut at, au), (b, bt, bu)| {
                    a.iter_mut().zip(&b).for_each(|(x, y)| x.merge(y));
                    at.merge(&bt);
                    (a, at, au + bu)
                },
            );

        Histogram {
            start,
            step,
            buckets,
            first: timed.then_some(first),
            last: timed.then_some(last),
            totals,
            untimed,
        }
    }

    fn count_values(
        &self,
        column: usize,
        refs: impl ParallelIterator<Item = Ref>,
    ) -> HashMap<Cow<'_, str>, usize> {
        refs.fold(HashMap::<Cow<str>, usize>::new, |mut map, r| {
            let value = self.cell(column, usize::from(r.src), self.entry(r));
            *map.entry(value).or_default() += 1;
            map
        })
        .reduce(HashMap::new, |mut a, b| {
            for (k, v) in b {
                *a.entry(k).or_default() += v;
            }
            a
        })
    }

    fn column_index(&self, name: &str) -> Option<usize> {
        self.columns.iter().position(|c| c.column.name == name)
    }

    /// Première position filtrée dont l'horodatage est ≥ `ts` (vue triée par heure).
    pub fn position_at(&self, ts: i64) -> usize {
        self.filtered
            .partition_point(|&pos| self.key(self.order[pos as usize]) < ts)
    }
}

/// Format d'un fichier découvert dans un dossier : celui imposé, sinon celui détecté parmi
/// les candidats (repli sur un profil « texte brut », sans motif). `None` si le fichier
/// ne peut pas être lu.
fn folder_profile(spec: &FolderSpec, path: &Path) -> Option<Profile> {
    if let Some(profile) = &spec.profile {
        return Some(profile.clone());
    }
    let configs: Vec<ParserConfig> = spec.candidates.iter().map(|c| c.parser.clone()).collect();
    let detected = detect_format(path, &configs).ok()?;
    let fallback = || {
        spec.candidates.iter().position(|c| {
            c.parser.format == FormatKind::Regex && c.parser.pattern.trim().is_empty()
        })
    };
    let index = detected.or_else(fallback);
    Some(match index {
        Some(i) => spec.candidates[i].clone(),
        None => Profile::default(),
    })
}

fn truncate(text: &str) -> String {
    match text.char_indices().nth(MAX_CELL_CHARS) {
        Some((cut, _)) => format!("{}…", &text[..cut]),
        None => text.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::query::{ColumnFilter, FilterOp, TIME_COLUMN};
    use std::io::Write;
    use std::path::Path;

    const PATTERN: &str = r"^(?<timestamp>\S+) (?<level>INFO|WARN|ERROR) (?<message>.*)$";

    fn profile(format: FormatKind) -> Profile {
        Profile {
            id: format!("{format:?}").to_lowercase(),
            name: format!("{format:?}"),
            parser: ParserConfig {
                format,
                pattern: PATTERN.into(),
                multiline: true,
                ..Default::default()
            },
        }
    }

    fn spec(path: &Path, format: FormatKind) -> SourceSpec {
        SourceSpec {
            path: path.display().to_string(),
            profile: profile(format),
            offset_minutes: 0,
        }
    }

    fn write(dir: &Path, name: &str, text: &str) -> std::path::PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, text).unwrap();
        path
    }

    fn append(path: &Path, text: &str) {
        let mut f = std::fs::OpenOptions::new().append(true).open(path).unwrap();
        f.write_all(text.as_bytes()).unwrap();
    }

    fn column(view: &View, name: &str) -> Vec<String> {
        let index = view.columns().iter().position(|c| c.name == name).unwrap();
        view.rows(0, usize::MAX)
            .into_iter()
            .map(|r| r.cells[index].clone())
            .collect()
    }

    fn filter(column: &str, op: FilterOp, value: &str) -> ColumnFilter {
        ColumnFilter {
            column: column.into(),
            op,
            value: value.into(),
            values: vec![],
            case_sensitive: false,
            enabled: true,
        }
    }

    #[test]
    fn single_source_keeps_file_order_and_tails() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:05Z INFO a\n2024-01-01T10:00:01Z ERROR b\n",
        );
        let mut view = View::open(&[spec(&path, FormatKind::Regex)]).unwrap();
        assert_eq!(column(&view, "message"), ["a", "b"]);
        assert_eq!(view.columns()[0].name, "timestamp");

        view.set_query(Query {
            filters: vec![filter("level", FilterOp::Equals, "error")],
            ..Default::default()
        })
        .unwrap();
        append(
            &path,
            "2024-01-01T10:00:06Z INFO c\n  at x\n2024-01-01T10:00:07Z ERROR d\n",
        );
        let change = view.poll().unwrap();
        assert!(change.changed && !change.reset);
        assert_eq!(change.first_changed, 1);
        assert_eq!(column(&view, "message"), ["b", "d"]);
        assert_eq!(view.stats().total, 4);
    }

    #[test]
    fn merges_sources_by_time_with_offsets() {
        let dir = tempfile::tempdir().unwrap();
        let app = write(
            dir.path(),
            "app.log",
            "2024-06-16T09:00:01Z INFO start\n2024-06-16T09:00:07Z ERROR boom\n  at Foo\n",
        );
        let iis = write(
            dir.path(),
            "iis.log",
            "#Fields: date time cs-method sc-status\n2024-06-16 09:00:00 GET 200\n2024-06-16 09:00:02 POST 500\n",
        );
        let mut view =
            View::open(&[spec(&app, FormatKind::Regex), spec(&iis, FormatKind::W3c)]).unwrap();
        assert!(view.is_merged());
        assert_eq!(view.columns()[0].name, SOURCE_COLUMN);
        assert_eq!(
            column(&view, SOURCE_COLUMN),
            ["iis.log", "app.log", "iis.log", "app.log"]
        );
        assert_eq!(column(&view, "level"), ["INFO", "INFO", "ERROR", "ERROR"]);
        assert_eq!(column(&view, "cs-method"), ["GET", "", "POST", ""]);
        let names: Vec<_> = view.columns().into_iter().map(|c| c.name).collect();
        assert!(
            names.iter().position(|n| n == "message") < names.iter().position(|n| n == "cs-method")
        );

        // Fenêtre de temps autour de l'erreur.
        view.set_query(Query {
            filters: vec![
                filter(TIME_COLUMN, FilterOp::Gt, "2024-06-16T09:00:01.500Z"),
                filter(TIME_COLUMN, FilterOp::Lt, "2024-06-16T09:00:08Z"),
            ],
            ..Default::default()
        })
        .unwrap();
        assert_eq!(column(&view, "level"), ["ERROR", "ERROR"]);
        assert_eq!(view.position_at(1_718_528_405_000), 1);
        view.set_query(Query::default()).unwrap();

        // Une source en retard de 10 minutes : on la recale.
        view.set_source_offset(1, -10).unwrap();
        assert_eq!(
            column(&view, SOURCE_COLUMN),
            ["iis.log", "iis.log", "app.log", "app.log"]
        );

        // Évènement plus ancien que la fin de vue : réordonnancement complet.
        append(&iis, "2024-06-16 09:00:03 GET 404\n");
        assert!(view.poll().unwrap().reset);
        assert_eq!(view.stats().total, 5);
        let detail = view.entry_detail(0, 1).unwrap();
        assert!(detail.raw.contains("at Foo"));
        assert_eq!(detail.position, Some(4));
    }

    #[test]
    fn distinct_values_cover_all_sources() {
        let dir = tempfile::tempdir().unwrap();
        let a = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:00Z INFO a\n2024-01-01T10:00:02Z ERROR b\n",
        );
        let b = write(dir.path(), "b.log", "2024-01-01T10:00:01Z INFO c\n");
        let view = View::open(&[spec(&a, FormatKind::Regex), spec(&b, FormatKind::Regex)]).unwrap();
        let values = view.distinct_values("level", 10, false);
        assert_eq!(
            values[0],
            ValueCount {
                value: "INFO".into(),
                count: 2
            }
        );
        let sources = view.distinct_values(SOURCE_COLUMN, 10, false);
        assert_eq!(sources.len(), 2);
    }

    #[test]
    fn groups_filtered_events_and_follows_appends() {
        use crate::group::{GroupOrder, GroupPosition, GroupSpec};
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:00Z INFO a\n2024-01-01T10:00:01Z ERROR b\n2024-01-01T10:00:02Z INFO c\n",
        );
        let mut view = View::open(&[spec(&path, FormatKind::Regex)]).unwrap();
        view.set_grouping(Some(GroupSpec {
            column: "level".into(),
            order: GroupOrder::Count,
        }));
        let groups = view.groups();
        assert_eq!(groups.len(), 2);
        assert_eq!((groups[0].value.as_str(), groups[0].count), ("INFO", 2));
        let messages = |rows: Vec<Row>| {
            rows.into_iter()
                .map(|r| r.cells[2].clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(messages(view.group_rows(0, 0, 10)), ["a", "c"]);
        assert_eq!(view.locate(1), Some(GroupPosition { group: 1, index: 0 }));

        append(
            &path,
            "2024-01-01T10:00:03Z ERROR d\n2024-01-01T10:00:04Z ERROR e\n",
        );
        view.poll().unwrap();
        let groups = view.groups();
        assert_eq!((groups[0].value.as_str(), groups[0].count), ("ERROR", 3));
        assert_eq!(messages(view.group_rows(0, 1, 10)), ["d", "e"]);

        // Les groupes suivent le filtre.
        view.set_query(Query {
            text: "d".into(),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(view.groups().len(), 1);
        assert_eq!(messages(view.group_rows(0, 0, 10)), ["d"]);

        view.set_grouping(None);
        assert!(view.groups().is_empty());
    }

    #[test]
    fn histogram_counts_filtered_events_by_severity() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:00Z INFO a\n2024-01-01T10:00:30Z WARN b\n\
             2024-01-01T10:01:10Z ERROR c\n2024-01-01T10:02:59Z ERROR d\n",
        );
        let mut view = View::open(&[spec(&path, FormatKind::Regex)]).unwrap();
        let histogram = view.histogram(60);
        assert_eq!(histogram.step, 5_000);
        assert_eq!(histogram.first, Some(1_704_103_200_000));
        assert_eq!(histogram.last, Some(1_704_103_379_000));
        assert_eq!(histogram.buckets.len(), 36);
        assert_eq!(histogram.buckets.iter().map(|b| b.total).sum::<u32>(), 4);
        assert_eq!(histogram.buckets[6].warnings, 1);
        assert_eq!(histogram.totals.errors, 2);
        assert_eq!(histogram.untimed, 0);

        let coarse = view.histogram(3);
        assert_eq!(coarse.step, 60_000);
        let totals: Vec<u32> = coarse.buckets.iter().map(|b| b.total).collect();
        assert_eq!(totals, [2, 1, 1]);

        view.set_query(Query {
            filters: vec![filter("level", FilterOp::Equals, "error")],
            ..Default::default()
        })
        .unwrap();
        assert_eq!(view.histogram(3).totals.total, 2);
        let levels = view.distinct_values("level", 10, true);
        assert_eq!(levels.len(), 1);
        assert_eq!(view.distinct_values("level", 10, false).len(), 3);

        view.set_query(Query {
            text: "nothing matches".into(),
            ..Default::default()
        })
        .unwrap();
        let empty = view.histogram(60);
        assert!(empty.buckets.is_empty() && empty.first.is_none());
    }

    #[test]
    fn search_highlights_cells() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:00Z INFO Échec ici\n2024-01-01T10:00:00Z INFO rien\n",
        );
        let mut view = View::open(&[spec(&path, FormatKind::Regex)]).unwrap();
        view.set_query(Query {
            text: "ici".into(),
            ..Default::default()
        })
        .unwrap();
        let rows = view.rows(0, 10);
        assert_eq!(rows.len(), 1);
        let message = view
            .columns()
            .iter()
            .position(|c| c.name == "message")
            .unwrap();
        assert_eq!(rows[0].highlights.as_ref().unwrap()[message], [[6, 9]]);
    }

    #[test]
    fn empty_view_accepts_sources_and_can_be_emptied() {
        let dir = tempfile::tempdir().unwrap();
        let a = write(dir.path(), "a.log", "2024-01-01T10:00:00Z INFO a\n");
        let mut view = View::open(&[]).unwrap();
        assert_eq!(view.stats().total, 0);
        assert!(view.columns().is_empty());
        assert!(view.rows(0, 10).is_empty());

        view.add_source(&spec(&a, FormatKind::Regex)).unwrap();
        assert_eq!(column(&view, "message"), ["a"]);
        view.remove_source(0).unwrap();
        assert_eq!(view.stats().total, 0);
        assert!(view.remove_source(0).is_err());
    }

    #[test]
    fn parser_column_filters_by_format() {
        let dir = tempfile::tempdir().unwrap();
        let app = write(dir.path(), "app.log", "2024-06-16T09:00:01Z INFO start\n");
        let iis = write(
            dir.path(),
            "iis.log",
            "#Fields: date time cs-method sc-status\n2024-06-16 09:00:00 GET 200\n",
        );
        let mut view =
            View::open(&[spec(&app, FormatKind::Regex), spec(&iis, FormatKind::W3c)]).unwrap();
        assert_eq!(view.columns()[1].name, PARSER_COLUMN);
        assert_eq!(column(&view, PARSER_COLUMN), ["W3c", "Regex"]);

        let mut only_text = filter(PARSER_COLUMN, FilterOp::In, "");
        only_text.values = vec!["Regex".into()];
        view.set_query(Query {
            filters: vec![only_text],
            ..Default::default()
        })
        .unwrap();
        assert_eq!(column(&view, SOURCE_COLUMN), ["app.log"]);
        assert_eq!(view.distinct_values(PARSER_COLUMN, 10, false).len(), 2);

        let mut iis_profile = profile(FormatKind::W3c);
        iis_profile.name = "IIS".into();
        view.set_source_parser(1, &iis_profile).unwrap();
        assert_eq!(view.sources()[1].parser_name, "IIS");
        assert_eq!(view.sources()[1].profile_id, "w3c");
    }

    #[test]
    fn homonymous_sources_get_unique_names() {
        let dir = tempfile::tempdir().unwrap();
        for sub in ["srv1", "srv2"] {
            std::fs::create_dir(dir.path().join(sub)).unwrap();
        }
        let a = write(
            &dir.path().join("srv1"),
            "app.log",
            "2024-01-01T10:00:00Z INFO a\n",
        );
        let b = write(
            &dir.path().join("srv2"),
            "app.log",
            "2024-01-01T10:00:01Z INFO b\n",
        );
        let view = View::open(&[
            spec(&a, FormatKind::Regex),
            spec(&b, FormatKind::Regex),
            spec(&a, FormatKind::Regex),
        ])
        .unwrap();
        let names: Vec<_> = view.sources().into_iter().map(|s| s.name).collect();
        assert_eq!(names, ["srv1/app.log", "srv2/app.log", "srv1/app.log (2)"]);
    }

    fn folder(dir: &Path, pattern: &str) -> FolderSpec {
        FolderSpec {
            path: dir.display().to_string(),
            pattern: pattern.into(),
            recursive: false,
            offset_minutes: 0,
            profile: None,
            candidates: vec![profile(FormatKind::W3c), profile(FormatKind::Regex)],
        }
    }

    #[test]
    fn followed_folder_adds_new_files_with_detected_format() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "app-1.log", "2024-01-01T10:00:00Z INFO first\n");
        write(dir.path(), "notes.md", "ignored\n");
        let mut view = View::open(&[]).unwrap();
        view.set_scan_interval(Duration::ZERO);
        view.add_folder(folder(dir.path(), "*.log")).unwrap();
        assert_eq!(view.stats().total, 1);
        assert_eq!(view.folders()[0].files, 1);
        assert_eq!(view.sources()[0].folder, Some(0));
        assert_eq!(view.sources()[0].profile_id, "regex");

        // Nouveau fichier (rotation) : détecté au prochain passage, au format W3C.
        write(
            dir.path(),
            "iis-2.log",
            "#Fields: date time cs-method sc-status\n2024-01-01 10:00:05 GET 200\n",
        );
        let change = view.poll().unwrap();
        assert!(change.reset);
        assert_eq!(view.stats().total, 2);
        assert_eq!(column(&view, PARSER_COLUMN), ["Regex", "W3c"]);

        // Un fichier retiré à la main n'est pas réajouté.
        view.remove_source(1).unwrap();
        assert!(!view.poll().unwrap().changed);
        assert_eq!(view.stats().total, 1);

        // Un fichier supprimé n'empêche pas de suivre les autres.
        std::fs::remove_file(dir.path().join("app-1.log")).unwrap();
        write(dir.path(), "app-3.log", "2024-01-01T10:00:09Z INFO third\n");
        assert!(view.poll().unwrap().changed);
        assert_eq!(column(&view, "message"), ["first", "third"]);
    }

    #[test]
    fn folder_can_be_updated_and_removed() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a.log", "2024-01-01T10:00:00Z INFO a\n");
        write(dir.path(), "b.txt", "2024-01-01T10:00:01Z INFO b\n");
        let other = tempfile::tempdir().unwrap();
        let single = write(other.path(), "single.log", "2024-01-01T10:00:02Z INFO s\n");

        let mut view = View::open(&[spec(&single, FormatKind::Regex)]).unwrap();
        view.add_folder(folder(dir.path(), "*.log")).unwrap();
        assert_eq!(view.stats().total, 2);

        let mut wider = folder(dir.path(), "*.log;*.txt");
        wider.profile = Some(profile(FormatKind::Regex));
        view.update_folder(0, wider).unwrap();
        assert_eq!(view.folders()[0].files, 2);
        assert_eq!(view.folders()[0].profile_id.as_deref(), Some("regex"));
        assert_eq!(view.stats().total, 3);

        view.remove_folder(0).unwrap();
        assert!(view.folders().is_empty());
        assert_eq!(column(&view, "message"), ["s"]);
        assert!(view
            .add_folder(folder(&dir.path().join("missing"), "*"))
            .is_err());
    }
}
