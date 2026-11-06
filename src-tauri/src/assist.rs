//! Commandes des aides IA : de simples enveloppes du service `Ai` du kit du Bestiaire
//! (`bestiaire-ai`), qui fait l'aiguillage entre les fournisseurs, le flux, l'annulation, la
//! règle du poste et les clés d'API au trousseau du système (`ai:<fournisseur>`, jamais
//! renvoyées à l'interface). Les consignes de Loginu sont dans `ai.rs`.
//!
//! `LOGINU_AI=off` (postes d'entreprise) désactive toute demande, quels que soient les
//! réglages ; `LOGINU_AI=local` n'autorise que le modèle local (rien ne quitte le réseau) :
//! un point d'accès compatible OpenAI n'est pas local et y est refusé, liste de ses modèles
//! comprise.

use std::sync::Arc;

use bestiaire_ai::copilot::{self, CopilotStatus};
use bestiaire_ai::{
    Ai, AiClient, AiOptions, AiText, AppIdentity, KeyStatus, Policy, Prompt, Provider, Target,
};
use bestiaire_secrets::KeyringStore;
use loginu_core::{Error, ErrorCode};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::ai;

/// Les erreurs partent vers l'interface sous forme structurée (code, sujet, détail).
type CommandResult<T> = Result<T, Error>;

/// Évènement des aides IA : morceau de texte reçu pour la demande `op_id`.
pub const AI: &str = "loginu://ai";
/// Évènement : code à saisir sur GitHub pour connecter Copilot CLI.
const COPILOT_CODE: &str = "loginu://copilot-code";

/// Variable de la règle du poste (sujet de l'erreur `aiDisabled`).
const POLICY_VARIABLE: &str = "LOGINU_AI";

/// Service du trousseau : celui des clés déjà enregistrées par les versions précédentes
/// (Trousseau de macOS, Gestionnaire d'identification de Windows, Secret Service).
pub const KEYRING_SERVICE: &str = "loginu";

/// Service IA de l'application : clients HTTP, clés au trousseau, demandes en cours et règle
/// du poste.
pub struct AiState(Arc<Ai>);

impl AiState {
    pub fn new() -> Result<Self, bestiaire_ai::Error> {
        let client = AiClient::new(AppIdentity::new("Loginu", env!("CARGO_PKG_VERSION")))?;
        let ai = Ai::new(client, Arc::new(KeyringStore::new(KEYRING_SERVICE)))
            .with_policy(Policy::from_env(POLICY_VARIABLE));
        Ok(Self(Arc::new(ai)))
    }
}

/// Erreur du kit rendue dans celle de Loginu : même code (même nom sérialisé, donc même
/// traduction dans l'interface), même sujet et même détail.
fn error(e: bestiaire_ai::Error) -> Error {
    use bestiaire_ai::ErrorCode as Ai;
    let code = match e.code {
        Ai::AiDisabled => ErrorCode::AiDisabled,
        Ai::AiKeyMissing => ErrorCode::AiKeyMissing,
        Ai::AiKeyRejected => ErrorCode::AiKeyRejected,
        Ai::AiKeystore => ErrorCode::AiKeystore,
        Ai::AiBusy => ErrorCode::AiBusy,
        Ai::AiContextExceeded => ErrorCode::AiContextExceeded,
        Ai::AiModelMissing => ErrorCode::AiModelMissing,
        Ai::AiServerUnreachable => ErrorCode::AiServerUnreachable,
        Ai::AiRefused => ErrorCode::AiRefused,
        Ai::AiProvider => ErrorCode::AiProvider,
        Ai::InvalidInput => ErrorCode::InvalidInput,
        Ai::CopilotMissing => ErrorCode::CopilotMissing,
        Ai::CopilotLogin => ErrorCode::CopilotLogin,
        Ai::ProcessFailed => ErrorCode::ProcessFailed,
        Ai::Io => ErrorCode::Io,
        Ai::Internal => ErrorCode::Internal,
        Ai::InvalidUrl => ErrorCode::InvalidUrl,
        Ai::Blocked => ErrorCode::Blocked,
        Ai::Timeout => ErrorCode::Timeout,
        Ai::Network => ErrorCode::Network,
    };
    Error {
        code,
        subject: e.subject,
        detail: e.detail,
    }
}

/// Travail bloquant (trousseau, Copilot CLI) hors du fil de l'interface.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, bestiaire_ai::Error> + Send + 'static,
) -> CommandResult<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| Error::new(ErrorCode::Internal).detail(e))?
        .map_err(error)
}

/// Règle du poste (`LOGINU_AI`), pour masquer l'interface des aides IA.
#[tauri::command]
pub fn ai_policy(ai: State<'_, AiState>) -> Policy {
    ai.0.policy()
}

/// Fournisseurs configurés : clés présentes (sans jamais renvoyer les clés elles-mêmes).
#[tauri::command]
pub async fn ai_status(ai: State<'_, AiState>) -> CommandResult<KeyStatus> {
    let ai = ai.0.clone();
    blocking(move || ai.key_status()).await
}

/// Enregistre la clé d'API d'un fournisseur dans le trousseau (vide ou `None` : la supprime).
#[tauri::command]
pub async fn set_ai_key(
    ai: State<'_, AiState>,
    provider: Provider,
    key: Option<String>,
) -> CommandResult<()> {
    let ai = ai.0.clone();
    blocking(move || ai.set_key(provider, key.as_deref())).await
}

/// Vérifie la clé saisie (`key`) ou, à défaut, celle du trousseau (Claude, OpenAI, Gemini).
#[tauri::command]
pub async fn ai_check(
    ai: State<'_, AiState>,
    provider: Provider,
    key: Option<String>,
) -> CommandResult<()> {
    ai.0.check(provider, key).await.map_err(error)
}

/// Modèles d'un serveur local, ou d'un point d'accès compatible OpenAI (`provider`), qui
/// sert aussi à vérifier qu'il répond (et que la clé est acceptée : la clé saisie `key`,
/// sinon celle du trousseau ; jamais renvoyée).
#[tauri::command]
pub async fn ai_local_models(
    ai: State<'_, AiState>,
    endpoint: String,
    provider: Option<Provider>,
    key: Option<String>,
) -> CommandResult<Vec<String>> {
    let target = Target::new(provider.unwrap_or(Provider::Local), "").endpoint(endpoint);
    ai.0.models(&target, key).await.map_err(error)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AiChunk {
    op_id: String,
    text: String,
}

/// Envoie une demande au modèle : le texte part en flux vers l'interface ([`AI`]), la
/// demande s'annule par `ai_cancel`.
async fn ai_stream(
    app: &AppHandle,
    ai: &AiState,
    options: &AiOptions,
    prompt: &Prompt,
    op_id: &str,
) -> CommandResult<AiText> {
    let emit = |text: &str| {
        let _ = app.emit(
            AI,
            AiChunk {
                op_id: op_id.to_string(),
                text: text.to_string(),
            },
        );
    };
    ai.0.complete(op_id, &options.target, prompt, emit)
        .await
        .map_err(error)
}

/// Explication d'un évènement ; le texte arrive en flux ([`AI`]).
#[tauri::command]
pub async fn ai_explain(
    app: AppHandle,
    ai: State<'_, AiState>,
    request: ai::ExplainRequest,
    op_id: String,
) -> CommandResult<AiText> {
    let prompt = ai::explain_prompt(&request);
    ai_stream(&app, &ai, &request.options, &prompt, &op_id).await
}

/// Filtres d'après une recherche décrite en langage naturel (JSON, vérifié ensuite par
/// l'interface avant d'être proposé).
#[tauri::command]
pub async fn ai_filters(
    app: AppHandle,
    ai: State<'_, AiState>,
    request: ai::FilterRequest,
    op_id: String,
) -> CommandResult<AiText> {
    let prompt = ai::filter_prompt(&request);
    ai_stream(&app, &ai, &request.options, &prompt, &op_id).await
}

/// Analyse des évènements sélectionnés (ou des erreurs de la vue) ; texte en flux ([`AI`]).
#[tauri::command]
pub async fn ai_summary(
    app: AppHandle,
    ai: State<'_, AiState>,
    request: ai::SummaryRequest,
    op_id: String,
) -> CommandResult<AiText> {
    let prompt = ai::summary_prompt(&request);
    ai_stream(&app, &ai, &request.options, &prompt, &op_id).await
}

/// GitHub Copilot CLI : installée ou non, sa version et le compte qu'elle utilisera.
#[tauri::command]
pub async fn copilot_status() -> CopilotStatus {
    tauri::async_runtime::spawn_blocking(copilot::status)
        .await
        .unwrap_or_default()
}

/// Connecte GitHub Copilot CLI au compte GitHub par code : le code affiché par la CLI est
/// transmis à l'interface (évènement `COPILOT_CODE`), qui le montre avec la page où le saisir ;
/// la commande se termine une fois l'accès autorisé.
#[tauri::command]
pub async fn copilot_login(app: AppHandle) -> CommandResult<()> {
    blocking(move || {
        copilot::login(move |code| {
            let _ = app.emit(COPILOT_CODE, code);
        })
    })
    .await
}

/// Annule la connexion de Copilot CLI en cours (la CLI est arrêtée).
#[tauri::command]
pub fn copilot_login_cancel() {
    copilot::cancel_login();
}

/// Interrompt une demande IA en cours (le texte déjà reçu est gardé).
#[tauri::command]
pub fn ai_cancel(ai: State<'_, AiState>, op_id: String) {
    ai.0.cancel(&op_id);
}

#[cfg(test)]
mod tests {
    use bestiaire_secrets::{MemoryStore, SecretStore};

    use super::*;

    fn service(policy: &str, secrets: Arc<dyn SecretStore>) -> Ai {
        let client = AiClient::new(AppIdentity::new("Loginu", "test")).unwrap();
        Ai::new(client, secrets).with_policy(Policy {
            variable: Some(POLICY_VARIABLE),
            ..Policy::parse(Some(policy))
        })
    }

    #[test]
    fn regle_du_poste() {
        let local = service("local", Arc::new(MemoryStore::default())).policy();
        assert!(local.local_only && !local.disabled);
        assert!(local.allows(Provider::Local));
        // Un point d'accès compatible OpenAI n'est pas local.
        for provider in [Provider::Compatible, Provider::Anthropic, Provider::Copilot] {
            let e = error(local.check(provider).unwrap_err());
            assert_eq!(e.code, ErrorCode::AiDisabled);
            assert_eq!(e.subject.as_deref(), Some("LOGINU_AI"));
        }
        let off = service("off", Arc::new(MemoryStore::default())).policy();
        assert!(!off.allows(Provider::Local));
        let on = service("on", Arc::new(MemoryStore::default())).policy();
        assert!(on.allows(Provider::Compatible));
    }

    /// `LOGINU_AI=local` : la liste des modèles d'un point d'accès compatible est refusée
    /// avant tout envoi (sa clé quitterait la machine).
    #[test]
    fn liste_des_modeles_compatibles_refusee_en_local() {
        let ai = service("local", Arc::new(MemoryStore::default()));
        let target = Target::new(Provider::Compatible, "").endpoint("https://api.mistral.ai/v1");
        let e = tauri::async_runtime::block_on(ai.models(&target, Some("cle".into()))).unwrap_err();
        assert_eq!(error(e).code, ErrorCode::AiDisabled);
    }

    /// Clés enregistrées par les versions précédentes (`keystore.rs` : service `loginu`,
    /// comptes `ai:<fournisseur>`) : mêmes noms lus par le kit, valeur vide = absente.
    #[test]
    fn cles_deja_enregistrees() {
        let secrets = Arc::new(MemoryStore::default());
        secrets.set("ai:anthropic", "sk-ant-ancienne").unwrap();
        secrets.set("ai:compatible", "cle").unwrap();
        secrets.set("ai:gemini", "").unwrap();
        let ai = service("on", secrets);
        let status = ai.key_status().unwrap();
        assert!(status.anthropic_key && status.compatible_key);
        assert!(!status.openai_key && !status.gemini_key);
        assert_eq!(
            ai.key(Provider::Anthropic).unwrap().as_deref(),
            Some("sk-ant-ancienne")
        );
    }

    #[test]
    fn erreurs_du_kit() {
        for code in bestiaire_ai::ErrorCode::ALL {
            let e = error(bestiaire_ai::Error::new(code).subject("hote").detail("d"));
            // Même nom de code des deux côtés : les traductions de l'interface s'y retrouvent.
            assert_eq!(
                serde_json::to_value(e.code).unwrap(),
                serde_json::to_value(code).unwrap()
            );
            assert_eq!(
                (e.subject.as_deref(), e.detail.as_deref()),
                (Some("hote"), Some("d"))
            );
        }
    }
}
