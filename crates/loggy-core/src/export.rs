//! Export et copie d'évènements : texte brut (évènements complets) ou CSV (colonnes
//! choisies). Le moteur écrit directement le fichier, sans faire transiter les lignes par
//! l'interface.

use serde::Deserialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportFormat {
    /// Évènements complets, tels qu'écrits dans leur fichier.
    Text,
    /// Une ligne par évènement, colonnes séparées par des virgules (UTF-8 avec BOM, pour Excel).
    Csv,
}

/// Plage de lignes affichées `[start, end[` : de la vue filtrée, ou d'un groupe si la vue
/// est groupée.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Span {
    #[serde(default)]
    pub group: Option<usize>,
    pub start: usize,
    pub end: usize,
}

/// Valeur CSV : entre guillemets si elle contient un séparateur, un guillemet ou un saut
/// de ligne (les guillemets sont doublés).
pub(crate) fn csv_field(value: &str) -> String {
    if value.contains([',', '"', '\n', '\r', ';']) {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_csv_fields() {
        assert_eq!(csv_field("simple"), "simple");
        assert_eq!(csv_field("a,b"), "\"a,b\"");
        assert_eq!(csv_field("dit \"bonjour\""), "\"dit \"\"bonjour\"\"\"");
        assert_eq!(csv_field("ligne\nsuite"), "\"ligne\nsuite\"");
    }
}
