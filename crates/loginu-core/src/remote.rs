//! Logs récupérés par URL (`http://…`, `https://…`) : le document est téléchargé dans un
//! tampon en mémoire, lu par les sources comme un fichier (mêmes décodeurs, détection du
//! format), puis suivi en arrière-plan tant qu'une vue le lit.
//!
//! Le moteur ne contient pas de client HTTP : l'application fournit le transport
//! ([`set_fetcher`]). Sans transport (serveur Loginu), ouvrir une URL est refusé, ce qui
//! évite qu'un navigateur fasse joindre au serveur des adresses de son réseau.
//!
//! Suivi : toutes les [`REFRESH_INTERVAL`], seule la fin est redemandée (`Range`), en
//! recouvrant les derniers octets déjà reçus. S'ils ne correspondent plus (fichier remplacé
//! ou tronqué), ou si le serveur ignore `Range`, le document entier est relu : s'il
//! prolonge ce qui a été reçu, seule la suite est ajoutée ; sinon les vues repartent de zéro,
//! comme après la rotation d'un fichier.

use std::collections::HashMap;
use std::io;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, RwLock};
use std::time::{Duration, Instant};

use crate::error::{Error, ErrorCode};
use crate::stream::StreamRead;

/// Intervalle entre deux relectures d'une URL suivie.
pub const REFRESH_INTERVAL: Duration = Duration::from_secs(5);

/// Une URL que plus aucune source ne lit depuis ce délai est oubliée (vue fermée ou en
/// pause) ; elle sera retéléchargée si une vue la redemande.
const IDLE_TIMEOUT: Duration = Duration::from_secs(60);

/// Octets déjà reçus redemandés avec la suite, pour vérifier que le document n'a pas été
/// remplacé.
const OVERLAP: usize = 1024;

/// Taille maximale d'un document (octets).
pub const MAX_BYTES: u64 = 512 * 1024 * 1024;

/// Demande faite au transport.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FetchRequest {
    pub url: String,
    /// Premier octet demandé (`Range: bytes=from-`) ; 0 : tout le document.
    pub from: u64,
    /// Taille maximale de la réponse : au-delà, le transport renvoie une erreur.
    pub limit: u64,
}

/// Réponse du transport.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FetchResponse {
    /// Document entier (200).
    Full(Vec<u8>),
    /// Partie du document à partir de l'octet `start` (206).
    Partial { start: u64, body: Vec<u8> },
    /// Plage hors du document (416) : il a raccourci.
    RangeNotSatisfiable,
}

type Fetcher = dyn Fn(&FetchRequest) -> io::Result<FetchResponse> + Send + Sync;

static FETCHER: RwLock<Option<Arc<Fetcher>>> = RwLock::new(None);

/// Installe le transport HTTP (application de bureau).
pub fn set_fetcher(
    fetcher: impl Fn(&FetchRequest) -> io::Result<FetchResponse> + Send + Sync + 'static,
) {
    *FETCHER.write().unwrap_or_else(|p| p.into_inner()) = Some(Arc::new(fetcher));
}

/// Un transport est-il installé ? (sinon les URL ne s'ouvrent pas)
pub fn supported() -> bool {
    FETCHER.read().unwrap_or_else(|p| p.into_inner()).is_some()
}

fn fetch(request: &FetchRequest) -> io::Result<FetchResponse> {
    let fetcher = FETCHER
        .read()
        .unwrap_or_else(|p| p.into_inner())
        .clone()
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::Unsupported,
                "URL non prise en charge ici (application de bureau seulement)",
            )
        })?;
    fetcher(request)
}

/// Le chemin désigne-t-il une URL (`http://` ou `https://`) ?
pub fn is_url(path: &str) -> bool {
    let lower = |n: usize| path.get(..n).map(str::to_ascii_lowercase);
    lower(7).as_deref() == Some("http://") || lower(8).as_deref() == Some("https://")
}

/// Nom affiché d'une URL : son dernier segment (sans requête ni fragment), ou son hôte.
pub fn display_name(url: &str) -> String {
    let rest = url.split_once("://").map_or(url, |(_, rest)| rest);
    let rest = rest.split(['?', '#']).next().unwrap_or(rest);
    let segments: Vec<&str> = rest.split('/').filter(|s| !s.is_empty()).collect();
    match segments.as_slice() {
        [] => rest.to_owned(),
        [host] => (*host).to_owned(),
        [.., last] => (*last).to_owned(),
    }
}

struct Remote {
    data: Vec<u8>,
    /// Change quand le document est remplacé (les sources relisent tout).
    generation: u64,
    last_read: Instant,
    /// Fil de suivi de cette entrée (un fil d'une entrée oubliée puis recréée s'arrête).
    follower: u64,
}

static REMOTES: LazyLock<Mutex<HashMap<String, Remote>>> = LazyLock::new(Mutex::default);
/// Derniers échecs de téléchargement : une vue qui relit une URL injoignable ne relance
/// pas une requête (bloquante) à chaque tour de la surveillance.
static FAILURES: LazyLock<Mutex<HashMap<String, Failure>>> = LazyLock::new(Mutex::default);

/// Échec récent : quand, et l'erreur renvoyée.
type Failure = (Instant, io::ErrorKind, String);
/// Générations uniques pour toutes les URL : une URL oubliée puis retéléchargée n'est
/// jamais confondue avec sa version précédente.
static GENERATION: AtomicU64 = AtomicU64::new(1);

fn remotes() -> MutexGuard<'static, HashMap<String, Remote>> {
    REMOTES.lock().unwrap_or_else(|p| p.into_inner())
}

fn next_generation() -> u64 {
    GENERATION.fetch_add(1, Ordering::Relaxed)
}

fn download(url: &str) -> io::Result<Vec<u8>> {
    let request = FetchRequest {
        url: url.to_owned(),
        from: 0,
        limit: MAX_BYTES,
    };
    match fetch(&request)? {
        FetchResponse::Full(body) => Ok(body),
        // Réponse partielle à une demande complète : seulement si elle part du début.
        FetchResponse::Partial { start: 0, body } => Ok(body),
        _ => Err(io::Error::other("réponse partielle inattendue")),
    }
}

/// Lit une URL à partir de `offset` (tout le document si sa génération a changé). Au
/// premier appel, le document est téléchargé (bloquant) puis suivi en arrière-plan.
pub(crate) fn read(url: &str, generation: u64, offset: usize) -> io::Result<StreamRead> {
    {
        let mut remotes = remotes();
        if let Some(remote) = remotes.get_mut(url) {
            remote.last_read = Instant::now();
            return Ok(slice(remote, generation, offset));
        }
    }
    let data = {
        let mut failures = FAILURES.lock().unwrap_or_else(|p| p.into_inner());
        failures.retain(|_, (at, ..)| at.elapsed() < REFRESH_INTERVAL);
        if let Some((_, kind, message)) = failures.get(url) {
            return Err(io::Error::new(*kind, message.clone()));
        }
        drop(failures);
        download(url).inspect_err(|e| {
            FAILURES
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .insert(url.to_owned(), (Instant::now(), e.kind(), e.to_string()));
        })?
    };
    let mut remotes = remotes();
    // Deux lectures simultanées (détection, ouverture) : la première arrivée est gardée.
    let fresh = !remotes.contains_key(url);
    let remote = remotes.entry(url.to_owned()).or_insert_with(|| Remote {
        data,
        generation: next_generation(),
        last_read: Instant::now(),
        follower: next_generation(),
    });
    let read = slice(remote, generation, offset);
    let follower = remote.follower;
    drop(remotes);
    if fresh {
        let url = url.to_owned();
        let _ = std::thread::Builder::new()
            .name("loginu-url".into())
            .spawn(move || follow(&url, follower));
    }
    Ok(read)
}

/// Octets déjà téléchargés d'une URL (0 si elle ne l'est pas encore).
pub(crate) fn buffered_len(url: &str) -> u64 {
    remotes().get(url).map_or(0, |r| r.data.len() as u64)
}

fn slice(remote: &Remote, generation: u64, offset: usize) -> StreamRead {
    let start = if remote.generation == generation {
        offset.min(remote.data.len())
    } else {
        0
    };
    StreamRead {
        generation: remote.generation,
        data: remote.data[start..].to_vec(),
        len: remote.data.len(),
    }
}

/// Oublie une URL : elle sera retéléchargée à la prochaine lecture (vue relue).
pub fn forget(url: &str) {
    remotes().remove(url);
}

/// Erreur structurée d'une URL illisible.
pub(crate) fn url_error(url: &str, e: &io::Error) -> Error {
    match e.kind() {
        io::ErrorKind::Unsupported => Error::new(ErrorCode::UrlUnsupported).subject(url),
        io::ErrorKind::PermissionDenied => Error::new(ErrorCode::UrlUnauthorized)
            .subject(url)
            .detail(e),
        _ => Error::new(ErrorCode::UrlFailed).subject(url).detail(e),
    }
}

/// Boucle de suivi d'une URL, jusqu'à ce que plus aucune source ne la lise.
fn follow(url: &str, follower: u64) {
    loop {
        std::thread::sleep(REFRESH_INTERVAL);
        let mut remotes = remotes();
        match remotes.get(url) {
            Some(r) if r.follower != follower => return,
            Some(r) if r.last_read.elapsed() <= IDLE_TIMEOUT => {}
            Some(_) => {
                remotes.remove(url);
                return;
            }
            None => return,
        }
        drop(remotes);
        // Erreur passagère (réseau, serveur redémarré) : on réessaie au tour suivant, les
        // vues gardent ce qu'elles ont lu.
        let _ = refresh(url);
    }
}

/// Relit la fin d'une URL (ou tout le document) et met le tampon à jour.
fn refresh(url: &str) -> io::Result<()> {
    let (len, tail) = {
        let remotes = remotes();
        let Some(remote) = remotes.get(url) else {
            return Ok(());
        };
        let len = remote.data.len();
        (len, remote.data[len - len.min(OVERLAP)..].to_vec())
    };
    if len == 0 {
        let body = download(url)?;
        apply_full(url, body);
        return Ok(());
    }
    let from = (len - tail.len()) as u64;
    let request = FetchRequest {
        url: url.to_owned(),
        from,
        limit: MAX_BYTES.saturating_sub(from),
    };
    match fetch(&request)? {
        FetchResponse::Full(body) => apply_full(url, body),
        FetchResponse::Partial { start, body } if start == from && body.starts_with(&tail) => {
            append(url, len, &body[tail.len()..]);
        }
        // Document remplacé ou raccourci : relu en entier.
        FetchResponse::Partial { .. } | FetchResponse::RangeNotSatisfiable => {
            let body = download(url)?;
            apply_full(url, body);
        }
    }
    Ok(())
}

/// Ajoute la suite du document, si le tampon n'a pas changé entre-temps.
fn append(url: &str, expected_len: usize, more: &[u8]) {
    if more.is_empty() {
        return;
    }
    if let Some(remote) = remotes().get_mut(url) {
        if remote.data.len() == expected_len {
            remote.data.extend_from_slice(more);
        }
    }
}

/// Document relu en entier : seule la suite est ajoutée s'il prolonge ce qui a été reçu,
/// sinon il remplace le tampon (nouvelle génération).
fn apply_full(url: &str, body: Vec<u8>) {
    let mut remotes = remotes();
    let Some(remote) = remotes.get_mut(url) else {
        return;
    };
    if body.starts_with(&remote.data) {
        let len = remote.data.len();
        remote.data.extend_from_slice(&body[len..]);
    } else {
        remote.data = body;
        remote.generation = next_generation();
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[test]
    fn recognizes_urls_and_names_them() {
        assert!(is_url("https://example.com/app.log"));
        assert!(is_url("HTTP://example.com"));
        assert!(!is_url("stream://api"));
        assert!(!is_url("/var/log/https://x"));
        assert!(!is_url("C:\\logs\\app.log"));
        assert_eq!(
            display_name("https://example.com/logs/app.log?x=1#top"),
            "app.log"
        );
        assert_eq!(display_name("https://example.com/"), "example.com");
        assert_eq!(display_name("http://host:8080"), "host:8080");
    }

    /// Serveur simulé : le document de chaque URL de test, avec ou sans prise en charge de
    /// `Range`.
    /// Contenu, et prise en charge de `Range`.
    type Document = (Vec<u8>, bool);
    static DOCUMENTS: LazyLock<Mutex<HashMap<String, Document>>> = LazyLock::new(Mutex::default);

    pub(crate) fn serve(url: &str, body: &[u8], ranges: bool) {
        DOCUMENTS
            .lock()
            .unwrap()
            .insert(url.to_owned(), (body.to_vec(), ranges));
    }

    /// Relit l'URL sans attendre le fil de suivi.
    pub(crate) fn refresh_now(url: &str) {
        refresh(url).unwrap();
    }

    pub(crate) fn install_test_fetcher() {
        set_fetcher(|request| {
            let documents = DOCUMENTS.lock().unwrap();
            let Some((body, ranges)) = documents.get(&request.url) else {
                return Err(io::Error::new(io::ErrorKind::NotFound, "404"));
            };
            if request.from == 0 || !ranges {
                return Ok(FetchResponse::Full(body.clone()));
            }
            if request.from as usize >= body.len() {
                return Ok(FetchResponse::RangeNotSatisfiable);
            }
            Ok(FetchResponse::Partial {
                start: request.from,
                body: body[request.from as usize..].to_vec(),
            })
        });
    }

    #[test]
    fn follows_appends_and_replacements() {
        install_test_fetcher();
        for ranges in [true, false] {
            let url = format!("https://test.invalid/suivi-{ranges}.log");
            serve(&url, b"a\nb\n", ranges);
            let first = read(&url, 0, 0).unwrap();
            assert_eq!(first.data, b"a\nb\n");
            let generation = first.generation;

            // Ajout à la fin : seule la suite est lue.
            serve(&url, b"a\nb\nc\n", ranges);
            refresh(&url).unwrap();
            let next = read(&url, generation, 4).unwrap();
            assert_eq!(
                (next.generation, next.data.as_slice()),
                (generation, &b"c\n"[..])
            );

            // Rien de nouveau.
            refresh(&url).unwrap();
            assert!(read(&url, generation, 6).unwrap().data.is_empty());

            // Document remplacé (plus court, puis de même taille) : nouvelle génération.
            serve(&url, b"x\n", ranges);
            refresh(&url).unwrap();
            let replaced = read(&url, generation, 6).unwrap();
            assert_ne!(replaced.generation, generation);
            assert_eq!(replaced.data, b"x\n");
            serve(&url, b"y\n", ranges);
            refresh(&url).unwrap();
            let again = read(&url, replaced.generation, 2).unwrap();
            assert_ne!(again.generation, replaced.generation);
            assert_eq!(again.data, b"y\n");
            remotes().remove(&url);
        }
        let Err(error) = read("https://test.invalid/absent.log", 0, 0) else {
            panic!("URL absente lue");
        };
        assert_eq!(error.kind(), io::ErrorKind::NotFound);
    }
}
