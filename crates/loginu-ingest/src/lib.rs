//! Réception de logs par le réseau, pour l'application de bureau et le serveur Loginu.
//!
//! - **HTTP** : `POST /ingest` (ou `/ingest/{source}`) reçoit des évènements JSON : un objet,
//!   un tableau, `{"events": [...]}` ou une ligne JSON par évènement (Serilog CLEF, pino…).
//!   `POST /api/events/raw` imite l'API d'ingestion de Seq : le sink Seq de Serilog peut
//!   envoyer ses évènements à Loginu sans changer de configuration.
//! - **UDP** : un évènement log4j XML par datagramme (log4net `UdpAppender`, NLog).
//! - **Syslog** (UDP et TCP sur le même port, 514 par défaut) : RFC 5424, et RFC 3164
//!   précédé de sa priorité (voir [`syslog`]).
//! - **OpenTelemetry** (OTLP/HTTP, 4318 par défaut) : `POST /v1/traces` et `POST /v1/logs`,
//!   en protobuf ou en JSON (voir [`otlp`]). Les routes sont aussi servies sur le port HTTP.
//!
//! Chaque émetteur alimente un flux (`loginu_core::stream`), ouvert dans une vue comme un
//! fichier.

use std::net::{IpAddr, SocketAddr};

use axum::body::Bytes;
use axum::extract::{ConnectInfo, DefaultBodyLimit, Path, Query};
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::post;
use axum::{Json, Router};
use loginu_core::stream::{self, sanitize_name};
use loginu_core::FormatKind;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::net::{TcpListener, UdpSocket};
use tokio::task::JoinHandle;

mod otlp;
mod syslog;

/// Taille maximale d'un envoi HTTP.
const MAX_BODY: usize = 16 * 1024 * 1024;

/// Ports d'écoute : `None` désactive le protocole.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IngestConfig {
    pub http: Option<SocketAddr>,
    pub udp: Option<SocketAddr>,
    /// Syslog : même adresse en UDP et en TCP.
    #[serde(default)]
    pub syslog: Option<SocketAddr>,
    /// OpenTelemetry (OTLP/HTTP) : port des exportateurs (4318 par défaut côté .NET).
    #[serde(default)]
    pub otlp: Option<SocketAddr>,
}

/// État de l'écoute, pour l'interface.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IngestStatus {
    pub http: Option<SocketAddr>,
    pub udp: Option<SocketAddr>,
    /// Syslog en UDP et en TCP (adresses distinctes avec le port 0 des tests).
    pub syslog: Option<SocketAddr>,
    pub syslog_tcp: Option<SocketAddr>,
    pub otlp: Option<SocketAddr>,
    /// Erreur d'ouverture d'un port (déjà utilisé, droits…).
    pub error: Option<String>,
}

/// Protocole d'écoute : un port (deux sockets pour syslog, UDP et TCP).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Http,
    Otlp,
    Udp,
    Syslog,
}

/// Un protocole ouvert : l'adresse demandée, les adresses obtenues et ses tâches.
struct Part {
    kind: Kind,
    requested: SocketAddr,
    /// Adresse locale (UDP pour syslog) et, pour syslog, celle de TCP.
    local: Option<SocketAddr>,
    local_tcp: Option<SocketAddr>,
    tasks: Vec<JoinHandle<()>>,
}

impl Part {
    /// Arrête ses tâches et attend qu'elles soient terminées : leurs sockets sont alors
    /// fermés, et le port peut être rouvert tout de suite (sinon « Address already in use »).
    async fn shutdown(mut self) {
        let tasks = std::mem::take(&mut self.tasks);
        for task in &tasks {
            task.abort();
        }
        for task in tasks {
            let _ = task.await;
        }
    }
}

impl Drop for Part {
    fn drop(&mut self) {
        for task in &self.tasks {
            task.abort();
        }
    }
}

/// Écoute en cours. `reconfigure` ne touche qu'aux protocoles modifiés : les autres
/// continuent de recevoir, sans fermer ni rouvrir leur port.
#[derive(Default)]
pub struct Listener {
    status: IngestStatus,
    parts: Vec<Part>,
}

impl Listener {
    pub fn status(&self) -> &IngestStatus {
        &self.status
    }

    /// Ferme tous les ports et attend leur fermeture effective.
    pub async fn shutdown(mut self) {
        for part in std::mem::take(&mut self.parts) {
            part.shutdown().await;
        }
    }

    pub fn stop(self) {}

    /// Applique une nouvelle configuration : les protocoles retirés ou dont l'adresse change
    /// sont arrêtés (fermeture attendue), puis ceux qui manquent sont ouverts. Un port
    /// indisponible est signalé dans `status().error` sans empêcher les autres de fonctionner ;
    /// il est retenté à la configuration suivante.
    pub async fn reconfigure(&mut self, config: &IngestConfig) -> &IngestStatus {
        let wanted: Vec<(Kind, SocketAddr)> = [
            (Kind::Http, config.http),
            (Kind::Otlp, config.otlp),
            (Kind::Udp, config.udp),
            (Kind::Syslog, config.syslog),
        ]
        .into_iter()
        .filter_map(|(kind, addr)| addr.map(|addr| (kind, addr)))
        .collect();

        let (kept, stale): (Vec<Part>, Vec<Part>) = std::mem::take(&mut self.parts)
            .into_iter()
            .partition(|p| wanted.contains(&(p.kind, p.requested)));
        for part in stale {
            part.shutdown().await;
        }
        self.parts = kept;

        let mut errors = Vec::new();
        for (kind, addr) in wanted {
            if self.parts.iter().any(|p| p.kind == kind) {
                continue;
            }
            match open(kind, addr).await {
                Ok(part) => self.parts.push(part),
                Err(e) => errors.push(e),
            }
        }

        let mut status = IngestStatus::default();
        for part in &self.parts {
            match part.kind {
                Kind::Http => status.http = part.local,
                Kind::Otlp => status.otlp = part.local,
                Kind::Udp => status.udp = part.local,
                Kind::Syslog => {
                    status.syslog = part.local;
                    status.syslog_tcp = part.local_tcp;
                }
            }
        }
        status.error = (!errors.is_empty()).then(|| errors.join(" ; "));
        self.status = status;
        &self.status
    }
}

/// Ouvre un protocole. Syslog demande ses deux sockets (UDP et TCP) : si l'un manque, aucun
/// n'est gardé, pour que le port soit retenté en entier.
async fn open(kind: Kind, addr: SocketAddr) -> Result<Part, String> {
    let part = |local, local_tcp, tasks| Part {
        kind,
        requested: addr,
        local,
        local_tcp,
        tasks,
    };
    match kind {
        // HTTP et OTLP : les mêmes routes, sur le port de chacun.
        Kind::Http | Kind::Otlp => {
            let name = if kind == Kind::Otlp { "OTLP" } else { "HTTP" };
            let listener = TcpListener::bind(addr)
                .await
                .map_err(|e| format!("{name} {addr}: {e}"))?;
            let local = listener.local_addr().ok();
            let app = router().into_make_service_with_connect_info::<SocketAddr>();
            let task = tokio::spawn(async move {
                let _ = axum::serve(listener, app).await;
            });
            Ok(part(local, None, vec![task]))
        }
        Kind::Udp => {
            let socket = UdpSocket::bind(addr)
                .await
                .map_err(|e| format!("UDP {addr}: {e}"))?;
            let local = socket.local_addr().ok();
            Ok(part(local, None, vec![tokio::spawn(receive_udp(socket))]))
        }
        // Ports inférieurs à 1024 (514) : droits d'administrateur sous Linux et macOS.
        Kind::Syslog => {
            let udp = UdpSocket::bind(addr).await;
            let tcp = TcpListener::bind(addr).await;
            match (udp, tcp) {
                (Ok(udp), Ok(tcp)) => {
                    let (local, local_tcp) = (udp.local_addr().ok(), tcp.local_addr().ok());
                    let tasks = vec![
                        tokio::spawn(syslog::receive_udp(udp)),
                        tokio::spawn(syslog::accept_tcp(tcp)),
                    ];
                    Ok(part(local, local_tcp, tasks))
                }
                (udp, tcp) => Err([
                    udp.err().map(|e| format!("Syslog UDP {addr}: {e}")),
                    tcp.err().map(|e| format!("Syslog TCP {addr}: {e}")),
                ]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" ; ")),
            }
        }
    }
}

/// Ouvre les ports demandés (à appeler dans un runtime tokio). Un port indisponible est
/// signalé dans `status().error` sans empêcher les autres de fonctionner.
pub async fn listen(config: &IngestConfig) -> Listener {
    let mut listener = Listener::default();
    listener.reconfigure(config).await;
    listener
}

/// Routes HTTP d'ingestion, à fusionner dans un autre routeur (serveur Loginu). Le service
/// doit fournir `ConnectInfo<SocketAddr>` (`into_make_service_with_connect_info`).
pub fn router() -> Router {
    Router::new()
        .route("/ingest", post(ingest))
        .route("/ingest/{source}", post(ingest_named))
        .route("/api/events/raw", post(seq_raw))
        .route("/v1/traces", post(otlp::traces))
        .route("/v1/logs", post(otlp::logs))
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
    let name = query.source.or_else(|| header(&headers, "x-loginu-source"));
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
    let name = query.source.or_else(|| header(&headers, "x-loginu-source"));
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
        // log4net envoie souvent dans l'encodage du système (Windows-1252).
        let text = loginu_core::encoding::decode_text(data);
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
            ..Default::default()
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

    /// Port libre (fixe) : les redémarrages doivent rouvrir exactement le même.
    fn free_port() -> SocketAddr {
        std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
    }

    async fn post_status(addr: SocketAddr) -> String {
        let request = "POST /ingest?source=test-restart HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";
        let mut tcp = tokio::net::TcpStream::connect(addr).await.unwrap();
        tcp.write_all(request.as_bytes()).await.unwrap();
        let mut reply = String::new();
        tcp.read_to_string(&mut reply).await.unwrap();
        reply.lines().next().unwrap_or_default().to_owned()
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn reconfigures_only_what_changed_and_reopens_ports_at_once() {
        let (http, udp) = (free_port(), free_port());
        let both = IngestConfig {
            http: Some(http),
            udp: Some(udp),
            ..Default::default()
        };
        let http_only = IngestConfig {
            http: Some(http),
            ..Default::default()
        };
        let mut listener = listen(&both).await;
        assert!(listener.status().error.is_none(), "{:?}", listener.status());

        // Une connexion ouverte avant : le port HTTP, inchangé, n'est pas rouvert.
        let mut kept = tokio::net::TcpStream::connect(http).await.unwrap();
        // Désactiver puis réactiver aussitôt, plusieurs fois : jamais « déjà utilisé ».
        for _ in 0..20 {
            let status = listener.reconfigure(&http_only).await;
            assert!(status.error.is_none(), "{:?}", status.error);
            assert_eq!((status.http, status.udp), (Some(http), None));
            let status = listener.reconfigure(&both).await;
            assert!(status.error.is_none(), "{:?}", status.error);
            assert_eq!(status.udp, Some(udp));
        }
        let request = "POST /ingest?source=test-kept HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";
        kept.write_all(request.as_bytes()).await.unwrap();
        let mut reply = String::new();
        kept.read_to_string(&mut reply).await.unwrap();
        assert!(reply.starts_with("HTTP/1.1 202"), "{reply}");

        // Port changé, puis arrêt complet et nouvelle écoute sur les mêmes ports.
        let other = free_port();
        let status = listener
            .reconfigure(&IngestConfig {
                http: Some(other),
                ..Default::default()
            })
            .await
            .clone();
        assert_eq!((status.http, status.udp), (Some(other), None));
        assert!(post_status(other).await.starts_with("HTTP/1.1 202"));
        listener.shutdown().await;
        let listener = listen(&both).await;
        assert!(listener.status().error.is_none(), "{:?}", listener.status());
        assert!(post_status(http).await.starts_with("HTTP/1.1 202"));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn reports_a_busy_port_and_retries_it() {
        let busy = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        let addr = busy.local_addr().unwrap();
        let config = IngestConfig {
            udp: Some(addr),
            ..Default::default()
        };
        let mut listener = listen(&config).await;
        assert!(listener
            .status()
            .error
            .as_deref()
            .unwrap()
            .starts_with("UDP"));
        drop(busy);
        let status = listener.reconfigure(&config).await;
        assert!(status.error.is_none(), "{:?}", status.error);
        assert_eq!(status.udp, Some(addr));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn receives_syslog_over_udp_and_tcp() {
        let listener = listen(&IngestConfig {
            syslog: Some("127.0.0.1:0".parse().unwrap()),
            ..Default::default()
        })
        .await;
        let status = listener.status().clone();
        assert!(status.error.is_none(), "{:?}", status.error);

        // UDP : un datagramme, deux messages (un par ligne). Seul ce test crée un flux
        // syslog : `syslog-127.0.0.1` lui est propre (127.0.0.2 n'existe pas sous macOS).
        let udp = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        udp.send_to(
            b"<34>Oct 11 22:14:15 srv su: 'su root' failed\n<165>1 2026-10-19T09:41:02Z srv app - - - ok",
            status.syslog.unwrap(),
        )
        .await
        .unwrap();

        // TCP depuis la même adresse : comptage d'octets puis fin de ligne, en morceaux.
        let mut tcp = tokio::net::TcpStream::connect(status.syslog_tcp.unwrap())
            .await
            .unwrap();
        let counted = "<13>1 2026-10-19T09:41:03Z srv app - - - multi\nligne";
        let payload = format!(
            "{} {counted}<14>Oct 19 09:41:04 srv app: fin\n",
            counted.len()
        );
        let (first, second) = payload.split_at(20);
        tcp.write_all(first.as_bytes()).await.unwrap();
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        tcp.write_all(second.as_bytes()).await.unwrap();
        tcp.shutdown().await.unwrap();

        let mut events = 0;
        for _ in 0..50 {
            events = stream::list()
                .iter()
                .find(|s| s.name == "syslog-127.0.0.1")
                .map_or(0, |s| s.events);
            if events == 4 {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        assert_eq!(events, 4, "{:?}", stream::list());
        let info = stream::list()
            .into_iter()
            .find(|s| s.name == "syslog-127.0.0.1")
            .unwrap();
        assert_eq!(info.format, FormatKind::Syslog5424);
        listener.stop();
    }
}
