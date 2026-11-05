//! Transport HTTP des logs ouverts par URL : le moteur (`loginu_core::remote`) garde le
//! document et le suit, l'application lui fournit les requêtes (client `bestiaire-net` du kit
//! du Bestiaire : proxy du système, délais bornés, reprises sur 429 / 503).

use std::io;
use std::time::Duration;

use bestiaire_net::reqwest::{header, StatusCode};
use bestiaire_net::{AppIdentity, ClientConfig, HttpClient};
use loginu_core::remote::{self, FetchRequest, FetchResponse};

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
                .spawn(|| tauri::async_runtime::block_on(fetch(&client, request)))
                .join()
                .unwrap_or_else(|_| Err(io::Error::other("requête HTTP interrompue")))
        })
    });
}

async fn fetch(client: &HttpClient, request: &FetchRequest) -> io::Result<FetchResponse> {
    let mut builder = client.get(&request.url);
    if request.from > 0 {
        builder = builder.header(header::RANGE, format!("bytes={}-", request.from));
    }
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

    /// Serveur HTTP minimal : sert `body`, avec les plages `bytes=N-`.
    fn serve(body: &'static [u8]) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut from = None;
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                        break;
                    }
                    if let Some(range) = line.to_ascii_lowercase().strip_prefix("range: bytes=") {
                        from = range.trim().trim_end_matches('-').parse::<usize>().ok();
                    }
                }
                let mut stream = stream;
                let head = match from {
                    Some(from) if from >= body.len() => {
                        "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Length: 0\r\n\r\n".to_owned()
                    }
                    Some(from) => format!(
                        "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {from}-{}/{}\r\nContent-Length: {}\r\n\r\n",
                        body.len() - 1,
                        body.len(),
                        body.len() - from
                    ),
                    None => format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", body.len()),
                };
                let part = match from {
                    Some(from) if from < body.len() => &body[from..],
                    Some(_) => &[][..],
                    None => body,
                };
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(part);
            }
        });
        format!("http://{address}/app.log")
    }

    #[test]
    fn fetches_whole_documents_and_their_end() {
        let url = serve(b"ligne 1\nligne 2\n");
        let client = client();
        let get = |from: u64, limit: u64| {
            let request = FetchRequest {
                url: url.clone(),
                from,
                limit,
            };
            tauri::async_runtime::block_on(fetch(&client, &request))
        };
        assert_eq!(
            get(0, 1024).unwrap(),
            FetchResponse::Full(b"ligne 1\nligne 2\n".to_vec())
        );
        assert_eq!(
            get(8, 1024).unwrap(),
            FetchResponse::Partial {
                start: 8,
                body: b"ligne 2\n".to_vec()
            }
        );
        assert_eq!(get(99, 1024).unwrap(), FetchResponse::RangeNotSatisfiable);
        assert!(get(0, 4).is_err());
    }

    #[test]
    fn reads_the_start_of_a_content_range() {
        assert_eq!(range_start("bytes 100-199/200"), Some(100));
        assert_eq!(range_start("bytes 0-0/*"), Some(0));
        assert_eq!(range_start("items 1-2/3"), None);
    }
}
