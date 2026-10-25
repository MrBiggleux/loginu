//! Configuration d'un format, motif regex ligne à ligne et colonnes personnalisées.

use std::collections::HashMap;

use regex::{CaptureLocations, Regex};
use serde::{Deserialize, Serialize};

use crate::error::{Error, ErrorCode, Result};

/// Source spéciale désignant le texte complet de l'évènement (toutes ses lignes).
pub const RAW_SOURCE: &str = "@raw";

/// Plage d'octets `[début, fin)` dans le texte d'un évènement.
pub type Span = (u32, u32);

pub(crate) const EMPTY: Span = (0, 0);

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FormatKind {
    /// Lignes de texte découpées par une regex (log4j texte, Serilog, NLog, syslog…).
    #[default]
    Regex,
    /// Évènements `<log4j:event>` (log4j XMLLayout, log4net XmlLayoutSchemaLog4j, NLog).
    Log4jXml,
    /// Format W3C étendu (IIS) : en-tête `#Fields:` puis valeurs séparées par des espaces.
    W3c,
    /// Un objet JSON par ligne (Serilog CLEF, Serilog.Sinks.Http, pino, bunyan…).
    Json,
    /// Syslog RFC 5424 : priorité (niveau, facility), en-tête et données structurées.
    Syslog5424,
    /// logfmt : paires `clé=valeur` (Go, Grafana, Heroku).
    Logfmt,
    /// Kubernetes CRI (containerd, CRI-O) : `horodatage flux F|P contenu`.
    Cri,
    /// Export du journal systemd (`journalctl -o export`) : champs `NOM=valeur` ou binaires,
    /// une ligne vide entre deux entrées.
    JournalExport,
    /// Profil CPU déjà capturé (speedscope, Chrome trace, `.cpuprofile`) : lu en entier et
    /// converti en évènements (piles échantillonnées, voir `cpu_profile`).
    CpuProfile,
    /// Trace réseau d'un navigateur (HAR) : lue en entier, une requête par évènement (voir
    /// `har`).
    Har,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ParserConfig {
    pub format: FormatKind,
    /// Format `regex` : motif appliqué à la première ligne de chaque évènement ; ses
    /// groupes nommés deviennent des colonnes. Vide : une seule colonne `message`.
    pub pattern: String,
    /// Format `regex` : les lignes non reconnues sont rattachées à l'évènement précédent.
    pub multiline: bool,
    pub custom_columns: Vec<CustomColumn>,
    /// Niveau attribué aux évènements qui n'en ont pas (ex. `ERROR` pour un journal
    /// d'exceptions). Vide : aucun.
    pub default_level: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomColumn {
    pub name: String,
    /// Nom de la colonne source, ou `@raw` pour l'évènement complet.
    #[serde(default = "raw_source")]
    pub source: String,
    /// La valeur extraite est le groupe nommé `value`, sinon le premier groupe,
    /// sinon la correspondance entière.
    pub pattern: String,
}

fn raw_source() -> String {
    RAW_SOURCE.to_string()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ColumnKind {
    /// Colonne définie par le format.
    Pattern,
    /// Colonne extraite par une regex utilisateur.
    Custom,
    /// Colonne découverte en lisant le fichier (propriétés log4j, champs W3C).
    Property,
    /// Nom du fichier d'origine, dans une vue multi-sources.
    Source,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Column {
    pub name: String,
    pub kind: ColumnKind,
}

/// Colonnes d'une source. Elles peuvent s'enrichir pendant la lecture.
#[derive(Debug, Default)]
pub(crate) struct Columns {
    list: Vec<Column>,
    index: HashMap<String, usize>,
}

impl Columns {
    pub fn list(&self) -> &[Column] {
        &self.list
    }

    pub fn get(&self, name: &str) -> Option<usize> {
        self.index.get(name).copied()
    }

    /// Index de la colonne, créée si besoin.
    pub fn ensure(&mut self, name: &str, kind: ColumnKind) -> usize {
        if let Some(&i) = self.index.get(name) {
            return i;
        }
        self.list.push(Column {
            name: name.to_owned(),
            kind,
        });
        self.index.insert(name.to_owned(), self.list.len() - 1);
        self.list.len() - 1
    }
}

/// Motif principal du format `regex`.
#[derive(Debug)]
pub(crate) struct LinePattern {
    regex: Option<Regex>,
    groups: Vec<usize>,
    fallback: usize,
    multiline: bool,
}

impl LinePattern {
    /// Compile le motif et déclare ses colonnes.
    pub fn new(config: &ParserConfig, columns: &mut Columns) -> Result<Self> {
        if config.pattern.trim().is_empty() {
            columns.ensure("message", ColumnKind::Pattern);
            return Ok(Self {
                regex: None,
                groups: vec![],
                fallback: 0,
                multiline: false,
            });
        }
        let regex = Regex::new(&config.pattern)
            .map_err(|e| Error::new(ErrorCode::InvalidPattern).detail(e))?;
        let mut groups = Vec::new();
        for (index, name) in regex.capture_names().enumerate() {
            if let Some(name) = name {
                columns.ensure(name, ColumnKind::Pattern);
                groups.push(index);
            }
        }
        // Sans groupe nommé, le motif ne sert qu'à repérer le début des évènements
        // (bloc multi-lignes) ; les colonnes viennent des colonnes personnalisées.
        if groups.is_empty() && !config.multiline {
            return Err(ErrorCode::PatternWithoutGroup.into());
        }
        let fallback = columns
            .get("message")
            .unwrap_or(groups.len().saturating_sub(1));
        Ok(Self {
            regex: Some(regex),
            groups,
            fallback,
            multiline: config.multiline,
        })
    }

    pub fn is_multiline(&self) -> bool {
        self.multiline
    }

    /// Tampon de captures réutilisable (un par thread) pour [`LinePattern::match_with`].
    pub fn locations(&self) -> Option<CaptureLocations> {
        self.regex.as_ref().map(Regex::capture_locations)
    }

    /// `None` si la ligne n'est pas reconnue (continuation en mode multi-lignes).
    #[cfg(test)]
    pub fn match_line(&self, line: &str) -> Option<Vec<Span>> {
        self.match_with(&mut self.locations(), line)
    }

    /// Comme `match_line`, sans allouer de tampon de captures à chaque ligne.
    pub fn match_with(
        &self,
        locations: &mut Option<CaptureLocations>,
        line: &str,
    ) -> Option<Vec<Span>> {
        let (Some(regex), Some(locs)) = (&self.regex, locations.as_mut()) else {
            return Some(vec![(0, line.len() as u32)]);
        };
        regex.captures_read(locs, line)?;
        Some(
            self.groups
                .iter()
                .map(|&g| locs.get(g).map_or(EMPTY, |(s, e)| (s as u32, e as u32)))
                .collect(),
        )
    }

    /// Ligne non reconnue : tout le texte va dans `message`.
    pub fn fallback_spans(&self, line: &str) -> Vec<Span> {
        let count = if self.regex.is_none() {
            1
        } else {
            self.groups.len()
        };
        let mut spans = vec![EMPTY; count];
        if let Some(span) = spans.get_mut(self.fallback) {
            *span = (0, line.len() as u32);
        }
        spans
    }
}

#[derive(Debug)]
struct Extractor {
    column: usize,
    /// `None` : évènement complet.
    source: Option<String>,
    regex: Regex,
    group: Option<usize>,
}

/// Colonnes personnalisées compilées.
#[derive(Debug, Default)]
pub(crate) struct CustomColumns {
    extractors: Vec<Extractor>,
}

impl CustomColumns {
    pub fn new(config: &ParserConfig, columns: &mut Columns) -> Result<Self> {
        let mut extractors = Vec::new();
        for custom in &config.custom_columns {
            let name = custom.name.trim();
            if name.is_empty() {
                return Err(ErrorCode::UnnamedColumn.into());
            }
            if name.starts_with('@') || columns.get(name).is_some() {
                return Err(Error::new(ErrorCode::DuplicateColumn).subject(name));
            }
            let regex = Regex::new(&custom.pattern).map_err(|e| {
                Error::new(ErrorCode::InvalidColumnRegex)
                    .subject(name)
                    .detail(e)
            })?;
            let group = regex.capture_names().position(|n| n == Some("value")).or(
                if regex.captures_len() > 1 {
                    Some(1)
                } else {
                    None
                },
            );
            let source = match custom.source.as_str() {
                "" | RAW_SOURCE => None,
                other => Some(other.to_owned()),
            };
            extractors.push(Extractor {
                column: columns.ensure(name, ColumnKind::Custom),
                source,
                regex,
                group,
            });
        }
        Ok(Self { extractors })
    }

    pub fn is_empty(&self) -> bool {
        self.extractors.is_empty()
    }

    /// Calcule les colonnes personnalisées d'un évènement. La source peut être une
    /// colonne découverte pendant la lecture (propriété log4j…), d'où la résolution
    /// par nom.
    pub fn extract(&self, columns: &Columns, text: &str, raw_len: usize, spans: &mut Vec<Span>) {
        for extractor in &self.extractors {
            let (base, haystack) = match &extractor.source {
                None => (0, &text[..raw_len]),
                Some(name) => match columns.get(name).and_then(|i| spans.get(i)) {
                    Some(&(start, end)) => (start as usize, &text[start as usize..end as usize]),
                    None => (0, ""),
                },
            };
            let found = match extractor.group {
                None => extractor.regex.find(haystack).map(|m| (m.start(), m.end())),
                Some(group) => extractor
                    .regex
                    .captures(haystack)
                    .and_then(|caps| caps.get(group))
                    .map(|m| (m.start(), m.end())),
            };
            if spans.len() <= extractor.column {
                spans.resize(extractor.column + 1, EMPTY);
            }
            spans[extractor.column] = found.map_or(EMPTY, |(start, end)| {
                ((base + start) as u32, (base + end) as u32)
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(pattern: &str) -> ParserConfig {
        ParserConfig {
            pattern: pattern.into(),
            ..Default::default()
        }
    }

    fn names(columns: &Columns) -> Vec<&str> {
        columns.list().iter().map(|c| c.name.as_str()).collect()
    }

    #[test]
    fn without_pattern_has_single_message_column() {
        let mut columns = Columns::default();
        let pattern = LinePattern::new(&ParserConfig::default(), &mut columns).unwrap();
        assert_eq!(names(&columns), ["message"]);
        assert_eq!(pattern.match_line("hello"), Some(vec![(0, 5)]));
    }

    #[test]
    fn named_groups_become_columns() {
        let mut columns = Columns::default();
        let pattern =
            LinePattern::new(&config(r"^(?<level>\w+) (?<message>.*)$"), &mut columns).unwrap();
        assert_eq!(names(&columns), ["level", "message"]);
        assert_eq!(
            pattern.match_line("INFO started"),
            Some(vec![(0, 4), (5, 12)])
        );
        assert_eq!(pattern.match_line(""), None);
        assert_eq!(pattern.fallback_spans("  at x"), vec![EMPTY, (0, 6)]);
    }

    #[test]
    fn rejects_invalid_patterns() {
        let mut columns = Columns::default();
        assert!(LinePattern::new(&config(r"^(\w+)"), &mut columns).is_err());
        assert!(LinePattern::new(&config(r"("), &mut columns).is_err());
        let delimiter = ParserConfig {
            pattern: "^--- Entry ---$".into(),
            multiline: true,
            ..Default::default()
        };
        assert!(LinePattern::new(&delimiter, &mut columns).is_ok());
    }

    #[test]
    fn custom_columns_extract_from_raw_or_column() {
        let cfg = ParserConfig {
            pattern: r"^(?<level>\w+) (?<message>.*)$".into(),
            custom_columns: vec![
                CustomColumn {
                    name: "user".into(),
                    source: RAW_SOURCE.into(),
                    pattern: r"(user)=(?<value>\w+)".into(),
                },
                CustomColumn {
                    name: "ms".into(),
                    source: "message".into(),
                    pattern: r"(\d+)ms".into(),
                },
            ],
            ..Default::default()
        };
        let mut columns = Columns::default();
        let pattern = LinePattern::new(&cfg, &mut columns).unwrap();
        let custom = CustomColumns::new(&cfg, &mut columns).unwrap();
        let raw = "INFO user=bob took 42ms";
        let mut spans = pattern.match_line(raw).unwrap();
        custom.extract(&columns, raw, raw.len(), &mut spans);
        let field = |i: usize| &raw[spans[i].0 as usize..spans[i].1 as usize];
        assert_eq!(field(2), "bob");
        assert_eq!(field(3), "42");
    }

    #[test]
    fn rejects_duplicate_custom_column() {
        let mut cfg = config(r"^(?<message>.*)$");
        cfg.custom_columns.push(CustomColumn {
            name: "message".into(),
            source: RAW_SOURCE.into(),
            pattern: "x".into(),
        });
        let mut columns = Columns::default();
        LinePattern::new(&cfg, &mut columns).unwrap();
        assert!(CustomColumns::new(&cfg, &mut columns).is_err());
    }
}
