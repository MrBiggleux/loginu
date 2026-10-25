//! Traces réseau des navigateurs (HAR, « HTTP Archive ») : l'export de l'onglet Réseau des
//! DevTools (Chrome, Edge, Firefox, Safari), de Fiddler, Charles ou Playwright.
//!
//! Le fichier est un seul document JSON ; chaque requête devient un évènement :
//! `timestamp` (début), `level` (ERROR si la requête a échoué ou a répondu 5xx, WARN pour
//! 4xx), `message` (`GET /api/orders 200`), `duration` (ms : barre et règle « lents » de la
//! grille, comme un span), `http.response.status_code`, la méthode, l'URL, le type de
//! ressource, les tailles, les étapes (`timing:wait`…), les en-têtes (`request:headers:Nom`,
//! reconnus par la corrélation : `X-Correlation-Id`…), le `traceId` d'un en-tête
//! `traceparent`, et les corps textuels (tronqués).

use serde_json::{json, Map, Value};

/// Au-delà, un corps de requête ou de réponse est tronqué.
const MAX_BODY: usize = 16 * 1024;

/// Le texte (début du fichier) est-il un HAR ?
pub fn detect(text: &str) -> bool {
    let start = text.trim_start_matches('\u{feff}').trim_start();
    if !start.starts_with('{') {
        return false;
    }
    let head = &start[..floor_char(start, 16 * 1024)];
    head.contains("\"log\"")
        && head.contains("\"entries\"")
        && (head.contains("\"creator\"") || head.contains("\"startedDateTime\""))
}

/// Convertit un HAR en lignes JSON (une par requête, dans l'ordre chronologique).
pub fn convert(data: &[u8]) -> Result<Vec<String>, String> {
    let data = data.strip_prefix(b"\xef\xbb\xbf").unwrap_or(data);
    let value: Value = serde_json::from_slice(data).map_err(|e| e.to_string())?;
    let log = value.get("log").ok_or("HAR : objet « log » absent")?;
    let entries = log
        .get("entries")
        .and_then(Value::as_array)
        .ok_or("HAR : liste « entries » absente")?;
    let pages: Map<String, Value> = log
        .get("pages")
        .and_then(Value::as_array)
        .map(|pages| {
            pages
                .iter()
                .filter_map(|p| {
                    let id = p.get("id")?.as_str()?;
                    Some((
                        id.to_owned(),
                        p.get("title").cloned().unwrap_or(Value::Null),
                    ))
                })
                .collect()
        })
        .unwrap_or_default();
    let mut events: Vec<(String, Map<String, Value>)> = entries
        .iter()
        .map(|entry| {
            let started = text(entry, &["startedDateTime"]);
            (started, event(entry, &pages))
        })
        .collect();
    // Les navigateurs écrivent les requêtes par début ; d'autres outils non.
    events.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(events
        .into_iter()
        .map(|(_, e)| Value::Object(e).to_string())
        .collect())
}

fn event(entry: &Value, pages: &Map<String, Value>) -> Map<String, Value> {
    let request = entry.get("request").unwrap_or(&Value::Null);
    let response = entry.get("response").unwrap_or(&Value::Null);
    let method = text(request, &["method"]);
    let url = text(request, &["url"]);
    let status = response.get("status").and_then(Value::as_i64).unwrap_or(0);
    // Chrome : `_error` (net::ERR_…) ; requête bloquée ou annulée : statut 0.
    let error = text(response, &["_error"]);
    let error = if error.is_empty() {
        text(entry, &["_error"])
    } else {
        error
    };
    let failed = status == 0 || !error.is_empty();
    let level = if failed || status >= 500 {
        "ERROR"
    } else if status >= 400 {
        "WARN"
    } else {
        "INFO"
    };
    let (host, path) = split_url(&url);

    let mut e = Map::new();
    e.insert("timestamp".into(), json!(text(entry, &["startedDateTime"])));
    e.insert("level".into(), json!(level));
    let outcome = if failed {
        if error.is_empty() {
            "(failed)".to_owned()
        } else {
            error.clone()
        }
    } else {
        status.to_string()
    };
    e.insert(
        "message".into(),
        json!(format!("{method} {path} {outcome}")),
    );
    if let Some(time) = entry.get("time").and_then(Value::as_f64) {
        e.insert("duration".into(), json!(round3(time.max(0.0))));
    }
    if status > 0 {
        e.insert("http.response.status_code".into(), json!(status));
    }
    e.insert("operation".into(), json!("http"));
    e.insert("kind".into(), json!("client"));
    put(&mut e, "method", method);
    put(&mut e, "url", url);
    put(&mut e, "host", host);
    put(&mut e, "statusText", text(response, &["statusText"]));
    put(&mut e, "error", error);
    put(&mut e, "httpVersion", text(response, &["httpVersion"]));
    put(&mut e, "mimeType", text(response, &["content", "mimeType"]));
    put(&mut e, "resourceType", text(entry, &["_resourceType"]));
    put(&mut e, "serverIPAddress", text(entry, &["serverIPAddress"]));
    put(&mut e, "redirectURL", text(response, &["redirectURL"]));
    put(&mut e, "initiator", text(entry, &["_initiator", "type"]));
    if let Some(page) = entry
        .get("pageref")
        .and_then(Value::as_str)
        .and_then(|id| pages.get(id))
        .and_then(Value::as_str)
    {
        put(&mut e, "page", page.to_owned());
    }
    for (name, value) in [
        ("size", response.get("content").and_then(|c| c.get("size"))),
        ("transferSize", response.get("_transferSize")),
        ("bodySize", response.get("bodySize")),
    ] {
        if let Some(n) = value.and_then(Value::as_i64).filter(|n| *n >= 0) {
            e.insert(name.into(), json!(n));
        }
    }
    // Chrome : réponse servie par le cache (`memory`, `disk`).
    put(&mut e, "fromCache", text(response, &["_fromCache"]));
    // Étapes de la requête (ms ; -1 : sans objet).
    if let Some(timings) = entry.get("timings").and_then(Value::as_object) {
        for (name, value) in timings {
            if let Some(ms) = value.as_f64().filter(|ms| *ms >= 0.0) {
                e.insert(format!("timing:{name}"), json!(round3(ms)));
            }
        }
    }
    let mut trace = String::new();
    for (side, value) in [("request", request), ("response", response)] {
        for header in value
            .get("headers")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let (name, value) = (text(header, &["name"]), text(header, &["value"]));
            // HTTP/2 : pseudo-en-têtes (`:path`…), déjà dans l'URL et la méthode.
            if name.is_empty() || name.starts_with(':') {
                continue;
            }
            if side == "request" && name.eq_ignore_ascii_case("traceparent") {
                trace = value.split('-').nth(1).unwrap_or_default().to_owned();
            }
            let key = format!("{side}:headers:{name}");
            // Plusieurs en-têtes de même nom (Set-Cookie) : réunis.
            let joined = match e.get(&key).and_then(Value::as_str) {
                Some(previous) => format!("{previous}\n{value}"),
                None => value,
            };
            e.insert(key, json!(joined));
        }
    }
    put(&mut e, "traceId", trace);
    put(
        &mut e,
        "request:body",
        truncate(&text(request, &["postData", "text"])),
    );
    // Corps de réponse textuel seulement (pas les images ni le base64).
    let content = response.get("content").unwrap_or(&Value::Null);
    let mime = text(content, &["mimeType"]).to_ascii_lowercase();
    if text(content, &["encoding"]).is_empty()
        && ["json", "text", "xml", "javascript", "html", "problem"]
            .iter()
            .any(|t| mime.contains(t))
    {
        put(&mut e, "response:body", truncate(&text(content, &["text"])));
    }
    e
}

/// Texte d'un champ imbriqué (`["content", "mimeType"]`), vide s'il manque.
fn text(value: &Value, path: &[&str]) -> String {
    let mut v = value;
    for key in path {
        match v.get(key) {
            Some(next) => v = next,
            None => return String::new(),
        }
    }
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        _ => String::new(),
    }
}

fn put(e: &mut Map<String, Value>, name: &str, value: String) {
    if !value.is_empty() {
        e.insert(name.into(), json!(value));
    }
}

/// Hôte et chemin (avec la requête) d'une URL ; une URL `data:` ou `blob:` est raccourcie.
fn split_url(url: &str) -> (String, String) {
    if let Some(rest) = url.split_once("://").map(|(_, rest)| rest) {
        let (host, path) = match rest.find('/') {
            Some(i) => (&rest[..i], &rest[i..]),
            None => (rest, "/"),
        };
        return (host.to_owned(), path.to_owned());
    }
    let short = if url.len() > 80 {
        format!("{}…", &url[..floor_char(url, 80)])
    } else {
        url.to_owned()
    };
    (String::new(), short)
}

fn truncate(text: &str) -> String {
    if text.len() <= MAX_BODY {
        return text.to_owned();
    }
    format!("{}…", &text[..floor_char(text, MAX_BODY)])
}

/// Plus grande frontière de caractère ≤ `index`.
fn floor_char(text: &str, index: usize) -> usize {
    let mut i = index.min(text.len());
    while !text.is_char_boundary(i) {
        i -= 1;
    }
    i
}

fn round3(ms: f64) -> f64 {
    (ms * 1000.0).round() / 1000.0
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"{"log":{"version":"1.2","creator":{"name":"WebInspector","version":"537.36"},
      "pages":[{"id":"page_1","title":"https://shop.example/cart","startedDateTime":"2026-10-21T08:00:00.000Z"}],
      "entries":[
        {"startedDateTime":"2026-10-21T08:00:01.500Z","time":812.4,"pageref":"page_1","_resourceType":"fetch",
         "request":{"method":"POST","url":"https://api.shop.example/api/orders?draft=1","httpVersion":"h2",
           "headers":[{"name":":path","value":"/api/orders"},{"name":"traceparent","value":"00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"},{"name":"X-Correlation-Id","value":"c-42"}],
           "postData":{"mimeType":"application/json","text":"{\"items\":3}"}},
         "response":{"status":503,"statusText":"Service Unavailable","httpVersion":"h2","headers":[{"name":"Set-Cookie","value":"a=1"},{"name":"Set-Cookie","value":"b=2"}],
           "content":{"size":42,"mimeType":"application/problem+json","text":"{\"title\":\"down\"}"},"_transferSize":310},
         "timings":{"blocked":1.2,"dns":-1,"connect":-1,"send":0.3,"wait":800.1,"receive":10.8}},
        {"startedDateTime":"2026-10-21T08:00:00.200Z","time":35,"request":{"method":"GET","url":"https://shop.example/logo.png","headers":[]},
         "response":{"status":200,"headers":[],"content":{"size":1024,"mimeType":"image/png","text":"iVBOR","encoding":"base64"}}},
        {"startedDateTime":"2026-10-21T08:00:02.000Z","time":3,"request":{"method":"GET","url":"https://cdn.example/x.js","headers":[]},
         "response":{"status":0,"headers":[],"content":{"size":0},"_error":"net::ERR_BLOCKED_BY_CLIENT"}}
      ]}}"#;

    #[test]
    fn detects_har_files() {
        assert!(detect(SAMPLE));
        assert!(!detect(r#"{"@t":"2026-10-21T08:00:00Z","@m":"log"}"#));
        assert!(!detect("GET /api 200"));
    }

    #[test]
    fn converts_each_request_to_an_event() {
        let lines = convert(SAMPLE.as_bytes()).unwrap();
        let events: Vec<Value> = lines
            .iter()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(events.len(), 3);
        // Ordre chronologique.
        assert_eq!(events[0]["message"], "GET /logo.png 200");
        assert_eq!(events[0]["level"], "INFO");
        assert!(events[0].get("response:body").is_none());

        let post = &events[1];
        assert_eq!(post["message"], "POST /api/orders?draft=1 503");
        assert_eq!(post["level"], "ERROR");
        assert_eq!(post["duration"], 812.4);
        assert_eq!(post["http.response.status_code"], 503);
        assert_eq!(post["host"], "api.shop.example");
        assert_eq!(post["page"], "https://shop.example/cart");
        assert_eq!(post["traceId"], "4bf92f3577b34da6a3ce929d0e0e4736");
        assert_eq!(post["request:headers:X-Correlation-Id"], "c-42");
        assert!(post.get("request:headers::path").is_none());
        assert_eq!(post["response:headers:Set-Cookie"], "a=1\nb=2");
        assert_eq!(post["request:body"], "{\"items\":3}");
        assert_eq!(post["response:body"], "{\"title\":\"down\"}");
        assert_eq!(post["timing:wait"], 800.1);
        assert!(post.get("timing:dns").is_none());
        assert_eq!(post["transferSize"], 310);

        let blocked = &events[2];
        assert_eq!(blocked["level"], "ERROR");
        assert_eq!(blocked["message"], "GET /x.js net::ERR_BLOCKED_BY_CLIENT");
    }

    #[test]
    fn rejects_invalid_documents() {
        assert!(convert(b"{\"log\":{}}").is_err());
        assert!(convert(b"pas du json").is_err());
    }
}
