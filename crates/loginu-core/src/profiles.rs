//! Profils intégrés : formats reconnus d'emblée, dans l'ordre de détection (à score égal,
//! le premier l'emporte). Source unique des motifs : l'interface lit leur copie générée
//! (`src/lib/builtin.json`, voir [`builtin_json`]) au lieu de les recopier.

use serde::Serialize;

use crate::parser::{CustomColumn, FormatKind, ParserConfig, RAW_SOURCE};

/// Identifiant du profil « texte brut » : repli quand aucun format ne convient.
pub const RAW_PROFILE_ID: &str = "raw";

/// Profil intégré : identifiant (nom traduit par l'interface), configuration et exemple de
/// ligne (essai du motif dans les réglages).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuiltinProfile {
    pub id: String,
    #[serde(flatten)]
    pub parser: ParserConfig,
    pub sample: String,
}

impl BuiltinProfile {
    fn new(id: &str, format: FormatKind, pattern: &str, multiline: bool) -> Self {
        Self {
            id: id.to_owned(),
            parser: ParserConfig {
                format,
                pattern: pattern.to_owned(),
                multiline,
                ..Default::default()
            },
            sample: String::new(),
        }
    }

    fn column(mut self, name: &str, source: &str, pattern: &str) -> Self {
        self.parser.custom_columns.push(CustomColumn {
            name: name.to_owned(),
            source: source.to_owned(),
            pattern: pattern.to_owned(),
        });
        self
    }

    fn default_level(mut self, level: &str) -> Self {
        level.clone_into(&mut self.parser.default_level);
        self
    }

    fn sample(mut self, sample: &str) -> Self {
        sample.clone_into(&mut self.sample);
        self
    }
}

/// Format découpé ligne à ligne par une regex.
fn regex(id: &str, pattern: &str, multiline: bool) -> BuiltinProfile {
    BuiltinProfile::new(id, FormatKind::Regex, pattern, multiline)
}

/// Format décodé par le moteur (JSON, W3C, syslog…).
fn decoded(id: &str, format: FormatKind) -> BuiltinProfile {
    BuiltinProfile::new(id, format, "", false)
}

/// Champ `ExceptionManager.<clé>: valeur` des journaux d'exceptions.
fn exception_field(key: &str) -> String {
    format!(r"ExceptionManager\.{key}: (?<value>[^\n]*)")
}

/// Profils intégrés, dans l'ordre de détection.
pub fn builtin_profiles() -> Vec<BuiltinProfile> {
    vec![
        decoded("log4j-xml", FormatKind::Log4jXml)
        .sample("<log4j:event logger=\"My.App\" timestamp=\"1718536800000\" level=\"INFO\" thread=\"1\">…"),
        decoded("iis", FormatKind::W3c)
        .sample("#Fields: date time s-ip cs-method cs-uri-stem sc-status time-taken"),
        decoded("json", FormatKind::Json)
        .sample("{\"@t\":\"2026-10-19T09:41:02.123Z\",\"@mt\":\"Commande {OrderId} créée\",\"OrderId\":4242}"),
        regex("exception-management", r#"^-{3,} Exception Log Entry -{3,}\s*$"#, true)
        .default_level("ERROR")
        .column("timestamp", RAW_SOURCE, &exception_field("TimeStamp"))
        .column("message", RAW_SOURCE, r#"Entry -+[^\n]*\n(?<value>[^\n]*)"#)
        .column("exceptionType", RAW_SOURCE, r#"Exception Type: (?<value>[^\n]*)"#)
        .column("machine", RAW_SOURCE, &exception_field("MachineName"))
        .column("appDomain", RAW_SOURCE, &exception_field("AppDomainName"))
        .column("identity", RAW_SOURCE, &exception_field("ThreadIdentity"))
        .sample("------- Exception Log Entry ------- "),
        // Spring Boot (logback par défaut) : `--- [application] [thread] logger : message`. Avant le
        // format générique, qui reconnaîtrait aussi ces lignes (moins bien découpées).
        regex("spring-boot", r#"^(?<timestamp>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}[.,]\d{3}(?:Z|[+-]\d{2}:?\d{2})?)\s+(?<level>TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\s+(?<pid>\d+) --- (?:\[(?<application>[^\]]*)\] )?\[\s*(?<thread>[^\]]*)\] (?<logger>\S+)\s*: (?<message>.*)$"#, true)
        .sample("2026-10-19T09:41:02.118+02:00  WARN 2211 --- [commandes] [nio-8080-exec-3] c.a.commandes.web.CommandeController     : Requête lente"),
        regex("generic", r#"^(?<timestamp>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+\[?(?<level>TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL|CRITICAL)\]?\s+(?:\[(?<thread>[^\]]+)\]\s+)?(?:(?<logger>[\w.$:-]+)\s+-\s+)?(?<message>.*)$"#, true)
        .column("user", RAW_SOURCE, r#"user=(?<value>\w+)"#)
        .sample("2026-10-19 09:41:02.123 INFO  [worker-3] com.acme.orders.OrderService - Commande 4242 créée pour user=alice en 42ms"),
        regex("serilog", r#"^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+ [+-]\d{2}:\d{2}) \[(?<level>VRB|DBG|INF|WRN|ERR|FTL)\] (?<message>.*)$"#, true)
        .sample("2026-10-19 09:41:02.123 +02:00 [INF] Application démarrée en 1240 ms"),
        regex("nlog", r#"^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+)\|(?<level>\w+)\|(?<logger>[^|]*)\|(?<message>.*)$"#, true)
        .sample("2026-10-19 09:41:02.1234|WARN|Acme.Orders.OrderService|Stock faible pour 42"),
        // log4net (PatternLayout courant : `%date [%thread] %-5level %logger [%property{NDC}] -
        // %message`), et logback avec la date : le thread est avant le niveau.
        regex("log4net", r#"^(?<timestamp>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}[,.]\d{3}) \[(?<thread>[^\]]+)\] (?<level>[A-Z]+) +(?<logger>\S+)(?: \[[^\]]*\]| \(null\))? - (?<message>.*)$"#, true)
        .sample("2026-10-19 09:41:02,123 [12] INFO  Acme.Orders.OrderService [(null)] - Commande 4242 créée"),
        // Console ASP.NET Core (`AddSimpleConsole`) : `info: Catégorie[EventId]`, puis le message
        // sur les lignes suivantes, en retrait (ou sur la même ligne avec `SingleLine`). Les
        // portées (`IncludeScopes`) sont des lignes `=> …` avant le message.
        regex("aspnetcore", r#"^(?:(?<timestamp>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+)?(?<level>trce|dbug|info|warn|fail|crit): (?<logger>[^\s\[]+)\[(?<eventId>\d+)\]"#, true)
        .column("scope", RAW_SOURCE, r#"\n[ \t]+=> (?<value>[^\r\n]*)"#)
        .column("message", RAW_SOURCE, r#"^[^\n]*?\[\d+\](?:\r?\n[ \t]+=> [^\n]*)*(?:[ \t]+|\r?\n[ \t]+)(?<value>[\s\S]*?)\s*$"#)
        .sample("info: Microsoft.Hosting.Lifetime[14]\n      Now listening on: http://localhost:5000"),
        // ERRORLOG de SQL Server (UTF-16, lu grâce à son BOM) : date au centième, processus
        // (spid, Logon, Backup, Server…), message. Pas de niveau : ERROR pour les lignes
        // « Error: N, Severity: S » de gravité 11 et plus, INFO sinon.
        regex("sqlserver", r#"^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{2}) (?<process>\S+)\s+(?<message>.*)$"#, true)
        .default_level("INFO")
        .column("level", "message", r#"^(?<value>Error): \d+, Severity: (?:1[1-9]|2\d)\b"#)
        .column("errorNumber", "message", r#"^Error: (?<value>\d+),"#)
        .column("severity", "message", r#"Severity: (?<value>\d+)"#)
        .sample("2026-10-19 08:12:44.31 Logon       Error: 18456, Severity: 14, State: 8."),
        // Journal d'erreurs de Nginx : `date [niveau] pid#tid: *connexion message`.
        regex("nginx-error", r#"^(?<timestamp>\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2}) \[(?<level>\w+)\] (?<pid>\d+)#(?<tid>\d+): (?:\*(?<connection>\d+) )?(?<message>.*)$"#, false)
        .sample("2026/10/19 09:41:03 [error] 2212#2212: *21 connect() failed (111: Connection refused) while connecting to upstream"),
        // Journal d'erreurs d'Apache 2.2 et 2.4 : `[date ctime] [module:niveau] [pid …] [client …]`.
        regex("apache-error", r#"^\[(?<timestamp>\w{3} \w{3} \d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)? \d{4})\] \[(?:(?<module>[\w-]+):)?(?<level>\w+)\] (?:\[pid (?<pid>\d+)(?::tid \d+)?\] )?(?:\[client (?<client>[^\]]+)\] )?(?<message>.*)$"#, true)
        .sample("[Mon Oct 19 09:41:02.118000 2026] [proxy:warn] [pid 1410:tid 140230] [client 10.0.0.15:52114] AH01144: No protocol handler"),
        // PostgreSQL (`log_line_prefix = '%m [%p] '`, avec `%q%u@%d` facultatif). DETAIL, HINT,
        // STATEMENT et CONTEXT ne sont pas des niveaux : rattachés à l'évènement qu'ils précisent.
        regex("postgresql", r#"^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?(?: [A-Z]{2,5}| [+-]\d{2}(?::?\d{2})?)?) \[(?<pid>\d+)\](?: (?<user>[^@\s]*)@(?<database>\S*))? (?<level>DEBUG[1-5]|LOG|INFO|NOTICE|WARNING|ERROR|FATAL|PANIC):  (?<message>.*)$"#, true)
        .sample("2026-10-19 09:41:03.502 CEST [1531] app@boutique ERROR:  duplicate key value violates unique constraint"),
        // MySQL 8 : `horodatage thread [niveau] [MY-code] [sous-système] message`.
        regex("mysql", r#"^(?<timestamp>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})) (?<thread>\d+) \[(?<level>\w+)\] \[(?<code>MY-\d+)\] \[(?<subsystem>\w+)\] (?<message>.*)$"#, true)
        .sample("2026-10-19T07:41:01.250000Z 0 [Warning] [MY-010068] [Server] CA certificate ca.pem is self signed."),
        // Python `logging` : `%(asctime)s - %(name)s - %(levelname)s - %(message)s` (tracebacks
        // rattachés), puis le format de `basicConfig` sans date : `NIVEAU:logger:message`.
        regex("python", r#"^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2},\d{3}) - (?<logger>\S+) - (?<level>DEBUG|INFO|WARNING|ERROR|CRITICAL) - (?<message>.*)$"#, true)
        .sample("2026-10-19 09:41:02,118 - exporteur.collecte - WARNING - Cible lente : srv-db-01"),
        regex("python-basic", r#"^(?<level>DEBUG|INFO|WARNING|ERROR|CRITICAL):(?<logger>[^:\s]+):(?<message>.*)$"#, true)
        .sample("WARNING:purge.fichiers:12 fichiers verrouillés ignorés"),
        // CBS.log et DISM.log (maintenance et mises à jour de Windows).
        regex("cbs", r#"^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}), (?<level>\w+)\s+(?<component>\S+)\s+(?<message>.*)$"#, true)
        .sample("2026-10-19 09:41:05, Error                 CBS    Failed to resolve package [HRESULT = 0x800f081f - CBS_E_SOURCE_MISSING]"),
        regex("access", r#"^(?<ip>\S+) \S+ (?<user>\S+) \[(?<timestamp>[^\]]+)\] "(?<method>\S+) (?<path>\S+)[^"]*" (?<status>\d{3}) (?<bytes>\S+)(?: "(?<referer>[^"]*)" "(?<agent>[^"]*)")?"#, false)
        .sample("192.168.1.20 - - [19/Oct/2026:09:41:02 +0200] \"GET /api/orders HTTP/1.1\" 200 5123 \"-\" \"Mozilla/5.0\""),
        // `journalctl -o short-iso` (et `short-iso-precise`), et le format de fichier de rsyslog
        // à horodatage ISO (`RSYSLOG_FileFormat`) : `date hôte programme[pid]: message`. Les lignes
        // de suite d'un message sont en retrait ; les marqueurs `-- Boot … --` sont des évènements.
        // journalctl n'écrit pas le niveau : il est lu en tête du message quand il y figure
        // (`fail: …` de la console .NET, `[ERROR] …`).
        regex("journalctl-short", r#"^(?:(?<timestamp>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})) (?<host>\S+) (?<process>[^:\[]+?)(?:\[(?<pid>\d+)\])?: |-- )(?<message>.*)$"#, true)
        .column("level", "message", r#"^\[?(?<value>TRACE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|FATAL|CRITICAL|trace|debug|info|notice|warn|warning|error|fatal|critical|trce|dbug|fail|crit)\b"#)
        .sample("2026-10-19T09:41:02+0200 srv-01 sshd[1234]: Accepted publickey for admin"),
        regex("syslog", r#"^(?<timestamp>\w{3}\s+\d+ \d{2}:\d{2}:\d{2}) (?<host>\S+) (?<process>[^:\[]+)(?:\[(?<pid>\d+)\])?: (?<message>.*)$"#, false)
        .sample("Oct 19 09:41:02 srv-01 sshd[1234]: Accepted publickey for admin"),
        // Syslog RFC 5424 : décodé par le moteur (priorité → niveau et facility, données
        // structurées → colonnes `id:param`).
        decoded("syslog5424", FormatKind::Syslog5424)
        .sample("<165>1 2026-10-19T09:41:02.003+02:00 srv-01 commandes 3120 HTTP [requete@32473 traceId=\"9a8b\"] Commande lue"),
        // Export du journal systemd (`journalctl -o export`) : décodé par le moteur, en octets
        // (champs binaires). Avant logfmt, dont les lignes `NOM=valeur` ressemblent aux siennes.
        decoded("journald-export", FormatKind::JournalExport)
        .sample("__REALTIME_TIMESTAMP=1792395661250021"),
        // Profils CPU (speedscope, Chrome trace, `.cpuprofile`) : convertis par le moteur en
        // piles échantillonnées, pour le panneau Profil.
        decoded("cpu-profile", FormatKind::CpuProfile)
        .sample("{\"$schema\":\"https://www.speedscope.app/file-format-schema.json\", …}"),
        // Traces réseau des navigateurs (HAR, onglet Réseau des DevTools) : converties par le
        // moteur, une requête par évènement (durée, statut, en-têtes, corps).
        decoded("har", FormatKind::Har)
        .sample("{\"log\":{\"version\":\"1.2\",\"creator\":{\"name\":\"WebInspector\"},\"entries\":[…]}}"),
        // logfmt et Kubernetes CRI : décodés par le moteur. Le contenu d'une ligne CRI (comme le
        // champ `log` du Docker json-file) est lu en JSON ou en logfmt s'il l'est.
        decoded("logfmt", FormatKind::Logfmt)
        .sample("time=2026-10-19T09:41:02.118+02:00 level=warn msg=\"Cible lente\" target=srv-db-01"),
        decoded("cri", FormatKind::Cri)
        .sample("2026-10-19T07:41:03.502000000Z stdout F level=warn msg=\"Nouvelle tentative\" attempt=2"),
        regex("raw", r#""#, false)
        .sample("Une ligne quelconque"),
    ]
}

/// Données du moteur reprises telles quelles par l'interface (`src/lib/builtin.json`) :
/// niveaux communs et noms de chaque niveau, profils intégrés.
pub fn builtin_json() -> String {
    let levels: serde_json::Map<String, serde_json::Value> = crate::level::LEVEL_NAMES
        .iter()
        .map(|(level, names)| ((*level).to_owned(), serde_json::json!(names)))
        .collect();
    let data = serde_json::json!({
        "levels": levels,
        "profiles": builtin_profiles(),
    });
    let mut json = serde_json::to_string_pretty(&data).unwrap_or_default();
    json.push('\n');
    json
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn builtin_patterns_compile_and_ids_are_unique() {
        let profiles = builtin_profiles();
        let mut ids = std::collections::HashSet::new();
        for profile in &profiles {
            assert!(ids.insert(profile.id.as_str()), "{}", profile.id);
            assert!(!profile.sample.is_empty(), "{}", profile.id);
            if !profile.parser.pattern.is_empty() {
                assert!(
                    regex::Regex::new(&profile.parser.pattern).is_ok(),
                    "{}",
                    profile.id
                );
            }
        }
        assert_eq!(profiles.last().map(|p| p.id.as_str()), Some(RAW_PROFILE_ID));
    }

    /// La copie lue par l'interface est à jour. `LOGINU_BLESS=1 cargo test -p loginu-core`
    /// la régénère.
    #[test]
    fn interface_copy_is_up_to_date() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src/lib/builtin.json");
        let expected = builtin_json();
        if std::env::var_os("LOGINU_BLESS").is_some() {
            std::fs::write(&path, &expected).unwrap();
        }
        let actual = std::fs::read_to_string(&path).unwrap_or_default();
        assert!(
            actual == expected,
            "src/lib/builtin.json n'est pas à jour : LOGINU_BLESS=1 cargo test -p loginu-core"
        );
    }
}
