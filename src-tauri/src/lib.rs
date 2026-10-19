//! Couche Tauri : expose le moteur `loggy-core` à l'interface via des commandes,
//! et surveille les vues ouvertes pour le rafraîchissement automatique.

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, RwLock};
use std::time::Duration;

use loggy_core::{
    detect_format, Column, EntryDetail, Error, ErrorCode, FolderInfo, FolderSpec, GroupInfo,
    GroupPosition, GroupSpec, Histogram, ParserConfig, Profile, Query, Row, SourceInfo, SourceSpec,
    ValueCount, View, ViewStats,
};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

const DEFAULT_POLL_MS: u64 = 500;
const UPDATE_EVENT: &str = "view-updated";

/// Les erreurs sont envoyées à l'interface sous forme structurée (code + sujet), traduites
/// dans la langue choisie.
type CmdResult<T> = Result<T, Error>;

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

struct AppState {
    views: RwLock<HashMap<u32, Arc<Tracked>>>,
    next_id: AtomicU32,
    poll_ms: AtomicU64,
}

impl AppState {
    fn get(&self, id: u32) -> CmdResult<Arc<Tracked>> {
        self.views
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .get(&id)
            .cloned()
            .ok_or_else(|| Error::new(ErrorCode::ViewNotFound).subject(id.to_string()))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ViewInfo {
    id: u32,
    columns: Vec<Column>,
    sources: Vec<SourceInfo>,
    folders: Vec<FolderInfo>,
    #[serde(flatten)]
    stats: ViewStats,
}

impl ViewInfo {
    fn new(id: u32, view: &View) -> Self {
        Self {
            id,
            columns: view.columns(),
            sources: view.sources(),
            folders: view.folders(),
            stats: view.stats(),
        }
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct UpdateEvent {
    id: u32,
    reset: bool,
    /// Première position filtrée à recharger (si `reset` est faux).
    first_changed: usize,
    columns: Vec<Column>,
    sources: Vec<SourceInfo>,
    folders: Vec<FolderInfo>,
    #[serde(flatten)]
    stats: ViewStats,
}

/// Pour chaque chemin, `true` s'il s'agit d'un dossier (dépôt de dossiers dans la fenêtre).
#[tauri::command]
fn classify_paths(paths: Vec<String>) -> Vec<bool> {
    paths.iter().map(|p| Path::new(p).is_dir()).collect()
}

/// Index du profil le plus adapté au fichier parmi `candidates`.
#[tauri::command]
async fn detect(path: String, candidates: Vec<ParserConfig>) -> CmdResult<Option<usize>> {
    detect_format(Path::new(&path), &candidates).map_err(|e| {
        let code = match e.kind() {
            std::io::ErrorKind::NotFound => ErrorCode::FileNotFound,
            _ => ErrorCode::ReadFailed,
        };
        Error::new(code).subject(path.as_str()).detail(e)
    })
}

#[tauri::command]
async fn open_view(state: State<'_, AppState>, sources: Vec<SourceSpec>) -> CmdResult<ViewInfo> {
    let view = View::open(&sources)?;
    let id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    let info = ViewInfo::new(id, &view);
    let tracked = Arc::new(Tracked {
        view: Mutex::new(view),
        live: AtomicBool::new(true),
    });
    state
        .views
        .write()
        .unwrap_or_else(|p| p.into_inner())
        .insert(id, tracked);
    Ok(info)
}

#[tauri::command]
fn close_view(state: State<'_, AppState>, id: u32) {
    state
        .views
        .write()
        .unwrap_or_else(|p| p.into_inner())
        .remove(&id);
}

/// Applique une modification à une vue et retourne son nouvel état.
fn update_view(
    state: &State<'_, AppState>,
    id: u32,
    change: impl FnOnce(&mut View) -> CmdResult<()>,
) -> CmdResult<ViewInfo> {
    let tracked = state.get(id)?;
    let mut view = tracked.lock();
    change(&mut view)?;
    Ok(ViewInfo::new(id, &view))
}

#[tauri::command]
async fn reload_view(state: State<'_, AppState>, id: u32) -> CmdResult<ViewInfo> {
    update_view(&state, id, View::reload)
}

#[tauri::command]
async fn add_source(
    state: State<'_, AppState>,
    id: u32,
    source: SourceSpec,
) -> CmdResult<ViewInfo> {
    update_view(&state, id, |v| v.add_source(&source))
}

#[tauri::command]
async fn remove_source(state: State<'_, AppState>, id: u32, index: usize) -> CmdResult<ViewInfo> {
    update_view(&state, id, |v| v.remove_source(index))
}

#[tauri::command]
async fn set_source_parser(
    state: State<'_, AppState>,
    id: u32,
    index: usize,
    profile: Profile,
) -> CmdResult<ViewInfo> {
    update_view(&state, id, |v| v.set_source_parser(index, &profile))
}

#[tauri::command]
async fn add_folder(
    state: State<'_, AppState>,
    id: u32,
    folder: FolderSpec,
) -> CmdResult<ViewInfo> {
    update_view(&state, id, |v| v.add_folder(folder))
}

#[tauri::command]
async fn update_folder(
    state: State<'_, AppState>,
    id: u32,
    index: usize,
    folder: FolderSpec,
) -> CmdResult<ViewInfo> {
    update_view(&state, id, |v| v.update_folder(index, folder))
}

#[tauri::command]
async fn remove_folder(state: State<'_, AppState>, id: u32, index: usize) -> CmdResult<ViewInfo> {
    update_view(&state, id, |v| v.remove_folder(index))
}

#[tauri::command]
async fn set_source_offset(
    state: State<'_, AppState>,
    id: u32,
    index: usize,
    minutes: i32,
) -> CmdResult<ViewInfo> {
    update_view(&state, id, |v| v.set_source_offset(index, minutes))
}

#[tauri::command]
async fn set_query(state: State<'_, AppState>, id: u32, query: Query) -> CmdResult<ViewStats> {
    let tracked = state.get(id)?;
    let mut view = tracked.lock();
    view.set_query(query)?;
    Ok(view.stats())
}

#[tauri::command]
async fn get_rows(
    state: State<'_, AppState>,
    id: u32,
    start: usize,
    count: usize,
) -> CmdResult<Vec<Row>> {
    Ok(state.get(id)?.lock().rows(start, count))
}

#[tauri::command]
async fn get_entry(
    state: State<'_, AppState>,
    id: u32,
    source: usize,
    index: usize,
) -> CmdResult<EntryDetail> {
    state
        .get(id)?
        .lock()
        .entry_detail(source, index)
        .ok_or_else(|| Error::new(ErrorCode::EntryNotFound).subject(index.to_string()))
}

#[tauri::command]
async fn distinct_values(
    state: State<'_, AppState>,
    id: u32,
    column: String,
    limit: usize,
    filtered: bool,
) -> CmdResult<Vec<ValueCount>> {
    Ok(state
        .get(id)?
        .lock()
        .distinct_values(&column, limit, filtered))
}

#[tauri::command]
async fn set_grouping(
    state: State<'_, AppState>,
    id: u32,
    grouping: Option<GroupSpec>,
) -> CmdResult<Vec<GroupInfo>> {
    let tracked = state.get(id)?;
    let mut view = tracked.lock();
    view.set_grouping(grouping);
    Ok(view.groups())
}

#[tauri::command]
async fn get_groups(state: State<'_, AppState>, id: u32) -> CmdResult<Vec<GroupInfo>> {
    Ok(state.get(id)?.lock().groups())
}

#[tauri::command]
async fn get_group_rows(
    state: State<'_, AppState>,
    id: u32,
    group: usize,
    start: usize,
    count: usize,
) -> CmdResult<Vec<Row>> {
    Ok(state.get(id)?.lock().group_rows(group, start, count))
}

#[tauri::command]
async fn locate(
    state: State<'_, AppState>,
    id: u32,
    position: usize,
) -> CmdResult<Option<GroupPosition>> {
    Ok(state.get(id)?.lock().locate(position))
}

#[tauri::command]
async fn histogram(state: State<'_, AppState>, id: u32, buckets: usize) -> CmdResult<Histogram> {
    Ok(state.get(id)?.lock().histogram(buckets))
}

#[tauri::command]
async fn position_at(state: State<'_, AppState>, id: u32, ts: i64) -> CmdResult<usize> {
    Ok(state.get(id)?.lock().position_at(ts))
}

#[tauri::command]
fn set_live(state: State<'_, AppState>, id: u32, live: bool) -> CmdResult<()> {
    state.get(id)?.live.store(live, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
fn set_poll_interval(state: State<'_, AppState>, ms: u64) {
    state
        .poll_ms
        .store(ms.clamp(100, 60_000), Ordering::Relaxed);
}

/// Boucle de surveillance : un `stat` par fichier suivi et par intervalle, puis
/// lecture des seuls octets ajoutés. Le polling fonctionne partout (partages réseau,
/// rotation de logs) là où les notifications du système échouent.
fn spawn_watcher(app: AppHandle) {
    std::thread::spawn(move || loop {
        let state = app.state::<AppState>();
        let live: Vec<(u32, Arc<Tracked>)> = state
            .views
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .iter()
            .filter(|(_, t)| t.live.load(Ordering::Relaxed))
            .map(|(id, t)| (*id, t.clone()))
            .collect();

        for (id, tracked) in live {
            let mut view = tracked.lock();
            // Une erreur (fichier momentanément absent pendant une rotation) est
            // ignorée : on réessaie au prochain tour.
            if let Ok(change) = view.poll() {
                if change.changed {
                    let _ = app.emit(
                        UPDATE_EVENT,
                        UpdateEvent {
                            id,
                            reset: change.reset,
                            first_changed: change.first_changed,
                            columns: view.columns(),
                            sources: view.sources(),
                            folders: view.folders(),
                            stats: view.stats(),
                        },
                    );
                }
            }
        }

        let ms = state.poll_ms.load(Ordering::Relaxed);
        std::thread::sleep(Duration::from_millis(ms));
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            views: RwLock::default(),
            next_id: AtomicU32::new(0),
            poll_ms: AtomicU64::new(DEFAULT_POLL_MS),
        })
        .setup(|app| {
            spawn_watcher(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            classify_paths,
            detect,
            open_view,
            close_view,
            reload_view,
            add_source,
            remove_source,
            set_source_parser,
            add_folder,
            update_folder,
            remove_folder,
            set_source_offset,
            set_query,
            get_rows,
            get_entry,
            distinct_values,
            histogram,
            set_grouping,
            get_groups,
            get_group_rows,
            locate,
            position_at,
            set_live,
            set_poll_interval,
        ])
        .run(tauri::generate_context!())
        .expect("erreur au démarrage de Loggy");
}
