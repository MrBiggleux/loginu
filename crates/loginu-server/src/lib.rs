//! Serveur Loginu : l'interface web (build Vite), l'API JSON du moteur (`POST /api/{commande}`,
//! les mêmes commandes que l'application de bureau), les mises à jour en direct
//! (Server-Sent Events) et la réception de logs (`bestiaire-logingest`, kit du Bestiaire).
//!
//! Sécurité : les fichiers lisibles sont limités aux dossiers déclarés (`--root`), et un
//! jeton (`--token`) protège l'API et la réception quand il est défini.

use std::collections::HashMap;
use std::convert::Infallible;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::extract::{Path as UrlPath, Query, Request, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::middleware::{self, Next};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use loginu_core::{Engine, Error, ErrorCode, ExportFormat, Span, UpdateEvent, STREAM_SCHEME};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::broadcast;
use tokio_stream::wrappers::BroadcastStream;
use tokio_stream::StreamExt;
use tower_http::services::{ServeDir, ServeFile};

/// Une vue que plus aucun navigateur ne maintient (onglet fermé) est fermée après ce délai.
const VIEW_LEASE: Duration = Duration::from_secs(180);

pub struct Options {
    /// Dossiers lisibles (les flux reçus le sont toujours).
    pub roots: Vec<PathBuf>,
    /// Jeton exigé par l'API et la réception (`None` : accès libre).
    pub token: Option<String>,
    /// Build de l'interface (`dist/`), `None` : API seule.
    pub web: Option<PathBuf>,
    /// Nombre maximal de vues ouvertes sur le serveur.
    pub max_views: usize,
    /// Adresse UDP de réception, pour `/api/info`.
    pub udp: Option<SocketAddr>,
    /// Adresse de réception syslog (UDP et TCP), pour `/api/info`.
    pub syslog: Option<SocketAddr>,
}

pub struct Server {
    engine: Engine,
    options: Options,
    roots: Vec<PathBuf>,
    updates: broadcast::Sender<UpdateEvent>,
    /// Dernier signe de vie de chaque vue (voir `keepalive`).
    leases: Mutex<HashMap<u32, Instant>>,
}

impl Server {
    pub fn new(options: Options) -> Arc<Self> {
        let roots = options
            .roots
            .iter()
            .filter_map(|r| std::fs::canonicalize(r).ok())
            .collect();
        let (updates, _) = broadcast::channel(256);
        Arc::new(Self {
            engine: Engine::default(),
            options,
            roots,
            updates,
            leases: Mutex::default(),
        })
    }

    /// Surveillance des vues (comme l'application de bureau) et fermeture des vues
    /// abandonnées. À lancer une fois.
    pub fn spawn_watcher(self: &Arc<Self>) {
        let server = self.clone();
        std::thread::spawn(move || loop {
            for event in server.engine.poll() {
                let _ = server.updates.send(event);
            }
            server.reap();
            std::thread::sleep(Duration::from_millis(server.engine.poll_interval()));
        });
    }

    fn reap(&self) {
        let expired: Vec<u32> = {
            let mut leases = self.leases.lock().unwrap_or_else(|p| p.into_inner());
            let expired = leases
                .iter()
                .filter(|(_, at)| at.elapsed() > VIEW_LEASE)
                .map(|(id, _)| *id)
                .collect::<Vec<_>>();
            for id in &expired {
                leases.remove(id);
            }
            expired
        };
        for id in expired {
            self.engine.close_view(id);
        }
    }

    fn touch(&self, ids: impl IntoIterator<Item = u32>) {
        let mut leases = self.leases.lock().unwrap_or_else(|p| p.into_inner());
        for id in ids {
            leases.insert(id, Instant::now());
        }
    }

    /// Le chemin est-il lisible ? Un flux reçu, ou un chemin sous l'une des racines (un
    /// fichier à créer : son dossier).
    fn allowed(&self, path: &str) -> bool {
        if path.starts_with(STREAM_SCHEME) {
            return true;
        }
        let path = Path::new(path);
        let resolved = std::fs::canonicalize(path).or_else(|_| {
            let parent = path.parent().filter(|p| !p.as_os_str().is_empty());
            let name = path.file_name();
            match (parent, name) {
                (Some(parent), Some(name)) => std::fs::canonicalize(parent).map(|p| p.join(name)),
                _ => Err(std::io::ErrorKind::NotFound.into()),
            }
        });
        resolved.is_ok_and(|p| self.roots.iter().any(|root| p.starts_with(root)))
    }

    /// Vérifie tous les chemins des arguments (clés `path` et `paths`, à toute profondeur).
    fn check_paths(&self, args: &Value) -> Result<(), Error> {
        let mut paths = Vec::new();
        collect_paths(args, &mut paths);
        match paths.into_iter().find(|p| !self.allowed(p)) {
            Some(denied) => Err(Error::new(ErrorCode::AccessDenied).subject(denied)),
            None => Ok(()),
        }
    }
}

fn collect_paths<'a>(value: &'a Value, out: &mut Vec<&'a str>) {
    match value {
        Value::Object(map) => {
            for (key, value) in map {
                match (key.as_str(), value) {
                    ("path", Value::String(path)) => out.push(path),
                    ("paths", Value::Array(items)) => {
                        out.extend(items.iter().filter_map(Value::as_str));
                    }
                    _ => collect_paths(value, out),
                }
            }
        }
        Value::Array(items) => items.iter().for_each(|v| collect_paths(v, out)),
        _ => {}
    }
}

/// Erreur du moteur renvoyée en JSON (code traduit par l'interface).
struct ApiError(Error);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = match self.0.code {
            ErrorCode::Unauthorized => StatusCode::UNAUTHORIZED,
            ErrorCode::AccessDenied => StatusCode::FORBIDDEN,
            ErrorCode::UnknownCommand => StatusCode::NOT_FOUND,
            ErrorCode::ViewNotFound | ErrorCode::FileNotFound => StatusCode::NOT_FOUND,
            _ => StatusCode::BAD_REQUEST,
        };
        (status, Json(self.0)).into_response()
    }
}

impl From<Error> for ApiError {
    fn from(error: Error) -> Self {
        Self(error)
    }
}

/// Routeur complet : interface, API, mises à jour, réception.
pub fn router(server: Arc<Server>) -> Router {
    let api = Router::new()
        .route("/api/updates", get(updates))
        .route("/api/list_dir", post(list_dir))
        .route("/api/keepalive", post(keepalive))
        .route("/api/export", post(export))
        .route("/api/{command}", post(command))
        .with_state(server.clone())
        .merge(bestiaire_logingest::listen::router())
        // Tout est protégé par le jeton, sauf `/api/info` (l'interface y apprend s'il en faut un).
        .route_layer(middleware::from_fn_with_state(server.clone(), authorize))
        .route("/api/info", get(info).with_state(server.clone()));
    match &server.options.web {
        Some(web) => api
            .fallback_service(ServeDir::new(web).fallback(ServeFile::new(web.join("index.html")))),
        None => api,
    }
}

#[derive(Deserialize)]
struct TokenQuery {
    token: Option<String>,
    #[serde(rename = "apiKey")]
    api_key: Option<String>,
}

/// Jeton : `Authorization: Bearer …`, `X-Seq-ApiKey` (sink Seq) ou `?token=` (EventSource).
async fn authorize(
    State(server): State<Arc<Server>>,
    Query(query): Query<TokenQuery>,
    headers: HeaderMap,
    request: Request,
    next: Next,
) -> Response {
    let Some(expected) = &server.options.token else {
        return next.run(request).await;
    };
    let header = |name: header::HeaderName| headers.get(name).and_then(|v| v.to_str().ok());
    let bearer = header(header::AUTHORIZATION).and_then(|v| v.strip_prefix("Bearer "));
    let seq = headers.get("x-seq-apikey").and_then(|v| v.to_str().ok());
    let given = [
        bearer,
        seq,
        query.token.as_deref(),
        query.api_key.as_deref(),
    ];
    if given
        .iter()
        .flatten()
        .any(|t| constant_time_eq(t, expected))
    {
        next.run(request).await
    } else {
        ApiError(Error::new(ErrorCode::Unauthorized)).into_response()
    }
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0, |acc, (x, y)| acc | (x ^ y))
            == 0
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Info {
    server: bool,
    version: &'static str,
    auth: bool,
    roots: Vec<String>,
    udp: Option<SocketAddr>,
    syslog: Option<SocketAddr>,
}

async fn info(State(server): State<Arc<Server>>) -> Json<Info> {
    Json(Info {
        server: true,
        version: env!("CARGO_PKG_VERSION"),
        auth: server.options.token.is_some(),
        roots: server
            .roots
            .iter()
            .map(|r| r.display().to_string())
            .collect(),
        udp: server.options.udp,
        syslog: server.options.syslog,
    })
}

async fn command(
    State(server): State<Arc<Server>>,
    UrlPath(command): UrlPath<String>,
    body: Option<Json<Value>>,
) -> Result<Json<Value>, ApiError> {
    let args = body.map_or(Value::Null, |Json(v)| v);
    // Éléments récents de l'accueil : un chemin non autorisé est simplement « absent ».
    if command == "paths_exist" {
        let paths: Vec<String> = serde_json::from_value(args["paths"].clone())
            .map_err(|e| Error::new(ErrorCode::InvalidArguments).detail(e))?;
        let exist = loginu_core::engine::paths_exist(&paths);
        let allowed = paths.iter().zip(exist).map(|(p, e)| e && server.allowed(p));
        return Ok(Json(Value::from(allowed.collect::<Vec<_>>())));
    }
    server.check_paths(&args)?;
    if command == "open_view" {
        let open = server
            .leases
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .len();
        if open >= server.options.max_views {
            return Err(Error::new(ErrorCode::TooManySources)
                .subject("views")
                .into());
        }
    }
    let id = args.get("id").and_then(Value::as_u64).map(|id| id as u32);
    let worker = server.clone();
    let name = command.clone();
    // Le moteur est synchrone (et parallélisé avec rayon) : hors du runtime async.
    let result = tokio::task::spawn_blocking(move || worker.engine.dispatch(&name, args))
        .await
        .map_err(|e| Error::new(ErrorCode::ReadFailed).detail(e))??;
    match command.as_str() {
        "open_view" => {
            if let Some(id) = result.get("id").and_then(Value::as_u64) {
                server.touch([id as u32]);
            }
        }
        "close_view" => {
            if let Some(id) = id {
                server
                    .leases
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .remove(&id);
            }
        }
        _ => server.touch(id),
    }
    Ok(Json(result))
}

#[derive(Deserialize)]
struct Keepalive {
    ids: Vec<u32>,
}

/// Les onglets ouverts dans un navigateur signalent régulièrement leurs vues.
async fn keepalive(State(server): State<Arc<Server>>, Json(body): Json<Keepalive>) -> StatusCode {
    server.touch(body.ids);
    StatusCode::NO_CONTENT
}

async fn updates(
    State(server): State<Arc<Server>>,
) -> Sse<impl tokio_stream::Stream<Item = Result<Event, Infallible>>> {
    let stream = BroadcastStream::new(server.updates.subscribe()).filter_map(|event| {
        let event = event.ok()?;
        Some(Ok(Event::default()
            .event("view-updated")
            .json_data(event)
            .ok()?))
    });
    Sse::new(stream).keep_alive(KeepAlive::default())
}

#[derive(Deserialize)]
struct ListDir {
    path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DirEntry {
    name: String,
    path: String,
    dir: bool,
    size: u64,
    modified: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Listing {
    /// `None` : la liste des racines.
    path: Option<String>,
    parent: Option<String>,
    entries: Vec<DirEntry>,
}

/// Navigateur de fichiers du serveur (à la place des dialogues natifs) : les racines, ou le
/// contenu d'un dossier autorisé.
async fn list_dir(
    State(server): State<Arc<Server>>,
    Json(body): Json<ListDir>,
) -> Result<Json<Listing>, ApiError> {
    let Some(path) = body.path else {
        let entries = server
            .roots
            .iter()
            .map(|root| DirEntry {
                name: root.display().to_string(),
                path: root.display().to_string(),
                dir: true,
                size: 0,
                modified: None,
            })
            .collect();
        return Ok(Json(Listing {
            path: None,
            parent: None,
            entries,
        }));
    };
    if !server.allowed(&path) {
        return Err(Error::new(ErrorCode::AccessDenied).subject(path).into());
    }
    let dir = std::fs::canonicalize(&path)
        .map_err(|e| Error::new(ErrorCode::FileNotFound).subject(&path).detail(e))?;
    let read = std::fs::read_dir(&dir)
        .map_err(|e| Error::new(ErrorCode::ReadFailed).subject(&path).detail(e))?;
    let mut entries: Vec<DirEntry> = read
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let meta = entry.metadata().ok()?;
            let name = entry.file_name().to_string_lossy().into_owned();
            Some(DirEntry {
                path: entry.path().display().to_string(),
                dir: meta.is_dir(),
                size: meta.len(),
                modified: meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as i64),
                name,
            })
        })
        .filter(|e| !e.name.starts_with('.'))
        .collect();
    entries.sort_by(|a, b| {
        b.dir
            .cmp(&a.dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    let parent = dir
        .parent()
        .filter(|p| server.roots.iter().any(|root| p.starts_with(root)))
        .map(|p| p.display().to_string());
    Ok(Json(Listing {
        path: Some(dir.display().to_string()),
        parent,
        entries,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportRequest {
    id: u32,
    format: ExportFormat,
    columns: Vec<String>,
    headers: Vec<String>,
    spans: Option<Vec<Span>>,
}

/// Export de la vue, téléchargé par le navigateur (rien n'est écrit sur le serveur).
async fn export(
    State(server): State<Arc<Server>>,
    Json(body): Json<ExportRequest>,
) -> Result<Response, ApiError> {
    server.touch([body.id]);
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let file = std::env::temp_dir().join(format!(
        "loginu-export-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let worker = server.clone();
    let path = file.clone();
    let format = body.format;
    let written = tokio::task::spawn_blocking(move || {
        worker.engine.with(body.id, |v| {
            v.export(
                &path,
                format,
                &body.columns,
                &body.headers,
                body.spans.as_deref(),
            )
        })
    })
    .await
    .map_err(|e| Error::new(ErrorCode::WriteFailed).detail(e))???;
    let bytes = std::fs::read(&file).map_err(|e| Error::new(ErrorCode::ReadFailed).detail(e));
    let _ = std::fs::remove_file(&file);
    let content_type = match format {
        ExportFormat::Csv => "text/csv; charset=utf-8",
        ExportFormat::Text => "text/plain; charset=utf-8",
    };
    Ok((
        [
            (header::CONTENT_TYPE, content_type.to_owned()),
            (
                header::HeaderName::from_static("x-loginu-events"),
                written.to_string(),
            ),
        ],
        Body::from(bytes?),
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;
    use axum::http::Request as HttpRequest;
    use serde_json::json;
    use tower::ServiceExt;

    fn app(root: &Path, token: Option<&str>) -> Router {
        router(Server::new(Options {
            roots: vec![root.to_path_buf()],
            token: token.map(str::to_owned),
            web: None,
            max_views: 8,
            udp: None,
            syslog: None,
        }))
    }

    async fn call(
        app: &Router,
        uri: &str,
        body: Value,
        token: Option<&str>,
    ) -> (StatusCode, Value) {
        let mut request = HttpRequest::post(uri).header("content-type", "application/json");
        if let Some(token) = token {
            request = request.header("authorization", format!("Bearer {token}"));
        }
        let response = app
            .clone()
            .oneshot(request.body(Body::from(body.to_string())).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    #[tokio::test]
    async fn serves_commands_within_roots() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("logs");
        std::fs::create_dir(&root).unwrap();
        let log = root.join("app.log");
        std::fs::write(&log, "2024-01-01T10:00:00Z INFO bonjour\n").unwrap();
        let outside = dir.path().join("secret.log");
        std::fs::write(&outside, "secret\n").unwrap();
        let app = app(&root, Some("s3cret"));

        let profile =
            json!({ "id": "p", "name": "P", "parser": { "format": "regex", "pattern": "" } });
        let open = |path: &Path| json!({ "sources": [{ "path": path, "profile": profile }] });

        let (status, _) = call(&app, "/api/open_view", open(&log), None).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        let (status, info) = call(&app, "/api/open_view", open(&log), Some("s3cret")).await;
        assert_eq!(status, StatusCode::OK, "{info}");
        let id = info["id"].as_u64().unwrap();
        let (_, rows) = call(
            &app,
            "/api/get_rows",
            json!({ "id": id, "start": 0, "count": 5 }),
            Some("s3cret"),
        )
        .await;
        assert!(rows[0]["cells"][0].as_str().unwrap().contains("bonjour"));

        let (status, error) = call(&app, "/api/open_view", open(&outside), Some("s3cret")).await;
        assert_eq!(
            (status, error["code"].as_str()),
            (StatusCode::FORBIDDEN, Some("accessDenied"))
        );
        let (status, _) = call(
            &app,
            "/api/list_dir",
            json!({ "path": dir.path() }),
            Some("s3cret"),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (_, listing) = call(
            &app,
            "/api/list_dir",
            json!({ "path": root }),
            Some("s3cret"),
        )
        .await;
        assert_eq!(listing["entries"][0]["name"], "app.log");
        assert!(listing["parent"].is_null());

        let (_, exist) = call(
            &app,
            "/api/paths_exist",
            json!({ "paths": [log, outside, root.join("absent.log")] }),
            Some("s3cret"),
        )
        .await;
        assert_eq!(exist, json!([true, false, false]));

        let (status, _) = call(&app, "/api/nope", json!({}), Some("s3cret")).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
}
