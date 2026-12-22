//! Mise à jour automatique depuis les releases GitHub (`tauri-plugin-updater`), repris de
//! Datanuki.
//!
//! Le workflow de release publie, à côté des installateurs, leurs signatures (`.sig`, clé privée
//! gardée dans les secrets du dépôt) et `latest.json`, lu ici à l'adresse
//! `releases/latest/download/latest.json` de tauri.conf.json : seule la dernière release publiée
//! (ni brouillon, ni préversion) compte. Le paquet téléchargé n'est installé que si sa signature
//! correspond à la clé publique de tauri.conf.json.
//!
//! Trois temps, pour que l'utilisateur garde la main : `update_check` (la release annoncée),
//! `update_download` (paquet téléchargé et vérifié, gardé en mémoire pendant qu'on continue à
//! travailler) puis `update_install` (une fois la session enregistrée par l'interface) :
//! installation et redémarrage.
//!
//! Notes de la mise à jour : `CHANGELOG.md` (en anglais) du tag de la release et sa traduction
//! dans la langue de l'interface (`src/help/changelog/<langue>.md`), lus sur
//! raw.githubusercontent.com et renvoyés tels quels : l'interface les découpe par version comme
//! les notes de l'aide (`lib/releaseNotes.ts`). À défaut, le texte de la release.
//!
//! `LOGINU_UPDATES=off` (postes gérés, mises à jour déployées par le service informatique)
//! coupe tout : ni vérification, ni téléchargement.

use std::sync::Mutex;
use std::time::Duration;

use bestiaire_net::{AppIdentity, ClientConfig, HttpClient};
use loginu_core::{Error, ErrorCode};
use serde::Serialize;
use tauri::{ipc::Channel, State};
use tauri_plugin_updater::UpdaterExt;

type CmdResult<T> = Result<T, Error>;

/// Dépôt des releases, et ses fichiers bruts (changelog d'un tag).
const RAW: &str = "https://raw.githubusercontent.com/MrBiggleux/loginu";

/// Langues dans lesquelles le changelog est traduit (`src/help/changelog/<langue>.md`).
const TRANSLATED: &[&str] = &["fr"];

/// Règle du poste (`LOGINU_UPDATES`).
#[derive(Debug, Clone, Copy, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePolicy {
    /// Aucune mise à jour automatique, quels que soient les réglages.
    pub disabled: bool,
}

/// Règle lue dans `LOGINU_UPDATES` (casse ignorée ; une valeur inconnue est sans effet).
fn policy_of(value: Option<&str>) -> UpdatePolicy {
    let text = value.unwrap_or_default().to_ascii_lowercase();
    UpdatePolicy {
        disabled: text
            .split([',', ';', ' '])
            .map(str::trim)
            .any(|w| matches!(w, "off" | "0" | "false" | "no" | "disabled")),
    }
}

fn policy() -> UpdatePolicy {
    policy_of(std::env::var("LOGINU_UPDATES").ok().as_deref())
}

/// Ce que l'interface peut proposer sur ce poste.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    /// Mises à jour possibles : pas de règle contraire.
    pub allowed: bool,
    pub policy: UpdatePolicy,
    pub current_version: String,
}

/// Release plus récente que la version en cours.
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub current_version: String,
    /// Date de publication (RFC 3339), telle que `latest.json` la donne.
    pub date: Option<String>,
    /// Texte de la release (Markdown), à défaut du changelog.
    pub notes: Option<String>,
    /// `CHANGELOG.md` du tag de la release (anglais), `None` s'il n'a pas pu être lu.
    pub changelog: Option<String>,
    /// Sa traduction dans la langue de l'interface, si elle existe.
    pub translation: Option<String>,
}

/// Avancement du téléchargement.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    pub received: u64,
    /// Taille annoncée par le serveur (absente : avancement inconnu).
    pub total: Option<u64>,
}

/// Mise à jour trouvée par `update_check`, puis son paquet une fois téléchargé et vérifié.
#[derive(Default)]
pub struct UpdateState {
    found: Mutex<Option<Found>>,
}

struct Found {
    update: tauri_plugin_updater::Update,
    package: Option<Vec<u8>>,
}

impl UpdateState {
    pub fn new() -> Self {
        Self::default()
    }
}

fn info_of(update: &tauri_plugin_updater::Update) -> UpdateInfo {
    UpdateInfo {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        // Date telle que publiée, sans dépendre d'un formateur de dates.
        date: update
            .raw_json
            .get("pub_date")
            .and_then(|d| d.as_str())
            .map(str::to_string),
        notes: update.body.clone().filter(|b| !b.trim().is_empty()),
        changelog: None,
        translation: None,
    }
}

/// Chemin du changelog traduit dans `language` (`None` : pas de traduction, l'anglais suffit).
fn translation_path(language: &str) -> Option<String> {
    TRANSLATED
        .contains(&language)
        .then(|| format!("src/help/changelog/{language}.md"))
}

/// Tag d'une version (release-please : `v0.5.0`).
fn tag_of(version: &str) -> String {
    format!("v{}", version.trim_start_matches('v'))
}

/// Client des fichiers bruts du dépôt (hôte public, délais courts : la recherche aboutit même
/// si le changelog ne vient pas).
fn raw_client() -> Option<HttpClient> {
    ClientConfig::new(AppIdentity::new("Loginu", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .build()
        .ok()
}

/// Fichier texte du dépôt au tag donné (`None` : absent ou illisible).
async fn raw_file(client: &HttpClient, tag: &str, path: &str) -> Option<String> {
    let response = client
        .send(client.get(format!("{RAW}/{tag}/{path}")))
        .await
        .ok()?;
    response.text().await.ok()
}

/// Changelog du tag de la version et sa traduction dans `language`.
async fn changelog_of(version: &str, language: &str) -> (Option<String>, Option<String>) {
    let Some(client) = raw_client() else {
        return (None, None);
    };
    let tag = tag_of(version);
    let original = raw_file(&client, &tag, "CHANGELOG.md").await;
    let translation = match (&original, translation_path(language)) {
        (Some(_), Some(path)) => raw_file(&client, &tag, &path).await,
        _ => None,
    };
    (original, translation)
}

/// Code d'erreur d'une vérification.
fn check_error(error: tauri_plugin_updater::Error) -> Error {
    use tauri_plugin_updater::Error as E;
    let code = match &error {
        // Pas de `latest.json` dans la dernière release (publiée depuis un poste, sans
        // signature, ou installateurs pas encore tous construits) ou pas de paquet pour ce
        // type d'installation (paquet deb ou rpm, système non construit) : rien à installer.
        E::ReleaseNotFound
        | E::TargetNotFound(_)
        | E::TargetsNotFound(_)
        | E::UnsupportedOs
        | E::UnsupportedArch => ErrorCode::UpdateUnavailable,
        _ => ErrorCode::UpdateCheck,
    };
    Error::new(code).subject("github.com").detail(error)
}

/// Code d'erreur d'un téléchargement ou d'une installation.
fn install_error(error: tauri_plugin_updater::Error) -> Error {
    use tauri_plugin_updater::Error as E;
    let code = match &error {
        // Paquet qui ne correspond pas à sa signature : jamais installé.
        E::Minisign(_) | E::Base64(_) | E::SignatureUtf8(_) => ErrorCode::UpdateSignature,
        // Mot de passe administrateur refusé ou fenêtre fermée.
        E::AuthenticationFailed => ErrorCode::UpdateCancelled,
        _ => ErrorCode::UpdateInstall,
    };
    Error::new(code).detail(error)
}

fn refuse_if_disabled() -> CmdResult<()> {
    if policy().disabled {
        return Err(Error::new(ErrorCode::UpdatesDisabled));
    }
    Ok(())
}

/// Mises à jour possibles sur ce poste, et version en cours.
#[tauri::command]
pub fn update_status(app: tauri::AppHandle) -> UpdateStatus {
    let policy = policy();
    UpdateStatus {
        allowed: !policy.disabled,
        policy,
        current_version: app.package_info().version.to_string(),
    }
}

/// Release plus récente que la version en cours (aucune : `None`), avec le changelog de son
/// tag dans `language` (langue de l'interface).
#[tauri::command]
pub async fn update_check(
    app: tauri::AppHandle,
    state: State<'_, UpdateState>,
    language: Option<String>,
) -> CmdResult<Option<UpdateInfo>> {
    refuse_if_disabled()?;
    let updater = app.updater().map_err(check_error)?;
    let found = updater.check().await.map_err(check_error)?;
    let mut info = found.as_ref().map(info_of);
    if let Some(info) = info.as_mut() {
        let language = language.as_deref().unwrap_or("en");
        (info.changelog, info.translation) = changelog_of(&info.version, language).await;
    }
    let mut slot = state.found.lock().unwrap_or_else(|e| e.into_inner());
    match found {
        // Même version déjà téléchargée : le paquet est gardé.
        Some(update)
            if slot
                .as_ref()
                .is_some_and(|f| f.update.version == update.version && f.package.is_some()) => {}
        Some(update) => {
            *slot = Some(Found {
                update,
                package: None,
            })
        }
        None => *slot = None,
    }
    Ok(info)
}

/// Télécharge le paquet de la mise à jour trouvée et vérifie sa signature ; avancement sur
/// `on_progress`. Rien n'est installé.
#[tauri::command]
pub async fn update_download(
    state: State<'_, UpdateState>,
    on_progress: Channel<UpdateProgress>,
) -> CmdResult<()> {
    refuse_if_disabled()?;
    let update = {
        let slot = state.found.lock().unwrap_or_else(|e| e.into_inner());
        match slot.as_ref() {
            Some(found) if found.package.is_some() => return Ok(()),
            Some(found) => found.update.clone(),
            None => return Err(Error::new(ErrorCode::UpdateUnavailable)),
        }
    };
    let mut received = 0u64;
    // Avancement envoyé par paliers (un message par morceau reçu en ferait des milliers).
    let mut sent = 0u64;
    let package = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                if received - sent >= 256 * 1024 || total.is_some_and(|t| received >= t) {
                    sent = received;
                    let _ = on_progress.send(UpdateProgress { received, total });
                }
            },
            || {},
        )
        .await
        .map_err(install_error)?;
    let mut slot = state.found.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(found) = slot.as_mut().filter(|f| f.update.version == update.version) {
        found.package = Some(package);
    }
    Ok(())
}

/// Installe le paquet téléchargé puis redémarre Loginu. Windows : l'installateur ferme
/// lui-même l'application et la relance une fois installé. L'interface a enregistré la
/// session (onglets ouverts) avant.
#[tauri::command]
pub async fn update_install(app: tauri::AppHandle, state: State<'_, UpdateState>) -> CmdResult<()> {
    refuse_if_disabled()?;
    let (update, package) = {
        let slot = state.found.lock().unwrap_or_else(|e| e.into_inner());
        match slot.as_ref() {
            Some(Found {
                update,
                package: Some(package),
            }) => (update.clone(), package.clone()),
            _ => return Err(Error::new(ErrorCode::UpdateUnavailable)),
        }
    };
    // Installation hors du fil asynchrone : copie de fichiers, voire attente du mot de passe
    // administrateur.
    tauri::async_runtime::spawn_blocking(move || update.install(package))
        .await
        .map_err(|e| Error::new(ErrorCode::Internal).detail(e))?
        .map_err(install_error)?;
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn policy_reads_the_usual_words() {
        assert!(!policy_of(None).disabled);
        assert!(!policy_of(Some("")).disabled);
        assert!(!policy_of(Some("on")).disabled);
        assert!(policy_of(Some("off")).disabled);
        assert!(policy_of(Some("OFF")).disabled);
        assert!(policy_of(Some(" 0 ")).disabled);
        assert!(policy_of(Some("quiet, disabled")).disabled);
    }

    #[test]
    fn info_is_sent_in_camel_case() {
        let info = UpdateInfo {
            version: "0.5.0".into(),
            current_version: "0.4.0".into(),
            date: Some("2026-12-20T10:00:00Z".into()),
            changelog: Some("# Changelog".into()),
            ..UpdateInfo::default()
        };
        let json = serde_json::to_value(&info).unwrap();
        assert_eq!(json["currentVersion"], "0.4.0");
        assert_eq!(json["date"], "2026-12-20T10:00:00Z");
        assert_eq!(json["changelog"], "# Changelog");
        assert!(json["translation"].is_null());
    }

    #[test]
    fn changelog_paths_and_tags() {
        assert_eq!(tag_of("0.5.0"), "v0.5.0");
        assert_eq!(tag_of("v0.5.0"), "v0.5.0");
        assert_eq!(
            translation_path("fr").as_deref(),
            Some("src/help/changelog/fr.md")
        );
        // Anglais (l'original) ou langue sans traduction : rien de plus à lire.
        assert_eq!(translation_path("en"), None);
        assert_eq!(translation_path("../x"), None);
    }
}
