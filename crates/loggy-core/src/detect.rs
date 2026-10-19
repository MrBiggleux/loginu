//! Détection automatique du format d'un fichier parmi des profils candidats.

use std::fs::File;
use std::io::{self, Read};
use std::path::Path;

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
        FormatKind::Json => {
            if lines.is_empty() {
                return 0.0;
            }
            let objects = lines
                .iter()
                .filter(|l| {
                    l.trim_start().starts_with('{')
                        && serde_json::from_str::<serde_json::Value>(l).is_ok_and(|v| v.is_object())
                })
                .count();
            objects as f64 / lines.len() as f64
        }
        FormatKind::Regex => {
            // Un profil sans motif reconnaît tout : il ne sert que de repli.
            if config.pattern.trim().is_empty() || lines.is_empty() {
                return 0.0;
            }
            let Ok(regex) = Regex::new(&config.pattern) else {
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

/// Index du profil le plus adapté au fichier, ou `None` si aucun ne convient
/// (l'appelant utilise alors un profil « texte brut »).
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
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
    let text = String::from_utf8_lossy(bytes);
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
}
