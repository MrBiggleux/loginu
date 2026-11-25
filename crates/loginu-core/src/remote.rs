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
//! comme après la rotation d'un fichier. Un document relu en entier l'est moins souvent
//! (selon sa taille, et de plus en plus rarement tant qu'il ne change pas), comme après un
//! échec : voir [`next_interval`].

use std::collections::HashMap;
use std::io;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, RwLock};
use std::time::{Duration, Instant};

use crate::error::{Error, ErrorCode};
use crate::stream::StreamRead;

/// Intervalle entre deux relectures d'une URL suivie (le plus court).
pub const REFRESH_INTERVAL: Duration = Duration::from_secs(5);

/// Débit moyen consacré au suivi d'une URL (octets par seconde) : un serveur qui ignore
/// `Range` renvoie tout le document à chaque relecture.
const DOWNLOAD_RATE: u64 = 2 * 1024 * 1024;

/// Relecture bon marché (la fin demandée, ou un petit document) : refaite au plus court.
const CHEAP_REFRESH: usize = 64 * 1024;

/// Intervalle atteint, en doublant, par un document coûteux à relire qui ne change pas, ou
/// par une URL en échec.
const IDLE_REFRESH_INTERVAL: Duration = Duration::from_secs(60);

/// Intervalle le plus long (gros document relu en entier).
const MAX_REFRESH_INTERVAL: Duration = Duration::from_secs(5 * 60);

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
    /// Document reçu. Partagé : une lecture ou une comparaison le copie hors du verrou.
    data: Arc<Vec<u8>>,
    /// Change quand le document est remplacé (les sources relisent tout).
    generation: u64,
    last_read: Instant,
    /// Fil de suivi de cette entrée (un fil d'une entrée oubliée puis recréée s'arrête).
    follower: u64,
    /// Délai avant la prochaine relecture (voir [`next_interval`]), et son échéance.
    interval: Duration,
    next_refresh: Instant,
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

fn too_large() -> io::Error {
    io::Error::other(format!(
        "document trop volumineux (plus de {} Mio)",
        MAX_BYTES / (1024 * 1024)
    ))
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
    let known = remotes().get_mut(url).map(|remote| {
        remote.last_read = Instant::now();
        (Arc::clone(&remote.data), remote.generation)
    });
    if let Some((data, current)) = known {
        return Ok(slice(&data, current, generation, offset));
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
    let now = Instant::now();
    let remote = remotes.entry(url.to_owned()).or_insert_with(|| Remote {
        data: Arc::new(data),
        generation: next_generation(),
        last_read: now,
        follower: next_generation(),
        interval: REFRESH_INTERVAL,
        next_refresh: now + REFRESH_INTERVAL,
    });
    let (data, current, follower) = (Arc::clone(&remote.data), remote.generation, remote.follower);
    drop(remotes);
    if fresh {
        let url = url.to_owned();
        let _ = std::thread::Builder::new()
            .name("loginu-url".into())
            .spawn(move || follow(&url, follower));
    }
    Ok(slice(&data, current, generation, offset))
}

/// Octets déjà téléchargés d'une URL (0 si elle ne l'est pas encore).
pub(crate) fn buffered_len(url: &str) -> u64 {
    remotes().get(url).map_or(0, |r| r.data.len() as u64)
}

/// Ce qu'une source n'a pas encore lu (copié hors du verrou).
fn slice(data: &[u8], current: u64, generation: u64, offset: usize) -> StreamRead {
    let start = if current == generation {
        offset.min(data.len())
    } else {
        0
    };
    StreamRead {
        generation: current,
        data: data[start..].to_vec(),
        len: data.len(),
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

/// Que faire à ce tour du suivi.
#[derive(Debug, PartialEq, Eq)]
enum Turn {
    /// Plus aucune source ne lit l'URL (ou elle a été oubliée) : le suivi s'arrête.
    Stop,
    /// Relecture pas encore due.
    Wait,
    Refresh,
}

fn turn(url: &str, follower: u64, now: Instant) -> Turn {
    let mut remotes = remotes();
    match remotes.get(url) {
        Some(r) if r.follower != follower => Turn::Stop,
        Some(r) if r.last_read.elapsed() > IDLE_TIMEOUT => {
            remotes.remove(url);
            Turn::Stop
        }
        Some(r) if now < r.next_refresh => Turn::Wait,
        Some(_) => Turn::Refresh,
        None => Turn::Stop,
    }
}

/// Boucle de suivi d'une URL, jusqu'à ce que plus aucune source ne la lise.
fn follow(url: &str, follower: u64) {
    loop {
        std::thread::sleep(REFRESH_INTERVAL);
        match turn(url, follower, Instant::now()) {
            Turn::Stop => return,
            Turn::Wait => continue,
            Turn::Refresh => {}
        }
        // Erreur passagère (réseau, serveur redémarré) : on réessaie plus tard, les vues
        // gardent ce qu'elles ont lu.
        let refreshed = refresh(url);
        schedule(url, follower, &refreshed, Instant::now());
    }
}

/// Fixe l'échéance de la prochaine relecture d'après celle qui vient d'avoir lieu.
fn schedule(url: &str, follower: u64, refreshed: &io::Result<Refreshed>, now: Instant) {
    if let Some(remote) = remotes().get_mut(url).filter(|r| r.follower == follower) {
        remote.interval = next_interval(remote.interval, refreshed);
        remote.next_refresh = now + remote.interval;
    }
}

/// Bilan d'une relecture.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Refreshed {
    /// Octets reçus : la fin du document si le serveur respecte `Range`, tout le document
    /// sinon (ou s'il a été remplacé).
    received: usize,
    /// Le document a grandi ou a été remplacé.
    changed: bool,
}

/// Délai avant la relecture suivante.
///
/// - Relecture bon marché (au plus [`CHEAP_REFRESH`] reçus : `Range` respecté, ou petit
///   document) : [`REFRESH_INTERVAL`].
/// - Sinon (serveur qui ignore `Range`, gros ajout) : au moins le temps de recevoir autant au
///   débit [`DOWNLOAD_RATE`] (un document de 100 Mio relu en entier : toutes les 50 s), et,
///   tant qu'il ne change pas, deux fois plus longtemps à chaque tour, jusqu'à
///   [`IDLE_REFRESH_INTERVAL`].
/// - Échec : deux fois plus longtemps à chaque tour, jusqu'à [`IDLE_REFRESH_INTERVAL`].
///
/// Jamais plus de [`MAX_REFRESH_INTERVAL`].
fn next_interval(previous: Duration, refreshed: &io::Result<Refreshed>) -> Duration {
    let backoff = previous.saturating_mul(2).min(IDLE_REFRESH_INTERVAL);
    let interval = match refreshed {
        Err(_) => backoff,
        Ok(r) if r.received <= CHEAP_REFRESH => REFRESH_INTERVAL,
        Ok(r) => {
            let transfer = Duration::from_secs(r.received as u64 / DOWNLOAD_RATE);
            if r.changed {
                transfer
            } else {
                transfer.max(backoff)
            }
        }
    };
    interval.clamp(REFRESH_INTERVAL, MAX_REFRESH_INTERVAL)
}

/// Relit la fin d'une URL (ou tout le document) et met le tampon à jour.
fn refresh(url: &str) -> io::Result<Refreshed> {
    let (len, tail) = {
        let remotes = remotes();
        let Some(remote) = remotes.get(url) else {
            return Ok(Refreshed {
                received: 0,
                changed: false,
            });
        };
        let len = remote.data.len();
        (len, remote.data[len - len.min(OVERLAP)..].to_vec())
    };
    if len == 0 {
        return Ok(apply_full(url, download(url)?));
    }
    let from = (len - tail.len()) as u64;
    // Limite du document entier, pas de la suite : un serveur qui ignore `Range` renvoie
    // tout le document.
    let request = FetchRequest {
        url: url.to_owned(),
        from,
        limit: MAX_BYTES,
    };
    Ok(match fetch(&request)? {
        FetchResponse::Full(body) => apply_full(url, body),
        FetchResponse::Partial { start, body } if start == from && body.starts_with(&tail) => {
            if from + body.len() as u64 > MAX_BYTES {
                return Err(too_large());
            }
            Refreshed {
                received: body.len(),
                changed: append(url, len, &body[tail.len()..]),
            }
        }
        // Document remplacé ou raccourci : relu en entier.
        FetchResponse::Partial { .. } | FetchResponse::RangeNotSatisfiable => {
            apply_full(url, download(url)?)
        }
    })
}

/// Ajoute la suite du document, si le tampon n'a pas changé entre-temps. Vrai si des
/// octets ont été ajoutés.
fn append(url: &str, expected_len: usize, more: &[u8]) -> bool {
    if more.is_empty() {
        return false;
    }
    match remotes().get_mut(url) {
        Some(remote) if remote.data.len() == expected_len => {
            // Copie seulement si une lecture tient encore le tampon (rare et bref).
            Arc::make_mut(&mut remote.data).extend_from_slice(more);
            true
        }
        _ => false,
    }
}

/// Document relu en entier : seule la suite est ajoutée s'il prolonge ce qui a été reçu,
/// sinon il remplace le tampon (nouvelle génération). La comparaison, qui parcourt tout le
/// document, se fait hors du verrou.
fn apply_full(url: &str, body: Vec<u8>) -> Refreshed {
    let len = body.len();
    let unchanged = Refreshed {
        received: len,
        changed: false,
    };
    let Some(data) = remotes().get(url).map(|r| Arc::clone(&r.data)) else {
        return unchanged;
    };
    let extends = body.starts_with(&data);
    let grows = extends && len > data.len();
    if extends && !grows {
        return unchanged;
    }
    let mut remotes = remotes();
    let Some(remote) = remotes.get_mut(url) else {
        return unchanged;
    };
    if !Arc::ptr_eq(&remote.data, &data) {
        // Tampon changé pendant la comparaison (oubli puis relecture) : le tour suivant
        // reprendra.
        return unchanged;
    }
    drop(data);
    if grows {
        let start = remote.data.len();
        Arc::make_mut(&mut remote.data).extend_from_slice(&body[start..]);
    } else {
        remote.data = Arc::new(body);
        remote.generation = next_generation();
    }
    Refreshed {
        received: len,
        changed: true,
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

    /// Demandes reçues par le serveur simulé, par URL.
    static REQUESTS: LazyLock<Mutex<HashMap<String, Vec<FetchRequest>>>> =
        LazyLock::new(Mutex::default);

    fn requests(url: &str) -> Vec<FetchRequest> {
        REQUESTS
            .lock()
            .unwrap()
            .get(url)
            .cloned()
            .unwrap_or_default()
    }

    pub(crate) fn install_test_fetcher() {
        set_fetcher(|request| {
            REQUESTS
                .lock()
                .unwrap()
                .entry(request.url.clone())
                .or_default()
                .push(request.clone());
            let documents = DOCUMENTS.lock().unwrap();
            let Some((body, ranges)) = documents.get(&request.url) else {
                return Err(io::Error::new(io::ErrorKind::NotFound, "404"));
            };
            if request.from == 0 || !ranges {
                // Comme le transport réel : au-delà de la limite, erreur.
                if body.len() as u64 > request.limit {
                    return Err(io::Error::other("trop volumineux"));
                }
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

    const KIO: usize = 1024;
    const MIO: usize = 1024 * KIO;

    fn refreshed(received: usize, changed: bool) -> io::Result<Refreshed> {
        Ok(Refreshed { received, changed })
    }

    #[test]
    fn paces_refreshes_by_cost() {
        let s = Duration::from_secs;
        // Relecture bon marché (la fin seulement, ou un petit document) : toujours au plus
        // court, même après une longue attente.
        assert_eq!(next_interval(s(240), &refreshed(KIO, false)), s(5));
        assert_eq!(next_interval(s(60), &refreshed(64 * KIO, true)), s(5));

        // Document moyen relu en entier : 5 s s'il change, sinon de plus en plus rarement.
        assert_eq!(next_interval(s(40), &refreshed(MIO, true)), s(5));
        let mut interval = s(5);
        let mut steps = Vec::new();
        for _ in 0..6 {
            interval = next_interval(interval, &refreshed(MIO, false));
            steps.push(interval.as_secs());
        }
        assert_eq!(steps, [10, 20, 40, 60, 60, 60]);

        // Gros document relu en entier : au moins le temps de le recevoir à 2 Mio/s.
        assert_eq!(next_interval(s(5), &refreshed(100 * MIO, true)), s(50));
        assert_eq!(next_interval(s(5), &refreshed(300 * MIO, false)), s(150));
        assert_eq!(
            next_interval(s(5), &refreshed(MAX_BYTES as usize, true)),
            s(256)
        );
        // Jamais plus de 5 min.
        assert_eq!(next_interval(s(300), &refreshed(800 * MIO, false)), s(300));

        // Échecs : de plus en plus rarement, jusqu'à 1 min.
        let error = || Err(io::Error::other("injoignable"));
        assert_eq!(next_interval(s(5), &error()), s(10));
        assert_eq!(next_interval(s(40), &error()), s(60));
        assert_eq!(next_interval(s(300), &error()), s(60));
    }

    #[test]
    fn reports_what_each_refresh_cost() {
        install_test_fetcher();
        // Plus long que le recouvrement : seule la fin est demandée.
        let start = vec![b'a'; 4 * OVERLAP];
        let longer = [start.as_slice(), b"suite\n"].concat();
        for ranges in [true, false] {
            let url = format!("https://test.invalid/bilan-{ranges}.log");
            serve(&url, &start, ranges);
            read(&url, 0, 0).unwrap();

            // Sans `Range`, le document arrive entier même quand rien n'a changé.
            let same = refresh(&url).unwrap();
            let expected = if ranges { OVERLAP } else { start.len() };
            assert_eq!((same.received, same.changed), (expected, false));
            serve(&url, &longer, ranges);
            let more = refresh(&url).unwrap();
            let expected = if ranges { OVERLAP + 6 } else { longer.len() };
            assert_eq!((more.received, more.changed), (expected, true));
            assert_eq!(read(&url, 0, 0).unwrap().data, longer);

            // Document remplacé : relu en entier dans les deux cas.
            serve(&url, b"x\n", ranges);
            let replaced = refresh(&url).unwrap();
            assert_eq!((replaced.received, replaced.changed), (2, true));

            // La limite porte sur tout le document, pas sur la suite demandée : un serveur
            // qui ignore `Range` renvoie tout.
            let requests = requests(&url);
            assert!(requests.iter().any(|request| request.from > 0));
            assert!(requests.iter().all(|request| request.limit == MAX_BYTES));
            remotes().remove(&url);
        }
    }

    #[test]
    fn waits_longer_after_costly_refreshes() {
        install_test_fetcher();
        let url = "https://test.invalid/rythme.log";
        // Serveur qui ignore `Range`, document de 1 Mio : chaque relecture coûte.
        let document = vec![b'a'; MIO];
        serve(url, &document, false);
        read(url, 0, 0).unwrap();
        let follower = remotes()[url].follower;
        let now = Instant::now();
        assert_eq!(turn(url, follower, now), Turn::Wait);
        assert_eq!(turn(url, follower, now + REFRESH_INTERVAL), Turn::Refresh);

        // Relu en entier, sans changement : prochaine relecture dans 10 s.
        schedule(url, follower, &refresh(url), now);
        assert_eq!(remotes()[url].interval, Duration::from_secs(10));
        assert_eq!(turn(url, follower, now + REFRESH_INTERVAL), Turn::Wait);
        assert_eq!(
            turn(url, follower, now + Duration::from_secs(10)),
            Turn::Refresh
        );

        // Il grandit : retour à 5 s.
        let longer = [document.as_slice(), b"b\n"].concat();
        serve(url, &longer, false);
        schedule(url, follower, &refresh(url), now);
        assert_eq!(remotes()[url].interval, REFRESH_INTERVAL);
        assert_eq!(read(url, 0, 0).unwrap().data, longer);

        // Un autre fil de suivi (URL oubliée puis relue) s'arrête, et ne règle rien.
        assert_eq!(turn(url, follower + 1_000_000, now), Turn::Stop);
        schedule(url, follower + 1_000_000, &Err(io::Error::other("x")), now);
        assert_eq!(remotes()[url].interval, REFRESH_INTERVAL);
        remotes().remove(url);
        assert_eq!(turn(url, follower, now), Turn::Stop);
    }
}
