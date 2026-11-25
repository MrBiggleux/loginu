//! Aides IA de Loginu : explication d'un évènement, recherche décrite en langage naturel et
//! analyse d'une sélection, rédigées par le modèle choisi dans Réglages › IA. Seules les
//! consignes sont ici : fournisseurs (Claude, OpenAI, Gemini, GitHub Copilot CLI, modèle
//! local, point d'accès compatible OpenAI), flux, annulation et clés viennent du kit du
//! Bestiaire (`bestiaire-ai`, commandes dans `assist.rs`). Un défaut de la couche se corrige
//! dans le dépôt `bestiaire`.
//!
//! Seul ce que l'utilisateur demande est envoyé (l'évènement, la sélection, les noms des
//! colonnes), après masquage des secrets par l'interface (`redact` de `@bestiaire/ai`).

use bestiaire_ai::prompt::{bounded, bounded_lines, MASK_RULE};
use bestiaire_ai::{AiOptions, Effort, Prompt};
use serde::Deserialize;

/// Règles communes : masquage (règle du kit), réponse factuelle.
const FACTUAL_RULE: &str = "Stay factual: base the answer on the log lines given; say so when \
they are not enough to conclude. Never invent file names, hosts or error codes that do not \
appear in the logs.";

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
         - {MASK_RULE}\n\
         - {FACTUAL_RULE}",
        language = request.options.language(),
    );
    let budget = request.options.target.provider.input_budget();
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
    Prompt::new(system, user).max_tokens(4000)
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
        language = request.options.language(),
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
    Prompt::new(system, user)
        .max_tokens(2000)
        .effort(Effort::Low)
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
         - {MASK_RULE}\n\
         - {FACTUAL_RULE}",
        language = request.options.language(),
    );
    let budget = request.options.target.provider.input_budget();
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
    Prompt::new(system, user).max_tokens(6000)
}

#[cfg(test)]
mod tests {
    use bestiaire_ai::{Provider, Target, LOCAL_BUDGET};

    use super::*;

    fn options(provider: Provider) -> AiOptions {
        AiOptions {
            target: Target::new(provider, "claude-haiku-5-5"),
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
        assert_eq!(retry.effort, Effort::Low);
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
        assert!(prompt.user.contains("more lines not sent]"));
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
