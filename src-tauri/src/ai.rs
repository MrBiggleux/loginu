//! Aides IA : explication d'un évènement, recherche décrite en langage naturel et analyse
//! d'une sélection, rédigées par le modèle choisi dans Réglages › IA. Couche des fournisseurs
//! reprise de Gitsune et Makeneko (même code, mêmes réglages) : y reporter les corrections
//! dans les deux sens.
//!
//! - Claude (API Messages d'Anthropic), OpenAI (API Responses) et Gemini (API Gemini) : HTTP
//!   direct ; la clé d'API de chacun est dans le trousseau (`ai:<fournisseur>`), jamais
//!   envoyée à l'interface.
//! - GitHub Copilot : par la CLI de l'utilisateur (voir `copilot.rs`).
//! - Modèle local : un serveur sur la machine (ou le réseau local) qui parle l'API
//!   « Chat Completions » d'OpenAI (LM Studio, Ollama, Jan, llama.cpp…) ; pas de clé, rien
//!   ne quitte la machine.
//! - Compatible OpenAI (ajout de Kodama) : un point d'accès « Chat Completions » choisi par
//!   l'utilisateur, avec sa clé personnelle (Azure OpenAI, Mistral, OpenRouter, passerelle
//!   d'entreprise…), envoyé par le même chemin que le modèle local ; clé dans le trousseau
//!   (`ai:compatible`).
//! - Réponse en flux (SSE) : le texte arrive à l'interface au fur et à mesure (évènement
//!   `loginu://ai`) ; une demande peut être annulée.
//! - Seul ce que l'utilisateur demande est envoyé (l'évènement, la sélection, les noms des
//!   colonnes), après masquage des secrets par l'interface (`src/lib/redact.ts`).

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use loginu_core::Error;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const ANTHROPIC_API: &str = "https://api.anthropic.com/v1";
const ANTHROPIC_VERSION: &str = "2026-10-21";
/// Modèles Claude qui acceptent le repli côté serveur en cas de refus (`fallbacks`).
const FALLBACK_MODELS: [&str; 2] = ["claude-opus-5-5", "claude-sonnet-5-5"];
const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";
const OPENAI_API: &str = "https://api.openai.com/v1";
const GEMINI_API: &str = "https://generativelanguage.googleapis.com/v1beta";
/// Texte envoyé à un modèle local (≈ 6 000 jetons) : sa fenêtre de contexte est souvent de
/// quelques milliers de jetons seulement.
pub const LOCAL_BUDGET: usize = 24_000;
/// Texte envoyé aux autres fournisseurs.
pub const DEFAULT_BUDGET: usize = 60_000;

/// Demandes en cours, annulables par leur identifiant d'opération.
#[derive(Default)]
pub struct AiJobs(Mutex<HashMap<String, Arc<AtomicBool>>>);

impl AiJobs {
    fn start(&self, op_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut jobs) = self.0.lock() {
            jobs.insert(op_id.to_string(), flag.clone());
        }
        flag
    }

    fn finish(&self, op_id: &str) {
        if let Ok(mut jobs) = self.0.lock() {
            jobs.remove(op_id);
        }
    }

    pub fn cancel(&self, op_id: &str) {
        if let Ok(jobs) = self.0.lock() {
            if let Some(flag) = jobs.get(op_id) {
                flag.store(true, Ordering::Relaxed);
            }
        }
    }

    /// Lance `work` comme demande `op_id` (annulable), puis l'oublie.
    pub async fn run<T, F>(&self, op_id: &str, work: impl FnOnce(Arc<AtomicBool>) -> F) -> T
    where
        F: std::future::Future<Output = T>,
    {
        let flag = self.start(op_id);
        let result = work(flag).await;
        self.finish(op_id);
        result
    }
}

/// Demande au modèle : consigne (system), message, longueur et effort.
#[derive(Debug, Clone)]
pub struct Prompt {
    pub system: String,
    pub user: String,
    pub max_tokens: u32,
    /// `low` pour les tâches courtes (message de commit), plus pour une relecture.
    pub effort: &'static str,
}

/// Texte reçu, et s'il a été interrompu par l'utilisateur.
#[derive(Debug, Default, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiText {
    pub text: String,
    pub cancelled: bool,
}

/// Fournisseur d'une demande.
#[derive(Debug, Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Provider {
    #[default]
    Anthropic,
    Openai,
    Gemini,
    /// GitHub Copilot, par sa CLI (pas de clé : voir `copilot.rs`).
    Copilot,
    /// Serveur de modèles local compatible OpenAI (pas de clé, adresse dans `endpoint`).
    Local,
    /// Point d'accès compatible OpenAI avec une clé personnelle (adresse dans `endpoint`).
    Compatible,
}

impl Provider {
    /// Clé du trousseau de sa clé d'API (`None` : pas de clé, Copilot).
    pub fn key_name(self) -> Option<&'static str> {
        match self {
            Provider::Anthropic => Some("ai:anthropic"),
            Provider::Openai => Some("ai:openai"),
            Provider::Gemini => Some("ai:gemini"),
            Provider::Compatible => Some("ai:compatible"),
            Provider::Copilot | Provider::Local => None,
        }
    }

    /// Nom affiché (sujet des erreurs).
    pub fn label(self) -> &'static str {
        match self {
            Provider::Anthropic => "Claude",
            Provider::Openai => "OpenAI",
            Provider::Gemini => "Gemini",
            Provider::Copilot => "GitHub Copilot",
            Provider::Local => "modèle local",
            Provider::Compatible => "point d'accès compatible OpenAI",
        }
    }

    /// Taille du contexte envoyé (en caractères) : réduite pour un modèle local.
    pub fn budget(self) -> usize {
        match self {
            Provider::Local => LOCAL_BUDGET,
            _ => DEFAULT_BUDGET,
        }
    }

    fn host(self) -> &'static str {
        match self {
            Provider::Anthropic => "api.anthropic.com",
            Provider::Openai => "api.openai.com",
            Provider::Gemini => "generativelanguage.googleapis.com",
            Provider::Copilot => "GitHub Copilot",
            Provider::Local => "localhost",
            Provider::Compatible => "compatible OpenAI",
        }
    }
}

/// Requête de génération en flux, selon le fournisseur.
fn request(
    client: &reqwest::Client,
    provider: Provider,
    key: &str,
    model: &str,
    prompt: &Prompt,
) -> reqwest::RequestBuilder {
    let builder = match provider {
        Provider::Openai => client
            .post(format!("{OPENAI_API}/responses"))
            .bearer_auth(key)
            .json(&json!({
                "model": model,
                "instructions": prompt.system,
                "input": prompt.user,
                "max_output_tokens": prompt.max_tokens,
                "reasoning": { "effort": prompt.effort },
                "stream": true,
                // Rien n'est gardé côté OpenAI après la réponse.
                "store": false,
            })),
        Provider::Gemini => client
            .post(format!(
                "{GEMINI_API}/models/{model}:streamGenerateContent?alt=sse"
            ))
            .header("x-goog-api-key", key)
            .json(&json!({
                "systemInstruction": { "parts": [{ "text": prompt.system }] },
                "contents": [{ "role": "user", "parts": [{ "text": prompt.user }] }],
                // La réflexion du modèle compte dans cette limite : marge large.
                "generationConfig": { "maxOutputTokens": (prompt.max_tokens * 4).min(65_536) },
            })),
        Provider::Anthropic | Provider::Copilot | Provider::Local | Provider::Compatible => {
            let mut body = json!({
                "model": model,
                "max_tokens": prompt.max_tokens,
                "stream": true,
                "system": prompt.system,
                "messages": [{ "role": "user", "content": prompt.user }],
                "output_config": { "effort": prompt.effort },
            });
            let mut builder = client
                .post(format!("{ANTHROPIC_API}/messages"))
                .header("x-api-key", key)
                .header("anthropic-version", ANTHROPIC_VERSION);
            if FALLBACK_MODELS.contains(&model) {
                body["fallbacks"] = json!("default");
                builder = builder.header("anthropic-beta", FALLBACK_BETA);
            }
            builder.json(&body)
        }
    };
    // Réponse en flux : pas de délai global (celui du client coupe à 30 s).
    builder.timeout(std::time::Duration::from_secs(300))
}

/// Erreur structurée d'une réponse HTTP en échec (corps JSON `{error: {message…}}`, commun
/// aux trois services).
fn http_error(provider: Provider, status: u16, body: &str) -> Error {
    let message = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v["error"]["message"].as_str().map(str::to_string))
        .unwrap_or_default();
    // Gemini : clé invalide en 400 (« API key not valid », raison API_KEY_INVALID).
    let bad_key = provider == Provider::Gemini && body.contains("API_KEY_INVALID");
    match status {
        401 | 403 => err!(AiKeyRejected)
            .subject(provider.label())
            .detail(message),
        400 if bad_key => err!(AiKeyRejected)
            .subject(provider.label())
            .detail(message),
        429 | 503 | 529 => err!(AiBusy).subject(provider.label()).detail(message),
        _ => err!(AiProvider)
            .subject(provider.host())
            .detail(format!("{status} {message}")),
    }
}

/// Événement du flux : texte à ajouter, échec, ou rien d'utile.
#[derive(Debug)]
enum Event {
    Text(String),
    Fail(Error),
    Other,
}

/// Données JSON d'un événement SSE (lignes `data:`).
fn event_data(block: &str) -> Option<Value> {
    let data: String = block
        .lines()
        .filter_map(|line| line.strip_prefix("data:"))
        .map(str::trim_start)
        .collect::<Vec<_>>()
        .join("\n");
    serde_json::from_str(&data).ok()
}

/// Message d'erreur d'un événement, s'il y en a un.
fn message_of(value: &Value) -> String {
    value["message"]
        .as_str()
        .or(value["error"]["message"].as_str())
        .unwrap_or_default()
        .to_string()
}

/// API Messages (Anthropic).
fn parse_anthropic(block: &str) -> Event {
    let Some(value) = event_data(block) else {
        return Event::Other;
    };
    let provider = Provider::Anthropic;
    match value["type"].as_str() {
        Some("content_block_delta") if value["delta"]["type"] == "text_delta" => Event::Text(
            value["delta"]["text"]
                .as_str()
                .unwrap_or_default()
                .to_string(),
        ),
        Some("message_delta") if value["delta"]["stop_reason"] == "refusal" => Event::Fail(
            err!(AiRefused).subject(
                value["delta"]["stop_details"]["category"]
                    .as_str()
                    .unwrap_or("refusal"),
            ),
        ),
        Some("error") => Event::Fail(match value["error"]["type"].as_str() {
            Some("overloaded_error" | "rate_limit_error") => err!(AiBusy)
                .subject(provider.label())
                .detail(message_of(&value)),
            Some("authentication_error" | "permission_error") => err!(AiKeyRejected)
                .subject(provider.label())
                .detail(message_of(&value)),
            _ => err!(AiProvider)
                .subject(provider.host())
                .detail(message_of(&value)),
        }),
        _ => Event::Other,
    }
}

/// API Responses (OpenAI).
fn parse_openai(block: &str) -> Event {
    let Some(value) = event_data(block) else {
        return Event::Other;
    };
    let provider = Provider::Openai;
    match value["type"].as_str() {
        Some("response.output_text.delta") => {
            Event::Text(value["delta"].as_str().unwrap_or_default().to_string())
        }
        Some("response.refusal.done") => Event::Fail(
            err!(AiRefused)
                .subject("refusal")
                .detail(value["refusal"].as_str().unwrap_or_default()),
        ),
        Some("response.failed") => {
            let error = &value["response"]["error"];
            Event::Fail(match error["code"].as_str() {
                Some("rate_limit_exceeded" | "server_error") => err!(AiBusy)
                    .subject(provider.label())
                    .detail(message_of(error)),
                _ => err!(AiProvider)
                    .subject(provider.host())
                    .detail(message_of(error)),
            })
        }
        Some("error") => Event::Fail(match value["code"].as_str() {
            Some("rate_limit_exceeded") => err!(AiBusy)
                .subject(provider.label())
                .detail(message_of(&value)),
            _ => err!(AiProvider)
                .subject(provider.host())
                .detail(message_of(&value)),
        }),
        _ => Event::Other,
    }
}

/// API Gemini (`streamGenerateContent`) : texte des parties hors réflexion du modèle.
fn parse_gemini(block: &str) -> Event {
    let Some(value) = event_data(block) else {
        return Event::Other;
    };
    if let Some(reason) = value["promptFeedback"]["blockReason"].as_str() {
        return Event::Fail(err!(AiRefused).subject(reason));
    }
    if value["error"].is_object() {
        return Event::Fail(
            err!(AiProvider)
                .subject(Provider::Gemini.host())
                .detail(message_of(&value)),
        );
    }
    let candidate = &value["candidates"][0];
    if let Some(reason @ ("SAFETY" | "PROHIBITED_CONTENT" | "BLOCKLIST" | "SPII" | "RECITATION")) =
        candidate["finishReason"].as_str()
    {
        return Event::Fail(err!(AiRefused).subject(reason));
    }
    let text: String = candidate["content"]["parts"]
        .as_array()
        .map(|parts| {
            parts
                .iter()
                .filter(|p| p["thought"] != true)
                .filter_map(|p| p["text"].as_str())
                .collect()
        })
        .unwrap_or_default();
    if text.is_empty() {
        Event::Other
    } else {
        Event::Text(text)
    }
}

/// Fin du premier événement SSE complet de `buffer` : position et longueur du séparateur
/// (ligne vide, `\n\n` ou `\r\n\r\n`).
fn event_end(buffer: &[u8]) -> Option<(usize, usize)> {
    let lf = buffer.windows(2).position(|w| w == b"\n\n").map(|i| (i, 2));
    let crlf = buffer
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .map(|i| (i, 4));
    match (lf, crlf) {
        (Some(a), Some(b)) => Some(if a.0 <= b.0 { a } else { b }),
        (a, b) => a.or(b),
    }
}

/// Envoie `prompt` à `model` du fournisseur `provider` (à clé d'API) en flux ; `on_text`
/// reçoit chaque morceau de texte.
pub async fn complete(
    client: &reqwest::Client,
    provider: Provider,
    key: &str,
    model: &str,
    prompt: &Prompt,
    cancel: &AtomicBool,
    on_text: impl FnMut(&str),
) -> Result<AiText, Error> {
    let response = request(client, provider, key, model, prompt)
        .send()
        .await
        .map_err(|e| net_error(provider, e))?;
    let status = response.status().as_u16();
    if status != 200 {
        let body = response.text().await.unwrap_or_default();
        return Err(http_error(provider, status, &body));
    }
    let parse = match provider {
        Provider::Openai => parse_openai,
        Provider::Gemini => parse_gemini,
        Provider::Anthropic | Provider::Copilot | Provider::Local | Provider::Compatible => {
            parse_anthropic
        }
    };
    read_stream(response, parse, cancel, on_text, |e| net_error(provider, e)).await
}

/// Lit un flux SSE jusqu'au bout (ou à l'annulation) : `parse` traduit chaque événement.
async fn read_stream(
    mut response: reqwest::Response,
    parse: fn(&str) -> Event,
    cancel: &AtomicBool,
    mut on_text: impl FnMut(&str),
    net_error: impl Fn(reqwest::Error) -> Error,
) -> Result<AiText, Error> {
    let mut out = AiText::default();
    // Octets reçus : un caractère accentué peut être coupé entre deux morceaux, on ne
    // décode que des événements complets.
    let mut buffer: Vec<u8> = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(&net_error)? {
        if cancel.load(Ordering::Relaxed) {
            out.cancelled = true;
            return Ok(out);
        }
        buffer.extend_from_slice(&chunk);
        while let Some((end, sep)) = event_end(&buffer) {
            let bytes: Vec<u8> = buffer.drain(..end + sep).collect();
            let block = String::from_utf8_lossy(&bytes).replace("\r\n", "\n");
            match parse(&block) {
                Event::Text(text) => {
                    out.text.push_str(&text);
                    on_text(&text);
                }
                Event::Fail(error) => return Err(error),
                Event::Other => {}
            }
        }
    }
    Ok(out)
}

/// Vérifie une clé (liste des modèles : gratuit, sans rien envoyer d'autre).
pub async fn check_key(
    client: &reqwest::Client,
    provider: Provider,
    key: &str,
) -> Result<(), Error> {
    let request = match provider {
        Provider::Openai => client.get(format!("{OPENAI_API}/models")).bearer_auth(key),
        Provider::Gemini => client
            .get(format!("{GEMINI_API}/models?pageSize=1"))
            .header("x-goog-api-key", key),
        Provider::Anthropic => client
            .get(format!("{ANTHROPIC_API}/models?limit=1"))
            .header("x-api-key", key)
            .header("anthropic-version", ANTHROPIC_VERSION),
        // Sans clé d'un fournisseur en ligne : une clé ne part jamais vers l'adresse d'un autre
        // (le point d'accès compatible se vérifie par la liste de ses modèles, `local_models`).
        Provider::Copilot | Provider::Local | Provider::Compatible => {
            return Err(err!(AiProvider).subject(provider.label()));
        }
    };
    let response = request.send().await.map_err(|e| net_error(provider, e))?;
    let status = response.status().as_u16();
    if status == 200 {
        return Ok(());
    }
    let body = response.text().await.unwrap_or_default();
    Err(http_error(provider, status, &body))
}

fn net_error(provider: Provider, e: reqwest::Error) -> Error {
    if e.is_timeout() {
        err!(AiTimeout).subject(provider.host())
    } else {
        err!(AiNetwork).subject(provider.host()).detail(e)
    }
}

/* ── Modèle local ────────────────────────────────────────────────────────── */

/// Adresse de l'API d'un serveur local, sans `/` final (`http://localhost:1234/v1`).
pub fn local_endpoint(endpoint: Option<&str>) -> Result<String, Error> {
    let endpoint = endpoint.unwrap_or_default().trim().trim_end_matches('/');
    let valid = ["http://", "https://"]
        .iter()
        .any(|scheme| endpoint.len() > scheme.len() && endpoint.starts_with(scheme));
    if !valid || endpoint.contains(char::is_whitespace) {
        return Err(err!(AiServerUnreachable)
            .subject(endpoint)
            .detail("adresse http(s) attendue"));
    }
    Ok(endpoint.to_string())
}

/// Fournisseur de chiffrement de reqwest : celui de `ring`, déjà utilisé par le moteur (SMTP,
/// FTPS), plutôt qu'aws-lc (compilation C en plus). À installer avant tout client HTTP ;
/// sans effet s'il l'est déjà.
pub fn install_tls() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

/// Client sans proxy : un serveur local (ou du réseau local) se joint directement, même
/// quand un proxy d'entreprise est configuré pour Internet.
pub fn local_client() -> reqwest::Client {
    install_tls();
    reqwest::Client::builder()
        .user_agent(concat!("Loginu/", env!("CARGO_PKG_VERSION")))
        .no_proxy()
        .connect_timeout(std::time::Duration::from_secs(5))
        .build()
        .unwrap_or_default()
}

/// Erreur réseau vers le serveur local : arrêté (connexion refusée) ou trop lent.
fn local_net_error(endpoint: &str, e: reqwest::Error) -> Error {
    if e.is_timeout() && !e.is_connect() {
        err!(AiTimeout).subject(endpoint)
    } else {
        err!(AiServerUnreachable).subject(endpoint).detail(e)
    }
}

/// Erreur HTTP du serveur local. Les serveurs ne s'accordent pas sur la forme
/// (`{error: {message}}` pour la plupart, `{error: "…"}` pour d'autres) ni sur le statut d'un
/// modèle absent (404, 400…) : on reconnaît ce dernier à son message.
fn local_http_error(endpoint: &str, model: &str, status: u16, body: &str) -> Error {
    let value = serde_json::from_str::<Value>(body).unwrap_or_default();
    let message = value["error"]["message"]
        .as_str()
        .or(value["error"].as_str())
        .or(value["message"].as_str())
        .unwrap_or(body)
        .trim()
        .to_string();
    let lower = message.to_lowercase();
    let too_long = [
        "context length",
        "context size",
        "context window",
        "n_ctx",
        "too many tokens",
    ]
    .iter()
    .any(|m| lower.contains(m));
    let missing = lower.contains("not found")
        || lower.contains("no models loaded")
        || lower.contains("not loaded")
        || lower.contains("does not exist")
        || lower.contains("try pulling");
    match status {
        // Point d'accès compatible OpenAI : clé personnelle refusée.
        401 | 403 => err!(AiKeyRejected)
            .subject(Provider::Compatible.label())
            .detail(message),
        400 | 413 if too_long => err!(AiContextExceeded).subject(model).detail(message),
        404 | 400 if missing => err!(AiModelMissing).subject(model).detail(message),
        429 | 503 => err!(AiBusy)
            .subject(Provider::Local.label())
            .detail(message),
        _ => err!(AiProvider)
            .subject(endpoint)
            .detail(format!("{status} {message}")),
    }
}

/// API Chat Completions en flux (`data: {choices: [{delta: {content}}]}`, fin `[DONE]`).
/// La réflexion des modèles qui en ont une (`reasoning_content`, ou `reasoning` chez Ollama)
/// est ignorée ; celle écrite en ligne (`<think>…</think>`) est retirée par l'interface.
fn parse_chat(block: &str) -> Event {
    let Some(value) = event_data(block) else {
        return Event::Other;
    };
    if value["error"].is_object() || value["error"].is_string() {
        let message = value["error"]["message"]
            .as_str()
            .or(value["error"].as_str())
            .unwrap_or_default();
        let code = if message.to_lowercase().contains("context") {
            err!(AiContextExceeded).subject(Provider::Local.label())
        } else {
            err!(AiProvider).subject(Provider::Local.label())
        };
        return Event::Fail(code.detail(message));
    }
    let choice = &value["choices"][0];
    if choice["finish_reason"] == "content_filter" {
        return Event::Fail(err!(AiRefused).subject("content_filter"));
    }
    match choice["delta"]["content"].as_str() {
        Some(text) if !text.is_empty() => Event::Text(text.to_string()),
        _ => Event::Other,
    }
}

/// Envoie `prompt` au serveur `endpoint` (déjà validé, API « Chat Completions ») en flux ;
/// `key` : clé personnelle d'un point d'accès compatible OpenAI (aucune pour un modèle local).
pub async fn complete_local(
    client: &reqwest::Client,
    endpoint: &str,
    key: Option<&str>,
    model: &str,
    prompt: &Prompt,
    cancel: &AtomicBool,
    on_text: impl FnMut(&str),
) -> Result<AiText, Error> {
    if model.trim().is_empty() {
        return Err(err!(AiModelMissing).subject(""));
    }
    let response = local_request(client, endpoint, key, model, prompt)
        .send()
        .await
        .map_err(|e| local_net_error(endpoint, e))?;
    let status = response.status().as_u16();
    if status != 200 {
        let body = response.text().await.unwrap_or_default();
        return Err(local_http_error(endpoint, model, status, &body));
    }
    read_stream(response, parse_chat, cancel, on_text, |e| {
        local_net_error(endpoint, e)
    })
    .await
}

fn local_request(
    client: &reqwest::Client,
    endpoint: &str,
    key: Option<&str>,
    model: &str,
    prompt: &Prompt,
) -> reqwest::RequestBuilder {
    let builder = client.post(format!("{endpoint}/chat/completions"));
    let builder = match key {
        Some(key) => builder.bearer_auth(key),
        None => builder,
    };
    builder
        .json(&json!({
            "model": model,
            "messages": [
                { "role": "system", "content": prompt.system },
                { "role": "user", "content": prompt.user },
            ],
            // Marge pour les modèles qui réfléchissent avant de répondre.
            "max_tokens": (prompt.max_tokens * 4).min(32_768),
            "stream": true,
        }))
        // Un modèle local peut mettre plusieurs minutes à lire un long diff (et à se
        // charger en mémoire) ; l'utilisateur peut toujours arrêter la demande.
        .timeout(std::time::Duration::from_secs(1800))
}

/// Modèles proposés par le serveur (`GET /models`, triés) : sert aussi de test de
/// connexion (et de la clé, pour un point d'accès compatible OpenAI).
pub async fn local_models(
    client: &reqwest::Client,
    endpoint: &str,
    key: Option<&str>,
) -> Result<Vec<String>, Error> {
    let request = client.get(format!("{endpoint}/models"));
    let request = match key {
        Some(key) => request.bearer_auth(key),
        None => request,
    };
    let response = request
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| local_net_error(endpoint, e))?;
    let status = response.status().as_u16();
    let body = response.text().await.unwrap_or_default();
    if status != 200 {
        return Err(local_http_error(endpoint, "", status, &body));
    }
    let value: Value = serde_json::from_str(&body).map_err(|e| {
        err!(AiProvider)
            .subject(endpoint)
            .detail(format!("réponse illisible : {e}"))
    })?;
    let mut models: Vec<String> = value["data"]
        .as_array()
        .map(|data| {
            data.iter()
                .filter_map(|m| m["id"].as_str())
                // Modèles de plongement (embeddings) : inutiles pour rédiger.
                .filter(|id| !id.to_lowercase().contains("embed"))
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    models.sort_by_key(|m| m.to_lowercase());
    models.dedup();
    Ok(models)
}

/* ── Demandes de Loginu ──────────────────────────────────────────────────── */

/// Fournisseur, modèle et langue d'une demande (réglages de Réglages › IA).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiOptions {
    #[serde(default)]
    pub provider: Provider,
    pub model: String,
    /// Adresse du serveur, pour un modèle local.
    #[serde(default)]
    pub endpoint: Option<String>,
    /// Langue de la réponse, en toutes lettres et en anglais (« French »).
    pub language: String,
}

/// Coupe `text` à `max` caractères (contexte borné), en le signalant au modèle.
fn bounded(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let kept: String = text.chars().take(max).collect();
    format!("{kept}\n[… truncated]")
}

/// Lignes gardées dans la limite de `max` caractères au total : chacune est bornée, et les
/// suivantes sont comptées plutôt qu'envoyées.
fn bounded_lines(lines: &[String], max: usize) -> String {
    let per_line = (max / 8).max(200);
    let mut out = String::new();
    for (i, line) in lines.iter().enumerate() {
        let line = bounded(line.trim_end(), per_line).replace('\n', "\n  ");
        if out.len() + line.len() + 1 > max {
            out.push_str(&format!("[… {} more events not sent]\n", lines.len() - i));
            break;
        }
        out.push_str(&line);
        out.push('\n');
    }
    out
}

/// Règles communes : masquage, réponse factuelle.
const LOG_RULES: &str = "- `••••••` stands for a value masked before sending (password, token, \
key, connection string): never ask for it.\n\
- Stay factual: base the answer on the log lines given; say so when they are not enough to \
conclude. Never invent file names, hosts or error codes that do not appear in the logs.";

/* ── Explication d'un évènement ──────────────────────────────────────────── */

/// Évènement sélectionné : colonnes, texte complet et quelques évènements qui le précèdent.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExplainRequest {
    #[serde(flatten)]
    pub options: AiOptions,
    /// Nom du fichier ou du flux.
    #[serde(default)]
    pub source: String,
    /// Format du fichier (`@parser`).
    #[serde(default)]
    pub format: String,
    /// Colonnes non vides de l'évènement (`nom: valeur`).
    #[serde(default)]
    pub fields: Vec<String>,
    pub raw: String,
    /// Évènements qui le précèdent dans la vue (du plus ancien au plus récent).
    #[serde(default)]
    pub before: Vec<String>,
}

/// Consigne et message pour expliquer un évènement.
pub fn explain_prompt(request: &ExplainRequest) -> Prompt {
    let system = format!(
        "You help a developer understand an event of a log file in Loginu, a desktop log \
         viewer.\n\
         Rules:\n\
         - Answer in {language}, in Markdown (short paragraphs, `-` lists, **bold**, `code`), \
         without preamble or title.\n\
         - Start with what the event means in one or two sentences; for an error or an \
         exception, its most likely cause, quoting the decisive part in backticks.\n\
         - Then a short `-` list of what to check or do next, most useful first (a setting, a \
         dependency, a query, a search to run in the logs).\n\
         - Use the preceding events only when they explain this one.\n\
         {LOG_RULES}",
        language = request.options.language,
    );
    let budget = request.options.provider.budget();
    let mut user = String::new();
    if !request.source.trim().is_empty() {
        user.push_str(&format!("Source: {}\n", request.source.trim()));
    }
    if !request.format.trim().is_empty() {
        user.push_str(&format!("Format: {}\n", request.format.trim()));
    }
    if !request.fields.is_empty() {
        user.push_str("Columns:\n<columns>\n");
        user.push_str(&bounded_lines(&request.fields, budget / 6));
        user.push_str("</columns>\n");
    }
    user.push_str(&format!(
        "\nEvent:\n<event>\n{}\n</event>",
        bounded(&request.raw, budget / 2)
    ));
    if !request.before.is_empty() {
        user.push_str(&format!(
            "\n\nPreceding events:\n<before>\n{}</before>",
            bounded_lines(&request.before, budget / 4)
        ));
    }
    Prompt {
        system,
        user,
        max_tokens: 4000,
        effort: "medium",
    }
}

/* ── Recherche en langage naturel ────────────────────────────────────────── */

/// Colonne de la vue proposée au modèle : nom et quelques valeurs fréquentes.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterColumn {
    pub name: String,
    #[serde(default)]
    pub values: Vec<String>,
}

/// Recherche décrite par l'utilisateur, traduite en filtres de la vue.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterRequest {
    #[serde(flatten)]
    pub options: AiOptions,
    pub description: String,
    pub columns: Vec<FilterColumn>,
    /// Premier et dernier horodatage de la vue (ISO 8601, heure locale avec décalage).
    #[serde(default)]
    pub first: Option<String>,
    #[serde(default)]
    pub last: Option<String>,
    /// Maintenant (ISO 8601, heure locale avec décalage) : « depuis une heure »…
    pub now: String,
    /// Réponse précédente refusée par la vérification, et son erreur (nouvel essai).
    #[serde(default)]
    pub rejected: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
}

/// Forme de la réponse attendue (vérifiée par l'interface : `src/lib/aiFilters.ts`).
const FILTER_SCHEMA: &str = r#"{"filters": [{"column": "level", "op": "in", "values": ["ERROR", "FATAL"]}, {"column": "@text", "op": "contains", "value": "timeout"}], "from": "2026-10-25T09:00:00+02:00", "to": null, "summary": "Errors containing timeout since 9:00"}"#;

/// Consigne et message pour traduire une recherche en filtres.
pub fn filter_prompt(request: &FilterRequest) -> Prompt {
    let system = format!(
        "You turn a search described in plain words into filters of Loginu, a desktop log \
         viewer. All filters must match (logical AND).\n\
         Reply with one JSON object only, no code fence, no comment, shaped like:\n\
         {FILTER_SCHEMA}\n\
         Rules:\n\
         - `column`: one of the columns listed, or `@text` (anywhere in the event, properties \
         included).\n\
         - `op`: contains, notContains, equals, notEquals, matches, notMatches (regular \
         expression, Rust syntax, `(?i)` to ignore case), in, notIn (with `values`), gt, lt \
         (numbers, or dates for `@time`), empty, notEmpty. Text comparisons ignore case unless \
         an exact value is clearly asked for.\n\
         - Levels are TRACE, DEBUG, INFO, WARN, ERROR and FATAL: use `level` with `in`.\n\
         - Times: `from` (included) and `to` (excluded) in ISO 8601 with the offset of the \
         dates given, or null. Relative times (\"last hour\", \"since 9am\", \"yesterday\") \
         are relative to now, unless they obviously refer to the time range of the logs.\n\
         - Prefer a few precise filters over many; use the frequent values listed for the \
         exact spelling of a value.\n\
         - `summary`: what the filters keep, in {language}, in a few words.\n\
         - If the request cannot be expressed with these filters, reply with no filters and \
         explain why in `summary`.",
        language = request.options.language,
    );
    let mut user = String::from("Columns (with frequent values):\n<columns>\n");
    for column in request.columns.iter().take(80) {
        user.push_str(&format!("- {}", column.name));
        if !column.values.is_empty() {
            let values: Vec<String> = column
                .values
                .iter()
                .take(12)
                .map(|v| format!("\"{}\"", bounded(v, 60).replace('"', "'")))
                .collect();
            user.push_str(&format!(": {}", values.join(", ")));
        }
        user.push('\n');
    }
    user.push_str("</columns>\n\n");
    if let (Some(first), Some(last)) = (&request.first, &request.last) {
        user.push_str(&format!("Logs from {first} to {last}.\n"));
    }
    user.push_str(&format!(
        "Now: {}\n\nSearch:\n<search>\n{}\n</search>",
        request.now,
        request.description.trim()
    ));
    if let (Some(rejected), Some(error)) = (&request.rejected, &request.error) {
        user.push_str(&format!(
            "\n\nYour previous answer is invalid ({}):\n{}\nFix it.",
            error.trim(),
            bounded(rejected.trim(), 4_000)
        ));
    }
    Prompt {
        system,
        user,
        max_tokens: 2000,
        effort: "low",
    }
}

/* ── Analyse d'une sélection ─────────────────────────────────────────────── */

/// Évènements à analyser : lignes sélectionnées, ou erreurs de la vue filtrée.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SummaryRequest {
    #[serde(flatten)]
    pub options: AiOptions,
    /// Nom de la vue (fichiers ouverts).
    #[serde(default)]
    pub view: String,
    /// `selection` : lignes choisies ; `errors` : erreurs de la vue filtrée.
    #[serde(default)]
    pub scope: String,
    /// Une ligne par évènement : heure, niveau, source, message.
    pub events: Vec<String>,
    /// Nombre total d'évènements concernés (`events` peut n'en être qu'une partie).
    #[serde(default)]
    pub total: usize,
    /// Question de l'utilisateur, facultative.
    #[serde(default)]
    pub question: String,
}

/// Consigne et message pour analyser des évènements.
pub fn summary_prompt(request: &SummaryRequest) -> Prompt {
    let system = format!(
        "You analyse events of log files for a developer in Loginu, a desktop log viewer.\n\
         Rules:\n\
         - Answer in {language}, in Markdown: short paragraphs, `-` lists, **bold**, `code`; \
         `### ` headings for sections. No preamble.\n\
         - Without a question: sections Summary (what happened, in two or three sentences), \
         Timeline (the key moments, with their time), Likely cause, Next steps (concrete \
         checks, most useful first). Skip a section that has nothing useful.\n\
         - With a question: answer it directly, from these events.\n\
         - Group repeated events (\"42 × Connection refused to db:5432 between 10:02 and \
         10:05\") rather than listing them.\n\
         {LOG_RULES}",
        language = request.options.language,
    );
    let budget = request.options.provider.budget();
    let scope = if request.scope == "errors" {
        "errors and warnings of the filtered view"
    } else {
        "events selected by the developer"
    };
    let mut user = String::new();
    if !request.view.trim().is_empty() {
        user.push_str(&format!("View: {}\n", request.view.trim()));
    }
    let total = request.total.max(request.events.len());
    user.push_str(&format!(
        "Events: {scope}, {} sent out of {total}.\n<events>\n{}</events>",
        request.events.len(),
        bounded_lines(&request.events, budget * 3 / 4)
    ));
    if !request.question.trim().is_empty() {
        user.push_str(&format!(
            "\n\nQuestion:\n<question>\n{}\n</question>",
            request.question.trim()
        ));
    }
    Prompt {
        system,
        user,
        max_tokens: 6000,
        effort: "medium",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cle_compatible_jamais_envoyee_ailleurs() {
        // Aucun réseau : refusé avant tout envoi (correctif repris de Gitsune).
        let client = test_client();
        for provider in [Provider::Compatible, Provider::Local, Provider::Copilot] {
            let error = tauri::async_runtime::block_on(check_key(&client, provider, "cle-fictive"))
                .unwrap_err();
            assert_eq!(error.code, loginu_core::ErrorCode::AiProvider);
        }
    }

    fn test_client() -> reqwest::Client {
        install_tls();
        reqwest::Client::new()
    }

    fn text(event: Event) -> Option<String> {
        match event {
            Event::Text(text) => Some(text),
            _ => None,
        }
    }

    fn code(event: Event) -> Option<loginu_core::ErrorCode> {
        match event {
            Event::Fail(error) => Some(error.code),
            _ => None,
        }
    }

    #[test]
    fn flux_anthropic() {
        assert_eq!(
            text(parse_anthropic(
                "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"feat: \"}}\n\n"
            )),
            Some("feat: ".into())
        );
        assert!(matches!(
            parse_anthropic(
                "data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"}}"
            ),
            Event::Other
        ));
        assert_eq!(
            code(parse_anthropic("data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"refusal\",\"stop_details\":{\"category\":\"cyber\"}}}")),
            Some(loginu_core::ErrorCode::AiRefused)
        );
        assert_eq!(
            code(parse_anthropic("event: error\ndata: {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}")),
            Some(loginu_core::ErrorCode::AiBusy)
        );
        // Pensée et événements sans texte : ignorés.
        assert!(matches!(
            parse_anthropic("data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"\"}}"),
            Event::Other
        ));
        assert!(matches!(
            parse_anthropic("event: ping\ndata: {\"type\":\"ping\"}"),
            Event::Other
        ));
    }

    #[test]
    fn flux_openai() {
        assert_eq!(
            text(parse_openai("event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"item_id\":\"msg\",\"output_index\":0,\"content_index\":0,\"delta\":\"Hi\",\"sequence_number\":4}")),
            Some("Hi".into())
        );
        assert_eq!(
            code(parse_openai(
                "data: {\"type\":\"response.refusal.done\",\"refusal\":\"non\"}"
            )),
            Some(loginu_core::ErrorCode::AiRefused)
        );
        assert_eq!(
            code(parse_openai("data: {\"type\":\"response.failed\",\"response\":{\"error\":{\"code\":\"server_error\",\"message\":\"oups\"}}}")),
            Some(loginu_core::ErrorCode::AiBusy)
        );
        assert_eq!(
            code(parse_openai("data: {\"type\":\"error\",\"code\":\"ERR\",\"message\":\"Something went wrong\",\"param\":null}")),
            Some(loginu_core::ErrorCode::AiProvider)
        );
        assert!(matches!(
            parse_openai("data: {\"type\":\"response.created\"}"),
            Event::Other
        ));
    }

    #[test]
    fn flux_local() {
        let delta = |content: &str| {
            format!(r#"data: {{"choices":[{{"index":0,"delta":{{"content":"{content}"}}}}]}}"#)
        };
        assert_eq!(text(parse_chat(&delta("Bon"))).as_deref(), Some("Bon"));
        // Réflexion à part (LM Studio, Ollama) et fin du flux : rien à afficher.
        let reasoning = r#"data: {"choices":[{"delta":{"reasoning_content":"hmm"}}]}"#;
        assert!(text(parse_chat(reasoning)).is_none());
        assert!(text(parse_chat("data: [DONE]")).is_none());
        assert!(text(parse_chat(&delta(""))).is_none());
        assert_eq!(
            code(parse_chat(r#"data: {"error":"Model unloaded"}"#)),
            Some(loginu_core::ErrorCode::AiProvider)
        );
        let filtered = r#"data: {"choices":[{"delta":{},"finish_reason":"content_filter"}]}"#;
        assert_eq!(
            code(parse_chat(filtered)),
            Some(loginu_core::ErrorCode::AiRefused)
        );
    }

    #[test]
    fn serveur_local() {
        assert_eq!(
            local_endpoint(Some(" http://localhost:1234/v1/ ")).unwrap(),
            "http://localhost:1234/v1"
        );
        for bad in [
            None,
            Some(""),
            Some("localhost:1234"),
            Some("http://"),
            Some("file:///x"),
        ] {
            assert_eq!(
                local_endpoint(bad).unwrap_err().code,
                loginu_core::ErrorCode::AiServerUnreachable
            );
        }
        let url = "http://localhost:11434/v1";
        // Ollama : modèle à télécharger ; LM Studio : modèle non chargé.
        let ollama = r#"{"error":{"message":"model \"qwen3\" not found, try pulling it first"}}"#;
        assert_eq!(
            local_http_error(url, "qwen3", 404, ollama).code,
            loginu_core::ErrorCode::AiModelMissing
        );
        assert_eq!(
            local_http_error(url, "qwen3", 400, r#"{"error":"No models loaded."}"#).code,
            loginu_core::ErrorCode::AiModelMissing
        );
        let long = r#"{"error":"The number of tokens to keep from the initial prompt is greater than the context length"}"#;
        assert_eq!(
            local_http_error(url, "qwen3", 400, long).code,
            loginu_core::ErrorCode::AiContextExceeded
        );
        assert_eq!(
            local_http_error(url, "qwen3", 500, "boom").code,
            loginu_core::ErrorCode::AiProvider
        );
        // Point d'accès compatible OpenAI : clé refusée.
        let rejected = local_http_error(
            "https://api.mistral.ai/v1",
            "mistral-small-latest",
            401,
            r#"{"message":"Unauthorized"}"#,
        );
        assert_eq!(rejected.code, loginu_core::ErrorCode::AiKeyRejected);
        assert_eq!(
            local_http_error(url, "qwen3", 403, "").code,
            loginu_core::ErrorCode::AiKeyRejected
        );
        let client = test_client();
        let prompt = Prompt {
            system: "s".into(),
            user: "u".into(),
            max_tokens: 100,
            effort: "low",
        };
        let built = local_request(&client, url, None, "qwen3", &prompt)
            .build()
            .unwrap();
        assert_eq!(
            built.url().as_str(),
            "http://localhost:11434/v1/chat/completions"
        );
        assert!(built.headers().get("authorization").is_none());
        let body: Value =
            serde_json::from_slice(built.body().unwrap().as_bytes().unwrap()).unwrap();
        assert_eq!(body["messages"][0]["role"], "system");
        assert_eq!(body["messages"][1]["content"], "u");
        assert_eq!(body["stream"], true);
        // Point d'accès compatible OpenAI : la clé part dans l'en-tête `Authorization`.
        let keyed = local_request(
            &client,
            "https://openrouter.ai/api/v1",
            Some("cle-de-test"),
            "m",
            &prompt,
        )
        .build()
        .unwrap();
        assert_eq!(
            keyed.url().as_str(),
            "https://openrouter.ai/api/v1/chat/completions"
        );
        assert_eq!(
            keyed.headers()["authorization"].to_str().unwrap(),
            "Bearer cle-de-test"
        );
    }

    /// Bout en bout contre un faux serveur local : texte en flux (accent coupé entre deux
    /// paquets), liste des modèles, serveur arrêté.
    #[test]
    fn serveur_local_de_bout_en_bout() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}/v1", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming().take(2) {
                let mut stream = stream.unwrap();
                let mut request = [0u8; 4096];
                let n = stream.read(&mut request).unwrap();
                let request = String::from_utf8_lossy(&request[..n]).to_string();
                if request.starts_with("GET /v1/models") {
                    let body = r#"{"data":[{"id":"qwen3-8b"},{"id":"Gemma-3"},{"id":"nomic-embed-text"}]}"#;
                    let _ = write!(
                        stream,
                        "HTTP/1.1 200 OK\r\ncontent-length: {}\r\n\r\n{body}",
                        body.len()
                    );
                    continue;
                }
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n",
                );
                let event = "data: {\"choices\":[{\"delta\":{\"content\":\"fix: corrigé\"}}]}\n\n";
                let (a, b) = event.as_bytes().split_at(event.find('é').unwrap() + 1);
                let _ = stream.write_all(a);
                let _ = stream.flush();
                std::thread::sleep(std::time::Duration::from_millis(20));
                let _ = stream.write_all(b);
                let _ = stream.write_all(b"data: [DONE]\n\n");
            }
        });
        let client = local_client();
        let models =
            tauri::async_runtime::block_on(local_models(&client, &endpoint, None)).unwrap();
        assert_eq!(models, ["Gemma-3", "qwen3-8b"]);
        let prompt = Prompt {
            system: "s".into(),
            user: "u".into(),
            max_tokens: 100,
            effort: "low",
        };
        let mut chunks = Vec::new();
        let cancel = AtomicBool::new(false);
        let text = tauri::async_runtime::block_on(complete_local(
            &client,
            &endpoint,
            None,
            "qwen3-8b",
            &prompt,
            &cancel,
            |t| chunks.push(t.to_string()),
        ))
        .unwrap();
        assert_eq!(text.text, "fix: corrigé");
        assert_eq!(chunks, ["fix: corrigé"]);
        // Plus personne n'écoute : serveur injoignable.
        let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let gone = format!("http://{}/v1", closed.local_addr().unwrap());
        drop(closed);
        let error = tauri::async_runtime::block_on(local_models(&client, &gone, None)).unwrap_err();
        assert_eq!(error.code, loginu_core::ErrorCode::AiServerUnreachable);
    }

    #[test]
    fn flux_gemini() {
        assert_eq!(
            text(parse_gemini("data: {\"candidates\":[{\"content\":{\"role\":\"model\",\"parts\":[{\"text\":\"réflexion\",\"thought\":true},{\"text\":\"feat: a\"}]}}]}")),
            Some("feat: a".into())
        );
        assert_eq!(
            code(parse_gemini(
                "data: {\"promptFeedback\":{\"blockReason\":\"SAFETY\"}}"
            )),
            Some(loginu_core::ErrorCode::AiRefused)
        );
        assert_eq!(
            code(parse_gemini(
                "data: {\"candidates\":[{\"finishReason\":\"PROHIBITED_CONTENT\"}]}"
            )),
            Some(loginu_core::ErrorCode::AiRefused)
        );
        assert!(matches!(
            parse_gemini(
                "data: {\"candidates\":[{\"content\":{\"parts\":[]},\"finishReason\":\"STOP\"}]}"
            ),
            Event::Other
        ));
    }

    #[test]
    fn erreurs_http() {
        assert_eq!(
            http_error(
                Provider::Anthropic,
                401,
                r#"{"error":{"type":"authentication_error","message":"invalid x-api-key"}}"#
            )
            .code,
            loginu_core::ErrorCode::AiKeyRejected
        );
        assert_eq!(
            http_error(Provider::Anthropic, 529, "").code,
            loginu_core::ErrorCode::AiBusy
        );
        assert_eq!(
            http_error(
                Provider::Gemini,
                400,
                r#"{"error":{"code":400,"message":"API key not valid.","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}"#
            )
            .code,
            loginu_core::ErrorCode::AiKeyRejected
        );
        assert_eq!(
            http_error(Provider::Openai, 500, "").code,
            loginu_core::ErrorCode::AiProvider
        );
    }

    #[test]
    fn corps_de_requete() {
        let client = test_client();
        let prompt = Prompt {
            system: "s".into(),
            user: "u".into(),
            max_tokens: 100,
            effort: "low",
        };
        let body = |provider, model| -> Value {
            let req = request(&client, provider, "k", model, &prompt)
                .build()
                .unwrap();
            serde_json::from_slice(req.body().unwrap().as_bytes().unwrap()).unwrap()
        };
        let haiku = body(Provider::Anthropic, "claude-haiku-5-5");
        assert_eq!(haiku["output_config"]["effort"], "low");
        assert!(haiku.get("fallbacks").is_none());
        // Aucun paramètre d'échantillonnage (refusés par la version 2026-10-21).
        assert!(haiku.get("temperature").is_none());
        assert_eq!(
            body(Provider::Anthropic, "claude-opus-5-5")["fallbacks"],
            "default"
        );
        let openai = body(Provider::Openai, "gpt-6-luna");
        assert_eq!(openai["instructions"], "s");
        assert_eq!(openai["store"], false);
        assert_eq!(openai["reasoning"]["effort"], "low");
        let gemini = body(Provider::Gemini, "gemini-3.8-flash");
        assert_eq!(gemini["systemInstruction"]["parts"][0]["text"], "s");
        assert_eq!(gemini["contents"][0]["parts"][0]["text"], "u");
        let url = request(&client, Provider::Gemini, "k", "gemini-3.8-flash", &prompt)
            .build()
            .unwrap()
            .url()
            .to_string();
        assert!(url.ends_with("/models/gemini-3.8-flash:streamGenerateContent?alt=sse"));
    }

    #[test]
    fn fin_des_evenements() {
        assert_eq!(event_end(b"data: a\n\ndata: b"), Some((7, 2)));
        assert_eq!(event_end(b"data: a\r\n\r\nx"), Some((7, 4)));
        assert_eq!(event_end(b"data: \xc3"), None);
    }

    fn options(provider: Provider) -> AiOptions {
        AiOptions {
            provider,
            model: "claude-haiku-5-5".into(),
            endpoint: None,
            language: "French".into(),
        }
    }

    #[test]
    fn consigne_de_l_explication() {
        let request = ExplainRequest {
            options: options(Provider::Anthropic),
            source: "app.log".into(),
            format: "Serilog".into(),
            fields: vec!["level: ERROR".into(), "logger: Db".into()],
            raw: "ERROR Connection refused (password=••••••)".into(),
            before: vec!["INFO Starting".into(), "WARN Retry 1/3".into()],
        };
        let prompt = explain_prompt(&request);
        assert!(prompt.system.contains("Answer in French"));
        assert!(prompt.system.contains("••••••"));
        assert!(prompt
            .user
            .starts_with("Source: app.log\nFormat: Serilog\n"));
        assert!(prompt
            .user
            .contains("<columns>\nlevel: ERROR\nlogger: Db\n</columns>"));
        assert!(prompt.user.contains("<event>\nERROR Connection refused"));
        assert!(prompt
            .user
            .ends_with("INFO Starting\nWARN Retry 1/3\n</before>"));
        // Évènement trop long pour un modèle local : coupé et signalé.
        let long = ExplainRequest {
            options: options(Provider::Local),
            raw: "x".repeat(LOCAL_BUDGET),
            ..request
        };
        assert!(explain_prompt(&long).user.contains("[… truncated]"));
    }

    #[test]
    fn consigne_de_la_recherche() {
        let mut request = FilterRequest {
            options: options(Provider::Openai),
            description: "  les erreurs de paiement depuis 9 h ".into(),
            columns: vec![
                FilterColumn {
                    name: "level".into(),
                    values: vec!["ERROR".into(), "INFO".into()],
                },
                FilterColumn {
                    name: "logger".into(),
                    values: vec![],
                },
            ],
            first: Some("2026-10-25T08:00:00+02:00".into()),
            last: Some("2026-10-25T12:00:00+02:00".into()),
            now: "2026-10-25T12:30:00+02:00".into(),
            rejected: None,
            error: None,
        };
        let prompt = filter_prompt(&request);
        assert!(prompt.system.contains("`@text`"));
        assert!(prompt.system.contains("in French"));
        assert!(prompt
            .user
            .contains("- level: \"ERROR\", \"INFO\"\n- logger\n"));
        assert!(prompt
            .user
            .contains("Logs from 2026-10-25T08:00:00+02:00 to"));
        assert!(prompt
            .user
            .ends_with("<search>\nles erreurs de paiement depuis 9 h\n</search>"));
        request.rejected = Some("{\"filters\":[{\"column\":\"nope\"}]}".into());
        request.error = Some("unknown column nope".into());
        let retry = filter_prompt(&request);
        assert!(retry.user.contains("is invalid (unknown column nope)"));
        assert_eq!(retry.effort, "low");
    }

    #[test]
    fn consigne_de_l_analyse() {
        let events: Vec<String> = (0..5_000)
            .map(|i| format!("10:{:02} ERROR Connection refused {i}", i % 60))
            .collect();
        let request = SummaryRequest {
            options: options(Provider::Local),
            view: "api.log".into(),
            scope: "errors".into(),
            events,
            total: 12_000,
            question: String::new(),
        };
        let prompt = summary_prompt(&request);
        assert!(prompt.system.contains("Likely cause"));
        assert!(prompt
            .user
            .contains("errors and warnings of the filtered view, 5000 sent out of 12000"));
        // Trop d'évènements pour le budget : les suivants sont comptés, pas envoyés.
        assert!(prompt.user.contains("more events not sent]"));
        assert!(prompt.user.len() < LOCAL_BUDGET + 1_000);
        assert!(!prompt.user.contains("<question>"));
        let asked = SummaryRequest {
            question: " Pourquoi ? ".into(),
            scope: "selection".into(),
            ..request
        };
        let prompt = summary_prompt(&asked);
        assert!(prompt.user.contains("events selected by the developer"));
        assert!(prompt.user.ends_with("<question>\nPourquoi ?\n</question>"));
    }
}
