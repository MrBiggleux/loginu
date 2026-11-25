//! Transport HTTP des logs ouverts par URL : le moteur (`loginu_core::remote`) garde le
//! document et le suit, l'application lui fournit les requêtes (client `bestiaire-net` du kit
//! du Bestiaire : proxy du système, délais bornés, reprises sur 429 / 503).
//!
//! Authentification par hôte (`set_url_auth`) : jeton personnel (`Authorization: Bearer`,
//! Bamboo, Jenkins, GitLab…) ou identifiant et mot de passe (Basic), rangés dans le
//! trousseau du système (`bestiaire-secrets`, service `loginu`, compte `url:<hôte>`) et
//! joints à chaque requête vers cet hôte ; jamais écrits dans l'URL, les éléments récents ni
//! les espaces de travail.

use std::io;
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use bestiaire_net::reqwest::{header, StatusCode, Url};
use bestiaire_net::{AppIdentity, ClientConfig, HttpClient};
use bestiaire_secrets::{KeyringStore, SecretStore};
use loginu_core::remote::{self, FetchRequest, FetchResponse};
use loginu_core::{Error, ErrorCode};
use serde::{Deserialize, Serialize};

/// Authentification jointe aux requêtes vers un hôte.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum UrlAuth {
    /// Jeton personnel : `Authorization: Bearer <token>`.
    Bearer { token: String },
    /// Identifiant et mot de passe : `Authorization: Basic …`.
    Basic { user: String, password: String },
}

impl UrlAuth {
    fn trimmed(self) -> Option<Self> {
        match self {
            Self::Bearer { token } => {
                let token = token.trim().to_owned();
                (!token.is_empty()).then_some(Self::Bearer { token })
            }
            Self::Basic { user, password } => {
                let user = user.trim().to_owned();
                (!user.is_empty()).then_some(Self::Basic { user, password })
            }
        }
    }
}

/// Hôte (et port s'il est précisé) d'une URL, en minuscules : la clé du trousseau.
pub fn host_of(url: &str) -> Option<String> {
    let url = Url::parse(url).ok()?;
    let host = url.host_str()?.to_ascii_lowercase();
    Some(match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host,
    })
}

fn key_name(host: &str) -> String {
    format!("url:{}", host.trim().to_ascii_lowercase())
}

/// Trousseau du système (même service que les clés IA), avec son cache : le trousseau n'est
/// pas interrogé à chaque relecture d'une URL.
static SECRETS: LazyLock<Arc<dyn SecretStore>> =
    LazyLock::new(|| Arc::new(KeyringStore::new(crate::assist::KEYRING_SERVICE)));

fn keystore_error(e: bestiaire_secrets::SecretError) -> Error {
    Error::new(ErrorCode::UrlKeystore).detail(e)
}

/// Authentification enregistrée pour un hôte (`None` : aucune), dans `secrets`.
fn auth_in(secrets: &dyn SecretStore, host: &str) -> Result<Option<UrlAuth>, Error> {
    let json = secrets.get(&key_name(host)).map_err(keystore_error)?;
    Ok(json
        .filter(|j| !j.is_empty())
        .and_then(|json| serde_json::from_str(&json).ok()))
}

fn auth_for(host: &str) -> Result<Option<UrlAuth>, Error> {
    auth_in(SECRETS.as_ref(), host)
}

/// Enregistre (ou, avec `None`, supprime) l'authentification d'un hôte dans `secrets`.
fn store_auth(secrets: &dyn SecretStore, host: &str, auth: Option<&UrlAuth>) -> Result<(), Error> {
    let name = key_name(host);
    match auth {
        Some(auth) => {
            let json = serde_json::to_string(auth)
                .map_err(|e| Error::new(ErrorCode::Internal).detail(e))?;
            secrets.set(&name, &json).map_err(keystore_error)
        }
        None => secrets.delete(&name).map_err(keystore_error),
    }
}

/// Enregistre l'authentification d'un hôte dans le trousseau (`None` ou vide : la supprime).
#[tauri::command]
pub async fn set_url_auth(host: String, auth: Option<UrlAuth>) -> Result<(), Error> {
    let host = host.trim().to_ascii_lowercase();
    if host.is_empty() {
        return Err(ErrorCode::InvalidArguments.into());
    }
    let auth = auth.and_then(UrlAuth::trimmed);
    tauri::async_runtime::spawn_blocking(move || store_auth(SECRETS.as_ref(), &host, auth.as_ref()))
        .await
        .map_err(|e| Error::new(ErrorCode::Internal).detail(e))?
}

/// Pour chaque hôte, le type d'authentification enregistrée (`bearer`, `basic`) ou `null`.
#[tauri::command]
pub async fn url_auth_kinds(hosts: Vec<String>) -> Result<Vec<Option<String>>, Error> {
    tauri::async_runtime::spawn_blocking(move || {
        hosts
            .iter()
            .map(|host| {
                Ok(
                    auth_for(&host.trim().to_ascii_lowercase())?.map(|auth| match auth {
                        UrlAuth::Bearer { .. } => "bearer".to_owned(),
                        UrlAuth::Basic { .. } => "basic".to_owned(),
                    }),
                )
            })
            .collect()
    })
    .await
    .map_err(|e| Error::new(ErrorCode::Internal).detail(e))?
}

/// Client HTTP des URL. Le réseau local est permis : l'adresse est tapée par l'utilisateur
/// (serveur de logs interne, `localhost`), jamais venue d'un document. Délai total large : un
/// gros document peut mettre du temps à arriver.
fn client() -> HttpClient {
    ClientConfig::new(AppIdentity::new("Loginu", env!("CARGO_PKG_VERSION")))
        .allow_local_network()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(600))
        .build()
        .expect("client HTTP des URL")
}

/// Installe le transport (au démarrage).
pub fn install() {
    let client = client();
    remote::set_fetcher(move |request| {
        // Appelé depuis n'importe quel fil, y compris un fil du runtime asynchrone (commandes
        // `async`) où l'on ne peut pas attendre : la requête est attendue sur un fil à part.
        std::thread::scope(|scope| {
            scope
                .spawn(|| {
                    let auth = host_of(&request.url)
                        .map(|host| auth_for(&host))
                        .transpose()
                        .map_err(|e| io::Error::other(e.to_string()))?
                        .flatten();
                    tauri::async_runtime::block_on(fetch(&client, request, auth.as_ref()))
                })
                .join()
                .unwrap_or_else(|_| Err(io::Error::other("requête HTTP interrompue")))
        })
    });
}

async fn fetch(
    client: &HttpClient,
    request: &FetchRequest,
    auth: Option<&UrlAuth>,
) -> io::Result<FetchResponse> {
    let mut builder = client.get(&request.url);
    if request.from > 0 {
        builder = builder.header(header::RANGE, format!("bytes={}-", request.from));
    }
    builder = match auth {
        Some(UrlAuth::Bearer { token }) => builder.bearer_auth(token),
        Some(UrlAuth::Basic { user, password }) => builder.basic_auth(user, Some(password)),
        None => builder,
    };
    // Statut lu ici : 416 et 206 sont attendus.
    let mut response = client.send_unchecked(builder).await.map_err(client_error)?;
    let status = response.status();
    if status == StatusCode::RANGE_NOT_SATISFIABLE {
        return Ok(FetchResponse::RangeNotSatisfiable);
    }
    if !status.is_success() {
        let kind = match status {
            StatusCode::NOT_FOUND | StatusCode::GONE => io::ErrorKind::NotFound,
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => io::ErrorKind::PermissionDenied,
            _ => io::ErrorKind::Other,
        };
        return Err(io::Error::new(kind, format!("HTTP {status}")));
    }
    if let Some(login) = login_page(&request.url, &response) {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            format!("redirigé vers une page de connexion ({login})"),
        ));
    }
    let start = (status == StatusCode::PARTIAL_CONTENT).then(|| {
        response
            .headers()
            .get(header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .and_then(range_start)
    });
    if response
        .content_length()
        .is_some_and(|len| len > request.limit)
    {
        return Err(too_large(request.limit));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(net_error)? {
        if (body.len() + chunk.len()) as u64 > request.limit {
            return Err(too_large(request.limit));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(match start {
        // 206 sans plage lisible : on ne sait pas où le placer, le moteur relit tout.
        Some(None) => FetchResponse::RangeNotSatisfiable,
        Some(Some(start)) => FetchResponse::Partial { start, body },
        None => FetchResponse::Full(body),
    })
}

/// Sans authentification valide, beaucoup d'applications (Bamboo, Jenkins…) ne répondent
/// pas 401 : elles redirigent vers leur page de connexion, qui répond 200 en HTML. Un log
/// n'est jamais une page HTML obtenue après redirection : l'adresse de cette page.
fn login_page(requested: &str, response: &bestiaire_net::reqwest::Response) -> Option<String> {
    let html = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|t| t.trim_start().to_ascii_lowercase().starts_with("text/html"));
    let moved = Url::parse(requested)
        .ok()
        .is_some_and(|u| u.path() != response.url().path());
    (html && moved).then(|| response.url().to_string())
}

/// Premier octet d'un en-tête `Content-Range: bytes 100-199/200`.
fn range_start(value: &str) -> Option<u64> {
    let range = value.trim().strip_prefix("bytes")?.trim_start();
    range.split('-').next()?.trim().parse().ok()
}

fn too_large(limit: u64) -> io::Error {
    io::Error::other(format!(
        "document trop volumineux (plus de {} Mio)",
        limit / (1024 * 1024)
    ))
}

/// Erreur du client (adresse refusée, délai, serveur injoignable) : code et détail gardés.
fn client_error(e: bestiaire_net::Error) -> io::Error {
    let kind = match e.code {
        bestiaire_net::ErrorCode::Timeout => io::ErrorKind::TimedOut,
        _ => io::ErrorKind::Other,
    };
    io::Error::new(kind, e.to_string())
}

/// Erreur pendant la lecture du corps.
fn net_error(e: bestiaire_net::reqwest::Error) -> io::Error {
    let kind = if e.is_timeout() {
        io::ErrorKind::TimedOut
    } else {
        io::ErrorKind::Other
    };
    // Message complet (cause comprise : DNS, certificat, connexion refusée…).
    let mut message = e.to_string();
    let mut source = std::error::Error::source(&e);
    while let Some(cause) = source {
        message.push_str(" : ");
        message.push_str(&cause.to_string());
        source = cause.source();
    }
    io::Error::new(kind, message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    /// Serveur HTTP minimal : sert `body` sous `/app.log` avec les plages `bytes=N-`, mais
    /// seulement avec le jeton `secret` (sinon, redirection vers `/login`, une page HTML),
    /// et `/private.log` répond 401 sans identifiant `admin`.
    fn serve(body: &'static [u8]) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut from = None;
                let mut path = String::new();
                let mut authorization = String::new();
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                        break;
                    }
                    if line.starts_with("GET ") {
                        path = line.split(' ').nth(1).unwrap_or_default().to_owned();
                    }
                    let lower = line.to_ascii_lowercase();
                    if let Some(range) = lower.strip_prefix("range: bytes=") {
                        from = range.trim().trim_end_matches('-').parse::<usize>().ok();
                    }
                    if let Some(value) = lower.strip_prefix("authorization: ") {
                        authorization = value.trim().to_owned();
                    }
                }
                let mut stream = stream;
                let (head, part): (String, &[u8]) = match path.as_str() {
                    "/login" => (
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 6\r\n\r\n"
                            .to_owned(),
                        b"<html>",
                    ),
                    // `admin:secret` en Basic.
                    "/private.log" if authorization != "basic ywrtaw46c2vjcmv0" => (
                        "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n".to_owned(),
                        b"",
                    ),
                    "/app.log" if authorization != "bearer secret" => (
                        "HTTP/1.1 302 Found\r\nLocation: /login\r\nContent-Length: 0\r\n\r\n"
                            .to_owned(),
                        b"",
                    ),
                    _ => match from {
                        Some(from) if from >= body.len() => (
                            "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Length: 0\r\n\r\n"
                                .to_owned(),
                            b"",
                        ),
                        Some(from) => (
                            format!(
                                "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {from}-{}/{}\r\nContent-Length: {}\r\n\r\n",
                                body.len() - 1,
                                body.len(),
                                body.len() - from
                            ),
                            &body[from..],
                        ),
                        None => (
                            format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", body.len()),
                            body,
                        ),
                    },
                };
                // Une requête par connexion : sans `Connection: close`, le client garderait la
                // connexion pour la requête suivante, et la trouverait parfois déjà fermée.
                let head = head.replacen("\r\n", "\r\nConnection: close\r\n", 1);
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(part);
            }
        });
        format!("http://{address}")
    }

    #[test]
    fn fetches_whole_documents_and_their_end() {
        let base = serve(b"ligne 1\nligne 2\n");
        let client = client();
        let token = UrlAuth::Bearer {
            token: "secret".into(),
        };
        let get = |path: &str, from: u64, limit: u64, auth: Option<&UrlAuth>| {
            let request = FetchRequest {
                url: format!("{base}{path}"),
                from,
                limit,
            };
            tauri::async_runtime::block_on(fetch(&client, &request, auth))
        };
        assert_eq!(
            get("/app.log", 0, 1024, Some(&token)).unwrap(),
            FetchResponse::Full(b"ligne 1\nligne 2\n".to_vec())
        );
        assert_eq!(
            get("/app.log", 8, 1024, Some(&token)).unwrap(),
            FetchResponse::Partial {
                start: 8,
                body: b"ligne 2\n".to_vec()
            }
        );
        assert_eq!(
            get("/app.log", 99, 1024, Some(&token)).unwrap(),
            FetchResponse::RangeNotSatisfiable
        );
        assert!(get("/app.log", 0, 4, Some(&token)).is_err());

        // Sans jeton : la page de connexion n'est pas prise pour un log.
        let error = get("/app.log", 0, 1024, None).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::PermissionDenied);
        assert!(error.to_string().contains("/login"), "{error}");

        // Basic : refusé sans identifiants, accepté avec.
        let error = get("/private.log", 0, 1024, None).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::PermissionDenied);
        let basic = UrlAuth::Basic {
            user: "admin".into(),
            password: "secret".into(),
        };
        assert_eq!(
            get("/private.log", 0, 1024, Some(&basic)).unwrap(),
            FetchResponse::Full(b"ligne 1\nligne 2\n".to_vec())
        );
    }

    #[test]
    fn reads_the_start_of_a_content_range() {
        assert_eq!(range_start("bytes 100-199/200"), Some(100));
        assert_eq!(range_start("bytes 0-0/*"), Some(0));
        assert_eq!(range_start("items 1-2/3"), None);
    }

    #[test]
    fn stores_auth_per_host_in_the_keyring() {
        let secrets = bestiaire_secrets::MemoryStore::default();
        let auth = UrlAuth::Bearer {
            token: "jeton".into(),
        };
        store_auth(&secrets, "bamboo.exemple.fr", Some(&auth)).unwrap();
        assert_eq!(secrets.keys(), ["url:bamboo.exemple.fr"]);
        assert_eq!(auth_in(&secrets, "bamboo.exemple.fr").unwrap(), Some(auth));
        assert_eq!(auth_in(&secrets, "autre").unwrap(), None);
        store_auth(&secrets, "bamboo.exemple.fr", None).unwrap();
        assert!(secrets.keys().is_empty());
        // Trousseau indisponible : erreur dédiée.
        let e = auth_in(&bestiaire_secrets::UnavailableStore, "x").unwrap_err();
        assert_eq!(e.code, ErrorCode::UrlKeystore);
    }

    #[test]
    fn keys_hosts_by_name_and_port() {
        assert_eq!(
            host_of("https://Bamboo.Exemple.fr/download/x.log").as_deref(),
            Some("bamboo.exemple.fr")
        );
        assert_eq!(
            host_of("http://hote:8085/x.log").as_deref(),
            Some("hote:8085")
        );
        assert_eq!(host_of("https://user:pw@hote/x").as_deref(), Some("hote"));
        assert_eq!(host_of("pas une url"), None);
        assert_eq!(UrlAuth::Bearer { token: "  ".into() }.trimmed(), None);
        assert_eq!(
            UrlAuth::Basic {
                user: " moi ".into(),
                password: "p".into()
            }
            .trimmed(),
            Some(UrlAuth::Basic {
                user: "moi".into(),
                password: "p".into()
            })
        );
        assert_eq!(
            serde_json::to_string(&UrlAuth::Bearer { token: "t".into() }).unwrap(),
            r#"{"kind":"bearer","token":"t"}"#
        );
    }
}
