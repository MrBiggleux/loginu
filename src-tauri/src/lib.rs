//! Couche Tauri : expose le moteur `loginu-core` à l'interface via des commandes,
//! et surveille les vues ouvertes pour le rafraîchissement automatique.

mod ai;
mod assist;
mod datanuki;
mod fetch;
mod profiler;
mod updates;

use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use bestiaire_logingest::listen::{IngestConfig, IngestStatus};
use loginu_core::engine;
use loginu_core::stream::{self, StreamInfo};
use loginu_core::{
    EmptiedFolder, Engine, EntryDetail, Error, ErrorCode, ErrorMarks, ExportFormat, FlameMode,
    FlameProfile, FolderSpec, GroupInfo, GroupPosition, GroupSpec, Histogram, ParserConfig,
    Profile, Query, Related, Row, SourceSpec, Span, Trace, ValueCount, View, ViewInfo, ViewStats,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_window_state::StateFlags;

const UPDATE_EVENT: &str = "view-updated";

/// Les erreurs sont envoyées à l'interface sous forme structurée (code + sujet), traduites
/// dans la langue choisie.
type CmdResult<T> = Result<T, Error>;

struct AppState {
    engine: Engine,
    /// Réception de logs par le réseau (HTTP, UDP…). Verrou asynchrone tenu pendant toute
    /// une reconfiguration : deux changements rapprochés s'appliquent l'un après l'autre,
    /// sans se disputer les ports.
    ingest: tauri::async_runtime::Mutex<bestiaire_logingest::listen::Listener>,
    /// Dernier état de l'écoute (adresse HTTP pour le compagnon .NET), lu sans attendre.
    ingest_status: Mutex<IngestStatus>,
    /// Profileurs .NET lancés (compagnon `loginu-dotnet`).
    profilers: profiler::Profilers,
}

/// Pour chaque chemin, `true` s'il s'agit d'un dossier (dépôt de dossiers dans la fenêtre).
#[tauri::command]
fn classify_paths(paths: Vec<String>) -> Vec<bool> {
    engine::classify_paths(&paths)
}

/// Avancement des lectures en cours (barre de progression des ouvertures).
#[tauri::command]
fn progress() -> loginu_core::progress::Progress {
    loginu_core::progress::snapshot()
}

/// Annule les ouvertures en cours (bouton « Annuler » de la carte d'avancement).
#[tauri::command]
fn cancel_progress() {
    loginu_core::progress::cancel();
}

/// Pour chaque chemin, `true` s'il existe encore (éléments récents de l'accueil).
#[tauri::command]
fn paths_exist(paths: Vec<String>) -> Vec<bool> {
    engine::paths_exist(&paths)
}

/// Démarre (ou redémarre) la réception de logs par le réseau.
#[tauri::command]
async fn start_ingest(
    state: State<'_, AppState>,
    config: IngestConfig,
    max_mb: usize,
) -> CmdResult<IngestStatus> {
    stream::set_max_bytes(max_mb.saturating_mul(1024 * 1024));
    // Seuls les protocoles modifiés sont fermés (fermeture attendue) puis rouverts.
    let mut listener = state.ingest.lock().await;
    let status = listener.reconfigure(&config).await.clone();
    *state
        .ingest_status
        .lock()
        .unwrap_or_else(|p| p.into_inner()) = status.clone();
    Ok(status)
}

/// Arrête toute la réception : les ports sont fermés au retour de la commande.
#[tauri::command]
async fn stop_ingest(state: State<'_, AppState>) -> CmdResult<()> {
    let mut listener = state.ingest.lock().await;
    std::mem::take(&mut *listener).shutdown().await;
    *state
        .ingest_status
        .lock()
        .unwrap_or_else(|p| p.into_inner()) = IngestStatus::default();
    Ok(())
}

/// Processus .NET auxquels le profileur peut s'attacher (`path` : compagnon, vide = celui
/// livré avec l'application, sinon le PATH).
#[tauri::command]
async fn profiler_processes(
    app: tauri::AppHandle,
    path: String,
) -> CmdResult<Vec<profiler::DotnetProcess>> {
    tauri::async_runtime::spawn_blocking(move || app.state::<AppState>().profilers.processes(&path))
        .await
        .map_err(|e| Error::new(ErrorCode::ProfilerFailed).detail(e))?
}

/// Adresse de la réception HTTP pour le compagnon, local : il passe par la boucle locale
/// (même si la réception écoute sur toutes les interfaces).
fn local_ingest_url(state: &AppState) -> CmdResult<String> {
    let http = state
        .ingest_status
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .http;
    match http {
        Some(address) => Ok(format!("http://127.0.0.1:{}/", address.port())),
        None => Err(ErrorCode::IngestDisabled.into()),
    }
}

/// Lance le profileur sur un processus ; ses piles arrivent dans le flux renvoyé, par la
/// réception HTTP (qui doit être active).
#[tauri::command]
fn profiler_start(
    state: State<'_, AppState>,
    path: String,
    pid: u32,
    name: String,
) -> CmdResult<profiler::ProfilerSession> {
    let loginu = local_ingest_url(&state)?;
    state.profilers.start(&path, pid, &name, &loginu)
}

#[tauri::command]
async fn profiler_stop(state: State<'_, AppState>, pid: u32) -> CmdResult<()> {
    state.profilers.stop(pid);
    Ok(())
}

#[tauri::command]
fn profiler_sessions(state: State<'_, AppState>) -> Vec<profiler::ProfilerSession> {
    state.profilers.list()
}

/// Lance une application .NET avec le startup hook de Loginu : ses requêtes SQL (et sa
/// sortie console si demandée) arrivent par la réception HTTP, sans modifier son code.
#[tauri::command]
fn dotnet_launch(
    state: State<'_, AppState>,
    path: String,
    request: profiler::LaunchRequest,
) -> CmdResult<profiler::LaunchSession> {
    let loginu = local_ingest_url(&state)?;
    state.profilers.launch(&path, &request, &loginu)
}

#[tauri::command]
async fn dotnet_launch_stop(state: State<'_, AppState>, id: u32) -> CmdResult<()> {
    state.profilers.stop_launch(id);
    Ok(())
}

#[tauri::command]
fn dotnet_launches(state: State<'_, AppState>) -> Vec<profiler::LaunchSession> {
    state.profilers.launches()
}

/// Variables d'environnement qui branchent une application lancée ailleurs (Visual Studio,
/// IIS, service) : `shell` = powershell, cmd, bash, json ou launchSettings.
#[tauri::command]
async fn dotnet_env(app: tauri::AppHandle, path: String, shell: String) -> CmdResult<String> {
    let loginu = local_ingest_url(&app.state::<AppState>())?;
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AppState>()
            .profilers
            .output(&path, &["env", "--shell", &shell, "--loginu", &loginu])
    })
    .await
    .map_err(|e| Error::new(ErrorCode::ProfilerFailed).detail(e))?
}

/// Intercepteur EF6 d'une application .NET Framework : `install` (copie et déclaration
/// dans son .config, ou simulation) ou `uninstall`. Renvoie le compte rendu du compagnon.
#[tauri::command]
async fn dotnet_ef6(
    app: tauri::AppHandle,
    path: String,
    action: String,
    target: String,
    dry_run: bool,
) -> CmdResult<String> {
    let loginu = local_ingest_url(&app.state::<AppState>())?;
    if action != "install" && action != "uninstall" {
        return Err(ErrorCode::InvalidArguments.into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut args = vec!["ef6", action.as_str(), target.as_str()];
        if action == "install" {
            args.extend(["--loginu", loginu.as_str()]);
            if dry_run {
                args.push("--dry-run");
            }
        }
        app.state::<AppState>().profilers.output(&path, &args)
    })
    .await
    .map_err(|e| Error::new(ErrorCode::ProfilerFailed).detail(e))?
}

/// Requête sur une base SQL Server, PostgreSQL ou Oracle, exécutée par le compagnon
/// (`loginu-dotnet sql`) : la demande et le résultat sont en JSON (lignes, colonnes, lignes
/// modifiées, durée, ou erreur du serveur), sans passer par la ligne de commande.
#[tauri::command]
async fn sql_execute(
    app: tauri::AppHandle,
    path: String,
    mut request: serde_json::Value,
) -> CmdResult<serde_json::Value> {
    tauri::async_runtime::spawn_blocking(move || {
        // Connexion de Datanuki : chaîne de connexion et mot de passe (trousseau) complétés
        // ici, sans passer par l'interface.
        if let Some(id) = request
            .get("datanuki")
            .and_then(|v| v.as_str())
            .map(str::to_owned)
        {
            let typed = request
                .get("password")
                .and_then(|v| v.as_str())
                .map(str::to_owned);
            let resolved = datanuki::resolve(&datanuki_file(&app), &id, typed.as_deref())?;
            request["provider"] = resolved.provider.into();
            request["connectionString"] = resolved.connection_string.into();
            if let Some(password) = resolved.password {
                request["password"] = password.into();
            }
            if let Some(object) = request.as_object_mut() {
                object.remove("datanuki");
            }
        }
        let output = app.state::<AppState>().profilers.output_with_input(
            &path,
            &["sql"],
            Some(&request.to_string()),
        )?;
        serde_json::from_str(&output).map_err(|e| Error::new(ErrorCode::ProfilerFailed).detail(e))
    })
    .await
    .map_err(|e| Error::new(ErrorCode::ProfilerFailed).detail(e))?
}

/// Fichier des connexions de Datanuki (dossier de configuration du système).
fn datanuki_file(app: &AppHandle) -> std::path::PathBuf {
    datanuki::connections_file(&app.path().config_dir().unwrap_or_default())
}

/// Connexions de Datanuki, proposées pour exécuter les requêtes (sans mot de passe).
#[tauri::command]
async fn datanuki_connections(app: AppHandle) -> datanuki::DatanukiConnections {
    datanuki::list(&datanuki_file(&app))
}

/// Flux reçus par le réseau, à ouvrir dans une vue (`stream://nom`).
#[tauri::command]
fn list_streams() -> Vec<StreamInfo> {
    stream::list()
}

#[tauri::command]
fn remove_stream(name: String) -> bool {
    stream::remove(&name)
}

/// Contenu d'un espace de travail (`.loginu.json`), interprété par l'interface.
#[tauri::command]
async fn read_workspace(path: String) -> CmdResult<String> {
    engine::read_workspace(&path)
}

#[tauri::command]
async fn write_workspace(path: String, content: String) -> CmdResult<()> {
    engine::write_workspace(&path, &content)
}

/// Index du profil le plus adapté au fichier parmi `candidates`.
#[tauri::command]
async fn detect(path: String, candidates: Vec<ParserConfig>) -> CmdResult<Option<usize>> {
    engine::detect(&path, &candidates)
}

#[tauri::command]
async fn open_view(state: State<'_, AppState>, sources: Vec<SourceSpec>) -> CmdResult<ViewInfo> {
    state.engine.open_view(&sources)
}

#[tauri::command]
fn close_view(state: State<'_, AppState>, id: u32) {
    state.engine.close_view(id);
}

#[tauri::command]
async fn reload_view(state: State<'_, AppState>, id: u32) -> CmdResult<ViewInfo> {
    state.engine.update(id, View::reload)
}

#[tauri::command]
async fn add_source(
    state: State<'_, AppState>,
    id: u32,
    source: SourceSpec,
) -> CmdResult<ViewInfo> {
    state.engine.update(id, |v| v.add_source(&source))
}

#[tauri::command]
async fn remove_source(state: State<'_, AppState>, id: u32, index: usize) -> CmdResult<ViewInfo> {
    state.engine.update(id, |v| v.remove_source(index))
}

#[tauri::command]
async fn set_source_parser(
    state: State<'_, AppState>,
    id: u32,
    index: usize,
    profile: Profile,
) -> CmdResult<ViewInfo> {
    state
        .engine
        .update(id, |v| v.set_source_parser(index, &profile))
}

#[tauri::command]
async fn add_folder(
    state: State<'_, AppState>,
    id: u32,
    folder: FolderSpec,
) -> CmdResult<ViewInfo> {
    state.engine.update(id, |v| v.add_folder(folder))
}

#[tauri::command]
async fn update_folder(
    state: State<'_, AppState>,
    id: u32,
    index: usize,
    folder: FolderSpec,
) -> CmdResult<ViewInfo> {
    state.engine.update(id, |v| v.update_folder(index, folder))
}

#[tauri::command]
async fn remove_folder(state: State<'_, AppState>, id: u32, index: usize) -> CmdResult<ViewInfo> {
    state.engine.update(id, |v| v.remove_folder(index))
}

/// Dossier vidé : la vue à jour et les fichiers supprimés (ou à supprimer).
#[derive(serde::Serialize)]
struct EmptyFolderResult {
    view: ViewInfo,
    #[serde(flatten)]
    report: EmptiedFolder,
}

/// Supprime du disque les fichiers d'un dossier suivi (application de bureau seulement :
/// absent de `Engine::dispatch`, donc du serveur).
#[tauri::command]
async fn empty_folder(
    state: State<'_, AppState>,
    id: u32,
    index: usize,
    dry_run: bool,
) -> CmdResult<EmptyFolderResult> {
    let mut report = EmptiedFolder::default();
    let view = state.engine.update(id, |v| {
        report = v.empty_folder(index, dry_run)?;
        Ok(())
    })?;
    Ok(EmptyFolderResult { view, report })
}

#[tauri::command]
async fn set_source_offset(
    state: State<'_, AppState>,
    id: u32,
    index: usize,
    minutes: i32,
) -> CmdResult<ViewInfo> {
    state
        .engine
        .update(id, |v| v.set_source_offset(index, minutes))
}

#[tauri::command]
async fn set_query(state: State<'_, AppState>, id: u32, query: Query) -> CmdResult<ViewStats> {
    state
        .engine
        .with(id, |v| v.set_query(query).map(|()| v.stats()))?
}

#[tauri::command]
async fn get_rows(
    state: State<'_, AppState>,
    id: u32,
    start: usize,
    count: usize,
) -> CmdResult<Vec<Row>> {
    state.engine.with(id, |v| v.rows(start, count))
}

#[tauri::command]
async fn get_entry(
    state: State<'_, AppState>,
    id: u32,
    source: usize,
    index: usize,
) -> CmdResult<EntryDetail> {
    state
        .engine
        .with(id, |v| v.entry_detail(source, index))?
        .ok_or_else(|| Error::new(ErrorCode::EntryNotFound).subject(index.to_string()))
}

/// Colonnes de corrélation équivalentes, pour toutes les vues ; renvoie les vues modifiées.
#[tauri::command]
async fn set_correlation(
    state: State<'_, AppState>,
    names: Vec<String>,
) -> CmdResult<Vec<ViewInfo>> {
    state.engine.set_correlation(names)
}

/// Évènements portant le même identifiant de corrélation que l'évènement désigné.
#[tauri::command]
async fn related(
    state: State<'_, AppState>,
    id: u32,
    source: usize,
    index: usize,
    limit: usize,
) -> CmdResult<Option<Related>> {
    state.engine.with(id, |v| v.related(source, index, limit))
}

/// Trace de l'évènement désigné (spans et logs de même `traceId`), pour la cascade.
#[tauri::command]
async fn trace(
    state: State<'_, AppState>,
    id: u32,
    source: usize,
    index: usize,
    limit: usize,
) -> CmdResult<Option<Trace>> {
    state.engine.with(id, |v| v.trace(source, index, limit))
}

/// Profil de la vue filtrée (spans cumulés ou piles échantillonnées), pour le flame graph.
#[tauri::command]
async fn flame(
    state: State<'_, AppState>,
    id: u32,
    mode: Option<FlameMode>,
) -> CmdResult<FlameProfile> {
    state.engine.with(id, |v| v.flame(mode))
}

#[tauri::command]
async fn distinct_values(
    state: State<'_, AppState>,
    id: u32,
    column: String,
    limit: usize,
    filtered: bool,
    search: Option<String>,
) -> CmdResult<Vec<ValueCount>> {
    state.engine.with(id, |v| {
        v.distinct_values_matching(&column, limit, filtered, search.as_deref())
    })
}

#[tauri::command]
async fn export_view(
    state: State<'_, AppState>,
    id: u32,
    path: String,
    format: ExportFormat,
    columns: Vec<String>,
    headers: Vec<String>,
    spans: Option<Vec<Span>>,
) -> CmdResult<usize> {
    state.engine.with(id, |v| {
        v.export(
            Path::new(&path),
            format,
            &columns,
            &headers,
            spans.as_deref(),
        )
    })?
}

#[tauri::command]
async fn selection_text(
    state: State<'_, AppState>,
    id: u32,
    spans: Vec<Span>,
) -> CmdResult<String> {
    state.engine.with(id, |v| v.selection_text(&spans))
}

#[tauri::command]
async fn set_grouping(
    state: State<'_, AppState>,
    id: u32,
    grouping: Option<GroupSpec>,
) -> CmdResult<Vec<GroupInfo>> {
    state.engine.with(id, |v| {
        v.set_grouping(grouping);
        v.groups()
    })
}

#[tauri::command]
async fn get_groups(state: State<'_, AppState>, id: u32) -> CmdResult<Vec<GroupInfo>> {
    state.engine.with(id, |v| v.groups())
}

#[tauri::command]
async fn get_group_rows(
    state: State<'_, AppState>,
    id: u32,
    group: usize,
    start: usize,
    count: usize,
) -> CmdResult<Vec<Row>> {
    state.engine.with(id, |v| v.group_rows(group, start, count))
}

#[tauri::command]
async fn locate(
    state: State<'_, AppState>,
    id: u32,
    position: usize,
) -> CmdResult<Option<GroupPosition>> {
    state.engine.with(id, |v| v.locate(position))
}

#[tauri::command]
async fn histogram(state: State<'_, AppState>, id: u32, buckets: usize) -> CmdResult<Histogram> {
    state.engine.with(id, |v| v.histogram(buckets))
}

#[tauri::command]
async fn position_at(state: State<'_, AppState>, id: u32, ts: i64) -> CmdResult<usize> {
    state.engine.with(id, |v| v.position_at(ts))
}

#[tauri::command]
async fn error_marks(state: State<'_, AppState>, id: u32, limit: usize) -> CmdResult<ErrorMarks> {
    state.engine.with(id, |v| v.error_marks(limit))
}

#[tauri::command]
async fn next_error(
    state: State<'_, AppState>,
    id: u32,
    from: Option<usize>,
    forward: bool,
) -> CmdResult<Option<usize>> {
    state.engine.with(id, |v| v.next_error(from, forward))
}

#[tauri::command]
fn set_live(state: State<'_, AppState>, id: u32, live: bool) -> CmdResult<()> {
    state.engine.set_live(id, live)
}

#[tauri::command]
fn set_poll_interval(state: State<'_, AppState>, ms: u64) {
    state.engine.set_poll_interval(ms);
}

/// Boucle de surveillance : un `stat` par fichier suivi et par intervalle, puis
/// lecture des seuls octets ajoutés. Le polling fonctionne partout (partages réseau,
/// rotation de logs) là où les notifications du système échouent.
fn spawn_watcher(app: AppHandle) {
    std::thread::spawn(move || loop {
        let state = app.state::<AppState>();
        for event in state.engine.poll() {
            let _ = app.emit(UPDATE_EVENT, event);
        }
        std::thread::sleep(Duration::from_millis(state.engine.poll_interval()));
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Fenêtre telle qu'on l'a laissée : taille, position, agrandie ou plein écran
        // (enregistrées à la fermeture, rétablies à la création de la fenêtre). Elle est
        // créée cachée (tauri.conf.json) et montrée dans `setup`, une fois replacée : sinon
        // elle apparaît d'abord à sa taille par défaut puis saute. La visibilité n'est pas
        // mémorisée : un état « cachée » enregistré ne doit jamais la laisser invisible.
        // Même réglage que Gitsune.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() - StateFlags::VISIBLE)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // Mises à jour depuis les releases GitHub (`updates.rs`) : vérifiées et installées à
        // la demande de l'interface, jamais d'elles-mêmes.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::UpdateState::new())
        .manage(AppState {
            engine: Engine::default(),
            ingest: tauri::async_runtime::Mutex::default(),
            ingest_status: Mutex::default(),
            profilers: profiler::Profilers::default(),
        })
        .setup(|app| {
            // Aides IA (kit du Bestiaire) : clients HTTP, trousseau, règle `LOGINU_AI`.
            app.manage(assist::AiState::new()?);
            // Fenêtre créée (et replacée par window-state) avant `setup` : on la montre.
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
            // Compagnon .NET livré dans les ressources (dossier `dotnet/`).
            if let Ok(resources) = app.path().resource_dir() {
                app.state::<AppState>()
                    .profilers
                    .set_bundled(resources.join("dotnet"));
            }
            // Logs ouverts par URL : le moteur télécharge par ce transport.
            fetch::install();
            spawn_watcher(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            classify_paths,
            paths_exist,
            progress,
            cancel_progress,
            read_workspace,
            write_workspace,
            start_ingest,
            stop_ingest,
            list_streams,
            remove_stream,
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
            empty_folder,
            set_source_offset,
            set_query,
            get_rows,
            get_entry,
            set_correlation,
            related,
            trace,
            flame,
            profiler_processes,
            profiler_start,
            profiler_stop,
            profiler_sessions,
            dotnet_launch,
            dotnet_launch_stop,
            dotnet_launches,
            dotnet_env,
            dotnet_ef6,
            sql_execute,
            datanuki_connections,
            distinct_values,
            histogram,
            set_grouping,
            export_view,
            selection_text,
            get_groups,
            get_group_rows,
            locate,
            position_at,
            error_marks,
            next_error,
            set_live,
            set_poll_interval,
            fetch::set_url_auth,
            fetch::url_auth_kinds,
            updates::update_status,
            updates::update_check,
            updates::update_download,
            updates::update_install,
            assist::ai_policy,
            assist::ai_status,
            assist::set_ai_key,
            assist::ai_check,
            assist::ai_local_models,
            assist::ai_explain,
            assist::ai_filters,
            assist::ai_summary,
            assist::copilot_status,
            assist::copilot_login,
            assist::copilot_login_cancel,
            assist::ai_cancel,
        ])
        .run(tauri::generate_context!())
        .expect("erreur au démarrage de Loginu");
}
