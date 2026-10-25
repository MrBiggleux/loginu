//! Flux reçus par le réseau (HTTP, UDP) : des tampons en mémoire, lus par les sources
//! comme des fichiers (chemin `stream://nom`), avec les mêmes décodeurs.
//!
//! Chaque flux est borné : au-delà de la taille maximale, sa première moitié est oubliée
//! (à une frontière d'évènement) et les sources qui le lisent repartent de zéro, comme
//! après la rotation d'un fichier.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{LazyLock, Mutex, MutexGuard};

use memchr::memmem;
use serde::Serialize;

use crate::parser::FormatKind;

/// Préfixe des chemins de flux.
pub const STREAM_SCHEME: &str = "stream://";

/// Taille maximale d'un flux par défaut (octets).
pub const DEFAULT_MAX_BYTES: usize = 32 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamInfo {
    pub name: String,
    /// Chemin à ouvrir dans une vue : `stream://nom`.
    pub path: String,
    pub format: FormatKind,
    /// `http` ou `udp`.
    pub protocol: String,
    /// Adresse du dernier émetteur.
    pub remote: String,
    /// Évènements reçus depuis le début (y compris ceux oubliés).
    pub events: u64,
    /// Octets conservés.
    pub bytes: usize,
    /// Réception du premier et du dernier envoi (ms UTC).
    pub first_seen: i64,
    pub last_seen: i64,
}

struct Stream {
    info: StreamInfo,
    data: Vec<u8>,
    /// Incrémenté quand le début du tampon est oublié.
    generation: u64,
}

static STREAMS: LazyLock<Mutex<BTreeMap<String, Stream>>> = LazyLock::new(Mutex::default);
static MAX_BYTES: AtomicUsize = AtomicUsize::new(DEFAULT_MAX_BYTES);

fn streams() -> MutexGuard<'static, BTreeMap<String, Stream>> {
    STREAMS.lock().unwrap_or_else(|p| p.into_inner())
}

/// Nom du flux désigné par un chemin `stream://nom`.
pub fn stream_name(path: &str) -> Option<&str> {
    path.strip_prefix(STREAM_SCHEME).filter(|n| !n.is_empty())
}

/// Taille maximale de chaque flux (au moins 64 Kio).
pub fn set_max_bytes(bytes: usize) {
    MAX_BYTES.store(bytes.max(64 * 1024), Ordering::Relaxed);
}

/// Nom de flux utilisable dans un chemin : lettres, chiffres, `-`, `_` et `.`.
pub fn sanitize_name(name: &str) -> String {
    let clean: String = name
        .trim()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '-' | '_' | '.') {
                c
            } else {
                '-'
            }
        })
        .take(80)
        .collect();
    let clean = clean.trim_matches('-').to_owned();
    if clean.is_empty() {
        "flux".into()
    } else {
        clean
    }
}

/// Ajoute des évènements à un flux (créé au premier envoi). `data` contient des
/// évènements complets dans le format du flux.
pub fn append(
    name: &str,
    format: FormatKind,
    protocol: &str,
    remote: &str,
    data: &[u8],
    events: u64,
) {
    if data.is_empty() {
        return;
    }
    let now = chrono::Utc::now().timestamp_millis();
    let mut streams = streams();
    let stream = streams.entry(name.to_owned()).or_insert_with(|| Stream {
        info: StreamInfo {
            name: name.to_owned(),
            path: format!("{STREAM_SCHEME}{name}"),
            format,
            protocol: protocol.to_owned(),
            remote: remote.to_owned(),
            events: 0,
            bytes: 0,
            first_seen: now,
            last_seen: now,
        },
        data: Vec::new(),
        generation: 0,
    });
    stream.data.extend_from_slice(data);
    if !data.ends_with(b"\n") {
        stream.data.push(b'\n');
    }
    stream.info.events += events;
    stream.info.last_seen = now;
    stream.info.remote = remote.to_owned();

    let max = MAX_BYTES.load(Ordering::Relaxed);
    if stream.data.len() > max {
        let cut = boundary(
            &stream.data,
            stream.info.format,
            stream.data.len() - max / 2,
        );
        stream.data.drain(..cut);
        stream.generation += 1;
    }
    stream.info.bytes = stream.data.len();
}

/// Premier début d'évènement à partir de `from` ; jamais au-delà du dernier évènement,
/// qui est toujours gardé.
fn boundary(data: &[u8], format: FormatKind, from: usize) -> usize {
    let (found, last) = match format {
        FormatKind::Log4jXml => {
            let finder = memmem::Finder::new(b"<log4j:event");
            let rest = &data[from.min(data.len())..];
            let last = memmem::rfind(data, b"<log4j:event").unwrap_or(0);
            (finder.find(rest), last)
        }
        _ => {
            let rest = &data[from.min(data.len())..];
            let body = data.strip_suffix(b"\n").unwrap_or(data);
            let last = memchr::memrchr(b'\n', body).map_or(0, |i| i + 1);
            (memchr::memchr(b'\n', rest).map(|i| i + 1), last)
        }
    };
    found.map_or(last, |i| (from + i).min(last))
}

pub fn list() -> Vec<StreamInfo> {
    streams().values().map(|s| s.info.clone()).collect()
}

/// Oublie un flux (les vues qui l'affichent gardent ce qu'elles ont lu).
pub fn remove(name: &str) -> bool {
    streams().remove(name).is_some()
}

/// Ce qu'une source lit d'un flux.
pub(crate) struct StreamRead {
    pub generation: u64,
    /// Octets à partir de la position demandée (tout le tampon si la génération a changé).
    pub data: Vec<u8>,
    pub len: usize,
}

/// Lit un flux à partir de `offset`, ou depuis le début si son début a été oublié depuis
/// la génération `generation`. `None` si le flux n'existe pas.
pub(crate) fn read(name: &str, generation: u64, offset: usize) -> Option<StreamRead> {
    let streams = streams();
    let stream = streams.get(name)?;
    let start = if stream.generation == generation {
        offset.min(stream.data.len())
    } else {
        0
    };
    Some(StreamRead {
        generation: stream.generation,
        data: stream.data[start..].to_vec(),
        len: stream.data.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appends_and_forgets_the_oldest_events() {
        let name = "test-bornes";
        append(name, FormatKind::Json, "http", "127.0.0.1", b"{\"a\":1}", 1);
        append(
            name,
            FormatKind::Json,
            "http",
            "127.0.0.1",
            b"{\"a\":2}\n",
            1,
        );
        let first = read(name, 0, 0).unwrap();
        assert_eq!(first.data, b"{\"a\":1}\n{\"a\":2}\n");
        assert_eq!(read(name, 0, 8).unwrap().data, b"{\"a\":2}\n");

        assert_eq!(boundary(b"aaa\nbbb\nccc\n", FormatKind::Json, 5), 8);
        assert_eq!(boundary(b"aaa\nbbb\nccc\n", FormatKind::Json, 9), 8);
        assert_eq!(
            boundary(b"<log4j:event a/><log4j:event b/>", FormatKind::Log4jXml, 1),
            16
        );
        let info = list().into_iter().find(|s| s.name == name).unwrap();
        assert_eq!(
            (info.events, info.path.as_str()),
            (2, "stream://test-bornes")
        );
        assert!(remove(name));
        assert!(read(name, 0, 0).is_none());
        assert_eq!(sanitize_name(" mon api/1 "), "mon-api-1");
    }
}
