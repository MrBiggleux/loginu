//! Détection automatique du format d'un fichier parmi des profils candidats.

use std::collections::HashMap;
use std::fs::File;
use std::io::{self, Read};
use std::path::Path;
use std::sync::Mutex;

use regex::Regex;

use crate::parser::{FormatKind, ParserConfig};

const SAMPLE_BYTES: u64 = 64 * 1024;
const SAMPLE_LINES: usize = 200;

/// Score d'un profil sur un échantillon de lignes (0 à 1).
fn score(config: &ParserConfig, text: &str, lines: &[&str]) -> f64 {
    let start = text.trim_start();
    match config.format {
        FormatKind::Log4jXml => f64::from(u8::from(start.starts_with("<log4j:event"))),
        FormatKind::W3c => {
            let w3c = start.starts_with('#') && lines.iter().any(|l| l.starts_with("#Fields:"));
            f64::from(u8::from(w3c))
        }
        // Un profil CPU est aussi un objet JSON : il revient au format « Profil CPU ».
        FormatKind::Json if crate::cpu_profile::detect(text) || crate::har::detect(text) => 0.0,
        FormatKind::Json => crate::formats::json_ratio(lines),
        FormatKind::CpuProfile => f64::from(u8::from(crate::cpu_profile::detect(text))),
        FormatKind::Har => f64::from(u8::from(crate::har::detect(text))),
        FormatKind::Syslog5424 => ratio(lines, crate::formats::is_syslog_line),
        FormatKind::Logfmt => ratio(lines, crate::formats::is_logfmt_line),
        FormatKind::Cri => ratio(lines, crate::formats::is_cri_line),
        FormatKind::JournalExport => {
            f64::from(u8::from(crate::formats::is_journal_export(start, lines)))
        }
        FormatKind::Regex => {
            // Un profil sans motif reconnaît tout : il ne sert que de repli.
            if config.pattern.trim().is_empty() || lines.is_empty() {
                return 0.0;
            }
            let Some(regex) = compiled(&config.pattern) else {
                return 0.0;
            };
            let matched = lines.iter().filter(|l| regex.is_match(l)).count();
            let ratio = matched as f64 / lines.len() as f64;
            // Un fichier commence par un début d'évènement : déterminant pour les formats
            // en blocs, dont seule une ligne sur cinquante peut correspondre.
            if regex.is_match(lines[0]) {
                0.5 + ratio / 2.0
            } else {
                ratio / 2.0
            }
        }
    }
}

/// Motif compilé, gardé d'un appel à l'autre : l'ouverture de dizaines de fichiers teste
/// chaque fois les mêmes profils (une regex se clone sans être recompilée).
fn compiled(pattern: &str) -> Option<Regex> {
    static CACHE: Mutex<Option<HashMap<String, Option<Regex>>>> = Mutex::new(None);
    let mut cache = CACHE.lock().unwrap_or_else(|p| p.into_inner());
    let cache = cache.get_or_insert_with(HashMap::new);
    if cache.len() > 256 {
        cache.clear();
    }
    cache
        .entry(pattern.to_owned())
        .or_insert_with(|| Regex::new(pattern).ok())
        .clone()
}

/// Part des lignes reconnues par un décodeur.
fn ratio(lines: &[&str], recognized: impl Fn(&str) -> bool) -> f64 {
    if lines.is_empty() {
        return 0.0;
    }
    lines.iter().filter(|l| recognized(l)).count() as f64 / lines.len() as f64
}

/// Index du profil le plus adapté au fichier, ou `None` si aucun ne convient
/// (l'appelant utilise alors un profil « texte brut »).
pub fn detect_format(path: &Path, candidates: &[ParserConfig]) -> io::Result<Option<usize>> {
    let mut bytes = Vec::new();
    let text_path = path.to_str().unwrap_or_default();
    if crate::remote::is_url(text_path) {
        bytes = crate::remote::read(text_path, 0, 0)?.data;
        bytes.truncate(SAMPLE_BYTES as usize);
    } else if let Some(name) = crate::stream::stream_name(text_path) {
        let read = crate::stream::read(name, u64::MAX, 0)
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "stream not found"))?;
        bytes = read.data;
        bytes.truncate(SAMPLE_BYTES as usize);
    } else {
        File::open(path)?
            .take(SAMPLE_BYTES)
            .read_to_end(&mut bytes)?;
    }
    let text = crate::encoding::sample_text(&bytes);
    let lines: Vec<&str> = text
        .lines()
        .map(|l| l.trim_end_matches('\r'))
        .filter(|l| !l.trim().is_empty())
        .take(SAMPLE_LINES)
        .collect();

    let mut best: Option<(usize, f64)> = None;
    for (index, config) in candidates.iter().enumerate() {
        let s = score(config, &text, &lines);
        if s > 0.3 && best.is_none_or(|(_, b)| s > b) {
            best = Some((index, s));
        }
    }
    Ok(best.map(|(index, _)| index))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn regex(pattern: &str, multiline: bool) -> ParserConfig {
        ParserConfig {
            pattern: pattern.into(),
            multiline,
            ..Default::default()
        }
    }

    fn detect(text: &str) -> Option<usize> {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("x.log");
        std::fs::write(&path, text).unwrap();
        let candidates = [
            ParserConfig {
                format: FormatKind::Log4jXml,
                ..Default::default()
            },
            ParserConfig {
                format: FormatKind::W3c,
                ..Default::default()
            },
            regex(
                r"^\d{4}-\d{2}-\d{2} \S+ \[?(?<level>[A-Z]+)\]? (?<message>.*)$",
                true,
            ),
            regex(r"^-+ Exception Log Entry -+\s*$", true),
            regex("", false),
        ];
        detect_format(&path, &candidates).unwrap()
    }

    #[test]
    fn detects_each_format() {
        assert_eq!(detect("\u{feff}<log4j:event logger=\"a\">"), Some(0));
        assert_eq!(
            detect("#Software: IIS\n#Fields: date time\n2024-01-01 10:00:00\n"),
            Some(1)
        );
        assert_eq!(
            detect("2024-06-16 09:00:01,012 [INFO] Startup\n   at Foo\n2024-06-16 09:00:02,012 [WARN] x\n"),
            Some(2)
        );
        assert_eq!(
            detect("------- Exception Log Entry ------- \nboom\nline\nline\nline\nline\n"),
            Some(3)
        );
        assert_eq!(detect("nothing recognizable\nat all\n"), None);
    }

    /// Les exemples de `samples/` sont attribués au bon format intégré (motifs copiés de
    /// `src/lib/presets.ts`, dans le même ordre), sans confusion entre eux.
    #[test]
    fn detects_dotnet_samples_among_builtin_formats() {
        let candidates = [
            regex(
                r"^(?<timestamp>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+\[?(?<level>TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL|CRITICAL)\]?\s+(?:\[(?<thread>[^\]]+)\]\s+)?(?:(?<logger>[\w.$:-]+)\s+-\s+)?(?<message>.*)$",
                true,
            ),
            regex(
                r"^(?<timestamp>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}[,.]\d{3}) \[(?<thread>[^\]]+)\] (?<level>[A-Z]+) +(?<logger>\S+)(?: \[[^\]]*\]| \(null\))? - (?<message>.*)$",
                true,
            ),
            regex(
                r"^(?:(?<timestamp>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+)?(?<level>trce|dbug|info|warn|fail|crit): (?<logger>[^\s\[]+)\[(?<eventId>\d+)\]",
                true,
            ),
            regex(
                r"^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{2}) (?<process>\S+)\s+(?<message>.*)$",
                true,
            ),
        ];
        let samples = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../samples");
        let detect = |name: &str| detect_format(&samples.join(name), &candidates).unwrap();
        assert_eq!(detect("console.log"), Some(0));
        assert_eq!(detect("log4net.log"), Some(1));
        assert_eq!(detect("aspnetcore.log"), Some(2));
        // UTF-16 : l'échantillon est transcodé avant d'être comparé aux motifs.
        assert_eq!(detect("sqlserver-errorlog.log"), Some(3));
        // Windows-1252 : lu comme les autres fichiers sans BOM.
        assert_eq!(detect("windows-1252.log"), Some(0));
    }

    #[test]
    fn detects_syslog_5424_but_not_bsd_syslog() {
        let candidates = [
            ParserConfig {
                format: FormatKind::Syslog5424,
                ..Default::default()
            },
            regex(
                r"^(?<timestamp>\w{3}\s+\d+ \d{2}:\d{2}:\d{2}) (?<host>\S+) (?<process>[^:\[]+)(?:\[(?<pid>\d+)\])?: (?<message>.*)$",
                false,
            ),
        ];
        let samples = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../samples");
        assert_eq!(
            detect_format(&samples.join("syslog-5424.log"), &candidates).unwrap(),
            Some(0)
        );
        let dir = tempfile::tempdir().unwrap();
        let bsd = dir.path().join("messages");
        std::fs::write(
            &bsd,
            "Oct 19 09:41:02 srv-01 sshd[1234]: Accepted publickey\n",
        )
        .unwrap();
        assert_eq!(detect_format(&bsd, &candidates).unwrap(), Some(1));
    }

    /// Profils intégrés lus dans `src/lib/presets.ts`, dans leur ordre : (id, configuration).
    /// Seuls le format, le motif et le mode multi-lignes comptent pour la détection.
    fn builtin_profiles() -> Vec<(String, ParserConfig)> {
        let presets = std::fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src/lib/presets.ts"),
        )
        .unwrap();
        let start = presets.find("export const BUILTIN_PROFILES").unwrap();
        let end = presets.find("export const DEFAULT_RULES").unwrap();
        let id = Regex::new(r"id: (?:'([^']+)'|RAW_PROFILE_ID)").unwrap();
        let format = Regex::new(r"format: '(\w+)'").unwrap();
        let pattern = Regex::new(r"pattern: String\.raw`([^`]*)`").unwrap();
        presets[start..end]
            .split("profile({")
            .skip(1)
            .map(|block| {
                let name = id.captures(block).unwrap();
                let name = name.get(1).map_or("raw", |m| m.as_str()).to_owned();
                let kind = format
                    .captures(block)
                    .map_or("regex", |c| c.get(1).unwrap().as_str());
                let config = ParserConfig {
                    format: serde_json::from_value(serde_json::Value::String(kind.into())).unwrap(),
                    pattern: pattern
                        .captures(block)
                        .map(|c| c[1].to_owned())
                        .unwrap_or_default(),
                    multiline: block.contains("multiline: true"),
                    ..Default::default()
                };
                (name, config)
            })
            .collect()
    }

    #[test]
    fn builtin_patterns_compile_in_the_engine() {
        let profiles = builtin_profiles();
        assert!(profiles.len() > 20, "{}", profiles.len());
        for (name, config) in &profiles {
            if !config.pattern.is_empty() {
                assert!(Regex::new(&config.pattern).is_ok(), "{name}");
            }
        }
    }

    /// Chaque exemple de `samples/` est attribué au bon format intégré, avec tous les
    /// profils candidats dans leur ordre réel : aucun format n'en « vole » un autre.
    #[test]
    fn detects_every_sample_with_builtin_profiles() {
        let profiles = builtin_profiles();
        let candidates: Vec<ParserConfig> = profiles.iter().map(|(_, c)| c.clone()).collect();
        let samples = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../samples");
        let expected = [
            ("console.log", "generic"),
            ("exceptions.log", "exception-management"),
            ("iis.log", "iis"),
            ("httperr.log", "iis"),
            ("pfirewall.log", "iis"),
            ("log4j.xml", "log4j-xml"),
            ("log4net.log", "log4net"),
            ("aspnetcore.log", "aspnetcore"),
            ("sqlserver-errorlog.log", "sqlserver"),
            ("windows-1252.log", "generic"),
            ("syslog-5424.log", "syslog5424"),
            ("docker-json.log", "json"),
            ("gelf.log", "json"),
            ("pino.log", "json"),
            ("journald.log", "json"),
            ("journald-pretty.log", "json"),
            ("journald-export.log", "journald-export"),
            ("journalctl-short-iso.log", "journalctl-short"),
            ("kubernetes-cri.log", "cri"),
            ("logfmt.log", "logfmt"),
            ("nginx-error.log", "nginx-error"),
            ("apache-error.log", "apache-error"),
            ("postgresql.log", "postgresql"),
            ("mysql-error.log", "mysql"),
            ("spring-boot.log", "spring-boot"),
            ("python.log", "python"),
            ("python-basic.log", "python-basic"),
            ("cbs.log", "cbs"),
            ("efcore-sql.log", "json"),
            ("cpu-profile.speedscope.json", "cpu-profile"),
            ("cpu-profile.trace.json", "cpu-profile"),
            ("cpu-profile.cpuprofile", "cpu-profile"),
            ("browser.har", "har"),
        ];
        for (file, profile) in expected {
            let found = detect_format(&samples.join(file), &candidates)
                .unwrap()
                .map(|i| profiles[i].0.as_str());
            assert_eq!(found, Some(profile), "{file}");
        }
        // Tous les exemples sont couverts.
        let count = std::fs::read_dir(&samples).unwrap().count();
        assert_eq!(count, expected.len(), "exemple sans attente de détection");
    }
}
