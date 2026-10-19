//! Réception de logs par le réseau, pour l'application de bureau et le serveur Loggy.
//!
//! - **HTTP** : `POST /ingest` (ou `/ingest/{source}`) reçoit des évènements JSON : un objet,
//!   un tableau, `{"events": [...]}` ou une ligne JSON par évènement (Serilog CLEF, pino…).
//!   `POST /api/events/raw` imite l'API d'ingestion de Seq : le sink Seq de Serilog peut
//!   envoyer ses évènements à Loggy sans changer de configuration.
//! - **UDP** : un évènement log4j XML par datagramme (log4net `UdpAppender`, NLog).
//!
//! Chaque émetteur alimente un flux (`loggy_core::stream`), ouvert dans une vue comme un
//! fichier.

use std::net::{IpAddr, SocketAddr};

use axum::body::Bytes;
use axum::extract::{ConnectInfo, DefaultBodyLimit, Path, Query};
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::post;
use axum::{Json, Router};
use loggy_core::stream::{self, sanitize_name};
use loggy_core::FormatKind;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::net::{TcpListener, UdpSocket};
use tokio::task::JoinHandle;

/// Taille maximale d'un envoi HTTP.
const MAX_BODY: usize = 16 * 1024 * 1024;

/// Ports d'écoute : `None` désactive le protocole.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IngestConfig {
    pub http: Option<SocketAddr>,
    pub udp: Option<SocketAddr>,
}

/// État de l'écoute, pour l'interface.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IngestStatus {
    pub http: Option<SocketAddr>,
    pub udp: Option<SocketAddr>,
    /// Erreur d'ouverture d'un port (déjà utilisé, droits…).
    pub error: Option<String>,
}

/// Écoute en cours ; arrêtée par `stop` (ou quand elle est abandonnée).
pub struct Listener {
    status: IngestStatus,
    tasks: Vec<JoinHandle<()>>,
}

impl Listener {
    pub fn status(&self) -> &IngestStatus {
        &self.status
    }

    pub fn stop(self) {}
}

impl Drop for Listener {
    fn drop(&mut self) {
        for task in &self.tasks {
            task.abort();
        }
    }
}

/// Ouvre les ports demandés (à appeler dans un runtime tokio). Un port indisponible est
/// signalé dans `status().error` sans empêcher l'autre de fonctionner.
pub async fn listen(config: &IngestConfig) -> Listener {
    let mut status = IngestStatus::default();
    let mut tasks = Vec::new();
    let mut errors = Vec::new();

    if let Some(addr) = config.http {
        match TcpListener::bind(addr).await {
            Ok(listener) => {
                status.http = listener.local_addr().ok();
                let app = router().into_make_service_with_connect_info::<SocketAddr>();
                tasks.push(tokio::spawn(async move {
                    let _ = axum::serve(listener, app).await;
                }));
            }
            Err(e) => errors.push(format!("HTTP {addr}: {e}")),
        }
    }
    if let Some(addr) = config.udp {
        match UdpSocket::bind(addr).await {
            Ok(socket) => {
                status.udp = socket.local_addr().ok();
                tasks.push(tokio::spawn(receive_udp(socket)));
            }
            Err(e) => errors.push(format!("UDP {addr}: {e}")),
        }
    }
    status.error = (!errors.is_empty()).then(|| errors.join(" ; "));
    Listener { status, tasks }
}

/// Routes HTTP d'ingestion, à fusionner dans un autre routeur (serveur Loggy). Le service
/// doit fournir `ConnectInfo<SocketAddr>` (`into_make_service_with_connect_info`).
pub fn router() -> Router {
    Router::new()
        .route("/ingest", post(ingest))
        .route("/ingest/{source}", post(ingest_named))
        .route("/api/events/raw", post(seq_raw))
        .layer(DefaultBodyLimit::max(MAX_BODY))
}

#[derive(Deserialize)]
struct SourceQuery {
    source: Option<String>,
}

#[derive(Serialize)]
struct Accepted {
    events: usize,
    source: String,
}

async fn ingest(
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    Query(query): Query<SourceQuery>,
    headers: HeaderMap,
    body: Bytes,
) -> impl IntoResponse {
    let name = query.source.or_else(|| header(&headers, "x-loggy-source"));
    accept(name, remote.ip(), &body)
}

async fn ingest_named(
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    Path(source): Path<String>,
    body: Bytes,
) -> impl IntoResponse {
    accept(Some(source), remote.ip(), &body)
}

/// API d'ingestion de Seq (`Serilog.Sinks.Seq`) : CLEF, ou l'ancien format `{"Events": […]}`.
async fn seq_raw(
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    Query(query): Query<SourceQuery>,
    headers: HeaderMap,
    body: Bytes,
) -> impl IntoResponse {
    let name = query.source.or_else(|| header(&headers, "x-loggy-source"));
    let (status, _) = accept(name, remote.ip(), &body);
    let reply = serde_json::json!({ "MinimumLevelAccepted": null });
    (
        if status.is_success() {
            StatusCode::CREATED
        } else {
            status
        },
        Json(reply),
    )
}

fn header(headers: &HeaderMap, name: &str) -> Option<String> {
    headers.get(name)?.to_str().ok().map(str::to_owned)
}

fn accept(name: Option<String>, remote: IpAddr, body: &[u8]) -> (StatusCode, Json<Accepted>) {
    let source = name
        .map(|n| sanitize_name(&n))
        .unwrap_or_else(|| sanitize_name(&format!("http-{remote}")));
    let (lines, events) = json_lines(body);
    stream::append(
        &source,
        FormatKind::Json,
        "http",
        &remote.to_string(),
        &lines,
        events as u64,
    );
    let status = if events == 0 {
        StatusCode::BAD_REQUEST
    } else {
        StatusCode::ACCEPTED
    };
    (status, Json(Accepted { events, source }))
}

/// Une ligne JSON par évènement, quel que soit l'envoi : objet, tableau, `{"events": […]}`,
/// lignes JSON ou texte (une ligne = un évènement).
pub fn json_lines(body: &[u8]) -> (Vec<u8>, usize) {
    let text = String::from_utf8_lossy(body);
    let text = text.trim_start_matches('\u{feff}').trim();
    let mut out = Vec::with_capacity(text.len() + 1);
    let mut events = 0;
    let mut push = |value: &Value| {
        if let Ok(line) = serde_json::to_vec(value) {
            out.extend_from_slice(&line);
            out.push(b'\n');
            events += 1;
        }
    };
    match serde_json::from_str::<Value>(text) {
        Ok(Value::Array(items)) => items.iter().for_each(&mut push),
        Ok(Value::Object(object)) => {
            let batch = object
                .iter()
                .find(|(k, v)| k.eq_ignore_ascii_case("events") && v.is_array());
            match batch {
                Some((_, Value::Array(items))) if object.len() == 1 => {
                    items.iter().for_each(&mut push)
                }
                _ => push(&Value::Object(object)),
            }
        }
        _ => {
            // Lignes JSON (ou texte) : gardées telles quelles, une par évènement.
            for line in text.lines().map(str::trim).filter(|l| !l.is_empty()) {
                out.extend_from_slice(line.as_bytes());
                out.push(b'\n');
                events += 1;
            }
        }
    }
    (out, events)
}

async fn receive_udp(socket: UdpSocket) {
    let mut buffer = vec![0u8; 65_536];
    loop {
        let Ok((len, remote)) = socket.recv_from(&mut buffer).await else {
            continue;
        };
        let data = &buffer[..len];
        let text = String::from_utf8_lossy(data);
        let trimmed = text.trim_start_matches('\u{feff}').trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.starts_with('<') {
            let name = log4j_app(trimmed).unwrap_or_else(|| format!("udp-{}", remote.ip()));
            let events = trimmed.matches("<log4j:event").count().max(1);
            stream::append(
                &sanitize_name(&name),
                FormatKind::Log4jXml,
                "udp",
                &remote.to_string(),
                trimmed.as_bytes(),
                events as u64,
            );
        } else {
            let (lines, events) = json_lines(trimmed.as_bytes());
            let name = sanitize_name(&format!("udp-{}-json", remote.ip()));
            stream::append(
                &name,
                FormatKind::Json,
                "udp",
                &remote.to_string(),
                &lines,
                events as u64,
            );
        }
    }
}

/// Application émettrice d'un évènement log4net (`log4japp`), sans « .exe » ni processus.
fn log4j_app(xml: &str) -> Option<String> {
    let start = xml.find(r#"name="log4japp" value=""#)? + r#"name="log4japp" value=""#.len();
    let value = &xml[start..start + xml[start..].find('"')?];
    let value = value.split('(').next().unwrap_or(value).trim();
    let value = value.strip_suffix(".exe").unwrap_or(value);
    (!value.is_empty()).then(|| value.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn normalizes_bodies_to_json_lines() {
        let lines = |body: &str| String::from_utf8(json_lines(body.as_bytes()).0).unwrap();
        assert_eq!(lines(r#"{"a":1}"#), "{\"a\":1}\n");
        assert_eq!(lines(r#"[{"a":1},{"a":2}]"#), "{\"a\":1}\n{\"a\":2}\n");
        assert_eq!(lines(r#"{"Events":[{"a":1}]}"#), "{\"a\":1}\n");
        assert_eq!(lines("{\"a\":1}\n\n{\"a\":2}\n"), "{\"a\":1}\n{\"a\":2}\n");
        assert_eq!(json_lines(b"texte libre").1, 1);
        assert_eq!(json_lines(b"  ").1, 0);
        assert_eq!(
            log4j_app(r#"<log4j:data name="log4japp" value="Shop.Api.exe(1234)" />"#).as_deref(),
            Some("Shop.Api")
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn receives_http_and_udp_events() {
        let listener = listen(&IngestConfig {
            http: Some("127.0.0.1:0".parse().unwrap()),
            udp: Some("127.0.0.1:0".parse().unwrap()),
        })
        .await;
        let status = listener.status().clone();
        assert!(status.error.is_none());

        let body = r#"{"@t":"2024-06-16T09:00:00Z","@m":"bonjour"}"#;
        let request = format!(
            "POST /ingest?source=test-http HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let mut tcp = tokio::net::TcpStream::connect(status.http.unwrap())
            .await
            .unwrap();
        tcp.write_all(request.as_bytes()).await.unwrap();
        let mut reply = String::new();
        tcp.read_to_string(&mut reply).await.unwrap();
        assert!(reply.starts_with("HTTP/1.1 202"), "{reply}");

        let udp = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let xml = r#"<log4j:event logger="L" timestamp="1" level="INFO" thread="1"><log4j:message>salut</log4j:message><log4j:properties><log4j:data name="log4japp" value="Test.Udp.exe" /></log4j:properties></log4j:event>"#;
        udp.send_to(xml.as_bytes(), status.udp.unwrap())
            .await
            .unwrap();

        let mut found = false;
        for _ in 0..50 {
            let streams = stream::list();
            if streams.iter().any(|s| s.name == "Test.Udp")
                && streams
                    .iter()
                    .any(|s| s.name == "test-http" && s.events == 1)
            {
                found = true;
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        assert!(found, "{:?}", stream::list());
        listener.stop();
    }
}
