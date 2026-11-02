//! Niveaux harmonisés : chaque format a ses noms (`INF`, `Information`, `info`, `fail`,
//! `W`…). Ils sont ramenés à six niveaux communs, pour que les puces, les filtres, les
//! statistiques et les règles soient les mêmes dans une vue qui fusionne plusieurs formats.
//! Le texte de l'évènement garde le nom d'origine.

/// Niveaux communs, du plus détaillé au plus grave.
pub const LEVELS: [&str; 6] = ["TRACE", "DEBUG", "INFO", "WARN", "ERROR", "FATAL"];

/// Noms de chaque niveau commun. TRCE, DBUG, FAIL, CRIT : console .NET ; VRB, DBG, INF,
/// WRN, ERR, FTL : Serilog ; FINE, FINER, FINEST, SEVERE : java.util.logging ; LOG,
/// DEBUG1 à 5 : PostgreSQL ; NOTE, SYSTEM : MySQL ; TRACE1 à 8 : Apache ; une lettre :
/// Android, glog… L'interface lit cette table (`src/lib/builtin.json`, `normalizeLevel` de
/// `src/lib/rules.ts`).
pub const LEVEL_NAMES: [(&str, &[&str]); 6] = [
    (
        "TRACE",
        &[
            "TRACE", "TRCE", "VRB", "VERBOSE", "FINER", "FINEST", "TRACE1", "TRACE2", "TRACE3",
            "TRACE4", "TRACE5", "TRACE6", "TRACE7", "TRACE8", "T", "V",
        ],
    ),
    (
        "DEBUG",
        &[
            "DEBUG", "DBG", "DBUG", "FINE", "DEBUG1", "DEBUG2", "DEBUG3", "DEBUG4", "DEBUG5", "D",
        ],
    ),
    (
        "INFO",
        &[
            "INFO",
            "INF",
            "INFORMATION",
            "NOTICE",
            "LOG",
            "NOTE",
            "SYSTEM",
            "I",
        ],
    ),
    ("WARN", &["WARN", "WARNING", "WRN", "W"]),
    ("ERROR", &["ERROR", "ERR", "FAIL", "SEVERE", "E"]),
    (
        "FATAL",
        &[
            "FATAL",
            "FTL",
            "CRITICAL",
            "CRIT",
            "EMERG",
            "EMERGENCY",
            "ALERT",
            "PANIC",
            "F",
        ],
    ),
];

/// Nom commun d'un niveau, sans tenir compte de la casse ; `None` si le nom est inconnu
/// (il est alors gardé tel quel).
pub fn normalize(level: &str) -> Option<&'static str> {
    let level = level.trim();
    LEVEL_NAMES
        .iter()
        .find(|(_, names)| names.iter().any(|n| n.eq_ignore_ascii_case(level)))
        .map(|&(common, _)| common)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_every_format_to_common_levels() {
        let cases = [
            ("trce", "TRACE"),
            ("Verbose", "TRACE"),
            ("dbug", "DEBUG"),
            ("DBG", "DEBUG"),
            ("Information", "INFO"),
            ("info", "INFO"),
            ("WRN", "WARN"),
            ("warning", "WARN"),
            ("fail", "ERROR"),
            ("ERR", "ERROR"),
            ("SEVERE", "ERROR"),
            ("crit", "FATAL"),
            ("Critical", "FATAL"),
            ("FTL", "FATAL"),
            (" W ", "WARN"),
            ("LOG", "INFO"),
            ("Note", "INFO"),
            ("System", "INFO"),
            ("DEBUG3", "DEBUG"),
            ("trace5", "TRACE"),
            ("PANIC", "FATAL"),
        ];
        for (name, expected) in cases {
            assert_eq!(normalize(name), Some(expected), "{name}");
        }
        assert_eq!(normalize("AUDIT"), None);
        assert_eq!(normalize(""), None);
        for level in LEVELS {
            assert_eq!(normalize(level), Some(level));
        }
    }
}
