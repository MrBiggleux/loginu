//! Tri de la grille selon une colonne : clés comparées (nombres comme des nombres, niveaux
//! par gravité, textes sans tenir compte de la casse), valeurs vides toujours à la fin.
//!
//! La vue garde ses évènements dans l'ordre chronologique (`View::filtered`) ; le tri n'est
//! qu'un ordre d'affichage, calculé à part (voir `View::sorted`).

use std::cmp::Ordering;

use crate::level;

/// Au-delà, le texte n'entre plus dans la clé (messages démesurés) : le reste départage
/// rarement deux lignes, et la clé reste petite pour des millions de lignes.
const KEY_CHARS: usize = 200;

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum SortKey {
    Num(f64),
    Text(String),
    Empty,
}

impl SortKey {
    /// Clé d'une cellule ; `levels` : colonne de niveau, rangée par gravité (TRACE → FATAL).
    pub fn of(value: &str, levels: bool) -> Self {
        let value = value.trim();
        if value.is_empty() {
            return Self::Empty;
        }
        if levels {
            if let Some(rank) = level::normalize(value)
                .and_then(|l| level::LEVELS.iter().position(|known| *known == l))
            {
                return Self::Num(rank as f64);
            }
        }
        // Un nombre commence par un chiffre, un signe ou un point (`inf`, `NaN` exclus).
        let numeric = value
            .as_bytes()
            .first()
            .is_some_and(|b| b.is_ascii_digit() || matches!(b, b'-' | b'+' | b'.'));
        match value.parse::<f64>() {
            Ok(n) if numeric && n.is_finite() => Self::Num(n),
            // Texte ASCII (le cas courant) : une seule copie, sans décodage caractère par caractère.
            _ if value.is_ascii() => {
                Self::Text(value[..value.len().min(KEY_CHARS)].to_ascii_lowercase())
            }
            _ => Self::Text(
                value
                    .chars()
                    .take(KEY_CHARS)
                    .flat_map(char::to_lowercase)
                    .collect(),
            ),
        }
    }
}

/// Ordre total des lignes `(clé, position)` : nombres avant textes, `descending` inverse
/// les valeurs et, à valeur égale, l'ordre de la vue (les plus récentes d'abord) ; les
/// valeurs vides restent à la fin dans les deux sens.
pub(crate) fn compare(a: &(SortKey, u32), b: &(SortKey, u32), descending: bool) -> Ordering {
    use SortKey::{Empty, Num, Text};
    let by_value = match (&a.0, &b.0) {
        (Empty, Empty) => Ordering::Equal,
        (Empty, _) => return Ordering::Greater,
        (_, Empty) => return Ordering::Less,
        (Num(x), Num(y)) => x.total_cmp(y),
        (Num(_), Text(_)) => Ordering::Less,
        (Text(_), Num(_)) => Ordering::Greater,
        (Text(x), Text(y)) => x.cmp(y),
    };
    let order = by_value.then(a.1.cmp(&b.1));
    if descending {
        order.reverse()
    } else {
        order
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sorted(values: &[&str], levels: bool, descending: bool) -> Vec<u32> {
        let mut keyed: Vec<(SortKey, u32)> = values
            .iter()
            .enumerate()
            .map(|(i, v)| (SortKey::of(v, levels), i as u32))
            .collect();
        keyed.sort_by(|a, b| compare(a, b, descending));
        keyed.into_iter().map(|(_, pos)| pos).collect()
    }

    #[test]
    fn numbers_before_text_and_empty_values_last() {
        let values = ["b", "10", "", "9", "A", "2.5"];
        assert_eq!(sorted(&values, false, false), [5, 3, 1, 4, 0, 2]);
        assert_eq!(sorted(&values, false, true), [0, 4, 1, 3, 5, 2]);
    }

    #[test]
    fn non_ascii_text_is_lowercased_and_words_are_not_numbers() {
        assert_eq!(SortKey::of("Éclair", false), SortKey::Text("éclair".into()));
        assert_eq!(SortKey::of("Abc", false), SortKey::Text("abc".into()));
        assert_eq!(SortKey::of("inf", false), SortKey::Text("inf".into()));
        assert_eq!(SortKey::of("-2.5", false), SortKey::Num(-2.5));
    }

    #[test]
    fn levels_by_severity_and_ties_by_position() {
        let values = ["INFO", "ERROR", "Debug", "fail", "WARN", "INF"];
        // ERROR et fail (ERROR) à égalité : ordre de la vue, inversé en décroissant.
        assert_eq!(sorted(&values, true, false), [2, 0, 5, 4, 1, 3]);
        assert_eq!(sorted(&values, true, true), [3, 1, 4, 5, 0, 2]);
    }
}
