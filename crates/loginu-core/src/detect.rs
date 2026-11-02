//! Détection automatique du format d'un fichier, ou d'un flux reçu (`stream://nom`), parmi
//! des profils candidats. Le choix lui-même (`detect_format_bytes`) est fait par le moteur
//! d'analyse partagé (`bestiaire-logparse`).

use std::fs::File;
use std::io::{self, Read};
use std::path::Path;

pub use bestiaire_logparse::detect_format_bytes;

use crate::parser::ParserConfig;

/// Taille lue au début du fichier ou du flux (celle de `detect_format_bytes`).
const SAMPLE_BYTES: u64 = 64 * 1024;

/// Index du profil le plus adapté au fichier, ou `None` si aucun ne convient
/// (l'appelant utilise alors un profil « texte brut »). Lit le début du fichier, ou du
/// flux reçu (`stream://nom`), puis [`detect_format_bytes`].
pub fn detect_format(path: &Path, candidates: &[ParserConfig]) -> io::Result<Option<usize>> {
    let mut bytes = Vec::new();
    match path.to_str().and_then(crate::stream::stream_name) {
        Some(name) => {
            let read = crate::stream::read(name, u64::MAX, 0)
                .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "stream not found"))?;
            bytes = read.data;
            bytes.truncate(SAMPLE_BYTES as usize);
        }
        None => {
            File::open(path)?
                .take(SAMPLE_BYTES)
                .read_to_end(&mut bytes)?;
        }
    }
    Ok(detect_format_bytes(&bytes, candidates))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parser::FormatKind;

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

    /// Les exemples de `samples/` sont attribués au bon format intégré (motifs de
    /// `profiles.rs`, dans le même ordre), sans confusion entre eux.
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

    /// Profils intégrés, dans leur ordre : (id, configuration).
    fn builtin_profiles() -> Vec<(String, ParserConfig)> {
        crate::profiles::builtin_profiles()
            .into_iter()
            .map(|p| (p.id, p.parser))
            .collect()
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
