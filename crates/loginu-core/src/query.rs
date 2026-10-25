//! Recherche plein texte et filtres par colonne.

use std::borrow::Cow;
use std::cmp::Ordering;
use std::collections::HashSet;

use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};

use crate::error::{Error, ErrorCode, Result};
use crate::parser::RAW_SOURCE;
use crate::time::parse_timestamp;

/// Colonne spéciale : numéro de ligne.
pub const LINE_COLUMN: &str = "@line";
/// Colonne spéciale : horodatage normalisé (millisecondes UTC ou date lisible).
pub const TIME_COLUMN: &str = "@time";
/// Colonne spéciale : texte complet de l'évènement, propriétés comprises (comme la
/// recherche plein texte), pour « l'évènement contient… ».
pub const TEXT_COLUMN: &str = "@text";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Query {
    /// Texte recherché dans l'évènement complet et ses colonnes.
    pub text: String,
    pub regex: bool,
    pub case_sensitive: bool,
    pub filters: Vec<ColumnFilter>,
    /// Ordre d'affichage (`None` : ordre de la vue, du plus ancien au plus récent). Il ne
    /// change pas les évènements retenus : seulement leur rang dans la grille.
    pub sort: Option<Sort>,
}

impl Query {
    /// Même sélection d'évènements (seul le tri peut différer) : rien à refiltrer.
    pub fn same_selection(&self, other: &Query) -> bool {
        self.text == other.text
            && self.regex == other.regex
            && self.case_sensitive == other.case_sensitive
            && self.filters == other.filters
    }
}

/// Tri de la grille selon une colonne.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Sort {
    /// Colonne triée ; vide ou `timestamp` : ordre de la vue (chronologique), seulement
    /// inversé en ordre décroissant.
    pub column: String,
    pub descending: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnFilter {
    /// Nom de colonne, `@raw`, `@line` ou `@time`.
    pub column: String,
    pub op: FilterOp,
    #[serde(default)]
    pub value: String,
    /// Utilisé par `in` / `notIn`.
    #[serde(default)]
    pub values: Vec<String>,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default = "enabled")]
    pub enabled: bool,
}

fn enabled() -> bool {
    true
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FilterOp {
    Contains,
    NotContains,
    Equals,
    NotEquals,
    Matches,
    NotMatches,
    In,
    NotIn,
    Gt,
    Lt,
    Empty,
    NotEmpty,
}

/// Accès aux valeurs d'un évènement, quelle que soit sa source.
pub trait FieldAccess {
    fn field(&self, column: usize) -> Cow<'_, str>;
    /// Texte complet (recherche plein texte).
    fn text(&self) -> &str;
    /// Texte lisible de l'évènement (`@raw`).
    fn raw(&self) -> &str;
    fn line(&self) -> u32;
    fn ts(&self) -> Option<i64>;
}

#[derive(Debug)]
enum Target {
    Line,
    Raw,
    Text,
    Time,
    Column(usize),
}

#[derive(Debug)]
struct Bound {
    text: String,
    number: Option<f64>,
}

impl Bound {
    fn compare(&self, value: &str) -> Ordering {
        match (value.trim().parse::<f64>(), self.number) {
            (Ok(v), Some(b)) => v.partial_cmp(&b).unwrap_or(Ordering::Equal),
            _ => value.cmp(&self.text),
        }
    }
}

#[derive(Debug)]
enum Test {
    Regex(Regex),
    In(HashSet<String>),
    Gt(Bound),
    Lt(Bound),
    TimeGt(i64),
    TimeLt(i64),
    Empty,
}

#[derive(Debug)]
struct CompiledFilter {
    target: Target,
    test: Test,
    negate: bool,
}

impl CompiledFilter {
    fn matches(&self, entry: &impl FieldAccess) -> bool {
        match (&self.target, &self.test) {
            (Target::Time, Test::TimeGt(bound)) => return entry.ts().is_some_and(|t| t > *bound),
            (Target::Time, Test::TimeLt(bound)) => return entry.ts().is_some_and(|t| t < *bound),
            _ => {}
        }
        let value: Cow<str> = match self.target {
            Target::Line => Cow::Owned(entry.line().to_string()),
            Target::Raw => Cow::Borrowed(entry.raw()),
            Target::Text => Cow::Borrowed(entry.text()),
            Target::Time => Cow::Owned(entry.ts().map(|t| t.to_string()).unwrap_or_default()),
            Target::Column(index) => entry.field(index),
        };
        let result = match &self.test {
            Test::Regex(regex) => regex.is_match(&value),
            Test::In(values) => values.contains(value.as_ref()),
            Test::Gt(bound) => bound.compare(&value) == Ordering::Greater,
            Test::Lt(bound) => bound.compare(&value) == Ordering::Less,
            Test::TimeGt(_) | Test::TimeLt(_) => true,
            Test::Empty => value.trim().is_empty(),
        };
        result != self.negate
    }
}

/// Requête prête à être évaluée.
#[derive(Debug, Default)]
pub struct CompiledQuery {
    search: Option<Regex>,
    filters: Vec<CompiledFilter>,
}

fn build_regex(pattern: &str, case_sensitive: bool) -> Result<Regex> {
    RegexBuilder::new(pattern)
        .case_insensitive(!case_sensitive)
        .build()
        .map_err(|e| Error::new(ErrorCode::InvalidRegex).detail(e))
}

/// Borne d'une fenêtre de temps : millisecondes UTC ou date lisible.
fn time_bound(value: &str) -> Result<i64> {
    let value = value.trim();
    value
        .parse::<i64>()
        .ok()
        .or_else(|| parse_timestamp(value))
        .ok_or_else(|| Error::new(ErrorCode::InvalidDate).subject(value))
}

impl CompiledQuery {
    /// Compile une requête. `resolve` donne l'index d'une colonne par son nom ; les
    /// filtres sur des colonnes inconnues sont ignorés (colonne d'un autre format).
    pub fn compile(query: &Query, resolve: impl Fn(&str) -> Option<usize>) -> Result<Self> {
        let search = match query.text.as_str() {
            "" => None,
            text if query.regex => Some(build_regex(text, query.case_sensitive)?),
            text => Some(build_regex(&regex::escape(text), query.case_sensitive)?),
        };

        let mut filters = Vec::new();
        for filter in query.filters.iter().filter(|f| f.enabled) {
            let target = match filter.column.as_str() {
                LINE_COLUMN => Target::Line,
                RAW_SOURCE => Target::Raw,
                TEXT_COLUMN => Target::Text,
                TIME_COLUMN => Target::Time,
                name => match resolve(name) {
                    Some(index) => Target::Column(index),
                    None => continue,
                },
            };
            let escaped = regex::escape(&filter.value);
            let bound = || Bound {
                text: filter.value.clone(),
                number: filter.value.trim().parse().ok(),
            };
            let is_time = matches!(target, Target::Time);
            let (test, negate) = match filter.op {
                FilterOp::Contains | FilterOp::NotContains => {
                    if filter.value.is_empty() {
                        continue;
                    }
                    (
                        Test::Regex(build_regex(&escaped, filter.case_sensitive)?),
                        filter.op == FilterOp::NotContains,
                    )
                }
                FilterOp::Equals | FilterOp::NotEquals => (
                    Test::Regex(build_regex(&format!("^{escaped}$"), filter.case_sensitive)?),
                    filter.op == FilterOp::NotEquals,
                ),
                FilterOp::Matches | FilterOp::NotMatches => {
                    if filter.value.is_empty() {
                        continue;
                    }
                    (
                        Test::Regex(build_regex(&filter.value, filter.case_sensitive)?),
                        filter.op == FilterOp::NotMatches,
                    )
                }
                FilterOp::In | FilterOp::NotIn => {
                    if filter.values.is_empty() {
                        continue;
                    }
                    (
                        Test::In(filter.values.iter().cloned().collect()),
                        filter.op == FilterOp::NotIn,
                    )
                }
                FilterOp::Gt if is_time => (Test::TimeGt(time_bound(&filter.value)?), false),
                FilterOp::Lt if is_time => (Test::TimeLt(time_bound(&filter.value)?), false),
                FilterOp::Gt => (Test::Gt(bound()), false),
                FilterOp::Lt => (Test::Lt(bound()), false),
                FilterOp::Empty => (Test::Empty, false),
                FilterOp::NotEmpty => (Test::Empty, true),
            };
            filters.push(CompiledFilter {
                target,
                test,
                negate,
            });
        }

        Ok(Self { search, filters })
    }

    pub fn is_empty(&self) -> bool {
        self.search.is_none() && self.filters.is_empty()
    }

    pub fn search(&self) -> Option<&Regex> {
        self.search.as_ref()
    }

    pub fn matches(&self, entry: &impl FieldAccess) -> bool {
        self.search
            .as_ref()
            .is_none_or(|re| re.is_match(entry.text()))
            && self.filters.iter().all(|f| f.matches(entry))
    }
}

/// Plages de correspondance en unités UTF-16 (indices des chaînes JavaScript).
pub fn utf16_ranges(text: &str, regex: &Regex) -> Vec<[u32; 2]> {
    let mut ranges = Vec::new();
    let mut byte_pos = 0;
    let mut utf16_pos = 0u32;
    for m in regex.find_iter(text) {
        if m.start() == m.end() {
            continue;
        }
        utf16_pos += text[byte_pos..m.start()].encode_utf16().count() as u32;
        let len = m.as_str().encode_utf16().count() as u32;
        ranges.push([utf16_pos, utf16_pos + len]);
        utf16_pos += len;
        byte_pos = m.end();
    }
    ranges
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fake {
        line: u32,
        ts: i64,
        fields: [&'static str; 3],
        /// Valeurs synthétisées (propriétés), cherchables mais hors du texte lisible.
        extra: &'static str,
    }

    impl FieldAccess for Fake {
        fn field(&self, column: usize) -> Cow<'_, str> {
            Cow::Borrowed(self.fields[column])
        }
        fn text(&self) -> &str {
            self.extra
        }
        fn raw(&self) -> &str {
            self.fields[2]
        }
        fn line(&self) -> u32 {
            self.line
        }
        fn ts(&self) -> Option<i64> {
            Some(self.ts)
        }
    }

    const COLUMNS: [&str; 3] = ["level", "ms", "message"];

    fn sample() -> Vec<Fake> {
        vec![
            Fake {
                line: 1,
                ts: 1000,
                fields: ["INFO", "12", "Démarrage"],
                extra: "Démarrage\ncorrelationId=c-1",
            },
            Fake {
                line: 2,
                ts: 2000,
                fields: ["WARN", "250", "Lent"],
                extra: "Lent",
            },
            Fake {
                line: 3,
                ts: 3000,
                fields: ["ERROR", "9", "Échec connexion"],
                extra: "Échec connexion\ncorrelationId=c-1",
            },
        ]
    }

    fn run(query: Query) -> Vec<u32> {
        let compiled =
            CompiledQuery::compile(&query, |n| COLUMNS.iter().position(|c| *c == n)).unwrap();
        sample()
            .iter()
            .filter(|e| compiled.matches(*e))
            .map(|e| e.line)
            .collect()
    }

    fn filter(column: &str, op: FilterOp, value: &str) -> ColumnFilter {
        ColumnFilter {
            column: column.into(),
            op,
            value: value.into(),
            values: vec![],
            case_sensitive: false,
            enabled: true,
        }
    }

    #[test]
    fn text_search_is_case_insensitive_by_default() {
        let q = |text: &str, case_sensitive| Query {
            text: text.into(),
            case_sensitive,
            ..Default::default()
        };
        assert_eq!(run(q("échec", false)), [3]);
        assert_eq!(run(q("échec", true)), Vec::<u32>::new());
        assert_eq!(run(q("(lent", false)), Vec::<u32>::new());
    }

    #[test]
    fn invalid_regex_is_an_error() {
        let bad = Query {
            text: "(".into(),
            regex: true,
            ..Default::default()
        };
        assert!(CompiledQuery::compile(&bad, |_| None).is_err());
    }

    #[test]
    fn column_filters_combine() {
        let mut q = Query::default();
        q.filters.push(filter("ms", FilterOp::Gt, "10"));
        assert_eq!(run(q.clone()), [1, 2]);
        q.filters.push(filter("level", FilterOp::NotEquals, "warn"));
        assert_eq!(run(q.clone()), [1]);
        q.filters.push(filter("unknown", FilterOp::Equals, "x"));
        assert_eq!(run(q), [1]);
    }

    #[test]
    fn text_filter_covers_properties() {
        let q = |column: &str| Query {
            filters: vec![filter(column, FilterOp::Contains, "c-1")],
            ..Default::default()
        };
        assert_eq!(run(q(TEXT_COLUMN)), [1, 3]);
        assert!(run(q(RAW_SOURCE)).is_empty());
    }

    #[test]
    fn in_line_and_time_filters() {
        let mut f = filter("level", FilterOp::In, "");
        f.values = vec!["ERROR".into(), "INFO".into()];
        let q = Query {
            filters: vec![f, filter(LINE_COLUMN, FilterOp::Gt, "1")],
            ..Default::default()
        };
        assert_eq!(run(q), [3]);

        let window = Query {
            filters: vec![
                filter(TIME_COLUMN, FilterOp::Gt, "1000"),
                filter(TIME_COLUMN, FilterOp::Lt, "1970-01-01T00:00:03Z"),
            ],
            ..Default::default()
        };
        assert_eq!(run(window), [2]);
    }

    #[test]
    fn utf16_ranges_handle_multibyte_text() {
        let re = Regex::new("connexion").unwrap();
        assert_eq!(utf16_ranges("Échec connexion", &re), [[6, 15]]);
        let emoji = Regex::new("b").unwrap();
        assert_eq!(utf16_ranges("😀ab", &emoji), [[3, 4]]);
    }
}
