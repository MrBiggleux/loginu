//! Commandes des aides IA (`ai.rs`, `copilot.rs`) : clés d'API dans le trousseau du système
//! (`ai:<fournisseur>`, jamais renvoyées à l'interface), état des fournisseurs, demandes en
//! flux (évènement [`AI`]) et annulation.
//!
//! `LOGINU_AI=off` (postes d'entreprise) désactive toute demande, quels que soient les
//! réglages ; `LOGINU_AI=local` n'autorise que le modèle local (rien ne quitte le réseau).

use loginu_core::Error;
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::ai::{self, AiOptions, AiText, Provider};
use crate::keystore;

/// Les erreurs partent vers l'interface sous forme structurée (code, sujet, détail).
type CommandResult<T> = Result<T, Error>;

/// Évènement des aides IA : morceau de texte reçu pour la demande `op_id`.
pub const AI: &str = "loginu://ai";
/// Évènement : code à saisir sur GitHub pour connecter Copilot CLI.
const COPILOT_CODE: &str = "loginu://copilot-code";

/// Demandes en cours et clients HTTP (Internet, et sans proxy pour le modèle local).
pub struct AiState {
    jobs: ai::AiJobs,
    http: reqwest::Client,
    local_http: reqwest::Client,
}

impl AiState {
    pub fn new() -> Self {
        ai::install_tls();
        Self {
            jobs: ai::AiJobs::default(),
            http: reqwest::Client::builder()
                .user_agent(concat!("Loginu/", env!("CARGO_PKG_VERSION")))
                .connect_timeout(std::time::Duration::from_secs(15))
                .timeout(std::time::Duration::from_secs(30))
                .build()
                .unwrap_or_default(),
            local_http: ai::local_client(),
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AiChunk {
    op_id: String,
    text: String,
}

/// Règle du poste (`LOGINU_AI`).
#[derive(Debug, Clone, Copy, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiPolicy {
    /// Aucune aide IA, quels que soient les réglages.
    pub disabled: bool,
    /// Seul le modèle local est permis.
    pub local_only: bool,
}

fn policy_of(value: Option<&str>) -> AiPolicy {
    match value.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
        Some("off" | "0" | "false" | "no" | "disabled") => AiPolicy {
            disabled: true,
            local_only: false,
        },
        Some("local") => AiPolicy {
            disabled: false,
            local_only: true,
        },
        _ => AiPolicy::default(),
    }
}

fn policy() -> AiPolicy {
    policy_of(std::env::var("LOGINU_AI").ok().as_deref())
}

/// Règle du poste, pour masquer l'interface des aides IA.
#[tauri::command]
pub fn ai_policy() -> AiPolicy {
    policy()
}

/// Fournisseurs configurés : clés présentes (sans jamais renvoyer les clés elles-mêmes).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStatus {
    pub anthropic_key: bool,
    pub openai_key: bool,
    pub gemini_key: bool,
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, Error> + Send + 'static,
) -> Result<T, Error> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| err!(AiProvider).detail(e))?
}

/// Clé d'API d'un fournisseur, dans le trousseau (`None` : absente, Copilot ou local).
async fn ai_key(provider: Provider) -> Result<Option<String>, Error> {
    let Some(name) = provider.key_name() else {
        return Ok(None);
    };
    blocking(move || keystore::get(name)).await
}

#[tauri::command]
pub async fn ai_status() -> CommandResult<AiStatus> {
    let has = |provider| async move { ai_key(provider).await.map(|k| k.is_some()) };
    Ok(AiStatus {
        anthropic_key: has(Provider::Anthropic).await?,
        openai_key: has(Provider::Openai).await?,
        gemini_key: has(Provider::Gemini).await?,
    })
}

/// Enregistre la clé d'API d'un fournisseur dans le trousseau (vide ou `None` : la supprime).
#[tauri::command]
pub async fn set_ai_key(provider: Provider, key: Option<String>) -> CommandResult<()> {
    let name = provider
        .key_name()
        .ok_or_else(|| err!(AiProvider).subject(provider.label()))?;
    let key = key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty());
    blocking(move || match key {
        Some(key) => keystore::set(name, &key),
        None => keystore::delete(name),
    })
    .await
}

/// Vérifie la clé saisie (`key`) ou, à défaut, celle du trousseau.
#[tauri::command]
pub async fn ai_check(
    ai_state: State<'_, AiState>,
    provider: Provider,
    key: Option<String>,
) -> CommandResult<()> {
    let check = async {
        let key = match key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty()) {
            Some(key) => key,
            None => ai_key(provider)
                .await?
                .ok_or_else(|| err!(AiKeyMissing).subject(provider.label()))?,
        };
        ai::check_key(&ai_state.http, provider, &key).await
    };
    check.await
}

/// Modèles du serveur local `endpoint` (sert aussi à vérifier qu'il répond).
#[tauri::command]
pub async fn ai_local_models(
    ai_state: State<'_, AiState>,
    endpoint: String,
) -> CommandResult<Vec<String>> {
    let endpoint = ai::local_endpoint(Some(&endpoint))?;
    ai::local_models(&ai_state.local_http, &endpoint).await
}

/// Envoie une demande au modèle : le texte part en flux vers l'interface ([`AI`]), la
/// demande s'annule par `ai_cancel`.
async fn ai_stream(
    app: &AppHandle,
    ai_state: &AiState,
    options: &AiOptions,
    prompt: &ai::Prompt,
    op_id: String,
) -> Result<AiText, Error> {
    let rule = policy();
    let provider = options.provider;
    if rule.disabled || (rule.local_only && provider != Provider::Local) {
        return Err(err!(AiDisabled).subject("LOGINU_AI"));
    }
    let job = op_id.clone();
    let emit = {
        let app = app.clone();
        move |text: &str| {
            let _ = app.emit(
                AI,
                AiChunk {
                    op_id: op_id.clone(),
                    text: text.to_string(),
                },
            );
        }
    };
    let model = options.model.as_str();
    match provider {
        Provider::Copilot => {
            let model = model.to_string();
            let prompt = prompt.clone();
            ai_state
                .jobs
                .run(&job, |cancel| async move {
                    tauri::async_runtime::spawn_blocking(move || {
                        crate::copilot::complete(&model, &prompt, cancel, emit)
                    })
                    .await
                    .map_err(|e| err!(AiProvider).detail(e))?
                })
                .await
        }
        Provider::Local => {
            let endpoint = ai::local_endpoint(options.endpoint.as_deref())?;
            ai_state
                .jobs
                .run(&job, |cancel| async move {
                    ai::complete_local(
                        &ai_state.local_http,
                        &endpoint,
                        model,
                        prompt,
                        &cancel,
                        emit,
                    )
                    .await
                })
                .await
        }
        _ => {
            let key = ai_key(provider)
                .await?
                .ok_or_else(|| err!(AiKeyMissing).subject(provider.label()))?;
            ai_state
                .jobs
                .run(&job, |cancel| async move {
                    ai::complete(&ai_state.http, provider, &key, model, prompt, &cancel, emit).await
                })
                .await
        }
    }
}

/// Explication d'un évènement ; le texte arrive en flux ([`AI`]).
#[tauri::command]
pub async fn ai_explain(
    app: AppHandle,
    ai_state: State<'_, AiState>,
    request: ai::ExplainRequest,
    op_id: String,
) -> CommandResult<AiText> {
    let prompt = ai::explain_prompt(&request);
    ai_stream(&app, &ai_state, &request.options, &prompt, op_id).await
}

/// Filtres d'après une recherche décrite en langage naturel (JSON, vérifié ensuite par
/// l'interface avant d'être proposé).
#[tauri::command]
pub async fn ai_filters(
    app: AppHandle,
    ai_state: State<'_, AiState>,
    request: ai::FilterRequest,
    op_id: String,
) -> CommandResult<AiText> {
    let prompt = ai::filter_prompt(&request);
    ai_stream(&app, &ai_state, &request.options, &prompt, op_id).await
}

/// Analyse des évènements sélectionnés (ou des erreurs de la vue) ; texte en flux ([`AI`]).
#[tauri::command]
pub async fn ai_summary(
    app: AppHandle,
    ai_state: State<'_, AiState>,
    request: ai::SummaryRequest,
    op_id: String,
) -> CommandResult<AiText> {
    let prompt = ai::summary_prompt(&request);
    ai_stream(&app, &ai_state, &request.options, &prompt, op_id).await
}

/// GitHub Copilot CLI : installée ou non, sa version et le compte qu'elle utilisera.
#[tauri::command]
pub async fn copilot_status() -> crate::copilot::CopilotStatus {
    tauri::async_runtime::spawn_blocking(crate::copilot::status)
        .await
        .unwrap_or_default()
}

/// Connecte GitHub Copilot CLI au compte GitHub par code : le code affiché par la CLI est
/// transmis à l'interface (évènement `COPILOT_CODE`), qui le montre avec la page où le saisir.
#[tauri::command]
pub async fn copilot_login(app: AppHandle) -> CommandResult<()> {
    blocking(move || {
        crate::copilot::login(|code| {
            let _ = app.emit(COPILOT_CODE, code);
        })
    })
    .await
}

/// Annule la connexion de Copilot CLI en cours.
#[tauri::command]
pub fn copilot_login_cancel() {
    crate::copilot::cancel_login();
}

/// Interrompt une demande IA en cours (le texte déjà reçu est gardé).
#[tauri::command]
pub fn ai_cancel(ai_state: State<'_, AiState>, op_id: String) {
    ai_state.jobs.cancel(&op_id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn regle_du_poste() {
        assert_eq!(policy_of(None), AiPolicy::default());
        assert!(policy_of(Some(" OFF ")).disabled);
        assert!(policy_of(Some("0")).disabled);
        let local = policy_of(Some("local"));
        assert!(local.local_only && !local.disabled);
        assert_eq!(policy_of(Some("on")), AiPolicy::default());
    }
}
