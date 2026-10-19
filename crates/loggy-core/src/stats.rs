//! Statistiques d'une vue : répartition des évènements dans le temps (histogramme) et
//! classement des niveaux. Le calcul lui-même est dans `View::histogram`.

use chrono::{Local, Offset, TimeZone};
use serde::Serialize;

/// Durées « rondes » proposées pour un intervalle d'histogramme, en millisecondes.
const STEPS: [i64; 22] = [
    1_000,
    2_000,
    5_000,
    10_000,
    15_000,
    30_000,
    60_000,
    2 * 60_000,
    5 * 60_000,
    10 * 60_000,
    15 * 60_000,
    30 * 60_000,
    HOUR,
    2 * HOUR,
    3 * HOUR,
    6 * HOUR,
    12 * HOUR,
    DAY,
    2 * DAY,
    7 * DAY,
    14 * DAY,
    30 * DAY,
];
const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;

/// Gravité d'un niveau, pour distinguer erreurs et avertissements dans l'histogramme.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Severity {
    Error,
    Warning,
    Other,
}

/// `FAIL` : niveau « erreur » abrégé de la console .NET (Microsoft.Extensions.Logging).
const ERROR_LEVELS: [&str; 12] = [
    "ERROR", "ERR", "FATAL", "FTL", "CRITICAL", "CRIT", "FAIL", "SEVERE", "EMERG", "ALERT", "E",
    "F",
];
const WARNING_LEVELS: [&str; 4] = ["WARN", "WARNING", "WRN", "W"];

/// Même classement que `levelTone` côté interface (`src/lib/rules.ts`).
pub fn severity(level: &str) -> Severity {
    let level = level.trim();
    let is = |names: &[&str]| names.iter().any(|n| n.eq_ignore_ascii_case(level));
    if is(&ERROR_LEVELS) {
        Severity::Error
    } else if is(&WARNING_LEVELS) {
        Severity::Warning
    } else {
        Severity::Other
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct Bucket {
    pub total: u32,
    pub warnings: u32,
    pub errors: u32,
}

impl Bucket {
    pub(crate) fn add(&mut self, severity: Severity) {
        self.total += 1;
        match severity {
            Severity::Error => self.errors += 1,
            Severity::Warning => self.warnings += 1,
            Severity::Other => {}
        }
    }

    pub(crate) fn merge(&mut self, other: &Bucket) {
        self.total += other.total;
        self.warnings += other.warnings;
        self.errors += other.errors;
    }
}

/// Évènements de la vue filtrée par intervalle de temps.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Histogram {
    /// Début du premier intervalle (ms UTC), aligné sur l'heure locale.
    pub start: i64,
    /// Durée d'un intervalle (ms).
    pub step: i64,
    pub buckets: Vec<Bucket>,
    /// Premier et dernier horodatages rencontrés.
    pub first: Option<i64>,
    pub last: Option<i64>,
    /// Totaux sur toute la vue filtrée, horodatée ou non.
    pub totals: Bucket,
    /// Évènements sans horodatage (absents des intervalles).
    pub untimed: usize,
}

/// Plus petite durée ronde qui couvre `span` en `max_buckets` intervalles au plus.
pub(crate) fn nice_step(span: i64, max_buckets: usize) -> i64 {
    let buckets = max_buckets.max(1) as i64;
    let wanted = ((span.max(1) + buckets - 1) / buckets).max(1);
    STEPS
        .iter()
        .copied()
        .find(|&s| s >= wanted)
        .unwrap_or_else(|| (wanted + 30 * DAY - 1) / (30 * DAY) * 30 * DAY)
}

/// Aligne `ts` sur un multiple de `step` en heure locale (minuit local pour les jours).
pub(crate) fn align(ts: i64, step: i64) -> i64 {
    let offset = Local
        .timestamp_millis_opt(ts)
        .single()
        .map_or(0, |t| i64::from(t.offset().fix().local_minus_utc()) * 1_000);
    (ts + offset).div_euclid(step) * step - offset
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_levels_like_the_interface() {
        assert_eq!(severity(" error "), Severity::Error);
        assert_eq!(severity("Fatal"), Severity::Error);
        assert_eq!(severity("warning"), Severity::Warning);
        assert_eq!(severity("INFO"), Severity::Other);
        assert_eq!(severity(""), Severity::Other);
    }

    #[test]
    fn picks_round_steps() {
        assert_eq!(nice_step(0, 60), 1_000);
        assert_eq!(nice_step(59 * 60_000, 60), 60_000);
        assert_eq!(nice_step(61 * 60_000, 60), 2 * 60_000);
        assert_eq!(nice_step(3 * DAY, 60), 2 * HOUR);
        assert_eq!(nice_step(400 * DAY, 4), 120 * DAY);
    }

    #[test]
    fn aligns_on_step() {
        // Les fuseaux actuels sont décalés de multiples de 15 min : l'alignement à la minute
        // ne dépend pas du fuseau de la machine de test.
        assert_eq!(align(1_718_528_405_123, 60_000) % 60_000, 0);
        assert!(align(1_718_528_405_123, 60_000) <= 1_718_528_405_123);
    }
}
