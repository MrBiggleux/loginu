//! Une vue : une ou plusieurs sources fusionnées, triées par horodatage, et filtrées.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use rayon::prelude::*;
use rustc_hash::{FxHashMap, FxHashSet, FxHasher};
use serde::{Deserialize, Serialize};

use crate::detect::detect_format;
use crate::error::{Error, ErrorCode, Result};
use crate::export::{csv_field, ExportFormat, Span};
use crate::flame::{self, FlameMode, FlameProfile, SampleInput, SpanInput};
use crate::folder::{matching_files, scan, NamePattern};
use crate::group::{GroupInfo, GroupPosition, GroupSpec, Groups};
use crate::parser::{Column, ColumnKind, FormatKind, ParserConfig};
use crate::query::{utf16_ranges, CompiledQuery, FieldAccess, Query};
use crate::sort::{self, SortKey};
use crate::source::{Entry, Source};
use crate::stats::{align, nice_step, severity, Bucket, Histogram, Severity};
use crate::stream;
use crate::time::format_local;
use crate::{progress, remote};

/// Colonne de la source d'origine, dans une vue multi-sources.
pub const SOURCE_COLUMN: &str = "@source";
/// Colonne du format (parser) de la source d'origine, dans une vue multi-sources.
pub const PARSER_COLUMN: &str = "@parser";
/// Colonne unifiée des identifiants de corrélation (voir `View::set_correlation`).
pub const CORRELATION_COLUMN: &str = "@correlation";
/// Longueur maximale d'une cellule envoyée à l'interface (le détail reste complet).
const MAX_CELL_CHARS: usize = 2_000;
/// Intervalle minimal entre deux explorations des dossiers suivis.
const FOLDER_SCAN_INTERVAL: Duration = Duration::from_secs(2);

/// Format d'un fichier : sa configuration et l'identité du profil choisi dans l'interface.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    #[serde(default)]
    pub id: String,
    /// Nom affiché : valeur de la colonne `@parser`.
    #[serde(default)]
    pub name: String,
    pub parser: ParserConfig,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceSpec {
    pub path: String,
    pub profile: Profile,
    /// Correction d'horloge appliquée à cette source, en minutes.
    #[serde(default)]
    pub offset_minutes: i32,
}

/// Dossier suivi : ses fichiers correspondant au motif sont ajoutés à la vue, y compris
/// ceux créés plus tard (rotation des logs, nouveau fichier par jour…).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderSpec {
    pub path: String,
    /// Motifs de noms de fichiers séparés par `;` : `*.log;*.txt`.
    #[serde(default)]
    pub pattern: String,
    #[serde(default)]
    pub recursive: bool,
    #[serde(default)]
    pub offset_minutes: i32,
    /// Format imposé ; absent, il est détecté pour chaque fichier parmi `candidates`.
    #[serde(default)]
    pub profile: Option<Profile>,
    #[serde(default)]
    pub candidates: Vec<Profile>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderInfo {
    pub path: String,
    pub pattern: String,
    pub recursive: bool,
    pub offset_minutes: i32,
    /// Profil imposé, ou `None` (détection automatique).
    pub profile_id: Option<String>,
    pub files: usize,
}

/// Résultat de « Vider le dossier » (voir `View::empty_folder`).
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmptiedFolder {
    /// Fichiers supprimés, ou à supprimer pour un essai à blanc.
    pub files: Vec<String>,
    /// Fichiers impossibles à supprimer (ouverts par une autre application, protégés).
    pub failed: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceInfo {
    pub path: String,
    /// Nom affiché, unique dans la vue (dossier parent ajouté si deux fichiers homonymes).
    pub name: String,
    pub profile_id: String,
    pub parser_name: String,
    /// Index du dossier suivi qui a ajouté ce fichier.
    pub folder: Option<usize>,
    pub format: FormatKind,
    pub size: u64,
    pub lines: u32,
    pub total: usize,
    pub offset_minutes: i32,
    pub first_ts: Option<i64>,
    pub last_ts: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewStats {
    pub total: usize,
    pub matched: usize,
    pub lines: u32,
    pub size: u64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ViewChange {
    pub changed: bool,
    /// Les positions ont changé (rotation, réordonnancement, nouvelles colonnes) :
    /// l'interface doit tout recharger.
    pub reset: bool,
    /// Sinon, première position filtrée à recharger.
    pub first_changed: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub source: u16,
    /// Index de l'évènement dans sa source.
    pub index: u32,
    pub line: u32,
    pub line_count: u32,
    pub ts: Option<i64>,
    pub cells: Vec<String>,
    /// Correspondances de la recherche par cellule (unités UTF-16).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub highlights: Option<Vec<Vec<[u32; 2]>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryDetail {
    pub source: u16,
    pub index: u32,
    pub line: u32,
    pub line_count: u32,
    pub ts: Option<i64>,
    pub raw: String,
    pub fields: Vec<String>,
    pub highlights: Vec<[u32; 2]>,
    /// Position dans la vue filtrée, si l'évènement y figure.
    pub position: Option<usize>,
}

/// Évènement portant le même identifiant de corrélation que l'évènement choisi.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelatedEvent {
    pub source: u16,
    pub index: u32,
    pub ts: Option<i64>,
    pub level: String,
    pub message: String,
    /// Position dans la vue filtrée, si l'évènement y figure.
    pub position: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Related {
    /// Identifiant de l'évènement choisi.
    pub value: String,
    /// Nombre total d'évènements portant cet identifiant (lui compris).
    pub total: usize,
    /// Les premiers, dans l'ordre de la vue.
    pub events: Vec<RelatedEvent>,
}

/// Une trace (OpenTelemetry, ou tout évènement portant le même `traceId`) : ses spans pour
/// la cascade, et ses logs à leur instant.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Trace {
    pub trace_id: String,
    pub spans: Vec<TraceSpan>,
    pub logs: Vec<TraceLog>,
    /// Plus d'évènements que la limite : les suivants sont omis.
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceSpan {
    pub source: u16,
    pub index: u32,
    /// Position dans la vue filtrée, si le span y figure.
    pub position: Option<usize>,
    pub span_id: String,
    pub parent_span_id: String,
    /// Message du span : nom, requête SQL ou URL appelée.
    pub name: String,
    pub service: String,
    pub kind: String,
    pub operation: String,
    pub status: String,
    pub level: String,
    /// Début en millisecondes UTC (décalage de la source compris).
    pub start: i64,
    /// Durée en millisecondes.
    pub duration: f64,
    /// Autres propriétés non vides (attributs, exception…), pour le survol.
    pub attributes: Vec<(String, String)>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceLog {
    pub source: u16,
    pub index: u32,
    pub position: Option<usize>,
    /// Span en cours quand le log a été écrit (vide s'il n'est pas connu).
    pub span_id: String,
    pub ts: Option<i64>,
    pub level: String,
    pub message: String,
}

/// Champs d'un span repris dans `TraceSpan` : pas répétés dans ses attributs.
const SPAN_FIELDS: [&str; 15] = [
    "timestamp",
    "level",
    "message",
    "type",
    "service",
    "name",
    "kind",
    "operation",
    "duration",
    "status",
    "traceId",
    "spanId",
    "parentSpanId",
    SOURCE_COLUMN,
    PARSER_COLUMN,
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ValueCount {
    pub value: String,
    pub count: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Ref {
    src: u16,
    idx: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Special {
    None,
    Source,
    Parser,
    /// Horodatage recalculé : les formats diffèrent d'une source à l'autre.
    Time,
    /// Première valeur non vide des colonnes de corrélation de la source (`alts`).
    Correlation,
}

#[derive(Debug)]
struct ViewColumn {
    column: Column,
    special: Special,
    /// Index de la colonne dans chaque source.
    map: Vec<Option<usize>>,
    /// Colonne de corrélation : index des colonnes équivalentes dans chaque source, par
    /// ordre de préférence.
    alts: Vec<Vec<usize>>,
}

struct Slot {
    source: Source,
    /// Nom unique dans la vue (voir `assign_names`).
    name: String,
    profile_id: String,
    parser_name: String,
    folder: Option<usize>,
    offset_ms: i64,
    offset_minutes: i32,
    /// Évènements rangés par heure, même seule dans la vue : traces OpenTelemetry, dont
    /// chaque span arrive à sa fin, après ses enfants.
    time_ordered: bool,
}

struct Folder {
    spec: FolderSpec,
    pattern: NamePattern,
    /// Fichiers retirés par l'utilisateur : ils ne sont pas réajoutés.
    excluded: HashSet<PathBuf>,
}

pub struct View {
    slots: Vec<Slot>,
    columns: Vec<ViewColumn>,
    /// Tous les évènements, triés par horodatage si la vue a plusieurs sources.
    order: Vec<Ref>,
    /// Position de chaque évènement dans `order`, par source.
    pos_of: Vec<Vec<u32>>,
    query: Query,
    compiled: CompiledQuery,
    /// Positions (triées) dans `order` des évènements correspondant à la requête.
    filtered: Vec<u32>,
    /// Tri par colonne (`query.sort`) : positions (dans `order`) de la vue filtrée, dans
    /// l'ordre affiché. Vide sans tri par colonne : la grille suit `filtered`, ou son
    /// inverse en ordre décroissant (les plus récents en haut).
    sorted: Vec<u32>,
    folders: Vec<Folder>,
    last_scan: Option<Instant>,
    scan_interval: Duration,
    /// Regroupement de la vue filtrée selon une colonne, s'il est demandé.
    groups: Option<Groups>,
    /// Noms des colonnes de corrélation équivalentes (en minuscules).
    correlation: Vec<String>,
}

struct Ctx<'a> {
    view: &'a View,
    src: usize,
    entry: &'a Entry,
}

impl FieldAccess for Ctx<'_> {
    fn field(&self, column: usize) -> Cow<'_, str> {
        self.view.cell(column, self.src, self.entry)
    }
    fn text(&self) -> &str {
        self.entry.text()
    }
    fn raw(&self) -> &str {
        self.entry.raw()
    }
    fn line(&self) -> u32 {
        self.entry.line
    }
    fn ts(&self) -> Option<i64> {
        self.entry
            .ts
            .map(|t| t + self.view.slots[self.src].offset_ms)
    }
}

fn io_error(path: &str, e: io::Error) -> Error {
    if remote::is_url(path) && e.kind() != io::ErrorKind::Interrupted {
        return remote::url_error(path, &e);
    }
    let code = match e.kind() {
        io::ErrorKind::NotFound => ErrorCode::FileNotFound,
        io::ErrorKind::Interrupted => return ErrorCode::Cancelled.into(),
        _ => ErrorCode::ReadFailed,
    };
    Error::new(code).subject(path).detail(e)
}

impl View {
    /// Ouvre une vue sur des sources (éventuellement aucune : onglet vide).
    pub fn open(specs: &[SourceSpec]) -> Result<Self> {
        let mut view = Self {
            slots: Vec::new(),
            columns: Vec::new(),
            order: Vec::new(),
            pos_of: Vec::new(),
            query: Query::default(),
            compiled: CompiledQuery::default(),
            filtered: Vec::new(),
            sorted: Vec::new(),
            groups: None,
            correlation: Vec::new(),
            folders: Vec::new(),
            last_scan: None,
            scan_interval: FOLDER_SCAN_INTERVAL,
        };
        let _progress = progress::begin_cancellable(specs.iter().map(|s| s.path.as_str()));
        view.slots = Self::load_all(specs)?;
        view.rebuild()?;
        Ok(view)
    }

    /// Lit les sources en parallèle (chacune découpe aussi ses lignes en parallèle) : avec
    /// beaucoup de petits fichiers, la lecture et les étapes séquentielles se chevauchent.
    fn load_all(specs: &[SourceSpec]) -> Result<Vec<Slot>> {
        let cancellable = progress::current();
        specs
            .par_iter()
            .map(|spec| {
                let _worker = progress::worker(cancellable);
                Self::load(spec)
            })
            .collect()
    }

    fn load(spec: &SourceSpec) -> Result<Slot> {
        let mut source = Source::new(&spec.path, &spec.profile.parser)?;
        source.poll().map_err(|e| io_error(&spec.path, e))?;
        let time_ordered = stream::stream_name(&spec.path).is_some_and(|name| {
            stream::list()
                .iter()
                .any(|s| s.name == name && s.protocol == "otlp")
        });
        Ok(Slot {
            name: source.name().to_owned(),
            source,
            profile_id: spec.profile.id.clone(),
            parser_name: spec.profile.name.clone(),
            folder: None,
            offset_ms: i64::from(spec.offset_minutes) * 60_000,
            offset_minutes: spec.offset_minutes,
            time_ordered,
        })
    }

    pub fn is_merged(&self) -> bool {
        self.slots.len() > 1
    }

    /// Ordre par heure (vue fusionnée, ou traces) plutôt que l'ordre du fichier.
    fn time_ordered(&self) -> bool {
        self.is_merged() || self.slots.iter().any(|s| s.time_ordered)
    }

    pub fn columns(&self) -> Vec<Column> {
        self.columns.iter().map(|c| c.column.clone()).collect()
    }

    pub fn sources(&self) -> Vec<SourceInfo> {
        self.slots
            .iter()
            .map(|slot| {
                let s = &slot.source;
                let ts = |e: Option<&Entry>| e.and_then(|e| e.ts).map(|t| t + slot.offset_ms);
                SourceInfo {
                    path: s.path().display().to_string(),
                    name: slot.name.clone(),
                    profile_id: slot.profile_id.clone(),
                    parser_name: slot.parser_name.clone(),
                    folder: slot.folder,
                    format: s.config().format,
                    size: s.size(),
                    lines: s.line_count(),
                    total: s.entries().len(),
                    offset_minutes: slot.offset_minutes,
                    first_ts: ts(s.entries().first()),
                    last_ts: ts(s.entries().last()),
                }
            })
            .collect()
    }

    pub fn stats(&self) -> ViewStats {
        ViewStats {
            total: self.order.len(),
            matched: self.filtered.len(),
            lines: self.slots.iter().map(|s| s.source.line_count()).sum(),
            size: self.slots.iter().map(|s| s.source.size()).sum(),
        }
    }

    // --- Modification des sources ---------------------------------------------------

    pub fn add_source(&mut self, spec: &SourceSpec) -> Result<()> {
        if self.slots.len() >= usize::from(u16::MAX) {
            return Err(ErrorCode::TooManySources.into());
        }
        let _progress = progress::begin_cancellable([spec.path.as_str()]);
        self.slots.push(Self::load(spec)?);
        self.rebuild()
    }

    pub fn remove_source(&mut self, index: usize) -> Result<()> {
        if index >= self.slots.len() {
            return Err(ErrorCode::SourceNotFound.into());
        }
        let slot = self.slots.remove(index);
        // Retiré d'un dossier suivi : il ne doit pas réapparaître au prochain parcours.
        if let Some(folder) = slot.folder.and_then(|f| self.folders.get_mut(f)) {
            folder.excluded.insert(slot.source.path().to_path_buf());
        }
        self.rebuild()
    }

    pub fn set_source_parser(&mut self, index: usize, profile: &Profile) -> Result<()> {
        let slot = self.slots.get_mut(index).ok_or(ErrorCode::SourceNotFound)?;
        let path = slot.source.path().display().to_string();
        let _progress = progress::begin([path.as_str()]);
        slot.source.set_parser(&profile.parser)?;
        slot.profile_id = profile.id.clone();
        slot.parser_name = profile.name.clone();
        slot.source.poll().map_err(|e| io_error(&path, e))?;
        self.rebuild()
    }

    pub fn set_source_offset(&mut self, index: usize, minutes: i32) -> Result<()> {
        let slot = self.slots.get_mut(index).ok_or(ErrorCode::SourceNotFound)?;
        slot.offset_minutes = minutes;
        slot.offset_ms = i64::from(minutes) * 60_000;
        self.rebuild()
    }

    /// Colonnes de corrélation équivalentes (`correlationId`, `X-Correlation-Id`…) : la
    /// colonne `@correlation` affiche la première valeur non vide. Un nom reconnaît aussi
    /// les propriétés qui se terminent par `:nom` ou `.nom` (sans tenir compte de la casse).
    pub fn set_correlation(&mut self, names: &[String]) -> Result<()> {
        let names: Vec<String> = names
            .iter()
            .map(|n| n.trim().to_lowercase())
            .filter(|n| !n.is_empty())
            .collect();
        if names == self.correlation {
            return Ok(());
        }
        self.correlation = names;
        self.rebuild()
    }

    /// Évènements de toute la vue (filtres ignorés) portant le même identifiant de
    /// corrélation que l'évènement `index` de la source `source` ; `None` sans identifiant.
    pub fn related(&self, source: usize, index: usize, limit: usize) -> Option<Related> {
        let column = self
            .columns
            .iter()
            .position(|c| c.special == Special::Correlation)?;
        let entry = self.slots.get(source)?.source.entries().get(index)?;
        let value = self.cell(column, source, entry).into_owned();
        if value.is_empty() {
            return None;
        }
        let matching: Vec<usize> = (0..self.order.len())
            .into_par_iter()
            .filter(|&pos| {
                let r = self.order[pos];
                self.cell(column, usize::from(r.src), self.entry(r)) == value.as_str()
            })
            .collect();
        let level = self.column_index("level");
        let message = self.column_index("message");
        let events = matching
            .iter()
            .take(limit)
            .map(|&pos| {
                let r = self.order[pos];
                let src = usize::from(r.src);
                let entry = self.entry(r);
                let text = |c: Option<usize>| c.map(|c| self.cell(c, src, entry).into_owned());
                let message = text(message)
                    .filter(|m| !m.is_empty())
                    .unwrap_or_else(|| entry.text().lines().next().unwrap_or("").to_owned());
                RelatedEvent {
                    source: r.src,
                    index: r.idx,
                    ts: entry.ts.map(|t| t + self.slots[src].offset_ms),
                    level: text(level).unwrap_or_default(),
                    message: truncate_to(&message, 300),
                    position: self.rank_of(pos as u32),
                }
            })
            .collect();
        Some(Related {
            value,
            total: matching.len(),
            events,
        })
    }

    /// Trace de l'évènement désigné : les évènements de même `traceId` (colonne `traceId`,
    /// sans tenir compte de la casse, ou colonne de corrélation), spans et logs séparés.
    /// `None` si l'évènement n'a pas d'identifiant de trace.
    pub fn trace(&self, source: usize, index: usize, limit: usize) -> Option<Trace> {
        let columns: Vec<usize> = self
            .columns
            .iter()
            .enumerate()
            .filter(|(_, c)| {
                c.special == Special::Correlation || is_correlation(&c.column.name, "traceid")
            })
            .map(|(i, _)| i)
            .collect();
        // Premier identifiant non vide de l'évènement (colonne `traceId` ou de corrélation).
        let id_matches = |src: usize, entry: &Entry, wanted: &str| {
            columns
                .iter()
                .map(|&c| self.cell(c, src, entry))
                .find(|v| !v.is_empty())
                .is_some_and(|v| v == wanted)
        };
        let entry = self.slots.get(source)?.source.entries().get(index)?;
        let trace_id = columns
            .iter()
            .map(|&c| self.cell(c, source, entry))
            .find(|v| !v.is_empty())?
            .into_owned();
        let matching: Vec<usize> = (0..self.order.len())
            .into_par_iter()
            .filter(|&pos| {
                let r = self.order[pos];
                id_matches(usize::from(r.src), self.entry(r), &trace_id)
            })
            .collect();

        let col = |name: &str| self.column_index(name);
        let [level, message, span_id, parent, duration, service, kind, operation, status] = [
            "level",
            "message",
            "spanId",
            "parentSpanId",
            "duration",
            "service",
            "kind",
            "operation",
            "status",
        ]
        .map(col);
        let mut trace = Trace {
            trace_id,
            spans: Vec::new(),
            logs: Vec::new(),
            truncated: matching.len() > limit,
        };
        for &pos in matching.iter().take(limit) {
            let r = self.order[pos];
            let src = usize::from(r.src);
            let entry = self.entry(r);
            let text = |c: Option<usize>| {
                c.map_or(String::new(), |c| self.cell(c, src, entry).into_owned())
            };
            let position = self.rank_of(pos as u32);
            let ts = entry.ts.map(|t| t + self.slots[src].offset_ms);
            let span = text(span_id);
            let ms = text(duration).trim().parse::<f64>().ok();
            match (ts, ms) {
                (Some(start), Some(duration)) if !span.is_empty() => {
                    let attributes = self
                        .columns
                        .iter()
                        .enumerate()
                        .filter(|(_, c)| {
                            c.special == Special::None
                                && !SPAN_FIELDS.contains(&c.column.name.as_str())
                        })
                        .filter_map(|(i, c)| {
                            let value = self.cell(i, src, entry);
                            (!value.is_empty())
                                .then(|| (c.column.name.clone(), truncate_to(&value, 4000)))
                        })
                        .take(60)
                        .collect();
                    trace.spans.push(TraceSpan {
                        source: r.src,
                        index: r.idx,
                        position,
                        span_id: span,
                        parent_span_id: text(parent),
                        name: truncate_to(&text(message), 500),
                        service: text(service),
                        kind: text(kind),
                        operation: text(operation),
                        status: text(status),
                        level: text(level),
                        start,
                        duration,
                        attributes,
                    });
                }
                _ => {
                    let message = Some(text(message))
                        .filter(|m| !m.is_empty())
                        .unwrap_or_else(|| entry.text().lines().next().unwrap_or("").to_owned());
                    trace.logs.push(TraceLog {
                        source: r.src,
                        index: r.idx,
                        position,
                        span_id: span,
                        ts,
                        level: text(level),
                        message: truncate_to(&message, 300),
                    });
                }
            }
        }
        Some(trace)
    }

    /// Profil de la vue filtrée : spans cumulés par chemin d'appel et par endpoint, ou piles
    /// échantillonnées d'un profil CPU (colonne `frames`). `mode` absent : les spans s'il y
    /// en a, sinon les piles.
    pub fn flame(&self, mode: Option<FlameMode>) -> FlameProfile {
        let col = |name: &str| self.column_index(name);
        let trace_columns: Vec<usize> = self
            .columns
            .iter()
            .enumerate()
            .filter(|(_, c)| {
                c.special == Special::Correlation || is_correlation(&c.column.name, "traceid")
            })
            .map(|(i, _)| i)
            .collect();
        let [span_id, parent, duration, message, service, operation, status, level] = [
            "spanId",
            "parentSpanId",
            "duration",
            "message",
            "service",
            "operation",
            "status",
            "level",
        ]
        .map(col);
        let [stack, weight, samples] = ["frames", "weight", "samples"].map(col);
        let has_spans = span_id.is_some() && duration.is_some() && !trace_columns.is_empty();
        let has_samples = stack.is_some();
        let mode = match mode {
            Some(m) => m,
            None if !has_spans && has_samples => FlameMode::Samples,
            None => FlameMode::Spans,
        };

        let text = |c: Option<usize>, src: usize, entry: &Entry| -> String {
            c.map_or(String::new(), |c| self.cell(c, src, entry).into_owned())
        };
        let number = |c: Option<usize>, src: usize, entry: &Entry| -> Option<f64> {
            c.and_then(|c| self.cell(c, src, entry).trim().parse::<f64>().ok())
        };
        let mut profile = FlameProfile {
            mode,
            unit: "ms",
            root: flame::from_samples(&[]),
            endpoints: Vec::new(),
            endpoint_count: 0,
            items: 0,
            traces: 0,
            has_spans,
            has_samples,
        };
        match mode {
            FlameMode::Spans if has_spans => {
                let spans: Vec<SpanInput> = self
                    .filtered
                    .par_iter()
                    .enumerate()
                    .filter_map(|(position, &pos)| {
                        let r = self.order[pos as usize];
                        let src = usize::from(r.src);
                        let entry = self.entry(r);
                        let id = text(span_id, src, entry);
                        let ms = number(duration, src, entry)?;
                        if id.is_empty() {
                            return None;
                        }
                        let trace_id = trace_columns
                            .iter()
                            .map(|&c| self.cell(c, src, entry))
                            .find(|v| !v.is_empty())?
                            .into_owned();
                        let level = text(level, src, entry);
                        let name = Some(text(message, src, entry))
                            .filter(|m| !m.is_empty())
                            .unwrap_or_else(|| {
                                entry.text().lines().next().unwrap_or("").to_owned()
                            });
                        Some(SpanInput {
                            trace_id,
                            span_id: id,
                            parent_span_id: text(parent, src, entry),
                            name: truncate_to(&name, 300),
                            service: text(service, src, entry),
                            operation: text(operation, src, entry),
                            error: text(status, src, entry) == "error"
                                || level == "ERROR"
                                || level == "FATAL",
                            start: entry.ts.map_or(0, |t| t + self.slots[src].offset_ms),
                            duration: ms,
                            source: r.src,
                            index: r.idx,
                            position: Some(position),
                        })
                    })
                    .collect();
                let (root, endpoints, traces, endpoint_count) = flame::from_spans(&spans);
                profile.items = spans.len();
                profile.root = root;
                profile.endpoints = endpoints;
                profile.endpoint_count = endpoint_count;
                profile.traces = traces;
            }
            FlameMode::Samples if has_samples => {
                let inputs: Vec<SampleInput> = self
                    .filtered
                    .par_iter()
                    .filter_map(|&pos| {
                        let r = self.order[pos as usize];
                        let src = usize::from(r.src);
                        let entry = self.entry(r);
                        let frames = flame::split_stack(&text(stack, src, entry));
                        if frames.is_empty() {
                            return None;
                        }
                        let count = number(samples, src, entry).unwrap_or(1.0);
                        let weight = number(weight, src, entry).unwrap_or(count);
                        Some(SampleInput {
                            frames,
                            weight,
                            count: count.max(0.0).round() as u64,
                        })
                    })
                    .collect();
                profile.unit = if weight.is_some() { "ms" } else { "samples" };
                profile.items = inputs.len();
                profile.root = flame::from_samples(&inputs);
            }
            _ => {}
        }
        profile
    }

    pub fn set_query(&mut self, query: Query) -> Result<()> {
        if query.same_selection(&self.query) {
            // Seul l'ordre change : les évènements retenus et les groupes restent.
            let before = (self.sort_column(), self.descending());
            self.query = query;
            match (before, (self.sort_column(), self.descending())) {
                // Même tri : rien à refaire.
                ((Some(a), was), (Some(b), now)) if a == b && was == now => {}
                // Même colonne, l'autre sens : l'ordre se retourne, sans recalculer les clés.
                ((Some(a), _), (Some(b), _)) if a == b => self.flip_sort(a),
                _ => self.resort(),
            }
            return Ok(());
        }
        self.compiled = self.compile(&query)?;
        self.query = query;
        self.refilter_from(0);
        self.regroup(0);
        self.resort();
        Ok(())
    }

    /// Relit toutes les sources depuis le début (un fichier supprimé entre-temps reste vide).
    pub fn reload(&mut self) -> Result<()> {
        let paths: Vec<String> = self
            .slots
            .iter()
            .map(|s| s.source.path().display().to_string())
            .collect();
        let _progress = progress::begin(paths.iter().map(String::as_str));
        for slot in &mut self.slots {
            let config = slot.source.config().clone();
            let path = slot.source.path().display().to_string();
            // URL : téléchargée de nouveau.
            if remote::is_url(&path) {
                remote::forget(&path);
            }
            slot.source.set_parser(&config)?;
            match slot.source.poll() {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(io_error(&path, e)),
                _ => {}
            }
        }
        self.scan_folders();
        self.rebuild()
    }

    // --- Dossiers suivis -------------------------------------------------------------

    pub fn folders(&self) -> Vec<FolderInfo> {
        self.folders
            .iter()
            .enumerate()
            .map(|(index, f)| FolderInfo {
                path: f.spec.path.clone(),
                pattern: f.spec.pattern.clone(),
                recursive: f.spec.recursive,
                offset_minutes: f.spec.offset_minutes,
                profile_id: f.spec.profile.as_ref().map(|p| p.id.clone()),
                files: self
                    .slots
                    .iter()
                    .filter(|s| s.folder == Some(index))
                    .count(),
            })
            .collect()
    }

    /// Suit un dossier : ses fichiers actuels sont ajoutés tout de suite, les suivants au
    /// fil de l'eau.
    pub fn add_folder(&mut self, spec: FolderSpec) -> Result<()> {
        if !Path::new(&spec.path).is_dir() {
            return Err(Error::new(ErrorCode::FileNotFound).subject(spec.path.as_str()));
        }
        self.folders.push(Folder {
            pattern: NamePattern::new(&spec.pattern),
            spec,
            excluded: HashSet::new(),
        });
        let _progress = progress::begin_cancellable([]);
        self.scan_folders();
        // Annulé : le dossier n'est pas suivi (il serait relu au prochain parcours).
        if progress::cancelled() {
            let index = self.folders.len() - 1;
            self.folders.pop();
            self.slots.retain(|s| s.folder != Some(index));
            self.rebuild()?;
            return Err(ErrorCode::Cancelled.into());
        }
        self.rebuild()
    }

    /// Change les réglages d'un dossier : ses fichiers sont retirés puis recherchés à nouveau.
    pub fn update_folder(&mut self, index: usize, spec: FolderSpec) -> Result<()> {
        let folder = self
            .folders
            .get_mut(index)
            .ok_or(ErrorCode::SourceNotFound)?;
        folder.pattern = NamePattern::new(&spec.pattern);
        folder.spec = spec;
        folder.excluded.clear();
        self.slots.retain(|s| s.folder != Some(index));
        self.scan_folders();
        self.rebuild()
    }

    /// Ne suit plus un dossier et retire ses fichiers de la vue.
    pub fn remove_folder(&mut self, index: usize) -> Result<()> {
        if index >= self.folders.len() {
            return Err(ErrorCode::SourceNotFound.into());
        }
        self.folders.remove(index);
        self.slots.retain(|s| s.folder != Some(index));
        for slot in &mut self.slots {
            if let Some(f) = slot.folder.filter(|f| *f > index) {
                slot.folder = Some(f - 1);
            }
        }
        self.rebuild()
    }

    /// Vide un dossier suivi : supprime du disque tous ses fichiers correspondant au motif
    /// (sous-dossiers compris s'il est récursif, sans limite de nombre), et les retire de la
    /// vue. Le dossier reste suivi : les fichiers recréés ensuite seront ajoutés. Avec
    /// `dry_run`, rien n'est supprimé : la liste des fichiers concernés est renvoyée.
    pub fn empty_folder(&mut self, index: usize, dry_run: bool) -> Result<EmptiedFolder> {
        let folder = self.folders.get(index).ok_or(ErrorCode::SourceNotFound)?;
        let files = matching_files(
            Path::new(&folder.spec.path),
            &folder.pattern,
            folder.spec.recursive,
        );
        if dry_run {
            return Ok(EmptiedFolder {
                files: files.iter().map(|p| p.display().to_string()).collect(),
                failed: Vec::new(),
            });
        }
        let mut report = EmptiedFolder::default();
        let mut deleted = HashSet::new();
        for path in files {
            match std::fs::remove_file(&path) {
                // Déjà supprimé entre-temps : le résultat est le même.
                Err(e) if e.kind() != io::ErrorKind::NotFound => {
                    report.failed.push(path.display().to_string());
                }
                _ => {
                    report.files.push(path.display().to_string());
                    deleted.insert(path);
                }
            }
        }
        self.slots
            .retain(|s| s.folder != Some(index) || !deleted.contains(s.source.path()));
        self.rebuild()?;
        Ok(report)
    }

    /// Intervalle minimal entre deux parcours des dossiers (2 s par défaut).
    pub fn set_scan_interval(&mut self, interval: Duration) {
        self.scan_interval = interval;
    }

    /// Ajoute les fichiers apparus dans les dossiers suivis. Retourne `true` si la vue a
    /// de nouvelles sources (elle doit alors être reconstruite).
    fn scan_folders(&mut self) -> bool {
        self.last_scan = Some(Instant::now());
        let known: HashSet<PathBuf> = self
            .slots
            .iter()
            .map(|s| s.source.path().to_path_buf())
            .collect();
        let mut added = false;
        for (index, folder) in self.folders.iter().enumerate() {
            let files: Vec<PathBuf> = scan(
                Path::new(&folder.spec.path),
                &folder.pattern,
                folder.spec.recursive,
            )
            .into_iter()
            .filter(|path| !known.contains(path) && !folder.excluded.contains(path))
            .collect();
            let names: Vec<String> = files.iter().map(|p| p.display().to_string()).collect();
            let _progress = progress::begin(names.iter().map(String::as_str));
            for path in files {
                if self.slots.len() >= usize::from(u16::MAX) || progress::cancelled() {
                    return added;
                }
                let Some(profile) = folder_profile(&folder.spec, &path) else {
                    continue;
                };
                let spec = SourceSpec {
                    path: path.display().to_string(),
                    profile,
                    offset_minutes: folder.spec.offset_minutes,
                };
                // Un fichier illisible (droits, verrou) est ignoré : on réessaiera.
                if let Ok(mut slot) = Self::load(&spec) {
                    slot.folder = Some(index);
                    self.slots.push(slot);
                    added = true;
                }
            }
        }
        added
    }

    // --- Lecture incrémentale ------------------------------------------------------

    /// Lit les ajouts de toutes les sources et met à jour la vue.
    pub fn poll(&mut self) -> io::Result<ViewChange> {
        let mut changes = Vec::new();
        for (src, slot) in self.slots.iter_mut().enumerate() {
            // Un fichier momentanément absent (rotation) ou supprimé n'empêche pas de
            // suivre les autres ; ses évènements déjà lus restent affichés.
            if let Ok(Some(change)) = slot.source.poll() {
                changes.push((src, change));
            }
        }

        let scan_due = !self.folders.is_empty()
            && self
                .last_scan
                .is_none_or(|t| t.elapsed() >= self.scan_interval);
        let discovered = scan_due && self.scan_folders();
        if changes.is_empty() && !discovered {
            return Ok(ViewChange::default());
        }

        let needs_rebuild = discovered
            || changes.iter().any(|(src, c)| {
                c.reset || c.columns_changed || self.slots[*src].source.entries().len() < c.old_len
            });
        if needs_rebuild {
            self.rebuild()
                .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
            return Ok(ViewChange {
                changed: true,
                reset: true,
                first_changed: 0,
            });
        }

        // Évènements modifiés sur place (continuations) : leur position ne change pas.
        let mut modified = Vec::new();
        let mut added = Vec::new();
        for &(src, c) in &changes {
            let len = self.slots[src].source.entries().len();
            let kept = c.old_len.min(len);
            modified.extend(self.pos_of[src].iter().take(kept).skip(c.first_changed));
            for idx in c.first_changed.max(c.old_len)..len {
                added.push(Ref {
                    src: src as u16,
                    idx: idx as u32,
                });
            }
        }

        let mut late = false;
        if self.time_ordered() {
            added.par_sort_by_key(|r| (self.key(*r), r.src, r.idx));
            // Une source a écrit des évènements plus anciens que la fin de la vue : le cas
            // courant quand plusieurs services écrivent en même temps (tampons d'écriture).
            late = match (added.first(), self.order.last()) {
                (Some(first), Some(last)) => self.key(*first) < self.key(*last),
                _ => false,
            };
        }

        let mut first_changed = self.filtered.len();
        for &pos in &modified {
            let matches = self.matches_at(pos as usize);
            match (self.filtered.binary_search(&pos), matches) {
                (Ok(i), false) => {
                    self.filtered.remove(i);
                    first_changed = first_changed.min(i);
                }
                (Ok(i), true) => first_changed = first_changed.min(i),
                (Err(i), true) => {
                    self.filtered.insert(i, pos);
                    first_changed = first_changed.min(i);
                }
                (Err(_), false) => {}
            }
        }

        if late {
            // Insérés à leur place, sans tout reconstruire : seuls les nouveaux évènements
            // sont comparés à la requête, les positions suivantes sont décalées.
            first_changed = first_changed.min(self.merge_late(&added));
            self.regroup(first_changed);
            let first_changed = match self.sort_column() {
                // Positions renumérotées : le tri par colonne est recalculé.
                Some(_) => {
                    self.resort();
                    0
                }
                None if self.descending() => 0,
                None => first_changed,
            };
            return Ok(ViewChange {
                changed: true,
                reset: false,
                first_changed,
            });
        }

        let start = self.order.len();
        for r in added {
            self.set_pos(r, self.order.len() as u32);
            self.order.push(r);
        }
        first_changed = first_changed.min(self.filtered.len());
        self.refilter_from(start);
        self.regroup(first_changed);

        // Rang affiché à partir duquel la grille doit recharger ses lignes.
        let first_changed = match self.sort_column() {
            Some(column) => self.resort_changed(column, &modified, start),
            // Les plus récents en haut : les nouvelles lignes décalent toutes les autres.
            None if self.descending() => 0,
            None => first_changed,
        };
        Ok(ViewChange {
            changed: true,
            reset: false,
            first_changed,
        })
    }

    /// Position de l'évènement `r` dans `order` (les index d'une source peuvent arriver dans
    /// le désordre : un fichier dont les heures reculent).
    fn set_pos(&mut self, r: Ref, pos: u32) {
        let positions = &mut self.pos_of[usize::from(r.src)];
        let idx = r.idx as usize;
        if positions.len() <= idx {
            positions.resize(idx + 1, 0);
        }
        positions[idx] = pos;
    }

    /// Fusionne dans `order` des évènements plus anciens que sa fin (`added`, triés) :
    /// les positions à partir du premier inséré sont renumérotées (`pos_of`, `filtered`), et
    /// seuls les nouveaux évènements sont comparés à la requête. Renvoie le premier index de
    /// `filtered` modifié.
    fn merge_late(&mut self, added: &[Ref]) -> usize {
        let sort_key = |view: &Self, r: Ref| (view.key(r), r.src, r.idx);
        let first = sort_key(self, added[0]);
        let from = self.order.partition_point(|&r| sort_key(self, r) < first);
        let tail: Vec<Ref> = self.order.drain(from..).collect();

        // Fusion des deux suites triées ; `moved[i]` : nouvelle position de l'ancienne
        // position `from + i`, `inserted` : positions des nouveaux évènements.
        let mut moved = Vec::with_capacity(tail.len());
        let mut inserted = Vec::with_capacity(added.len());
        let (mut i, mut j) = (0, 0);
        while i < tail.len() || j < added.len() {
            let pos = self.order.len() as u32;
            let take_old = j == added.len()
                || (i < tail.len() && sort_key(self, tail[i]) <= sort_key(self, added[j]));
            if take_old {
                moved.push(pos);
                self.order.push(tail[i]);
                i += 1;
            } else {
                inserted.push(pos);
                self.order.push(added[j]);
                j += 1;
            }
        }
        for pos in from..self.order.len() {
            self.set_pos(self.order[pos], pos as u32);
        }

        let cut = self.filtered.partition_point(|&p| (p as usize) < from);
        let kept: Vec<u32> = self.filtered[cut..]
            .iter()
            .map(|&p| moved[p as usize - from])
            .collect();
        let view = &*self;
        let matched: Vec<u32> = if view.compiled.is_empty() {
            inserted
        } else {
            inserted
                .into_par_iter()
                .filter(|&p| view.matches_at(p as usize))
                .collect()
        };
        // Les deux listes sont croissantes : fusion.
        self.filtered.truncate(cut);
        let (mut a, mut b) = (0, 0);
        while a < kept.len() && b < matched.len() {
            if kept[a] < matched[b] {
                self.filtered.push(kept[a]);
                a += 1;
            } else {
                self.filtered.push(matched[b]);
                b += 1;
            }
        }
        self.filtered.extend_from_slice(&kept[a..]);
        self.filtered.extend_from_slice(&matched[b..]);
        cut
    }

    // --- Ordre d'affichage ------------------------------------------------------------

    /// Colonne du tri par colonne (`None` : ordre de la vue, éventuellement inversé). Le tri
    /// sur l'horodatage est l'ordre de la vue : chronologique, et sans calcul au fil des ajouts.
    fn sort_column(&self) -> Option<usize> {
        let sort = self.query.sort.as_ref()?;
        if sort.column.is_empty() || sort.column == "timestamp" {
            return None;
        }
        self.column_index(&sort.column)
    }

    fn descending(&self) -> bool {
        self.query.sort.as_ref().is_some_and(|s| s.descending)
    }

    fn sort_key(&self, column: usize, pos: u32) -> SortKey {
        let r = self.order[pos as usize];
        let levels = self.columns[column].column.name == "level";
        SortKey::of(
            &self.cell(column, usize::from(r.src), self.entry(r)),
            levels,
        )
    }

    /// Recalcule tout l'ordre du tri par colonne (nouvelle requête, nouveau tri, reconstruction).
    fn resort(&mut self) {
        self.sorted.clear();
        let Some(column) = self.sort_column() else {
            return;
        };
        let descending = self.descending();
        let view = &*self;
        let mut keyed: Vec<(SortKey, u32)> = view
            .filtered
            .par_iter()
            .map(|&pos| (view.sort_key(column, pos), pos))
            .collect();
        keyed.par_sort_unstable_by(|a, b| sort::compare(a, b, descending));
        self.sorted = keyed.into_iter().map(|(_, pos)| pos).collect();
    }

    /// Change le sens du tri par colonne : l'ordre décroissant est l'ordre croissant
    /// retourné (`sort::compare`), sauf les valeurs vides, toujours à la fin, dont l'ordre se
    /// retourne aussi. Un parcours de la liste au lieu d'un tri complet.
    fn flip_sort(&mut self, column: usize) {
        let empty_from = self
            .sorted
            .partition_point(|&p| self.sort_key(column, p) != SortKey::Empty);
        let (values, empties) = self.sorted.split_at_mut(empty_from);
        values.reverse();
        empties.reverse();
    }

    /// Tri par colonne après une lecture : retire les évènements modifiés (`modified`), puis
    /// insère à leur rang ceux qui correspondent à la requête parmi eux et parmi les ajouts
    /// (positions ≥ `start`). Renvoie le premier rang affiché modifié.
    fn resort_changed(&mut self, column: usize, modified: &[u32], start: usize) -> usize {
        let descending = self.descending();
        let mut first = self.sorted.len();
        if !modified.is_empty() {
            let gone: HashSet<u32> = modified.iter().copied().collect();
            if let Some(i) = self.sorted.iter().position(|p| gone.contains(p)) {
                first = i;
            }
            self.sorted.retain(|p| !gone.contains(p));
        }
        let cut = self.filtered.partition_point(|&p| (p as usize) < start);
        let mut incoming: Vec<u32> = modified
            .iter()
            .copied()
            .filter(|p| self.filtered.binary_search(p).is_ok())
            .chain(self.filtered[cut..].iter().copied())
            .collect();
        if incoming.is_empty() {
            return first.min(self.sorted.len());
        }
        if incoming.len() > 50_000 || incoming.len() * 4 > self.sorted.len() {
            // Gros ajout : un tri complet coûte moins que des insertions une à une.
            self.resort();
            return 0;
        }
        let mut keyed: Vec<(SortKey, u32)> = incoming
            .drain(..)
            .map(|pos| (self.sort_key(column, pos), pos))
            .collect();
        keyed.sort_unstable_by(|a, b| sort::compare(a, b, descending));
        // Rang d'insertion de chaque nouvel évènement (croissants : les clés sont triées).
        let ranks: Vec<usize> = keyed
            .iter()
            .map(|item| {
                self.sorted.partition_point(|&p| {
                    sort::compare(&(self.sort_key(column, p), p), item, descending)
                        == std::cmp::Ordering::Less
                })
            })
            .collect();
        first = first.min(ranks[0]);
        let mut merged = Vec::with_capacity(self.sorted.len() + keyed.len());
        let mut from = 0;
        for ((_, pos), rank) in keyed.iter().zip(&ranks) {
            merged.extend_from_slice(&self.sorted[from..*rank]);
            merged.push(*pos);
            from = *rank;
        }
        merged.extend_from_slice(&self.sorted[from..]);
        self.sorted = merged;
        first
    }

    /// Position (dans `order`) de la ligne affichée au rang `rank`.
    fn shown(&self, rank: usize) -> Option<u32> {
        if self.sort_column().is_some() {
            return self.sorted.get(rank).copied();
        }
        let len = self.filtered.len();
        let index = if self.descending() {
            len.checked_sub(rank + 1)?
        } else {
            rank
        };
        self.filtered.get(index).copied()
    }

    /// Rang affiché de l'évènement `pos` (position dans `order`), s'il est dans la vue filtrée.
    fn rank_of(&self, pos: u32) -> Option<usize> {
        let index = self.filtered.binary_search(&pos).ok()?;
        match self.sort_column() {
            Some(column) => {
                let item = (self.sort_key(column, pos), pos);
                let descending = self.descending();
                self.sorted
                    .binary_search_by(|&p| {
                        sort::compare(&(self.sort_key(column, p), p), &item, descending)
                    })
                    .ok()
            }
            None if self.descending() => Some(self.filtered.len() - 1 - index),
            None => Some(index),
        }
    }

    /// Positions de toute la vue filtrée, dans l'ordre affiché.
    fn shown_all(&self) -> Vec<u32> {
        if self.sort_column().is_some() {
            self.sorted.clone()
        } else if self.descending() {
            self.filtered.iter().rev().copied().collect()
        } else {
            self.filtered.clone()
        }
    }

    /// Rang dans `members` (indices de `filtered`, chronologiques) de la ligne affichée au
    /// rang `rank` d'un groupe : les groupes suivent l'ordre de la vue, inversé en ordre
    /// décroissant (le tri par colonne ne s'applique qu'à la grille non groupée).
    fn group_index(&self, len: usize, rank: usize) -> Option<usize> {
        if self.descending() && self.sort_column().is_none() {
            len.checked_sub(rank + 1)
        } else {
            (rank < len).then_some(rank)
        }
    }

    // --- Reconstruction ---------------------------------------------------------------

    fn rebuild(&mut self) -> Result<()> {
        self.assign_names();
        self.rebuild_columns();
        self.compiled = self.compile(&self.query)?;
        self.rebuild_order();
        self.refilter_from(0);
        self.regroup(0);
        self.resort();
        Ok(())
    }

    /// Noms uniques : deux fichiers homonymes sont distingués par leur dossier parent,
    /// puis par un numéro (les filtres sur `@source` portent sur ce nom).
    fn assign_names(&mut self) {
        let base: Vec<String> = self
            .slots
            .iter()
            .map(|s| s.source.name().to_owned())
            .collect();
        let mut names: Vec<String> = base
            .iter()
            .zip(&self.slots)
            .map(|(name, slot)| {
                let parent = slot
                    .source
                    .path()
                    .parent()
                    .and_then(|p| p.file_name())
                    .map(|p| p.to_string_lossy().into_owned());
                match parent {
                    Some(parent) if base.iter().filter(|b| *b == name).count() > 1 => {
                        format!("{parent}/{name}")
                    }
                    _ => name.clone(),
                }
            })
            .collect();
        for i in 0..names.len() {
            let before = names[..i].iter().filter(|n| **n == names[i]).count();
            if before > 0 {
                names[i] = format!("{} ({})", names[i], before + 1);
            }
        }
        for (slot, name) in self.slots.iter_mut().zip(names) {
            slot.name = name;
        }
    }

    /// Union des colonnes des sources : horodatage et niveau d'abord, message à la fin,
    /// puis les propriétés découvertes.
    fn rebuild_columns(&mut self) {
        let merged = self.is_merged();
        let count = self.slots.len();
        let mut names: Vec<(String, ColumnKind)> = Vec::new();
        let mut seen = HashMap::new();
        let mut add = |name: &str, kind: ColumnKind, names: &mut Vec<(String, ColumnKind)>| {
            if !seen.contains_key(name) {
                seen.insert(name.to_owned(), names.len());
                names.push((name.to_owned(), kind));
            }
        };
        let all: Vec<&Column> = self.slots.iter().flat_map(|s| s.source.columns()).collect();
        let find = |name: &str| all.iter().find(|c| c.name == name).map(|c| c.kind);

        for name in ["timestamp", "level"] {
            if let Some(kind) = find(name) {
                add(name, kind, &mut names);
            }
        }
        for c in all
            .iter()
            .filter(|c| c.kind != ColumnKind::Property && c.name != "message")
        {
            add(&c.name, c.kind, &mut names);
        }
        if let Some(kind) = find("message") {
            add("message", kind, &mut names);
        }
        for c in all.iter().filter(|c| c.kind == ColumnKind::Property) {
            add(&c.name, c.kind, &mut names);
        }

        let mut columns = Vec::with_capacity(names.len() + 1);
        if merged {
            columns.push(ViewColumn {
                column: Column {
                    name: SOURCE_COLUMN.into(),
                    kind: ColumnKind::Source,
                },
                special: Special::Source,
                map: vec![None; count],
                alts: Vec::new(),
            });
            columns.push(ViewColumn {
                column: Column {
                    name: PARSER_COLUMN.into(),
                    kind: ColumnKind::Source,
                },
                special: Special::Parser,
                map: vec![None; count],
                alts: Vec::new(),
            });
        }
        // Colonne unifiée, si une source a l'une des colonnes de corrélation.
        let alts: Vec<Vec<usize>> = self
            .slots
            .iter()
            .map(|s| {
                let mut found = Vec::new();
                for wanted in &self.correlation {
                    for c in s.source.columns() {
                        if is_correlation(&c.name, wanted) {
                            if let Some(i) = s.source.column_index(&c.name) {
                                if !found.contains(&i) {
                                    found.push(i);
                                }
                            }
                        }
                    }
                }
                found
            })
            .collect();
        if alts.iter().any(|a| !a.is_empty()) {
            columns.push(ViewColumn {
                column: Column {
                    name: CORRELATION_COLUMN.into(),
                    kind: ColumnKind::Source,
                },
                special: Special::Correlation,
                map: vec![None; count],
                alts,
            });
        }
        for (name, kind) in names {
            let map = self
                .slots
                .iter()
                .map(|s| s.source.column_index(&name))
                .collect();
            let special = if merged && name == "timestamp" {
                Special::Time
            } else {
                Special::None
            };
            columns.push(ViewColumn {
                column: Column { name, kind },
                special,
                map,
                alts: Vec::new(),
            });
        }
        self.columns = columns;
    }

    fn rebuild_order(&mut self) {
        let mut order: Vec<Ref> = self
            .slots
            .iter()
            .enumerate()
            .flat_map(|(src, s)| {
                (0..s.source.entries().len() as u32).map(move |idx| Ref {
                    src: src as u16,
                    idx,
                })
            })
            .collect();
        if self.time_ordered() {
            order.par_sort_by_key(|r| (self.key(*r), r.src, r.idx));
        }
        let mut pos_of: Vec<Vec<u32>> = self
            .slots
            .iter()
            .map(|s| vec![0; s.source.entries().len()])
            .collect();
        for (pos, r) in order.iter().enumerate() {
            pos_of[usize::from(r.src)][r.idx as usize] = pos as u32;
        }
        self.order = order;
        self.pos_of = pos_of;
    }

    fn compile(&self, query: &Query) -> Result<CompiledQuery> {
        Ok(CompiledQuery::compile(query, |name| {
            self.columns.iter().position(|c| c.column.name == name)
        })?)
    }

    fn refilter_from(&mut self, start: usize) {
        let cut = self.filtered.partition_point(|&p| (p as usize) < start);
        self.filtered.truncate(cut);
        if start >= self.order.len() {
            return;
        }
        if self.compiled.is_empty() {
            self.filtered.extend(start as u32..self.order.len() as u32);
            return;
        }
        let view = &*self;
        let matched: Vec<u32> = (start..view.order.len())
            .into_par_iter()
            .filter(|&pos| view.matches_at(pos))
            .map(|pos| pos as u32)
            .collect();
        self.filtered.extend(matched);
    }

    // --- Accès ------------------------------------------------------------------------

    fn entry(&self, r: Ref) -> &Entry {
        &self.slots[usize::from(r.src)].source.entries()[r.idx as usize]
    }

    /// Clé de tri : horodatage corrigé du décalage de la source.
    fn key(&self, r: Ref) -> i64 {
        let slot = &self.slots[usize::from(r.src)];
        self.entry(r)
            .ts
            .map_or(i64::MIN, |t| t.saturating_add(slot.offset_ms))
    }

    fn matches_at(&self, pos: usize) -> bool {
        let r = self.order[pos];
        self.compiled.matches(&Ctx {
            view: self,
            src: usize::from(r.src),
            entry: self.entry(r),
        })
    }

    fn cell<'a>(&'a self, column: usize, src: usize, entry: &'a Entry) -> Cow<'a, str> {
        let Some(c) = self.columns.get(column) else {
            return Cow::Borrowed("");
        };
        match c.special {
            Special::Source => Cow::Borrowed(&self.slots[src].name),
            Special::Parser => Cow::Borrowed(&self.slots[src].parser_name),
            Special::Time => match entry.ts {
                Some(ts) => Cow::Owned(format_local(ts + self.slots[src].offset_ms)),
                None => Cow::Borrowed(""),
            },
            Special::Correlation => c.alts[src]
                .iter()
                .map(|&i| entry.field(i))
                .find(|v| !v.is_empty())
                .map_or(Cow::Borrowed(""), Cow::Borrowed),
            Special::None => match c.map[src] {
                Some(i) => Cow::Borrowed(entry.field(i)),
                None => Cow::Borrowed(""),
            },
        }
    }

    /// Lignes `[start, start + count)` de la vue filtrée.
    pub fn rows(&self, start: usize, count: usize) -> Vec<Row> {
        let end = start.saturating_add(count).min(self.filtered.len());
        (start..end)
            .filter_map(|rank| self.shown(rank))
            .map(|pos| self.row(pos))
            .collect()
    }

    fn row(&self, pos: u32) -> Row {
        let r = self.order[pos as usize];
        let src = usize::from(r.src);
        let entry = self.entry(r);
        let cells: Vec<String> = (0..self.columns.len())
            .map(|c| truncate(&self.cell(c, src, entry)))
            .collect();
        let highlights = self.compiled.search().and_then(|re| {
            let ranges: Vec<_> = cells.iter().map(|c| utf16_ranges(c, re)).collect();
            ranges.iter().any(|r| !r.is_empty()).then_some(ranges)
        });
        Row {
            source: r.src,
            index: r.idx,
            line: entry.line,
            line_count: entry.line_count,
            ts: entry.ts.map(|t| t + self.slots[src].offset_ms),
            cells,
            highlights,
        }
    }

    // --- Export et copie ---------------------------------------------------------------

    /// Positions (dans `order`) des lignes désignées : toute la vue filtrée, ou des plages
    /// de lignes affichées (vue filtrée ou groupes).
    fn positions(&self, spans: Option<&[Span]>) -> Vec<u32> {
        let Some(spans) = spans else {
            return self.shown_all();
        };
        let mut positions = Vec::new();
        for span in spans {
            match span.group {
                None => positions.extend((span.start..span.end).map_while(|r| self.shown(r))),
                Some(g) => {
                    let Some(members) = self.groups.as_ref().and_then(|groups| groups.members(g))
                    else {
                        continue;
                    };
                    positions.extend(
                        (span.start..span.end)
                            .map_while(|r| self.group_index(members.len(), r))
                            .map(|i| self.filtered[members[i] as usize]),
                    );
                }
            }
        }
        positions
    }

    /// Texte des évènements désignés (évènements complets, un par ligne ou bloc).
    pub fn selection_text(&self, spans: &[Span]) -> String {
        self.positions(Some(spans))
            .iter()
            .map(|&pos| self.entry(self.order[pos as usize]).raw())
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// Écrit les évènements désignés (toute la vue filtrée si `spans` est `None`) dans
    /// `path`. En CSV, `columns` donne les colonnes et `headers` leurs libellés. Renvoie le
    /// nombre d'évènements écrits.
    pub fn export(
        &self,
        path: &Path,
        format: ExportFormat,
        columns: &[String],
        headers: &[String],
        spans: Option<&[Span]>,
    ) -> Result<usize> {
        use std::io::Write;
        let failed = |e: io::Error| {
            Error::new(ErrorCode::WriteFailed)
                .subject(path.display().to_string())
                .detail(e)
        };
        let file = std::fs::File::create(path).map_err(failed)?;
        let mut out = io::BufWriter::new(file);
        let positions = self.positions(spans);
        match format {
            ExportFormat::Text => {
                for &pos in &positions {
                    let raw = self.entry(self.order[pos as usize]).raw();
                    writeln!(out, "{raw}").map_err(failed)?;
                }
            }
            ExportFormat::Csv => {
                let indices: Vec<Option<usize>> =
                    columns.iter().map(|c| self.column_index(c)).collect();
                let header: Vec<String> = headers.iter().map(|h| csv_field(h)).collect();
                write!(out, "\u{feff}{}\r\n", header.join(",")).map_err(failed)?;
                for &pos in &positions {
                    let r = self.order[pos as usize];
                    let entry = self.entry(r);
                    let line: Vec<String> = indices
                        .iter()
                        .map(|c| match c {
                            Some(c) => csv_field(&self.cell(*c, usize::from(r.src), entry)),
                            None => String::new(),
                        })
                        .collect();
                    write!(out, "{}\r\n", line.join(",")).map_err(failed)?;
                }
            }
        }
        out.flush().map_err(failed)?;
        Ok(positions.len())
    }

    // --- Regroupement -----------------------------------------------------------------

    /// Regroupe la vue filtrée selon une colonne (ou cesse de regrouper).
    pub fn set_grouping(&mut self, spec: Option<GroupSpec>) {
        self.groups = spec.map(Groups::new);
        self.regroup(0);
    }

    pub fn grouping(&self) -> Option<&GroupSpec> {
        self.groups.as_ref().map(|g| &g.spec)
    }

    /// Groupes affichés, dans l'ordre demandé (vide sans regroupement).
    pub fn groups(&self) -> Vec<GroupInfo> {
        self.groups.as_ref().map(Groups::infos).unwrap_or_default()
    }

    /// Lignes `[start, start + count)` d'un groupe.
    pub fn group_rows(&self, group: usize, start: usize, count: usize) -> Vec<Row> {
        let Some(members) = self.groups.as_ref().and_then(|g| g.members(group)) else {
            return Vec::new();
        };
        let end = start.saturating_add(count).min(members.len());
        (start..end)
            .filter_map(|rank| self.group_index(members.len(), rank))
            .map(|i| self.row(self.filtered[members[i] as usize]))
            .collect()
    }

    /// Groupe et rang affiché de la ligne au rang `position` de la grille non groupée.
    pub fn locate(&self, position: usize) -> Option<GroupPosition> {
        let groups = self.groups.as_ref()?;
        let pos = self.shown(position)?;
        let index = self.filtered.binary_search(&pos).ok()?;
        let found = groups.locate(index as u32)?;
        let len = groups.members(found.group)?.len();
        let index = if self.descending() && self.sort_column().is_none() {
            len - 1 - found.index
        } else {
            found.index
        };
        Some(GroupPosition {
            group: found.group,
            index,
        })
    }

    /// Met les groupes à jour à partir de la position filtrée `from` (0 : tout recalculer).
    fn regroup(&mut self, from: usize) {
        let Some(mut groups) = self.groups.take() else {
            return;
        };
        match self.column_index(&groups.spec.column) {
            None => groups.clear(),
            Some(column) => {
                if from == 0 {
                    groups.clear();
                } else {
                    groups.truncate(from as u32);
                }
                let view = &*self;
                let value = |i: usize| {
                    let r = view.order[view.filtered[i] as usize];
                    view.cell(column, usize::from(r.src), view.entry(r))
                };
                let len = self.filtered.len();
                if len - from.min(len) > 50_000 {
                    // Gros volume : calcul parallèle, fusionné dans l'ordre des positions.
                    let parts: Vec<(Cow<str>, Vec<u32>)> = (from..len)
                        .into_par_iter()
                        .fold(HashMap::<Cow<str>, Vec<u32>>::new, |mut map, i| {
                            map.entry(value(i)).or_default().push(i as u32);
                            map
                        })
                        .reduce(HashMap::new, |mut a, b| {
                            for (k, v) in b {
                                a.entry(k).or_default().extend(v);
                            }
                            a
                        })
                        .into_iter()
                        .collect();
                    groups.extend(parts);
                } else {
                    for i in from..len {
                        groups.push(value(i), i as u32);
                    }
                }
                groups.finish();
            }
        }
        self.groups = Some(groups);
    }

    pub fn entry_detail(&self, source: usize, index: usize) -> Option<EntryDetail> {
        let entry = self.slots.get(source)?.source.entries().get(index)?;
        let pos = self.pos_of[source][index];
        Some(EntryDetail {
            source: source as u16,
            index: index as u32,
            line: entry.line,
            line_count: entry.line_count,
            ts: entry.ts.map(|t| t + self.slots[source].offset_ms),
            raw: entry.raw().to_owned(),
            fields: (0..self.columns.len())
                .map(|c| self.cell(c, source, entry).into_owned())
                .collect(),
            highlights: self
                .compiled
                .search()
                .map(|re| utf16_ranges(entry.raw(), re))
                .unwrap_or_default(),
            position: self.rank_of(pos),
        })
    }

    /// Valeurs les plus fréquentes d'une colonne, sur toute la vue ou sur la vue filtrée.
    pub fn distinct_values(&self, column: &str, limit: usize, filtered: bool) -> Vec<ValueCount> {
        self.distinct_values_matching(column, limit, filtered, None)
    }

    /// Comme [`View::distinct_values`], limité aux valeurs qui contiennent `search` (sans
    /// tenir compte de la casse) : retrouver un identifiant parmi des centaines de milliers.
    /// Seules les `limit` premières valeurs sont triées et copiées.
    pub fn distinct_values_matching(
        &self,
        column: &str,
        limit: usize,
        filtered: bool,
        search: Option<&str>,
    ) -> Vec<ValueCount> {
        let Some(index) = self.column_index(column) else {
            return Vec::new();
        };
        let search = search
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .and_then(|s| {
                regex::RegexBuilder::new(&regex::escape(s))
                    .case_insensitive(true)
                    .build()
                    .ok()
            });
        let counts = if filtered {
            let refs: Vec<Ref> = self
                .filtered
                .par_iter()
                .map(|&pos| self.order[pos as usize])
                .collect();
            self.count_values(index, &refs, search.as_ref())
        } else {
            self.count_values(index, &self.order, search.as_ref())
        };
        let mut values = counts;
        let order = |a: &(Cow<str>, usize), b: &(Cow<str>, usize)| {
            b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0))
        };
        if values.len() > limit && limit > 0 {
            // Les `limit` premières seulement : pas de tri complet de 900 000 valeurs uniques.
            values.select_nth_unstable_by(limit - 1, order);
        }
        values.truncate(limit);
        values.sort_unstable_by(order);
        values
            .into_iter()
            .map(|(value, count)| ValueCount {
                value: truncate(&value),
                count,
            })
            .collect()
    }

    /// Répartition dans le temps de la vue filtrée, en `max_buckets` intervalles au plus,
    /// avec le nombre d'erreurs et d'avertissements de chacun (colonne `level`).
    pub fn histogram(&self, max_buckets: usize) -> Histogram {
        let level = self.column_index("level");
        let classify = |r: Ref| match level {
            Some(c) => severity(&self.cell(c, usize::from(r.src), self.entry(r))),
            None => Severity::Other,
        };
        let ts = |r: Ref| {
            self.entry(r)
                .ts
                .map(|t| t.saturating_add(self.slots[usize::from(r.src)].offset_ms))
        };

        let (first, last) = self
            .filtered
            .par_iter()
            .filter_map(|&pos| ts(self.order[pos as usize]))
            .fold(
                || (i64::MAX, i64::MIN),
                |(lo, hi), t| (lo.min(t), hi.max(t)),
            )
            .reduce(|| (i64::MAX, i64::MIN), |a, b| (a.0.min(b.0), a.1.max(b.1)));
        let timed = first <= last;
        let (start, step, len) = if timed {
            let step = nice_step(last - first + 1, max_buckets);
            let start = align(first, step);
            (start, step, ((last - start) / step + 1) as usize)
        } else {
            (0, 0, 0)
        };

        let (buckets, totals, untimed) = self
            .filtered
            .par_iter()
            .fold(
                || (vec![Bucket::default(); len], Bucket::default(), 0usize),
                |(mut buckets, mut totals, mut untimed), &pos| {
                    let r = self.order[pos as usize];
                    let severity = classify(r);
                    totals.add(severity);
                    match ts(r) {
                        Some(t) => buckets[((t - start) / step) as usize].add(severity),
                        None => untimed += 1,
                    }
                    (buckets, totals, untimed)
                },
            )
            .reduce(
                || (vec![Bucket::default(); len], Bucket::default(), 0usize),
                |(mut a, mut at, au), (b, bt, bu)| {
                    a.iter_mut().zip(&b).for_each(|(x, y)| x.merge(y));
                    at.merge(&bt);
                    (a, at, au + bu)
                },
            );

        Histogram {
            start,
            step,
            buckets,
            first: timed.then_some(first),
            last: timed.then_some(last),
            totals,
            untimed,
        }
    }

    /// Nombre d'occurrences de chaque valeur. Peu de valeurs différentes (niveaux,
    /// sources) : une table par fil, fusionnées ensuite. Beaucoup (identifiants, messages) :
    /// fusionner de grosses tables coûte cher ; on trie plutôt les valeurs par empreinte
    /// (un entier, comparé bien plus vite qu'un texte), puis on compte les suites. Un
    /// échantillon réparti sur toute la vue décide.
    fn count_values(
        &self,
        column: usize,
        refs: &[Ref],
        search: Option<&regex::Regex>,
    ) -> Vec<(Cow<'_, str>, usize)> {
        let value = |r: &Ref| self.cell(column, usize::from(r.src), self.entry(*r));
        let keep = |v: &Cow<str>| search.is_none_or(|re| re.is_match(v));
        let step = (refs.len() / 4096).max(1);
        let sample: FxHashSet<Cow<str>> = refs.iter().step_by(step).map(value).collect();
        if sample.len() * 8 <= refs.len().div_ceil(step) {
            return refs
                .par_iter()
                .fold(FxHashMap::<Cow<str>, usize>::default, |mut map, r| {
                    let v = value(r);
                    if keep(&v) {
                        *map.entry(v).or_default() += 1;
                    }
                    map
                })
                .reduce(FxHashMap::default, |mut a, b| {
                    for (k, v) in b {
                        *a.entry(k).or_default() += v;
                    }
                    a
                })
                .into_iter()
                .collect();
        }
        let fingerprint = |v: &str| {
            let mut hasher = FxHasher::default();
            v.hash(&mut hasher);
            hasher.finish()
        };
        let mut keyed: Vec<(u64, Cow<str>)> = refs
            .par_iter()
            .map(value)
            .filter(keep)
            .map(|v| (fingerprint(&v), v))
            .collect();
        keyed.par_sort_unstable_by_key(|(h, _)| *h);
        let mut counts: Vec<(Cow<str>, usize)> = Vec::new();
        for run in keyed.chunk_by(|a, b| a.0 == b.0) {
            if run.iter().all(|(_, v)| *v == run[0].1) {
                counts.push((run[0].1.clone(), run.len()));
            } else {
                // Collision d'empreintes (rarissime) : comptage exact de cette suite.
                let mut values: Vec<&Cow<str>> = run.iter().map(|(_, v)| v).collect();
                values.sort_unstable();
                for same in values.chunk_by(|a, b| a == b) {
                    counts.push((same[0].clone(), same.len()));
                }
            }
        }
        counts
    }

    fn column_index(&self, name: &str) -> Option<usize> {
        self.columns.iter().position(|c| c.column.name == name)
    }

    /// Rang affiché du premier évènement filtré dont l'horodatage est ≥ `ts` (vue triée
    /// par heure), ou du dernier s'il n'y en a pas.
    pub fn position_at(&self, ts: i64) -> usize {
        let index = self
            .filtered
            .partition_point(|&pos| self.key(self.order[pos as usize]) < ts);
        match self.filtered.get(index).or(self.filtered.last()) {
            Some(&pos) => self.rank_of(pos).unwrap_or(index),
            None => 0,
        }
    }

    // --- Signets automatiques : les erreurs -------------------------------------------

    /// L'évènement affiché au rang `rank` est-il une erreur (ou pire) ? Même classement
    /// que la chronologie (`severity`).
    fn is_error_at(&self, level: usize, rank: usize) -> bool {
        self.shown(rank).is_some_and(|pos| {
            let r = self.order[pos as usize];
            severity(&self.cell(level, usize::from(r.src), self.entry(r))) == Severity::Error
        })
    }

    /// Erreurs de la vue filtrée, dans l'ordre de la grille : leur nombre et les `limit`
    /// premières, avec leur rang (signets automatiques du panneau Signets).
    pub fn error_marks(&self, limit: usize) -> ErrorMarks {
        let Some(level) = self.column_index("level") else {
            return ErrorMarks::default();
        };
        let ranks: Vec<usize> = (0..self.filtered.len())
            .into_par_iter()
            .filter(|&rank| self.is_error_at(level, rank))
            .collect();
        ErrorMarks {
            total: ranks.len(),
            marks: ranks
                .iter()
                .take(limit)
                .filter_map(|&rank| {
                    let pos = self.shown(rank)?;
                    Some(ErrorMark {
                        position: rank,
                        row: self.row(pos),
                    })
                })
                .collect(),
        }
    }

    /// Rang de l'erreur suivante (`forward`) ou précédente, strictement après (ou avant) le
    /// rang `from` ; sans `from`, la première (ou la dernière). Ne reprend pas au début :
    /// l'interface le fait, en tenant compte des signets posés.
    pub fn next_error(&self, from: Option<usize>, forward: bool) -> Option<usize> {
        let level = self.column_index("level")?;
        let len = self.filtered.len();
        let is_error = |&rank: &usize| self.is_error_at(level, rank);
        if forward {
            let start = from.map_or(0, |f| f.saturating_add(1)).min(len);
            (start..len).into_par_iter().find_first(is_error)
        } else {
            let end = from.unwrap_or(len).min(len);
            (0..end).into_par_iter().find_last(is_error)
        }
    }
}

/// Erreur repérée dans la vue : sa ligne et son rang affiché.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorMark {
    pub position: usize,
    #[serde(flatten)]
    pub row: Row,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorMarks {
    /// Nombre d'erreurs de la vue filtrée (toutes, au-delà de la limite).
    pub total: usize,
    pub marks: Vec<ErrorMark>,
}

/// Format d'un fichier découvert dans un dossier : celui imposé, sinon celui détecté parmi
/// les candidats (repli sur un profil « texte brut », sans motif). `None` si le fichier
/// ne peut pas être lu.
fn folder_profile(spec: &FolderSpec, path: &Path) -> Option<Profile> {
    if let Some(profile) = &spec.profile {
        return Some(profile.clone());
    }
    let configs: Vec<ParserConfig> = spec.candidates.iter().map(|c| c.parser.clone()).collect();
    let detected = detect_format(path, &configs).ok()?;
    let fallback = || {
        spec.candidates.iter().position(|c| {
            c.parser.format == FormatKind::Regex && c.parser.pattern.trim().is_empty()
        })
    };
    let index = detected.or_else(fallback);
    Some(match index {
        Some(i) => spec.candidates[i].clone(),
        None => Profile::default(),
    })
}

fn truncate(text: &str) -> String {
    truncate_to(text, MAX_CELL_CHARS)
}

fn truncate_to(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((cut, _)) => format!("{}…", &text[..cut]),
        None => text.to_owned(),
    }
}

/// La colonne `name` est-elle la colonne de corrélation `wanted` (en minuscules) ? Égalité,
/// ou propriété hiérarchique qui se termine par `:wanted` ou `.wanted`.
fn is_correlation(name: &str, wanted: &str) -> bool {
    let name = name.to_lowercase();
    name == wanted
        || name
            .strip_suffix(wanted)
            .is_some_and(|rest| rest.ends_with(':') || rest.ends_with('.'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::query::{ColumnFilter, FilterOp, TIME_COLUMN};
    use std::io::Write;
    use std::path::Path;

    const PATTERN: &str = r"^(?<timestamp>\S+) (?<level>INFO|WARN|ERROR) (?<message>.*)$";

    fn profile(format: FormatKind) -> Profile {
        Profile {
            id: format!("{format:?}").to_lowercase(),
            name: format!("{format:?}"),
            parser: ParserConfig {
                format,
                pattern: PATTERN.into(),
                multiline: true,
                ..Default::default()
            },
        }
    }

    fn spec(path: &Path, format: FormatKind) -> SourceSpec {
        SourceSpec {
            path: path.display().to_string(),
            profile: profile(format),
            offset_minutes: 0,
        }
    }

    fn write(dir: &Path, name: &str, text: &str) -> std::path::PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, text).unwrap();
        path
    }

    fn append(path: &Path, text: &str) {
        let mut f = std::fs::OpenOptions::new().append(true).open(path).unwrap();
        f.write_all(text.as_bytes()).unwrap();
    }

    fn column(view: &View, name: &str) -> Vec<String> {
        let index = view.columns().iter().position(|c| c.name == name).unwrap();
        view.rows(0, usize::MAX)
            .into_iter()
            .map(|r| r.cells[index].clone())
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

    fn sorted(column: &str, descending: bool) -> Query {
        Query {
            sort: Some(crate::query::Sort {
                column: column.into(),
                descending,
            }),
            ..Default::default()
        }
    }

    #[test]
    fn newest_first_puts_appended_lines_on_top() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:01Z INFO a\n2024-01-01T10:00:02Z ERROR b\n2024-01-01T10:00:03Z INFO c\n",
        );
        let mut view = View::open(&[spec(&path, FormatKind::Regex)]).unwrap();
        view.set_query(sorted("timestamp", true)).unwrap();
        assert_eq!(column(&view, "message"), ["c", "b", "a"]);
        // Rangs affichés : détail, heure, export.
        assert_eq!(view.entry_detail(0, 0).unwrap().position, Some(2));
        assert_eq!(view.position_at(1_704_103_202_000), 1);
        assert_eq!(
            view.selection_text(&[Span {
                group: None,
                start: 0,
                end: 2
            }])
            .lines()
            .count(),
            2
        );

        append(&path, "2024-01-01T10:00:04Z WARN d\n");
        let change = view.poll().unwrap();
        assert!(change.changed && !change.reset);
        assert_eq!(change.first_changed, 0);
        assert_eq!(column(&view, "message"), ["d", "c", "b", "a"]);

        // Groupes : même ordre, du plus récent au plus ancien.
        view.set_grouping(Some(GroupSpec {
            column: "level".into(),
            order: crate::group::GroupOrder::Value,
        }));
        let info = view.group_rows(1, 0, 10);
        assert_eq!(info.iter().map(|r| r.index).collect::<Vec<_>>(), [2, 0]);
        assert_eq!(view.locate(0), Some(GroupPosition { group: 2, index: 0 }));
        assert_eq!(view.locate(3), Some(GroupPosition { group: 1, index: 1 }));
    }

    #[test]
    fn sorts_by_column_and_inserts_new_lines_in_place() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:01Z INFO m\n2024-01-01T10:00:02Z ERROR b\n2024-01-01T10:00:03Z INFO z\n2024-01-01T10:00:04Z WARN \n",
        );
        let mut view = View::open(&[spec(&path, FormatKind::Regex)]).unwrap();
        view.set_query(sorted("message", false)).unwrap();
        // Valeur vide à la fin.
        assert_eq!(column(&view, "message"), ["b", "m", "z", ""]);
        view.set_query(sorted("message", true)).unwrap();
        assert_eq!(column(&view, "message"), ["z", "m", "b", ""]);
        view.set_query(sorted("level", true)).unwrap();
        assert_eq!(column(&view, "level"), ["ERROR", "WARN", "INFO", "INFO"]);
        assert_eq!(column(&view, "message")[2..], ["z", "m"]);

        view.set_query(sorted("message", false)).unwrap();
        append(&path, "2024-01-01T10:00:05Z INFO c\n");
        let change = view.poll().unwrap();
        assert!(change.changed && !change.reset);
        assert_eq!(change.first_changed, 1);
        assert_eq!(column(&view, "message"), ["b", "c", "m", "z", ""]);
        assert_eq!(view.entry_detail(0, 4).unwrap().position, Some(1));

        // Ligne de continuation : l'évènement modifié reste à sa place (même clé).
        append(&path, "  suite\n2024-01-01T10:00:06Z INFO a\n");
        view.poll().unwrap();
        assert_eq!(column(&view, "message"), ["a", "b", "c", "m", "z", ""]);

        // Filtre : seul l'ordre des évènements retenus.
        let mut query = sorted("message", true);
        query.filters = vec![filter("level", FilterOp::Equals, "info")];
        view.set_query(query).unwrap();
        assert_eq!(column(&view, "message"), ["z", "m", "c", "a"]);
    }

    #[test]
    fn late_events_of_a_merged_view_are_inserted_in_place() {
        let dir = tempfile::tempdir().unwrap();
        let a = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:01Z INFO a1\n2024-01-01T10:00:05Z ERROR a2\n",
        );
        let b = write(
            dir.path(),
            "b.log",
            "2024-01-01T10:00:02Z INFO b1\n2024-01-01T10:00:08Z WARN b2\n",
        );
        let specs = [spec(&a, FormatKind::Regex), spec(&b, FormatKind::Regex)];
        let messages = |view: &View| column(view, "message");
        let mut view = View::open(&specs).unwrap();
        view.set_query(Query {
            filters: vec![filter("level", FilterOp::NotEquals, "warn")],
            ..Default::default()
        })
        .unwrap();
        view.set_grouping(Some(GroupSpec {
            column: "level".into(),
            order: Default::default(),
        }));

        // a écrit (en retard) des évènements plus anciens que la fin de la vue (b2, 10:00:08),
        // dans le désordre, dont un exclu par le filtre.
        append(
            &a,
            "2024-01-01T10:00:07Z INFO a3\n2024-01-01T10:00:03Z INFO a4\n2024-01-01T10:00:06Z WARN a5\n",
        );
        let change = view.poll().unwrap();
        assert!(change.changed && !change.reset);
        assert_eq!(change.first_changed, 2);
        assert_eq!(messages(&view), ["a1", "b1", "a4", "a2", "a3"]);

        // Même état qu'une vue ouverte sur les fichiers complets.
        let mut fresh = View::open(&specs).unwrap();
        fresh.set_query(view.query.clone()).unwrap();
        fresh.set_grouping(view.grouping().cloned());
        assert_eq!(messages(&fresh), messages(&view));
        assert_eq!(fresh.groups(), view.groups());
        for (src, idx) in [(0, 0), (0, 2), (0, 3), (0, 4), (1, 0), (1, 1)] {
            assert_eq!(
                view.entry_detail(src, idx).unwrap().position,
                fresh.entry_detail(src, idx).unwrap().position
            );
        }

        // Ajouts après la fin de la vue, mais dans le désordre dans le fichier : chaque
        // évènement garde sa position (sélection, signets).
        append(
            &a,
            "2024-01-01T10:00:10Z INFO a6\n2024-01-01T10:00:09Z INFO a7\n",
        );
        let change = view.poll().unwrap();
        assert!(!change.reset);
        assert_eq!(messages(&view), ["a1", "b1", "a4", "a2", "a3", "a7", "a6"]);
        assert_eq!(view.entry_detail(0, 5).unwrap().position, Some(6));
        assert_eq!(view.entry_detail(0, 6).unwrap().position, Some(5));
    }

    #[test]
    fn flipping_the_sort_matches_a_fresh_sort() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:01Z INFO b\n2024-01-01T10:00:02Z ERROR \n2024-01-01T10:00:03Z INFO a\n\
             2024-01-01T10:00:04Z WARN b\n2024-01-01T10:00:05Z INFO \n2024-01-01T10:00:06Z INFO a\n",
        );
        let lines = |view: &View| -> Vec<u32> { view.rows(0, 10).iter().map(|r| r.line).collect() };
        let mut flipped = View::open(&[spec(&path, FormatKind::Regex)]).unwrap();
        flipped.set_query(sorted("message", false)).unwrap();
        assert_eq!(lines(&flipped), [3, 6, 1, 4, 2, 5]);
        flipped.set_query(sorted("message", true)).unwrap();
        let mut fresh = View::open(&[spec(&path, FormatKind::Regex)]).unwrap();
        fresh.set_query(sorted("message", true)).unwrap();
        assert_eq!(lines(&flipped), lines(&fresh));
        assert_eq!(lines(&flipped), [4, 1, 6, 3, 5, 2]);
        // Rangs retrouvés après le retournement (sélection, signets).
        assert_eq!(flipped.entry_detail(0, 3).unwrap().position, Some(0));
        assert_eq!(flipped.entry_detail(0, 4).unwrap().position, Some(4));
        flipped.set_query(sorted("message", false)).unwrap();
        assert_eq!(lines(&flipped), [3, 6, 1, 4, 2, 5]);
    }

    #[test]
    fn single_source_keeps_file_order_and_tails() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:05Z INFO a\n2024-01-01T10:00:01Z ERROR b\n",
        );
        let mut view = View::open(&[spec(&path, FormatKind::Regex)]).unwrap();
        assert_eq!(column(&view, "message"), ["a", "b"]);
        assert_eq!(view.columns()[0].name, "timestamp");

        view.set_query(Query {
            filters: vec![filter("level", FilterOp::Equals, "error")],
            ..Default::default()
        })
        .unwrap();
        append(
            &path,
            "2024-01-01T10:00:06Z INFO c\n  at x\n2024-01-01T10:00:07Z ERROR d\n",
        );
        let change = view.poll().unwrap();
        assert!(change.changed && !change.reset);
        assert_eq!(change.first_changed, 1);
        assert_eq!(column(&view, "message"), ["b", "d"]);
        assert_eq!(view.stats().total, 4);
    }

    #[test]
    fn merges_sources_by_time_with_offsets() {
        let dir = tempfile::tempdir().unwrap();
        let app = write(
            dir.path(),
            "app.log",
            "2024-06-16T09:00:01Z INFO start\n2024-06-16T09:00:07Z ERROR boom\n  at Foo\n",
        );
        let iis = write(
            dir.path(),
            "iis.log",
            "#Fields: date time cs-method sc-status\n2024-06-16 09:00:00 GET 200\n2024-06-16 09:00:02 POST 500\n",
        );
        let mut view =
            View::open(&[spec(&app, FormatKind::Regex), spec(&iis, FormatKind::W3c)]).unwrap();
        assert!(view.is_merged());
        assert_eq!(view.columns()[0].name, SOURCE_COLUMN);
        assert_eq!(
            column(&view, SOURCE_COLUMN),
            ["iis.log", "app.log", "iis.log", "app.log"]
        );
        assert_eq!(column(&view, "level"), ["INFO", "INFO", "ERROR", "ERROR"]);
        assert_eq!(column(&view, "cs-method"), ["GET", "", "POST", ""]);
        let names: Vec<_> = view.columns().into_iter().map(|c| c.name).collect();
        assert!(
            names.iter().position(|n| n == "message") < names.iter().position(|n| n == "cs-method")
        );

        // Fenêtre de temps autour de l'erreur.
        view.set_query(Query {
            filters: vec![
                filter(TIME_COLUMN, FilterOp::Gt, "2024-06-16T09:00:01.500Z"),
                filter(TIME_COLUMN, FilterOp::Lt, "2024-06-16T09:00:08Z"),
            ],
            ..Default::default()
        })
        .unwrap();
        assert_eq!(column(&view, "level"), ["ERROR", "ERROR"]);
        assert_eq!(view.position_at(1_718_528_405_000), 1);
        view.set_query(Query::default()).unwrap();

        // Une source en retard de 10 minutes : on la recale.
        view.set_source_offset(1, -10).unwrap();
        assert_eq!(
            column(&view, SOURCE_COLUMN),
            ["iis.log", "iis.log", "app.log", "app.log"]
        );

        // Évènement plus ancien que la fin de vue : inséré à sa place, sans tout recharger.
        append(&iis, "2024-06-16 09:00:03 GET 404\n");
        let change = view.poll().unwrap();
        assert!(change.changed && !change.reset);
        assert_eq!(view.stats().total, 5);
        let detail = view.entry_detail(0, 1).unwrap();
        assert!(detail.raw.contains("at Foo"));
        assert_eq!(detail.position, Some(4));
    }

    #[test]
    fn distinct_values_cover_all_sources() {
        let dir = tempfile::tempdir().unwrap();
        let a = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:00Z INFO a\n2024-01-01T10:00:02Z ERROR b\n",
        );
        let b = write(dir.path(), "b.log", "2024-01-01T10:00:01Z INFO c\n");
        let view = View::open(&[spec(&a, FormatKind::Regex), spec(&b, FormatKind::Regex)]).unwrap();
        let values = view.distinct_values("level", 10, false);
        assert_eq!(
            values[0],
            ValueCount {
                value: "INFO".into(),
                count: 2
            }
        );
        let sources = view.distinct_values(SOURCE_COLUMN, 10, false);
        assert_eq!(sources.len(), 2);
        // Recherche sans tenir compte de la casse, puis les plus fréquentes d'abord.
        let errors = view.distinct_values_matching("level", 10, false, Some("err"));
        assert_eq!(
            errors,
            [ValueCount {
                value: "ERROR".into(),
                count: 1
            }]
        );
        let top = view.distinct_values_matching("message", 2, false, Some(""));
        assert_eq!(
            top.iter().map(|v| v.value.as_str()).collect::<Vec<_>>(),
            ["a", "b"]
        );
    }

    #[test]
    fn lists_correlation_values_with_a_search() {
        let dir = tempfile::tempdir().unwrap();
        let lines: String = (0..500)
            .map(|i| format!("{{\"@t\":\"2024-06-16T09:00:00Z\",\"@m\":\"m\",\"CorrelationId\":\"req-{i:04}\"}}\n"))
            .collect();
        let path = write(dir.path(), "app.json", &lines);
        let mut view = View::open(&[spec(&path, FormatKind::Json)]).unwrap();
        view.set_correlation(&["correlationId".into()]).unwrap();
        let all = view.distinct_values(CORRELATION_COLUMN, 200, false);
        assert_eq!(all.len(), 200);
        let found = view.distinct_values_matching(CORRELATION_COLUMN, 200, false, Some("REQ-042"));
        let values: Vec<&str> = found.iter().map(|v| v.value.as_str()).collect();
        assert_eq!(values.len(), 10);
        assert_eq!(values[0], "req-0420");
    }

    #[test]
    fn groups_filtered_events_and_follows_appends() {
        use crate::group::{GroupOrder, GroupPosition, GroupSpec};
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:00Z INFO a\n2024-01-01T10:00:01Z ERROR b\n2024-01-01T10:00:02Z INFO c\n",
        );
        let mut view = View::open(&[spec(&path, FormatKind::Regex)]).unwrap();
        view.set_grouping(Some(GroupSpec {
            column: "level".into(),
            order: GroupOrder::Count,
        }));
        let groups = view.groups();
        assert_eq!(groups.len(), 2);
        assert_eq!((groups[0].value.as_str(), groups[0].count), ("INFO", 2));
        let messages = |rows: Vec<Row>| {
            rows.into_iter()
                .map(|r| r.cells[2].clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(messages(view.group_rows(0, 0, 10)), ["a", "c"]);
        assert_eq!(view.locate(1), Some(GroupPosition { group: 1, index: 0 }));

        append(
            &path,
            "2024-01-01T10:00:03Z ERROR d\n2024-01-01T10:00:04Z ERROR e\n",
        );
        view.poll().unwrap();
        let groups = view.groups();
        assert_eq!((groups[0].value.as_str(), groups[0].count), ("ERROR", 3));
        assert_eq!(messages(view.group_rows(0, 1, 10)), ["d", "e"]);

        // Les groupes suivent le filtre.
        view.set_query(Query {
            text: "d".into(),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(view.groups().len(), 1);
        assert_eq!(messages(view.group_rows(0, 0, 10)), ["d"]);

        view.set_grouping(None);
        assert!(view.groups().is_empty());
    }

    #[test]
    fn unifies_correlation_columns_and_finds_related_events() {
        let dir = tempfile::tempdir().unwrap();
        let event = |ts: u64, level: &str, message: &str, property: &str, id: &str| {
            format!(
                r#"<log4j:event logger="L" timestamp="{ts}" level="{level}" thread="1"><log4j:message>{message}</log4j:message><log4j:properties><log4j:data name="{property}" value="{id}" /></log4j:properties></log4j:event>"#
            ) + "\n"
        };
        let api = write(
            dir.path(),
            "api.xml",
            &[
                event(1_000, "INFO", "début", "service:logs:correlationId", "c-1"),
                event(3_000, "INFO", "autre", "service:logs:correlationId", "c-2"),
            ]
            .concat(),
        );
        let gateway = write(
            dir.path(),
            "gateway.xml",
            &[
                event(
                    2_000,
                    "ERROR",
                    "échec",
                    "request:headers:X-Correlation-Id",
                    "c-1",
                ),
                event(2_500, "INFO", "sans", "request:headers:X-Other", "c-1"),
            ]
            .concat(),
        );
        let mut view = View::open(&[
            spec(&api, FormatKind::Log4jXml),
            spec(&gateway, FormatKind::Log4jXml),
        ])
        .unwrap();
        assert!(view.related(0, 0, 10).is_none());

        view.set_correlation(&["correlationId".into(), "x-correlation-id".into()])
            .unwrap();
        assert_eq!(column(&view, CORRELATION_COLUMN), ["c-1", "c-1", "", "c-2"]);
        // « X-Other » ne fait pas partie des colonnes de corrélation.
        let related = view.related(0, 0, 10).unwrap();
        assert_eq!((related.value.as_str(), related.total), ("c-1", 2));
        assert_eq!(related.events[1].level, "ERROR");
        assert_eq!(related.events[1].message, "échec");
        assert_eq!(related.events[1].ts, Some(2_000));

        // Filtre sur la colonne unifiée : l'évènement lié hors de la vue filtrée n'a pas de position.
        let mut query = Query::default();
        query
            .filters
            .push(filter(CORRELATION_COLUMN, FilterOp::Equals, "c-2"));
        view.set_query(query).unwrap();
        let related = view.related(1, 0, 10).unwrap();
        assert_eq!(related.events[0].position, None);
        assert_eq!(view.related(0, 1, 10).unwrap().events[0].position, Some(0));
    }

    #[test]
    fn profiles_the_filtered_spans_and_sampled_stacks() {
        use crate::stream;
        let line = |json: serde_json::Value| json.to_string() + "\n";
        let mut spans = String::new();
        for (i, ms) in [100.0, 300.0].into_iter().enumerate() {
            let t = format!("t{i}");
            spans += &line(
                serde_json::json!({"timestamp": 1_792_395_661_000u64 + i as u64,
                "message": "GET api/orders/{id}", "service": "api", "operation": "http",
                "duration": ms, "traceId": t, "spanId": format!("a{i}")}),
            );
            spans += &line(
                serde_json::json!({"timestamp": 1_792_395_661_010u64 + i as u64,
                "message": "SELECT * FROM Orders", "operation": "db", "duration": ms / 2.0,
                "traceId": t, "spanId": format!("b{i}"), "parentSpanId": format!("a{i}")}),
            );
        }
        spans += &line(serde_json::json!({"timestamp": 1_792_395_661_500u64,
            "message": "Commande lue", "traceId": "t0"}));
        stream::append(
            "test-flame",
            FormatKind::Json,
            "otlp",
            "t",
            spans.as_bytes(),
            5,
        );
        let mut view =
            View::open(&[spec(Path::new("stream://test-flame"), FormatKind::Json)]).unwrap();

        let profile = view.flame(None);
        assert_eq!(profile.mode, FlameMode::Spans);
        assert!(profile.has_spans && !profile.has_samples);
        assert_eq!((profile.items, profile.traces), (4, 2));
        let get = &profile.root.children[0];
        assert_eq!(
            (get.name.as_str(), get.total, get.self_time),
            ("GET api/orders/{id}", 400.0, 200.0)
        );
        assert_eq!(get.children[0].name, "SELECT * FROM Orders");
        assert_eq!(profile.endpoints[0].p95, 300.0);
        assert_eq!(profile.endpoints[0].slowest[0].position, Some(1));

        // Les filtres de la vue s'appliquent : seule la requête lente reste.
        view.set_query(Query {
            text: "t1".into(),
            ..Query::default()
        })
        .unwrap();
        assert_eq!(view.flame(None).root.total, 300.0);

        let stacks = [("main;Load;Query", 3), ("main;Render", 1)]
            .map(|(stack, n)| {
                line(serde_json::json!({"timestamp": 1_792_395_661_000u64,
                "thread": "1", "frames": stack, "samples": n}))
            })
            .concat();
        stream::append(
            "test-flame-cpu",
            FormatKind::Json,
            "profile",
            "t",
            stacks.as_bytes(),
            2,
        );
        let view =
            View::open(&[spec(Path::new("stream://test-flame-cpu"), FormatKind::Json)]).unwrap();
        let profile = view.flame(None);
        assert_eq!(
            (profile.mode, profile.unit),
            (FlameMode::Samples, "samples")
        );
        assert_eq!(profile.root.children[0].children[0].name, "Load");
        assert_eq!(profile.root.total, 4.0);
    }

    #[test]
    fn opens_browser_har_files_one_request_per_event() {
        let samples = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../samples");
        let path = samples.join("browser.har");
        let candidates = [
            ParserConfig {
                format: FormatKind::Json,
                ..ParserConfig::default()
            },
            ParserConfig {
                format: FormatKind::Har,
                ..ParserConfig::default()
            },
        ];
        assert_eq!(detect_format(&path, &candidates).unwrap(), Some(1));
        let mut view = View::open(&[spec(&path, FormatKind::Har)]).unwrap();
        assert_eq!(view.stats().total, 8);
        assert_eq!(column(&view, "level")[4], "ERROR");
        assert_eq!(column(&view, "message")[4], "POST /api/orders 503");
        assert_eq!(column(&view, "duration")[4], "1240.6");
        // Les plus lentes d'abord : la durée se trie comme un nombre.
        view.set_query(sorted("duration", true)).unwrap();
        assert_eq!(column(&view, "message")[0], "POST /api/orders 503");
        assert!(view
            .column_index("request:headers:X-Correlation-Id")
            .is_some());
        assert!(view.column_index("traceId").is_some());
    }

    #[test]
    fn opens_cpu_profiles_and_profiles_their_stacks() {
        let samples = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../samples");
        let path = samples.join("cpu-profile.speedscope.json");
        let candidates = [
            ParserConfig {
                format: FormatKind::Json,
                ..ParserConfig::default()
            },
            ParserConfig {
                format: FormatKind::CpuProfile,
                ..ParserConfig::default()
            },
        ];
        // Un profil est un document JSON : reconnu comme profil, pas comme lignes JSON.
        assert_eq!(detect_format(&path, &candidates).unwrap(), Some(1));
        let view = View::open(&[spec(&path, FormatKind::CpuProfile)]).unwrap();
        let profile = view.flame(None);
        assert_eq!((profile.mode, profile.unit), (FlameMode::Samples, "ms"));
        assert_eq!(profile.root.total, 50.0);
        let main = &profile.root.children[0];
        assert_eq!(main.name, "Program.Main");
        assert_eq!(main.children[0].name, "OrderService.Load");
        assert!(view.column_index("thread").is_some());
    }

    #[test]
    fn gathers_the_spans_and_logs_of_a_trace() {
        use crate::stream;
        let line = |json: serde_json::Value| json.to_string() + "\n";
        let spans = [
            line(
                serde_json::json!({"timestamp": 1_792_395_661_000u64, "message": "GET /api/orders", "type": "span",
                "service": "api", "kind": "server", "duration": 182.4, "traceId": "t1",
                "spanId": "s1", "http.route": "api/orders"}),
            ),
            line(
                serde_json::json!({"timestamp": 1_792_395_661_020u64, "message": "SELECT * FROM Orders",
                "type": "span", "kind": "client", "operation": "db", "duration": 34.5,
                "status": "error", "level": "ERROR", "traceId": "t1", "spanId": "s2",
                "parentSpanId": "s1"}),
            ),
            line(
                serde_json::json!({"timestamp": 1_792_395_661_060u64, "message": "Commande lue", "type": "log",
                "traceId": "t1", "spanId": "s1"}),
            ),
            line(
                serde_json::json!({"timestamp": 1_792_395_662_000u64, "message": "Autre", "type": "span",
                "duration": 3, "traceId": "t2", "spanId": "s9"}),
            ),
        ]
        .concat();
        stream::append(
            "test-trace-otel",
            FormatKind::Json,
            "otlp",
            "t",
            spans.as_bytes(),
            4,
        );
        // Log d'un fichier Serilog : `TraceId`, avec une majuscule.
        let serilog = line(serde_json::json!({"@t": "2026-10-19T07:41:01.100Z",
            "@mt": "Paiement refusé", "@l": "Warning", "TraceId": "t1"}));
        stream::append(
            "test-trace-app",
            FormatKind::Json,
            "http",
            "t",
            serilog.as_bytes(),
            1,
        );
        let view = View::open(&[
            spec(Path::new("stream://test-trace-otel"), FormatKind::Json),
            spec(Path::new("stream://test-trace-app"), FormatKind::Json),
        ])
        .unwrap();

        let trace = view.trace(0, 2, 100).unwrap();
        assert_eq!(trace.trace_id, "t1");
        assert!(!trace.truncated);
        let spans: Vec<_> = trace
            .spans
            .iter()
            .map(|s| (s.span_id.as_str(), s.start))
            .collect();
        assert_eq!(
            spans,
            [("s1", 1_792_395_661_000), ("s2", 1_792_395_661_020)]
        );
        let sql = &trace.spans[1];
        assert_eq!(sql.parent_span_id, "s1");
        assert_eq!(sql.duration, 34.5);
        assert_eq!(
            (sql.operation.as_str(), sql.status.as_str()),
            ("db", "error")
        );
        assert_eq!(
            trace.spans[0].attributes,
            [("http.route".into(), "api/orders".into())]
        );
        let logs: Vec<_> = trace
            .logs
            .iter()
            .map(|l| (l.message.as_str(), l.span_id.as_str()))
            .collect();
        assert_eq!(logs, [("Commande lue", "s1"), ("Paiement refusé", "")]);
        assert_eq!(trace.logs[1].level, "WARN");
        assert!(view.trace(0, 0, 1).unwrap().truncated);
        stream::remove("test-trace-otel");
        stream::remove("test-trace-app");
    }

    #[test]
    fn orders_opentelemetry_spans_by_start_time() {
        use crate::stream;
        let name = "test-vue-otel";
        // Un span est exporté à sa fin : la requête (début 1 000) arrive après sa requête SQL.
        let span = |t: u32, m: &str| format!("{{\"timestamp\":{t},\"message\":\"{m}\"}}\n");
        let append = |text: String| {
            stream::append(name, FormatKind::Json, "otlp", "test", text.as_bytes(), 1);
        };
        append(span(1_020, "SELECT") + &span(1_000, "GET /api/orders"));
        let mut view =
            View::open(&[spec(Path::new("stream://test-vue-otel"), FormatKind::Json)]).unwrap();
        assert_eq!(column(&view, "message"), ["GET /api/orders", "SELECT"]);

        // Envoi suivant : plus récent, ajouté à la fin ; plus ancien, inséré à sa place.
        append(span(2_000, "GET /api/stock"));
        assert!(!view.poll().unwrap().reset);
        append(span(1_500, "POST /api/orders"));
        let change = view.poll().unwrap();
        assert!(!change.reset);
        assert_eq!(change.first_changed, 2);
        assert_eq!(
            column(&view, "message"),
            [
                "GET /api/orders",
                "SELECT",
                "POST /api/orders",
                "GET /api/stock"
            ]
        );
        stream::remove(name);
    }

    #[test]
    fn reads_network_streams_like_files() {
        use crate::stream;
        let name = "test-vue-flux";
        let event = |t: &str, m: &str| format!(r#"{{"@t":"{t}","@l":"Warning","@m":"{m}"}}"#);
        stream::append(
            name,
            FormatKind::Json,
            "http",
            "test",
            event("2024-06-16T09:00:00Z", "a").as_bytes(),
            1,
        );
        let mut view =
            View::open(&[spec(Path::new("stream://test-vue-flux"), FormatKind::Json)]).unwrap();
        assert_eq!(view.sources()[0].name, "test-vue-flux");
        assert_eq!(column(&view, "message"), ["a"]);

        stream::append(
            name,
            FormatKind::Json,
            "http",
            "test",
            event("2024-06-16T09:00:01Z", "b").as_bytes(),
            1,
        );
        let change = view.poll().unwrap();
        assert!(change.changed && !change.reset);
        assert_eq!(column(&view, "message"), ["a", "b"]);
        // Niveau harmonisé (« Warning » dans l'évènement reçu).
        assert_eq!(column(&view, "level"), ["WARN", "WARN"]);

        // Tampon plein : le début est oublié, la vue repart de ce qui reste.
        stream::set_max_bytes(0);
        let big = event("2024-06-16T09:00:02Z", &"c".repeat(70 * 1024));
        stream::append(name, FormatKind::Json, "http", "test", big.as_bytes(), 1);
        stream::set_max_bytes(stream::DEFAULT_MAX_BYTES);
        assert!(view.poll().unwrap().reset);
        assert_eq!(view.stats().total, 1);
        stream::remove(name);
    }

    #[test]
    fn reads_and_follows_urls_like_files() {
        use crate::remote::tests::{install_test_fetcher, refresh_now, serve};
        install_test_fetcher();
        let url = "https://test.invalid/journaux/app.log?jour=1";
        let line = |t: &str, m: &str| format!("{{\"@t\":\"{t}\",\"@m\":\"{m}\"}}\n");
        serve(url, line("2024-06-16T09:00:00Z", "a").as_bytes(), true);
        let mut view = View::open(&[spec(Path::new(url), FormatKind::Json)]).unwrap();
        assert_eq!(view.sources()[0].name, "app.log");
        assert_eq!(column(&view, "message"), ["a"]);

        // Ajout à la fin du document distant : lu au tour suivant.
        let more = line("2024-06-16T09:00:00Z", "a") + &line("2024-06-16T09:00:01Z", "b");
        serve(url, more.as_bytes(), true);
        refresh_now(url);
        let change = view.poll().unwrap();
        assert!(change.changed && !change.reset);
        assert_eq!(column(&view, "message"), ["a", "b"]);

        // Document remplacé : la vue repart de zéro.
        serve(url, line("2024-06-16T10:00:00Z", "c").as_bytes(), true);
        refresh_now(url);
        assert!(view.poll().unwrap().reset);
        assert_eq!(column(&view, "message"), ["c"]);

        // URL injoignable : erreur dédiée, avec l'adresse.
        let Err(error) = View::open(&[spec(
            Path::new("https://test.invalid/absent.log"),
            FormatKind::Json,
        )]) else {
            panic!("URL absente ouverte");
        };
        assert_eq!(error.code, ErrorCode::UrlFailed);
        assert_eq!(
            error.subject.as_deref(),
            Some("https://test.invalid/absent.log")
        );
        crate::remote::forget(url);
    }

    #[test]
    fn exports_and_copies_selected_events() {
        use crate::export::{ExportFormat, Span};
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:00Z INFO a\n2024-01-01T10:00:01Z ERROR b, \"c\"\n  at X\n2024-01-01T10:00:02Z INFO d\n",
        );
        let view = View::open(&[spec(&path, FormatKind::Regex)]).unwrap();

        let span = |start, end| Span {
            group: None,
            start,
            end,
        };
        assert_eq!(
            view.selection_text(&[span(1, 2), span(0, 1)]),
            "2024-01-01T10:00:01Z ERROR b, \"c\"\n  at X\n2024-01-01T10:00:00Z INFO a"
        );

        let csv = dir.path().join("out.csv");
        let columns = ["level".to_string(), "message".to_string()];
        let written = view
            .export(
                &csv,
                ExportFormat::Csv,
                &columns,
                &["Niveau".into(), "Message".into()],
                None,
            )
            .unwrap();
        assert_eq!(written, 3);
        let text = std::fs::read_to_string(&csv).unwrap();
        assert_eq!(
            text,
            "\u{feff}Niveau,Message\r\nINFO,a\r\nERROR,\"b, \"\"c\"\"\"\r\nINFO,d\r\n"
        );

        let txt = dir.path().join("out.log");
        view.export(&txt, ExportFormat::Text, &[], &[], Some(&[span(2, 3)]))
            .unwrap();
        assert_eq!(
            std::fs::read_to_string(&txt).unwrap(),
            "2024-01-01T10:00:02Z INFO d\n"
        );

        let denied = view.export(
            Path::new("/nonexistent/dir/x.csv"),
            ExportFormat::Csv,
            &[],
            &[],
            None,
        );
        assert_eq!(denied.unwrap_err().code, ErrorCode::WriteFailed);
    }

    #[test]
    fn histogram_counts_filtered_events_by_severity() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:00Z INFO a\n2024-01-01T10:00:30Z WARN b\n\
             2024-01-01T10:01:10Z ERROR c\n2024-01-01T10:02:59Z ERROR d\n",
        );
        let mut view = View::open(&[spec(&path, FormatKind::Regex)]).unwrap();
        let histogram = view.histogram(60);
        assert_eq!(histogram.step, 5_000);
        assert_eq!(histogram.first, Some(1_704_103_200_000));
        assert_eq!(histogram.last, Some(1_704_103_379_000));
        assert_eq!(histogram.buckets.len(), 36);
        assert_eq!(histogram.buckets.iter().map(|b| b.total).sum::<u32>(), 4);
        assert_eq!(histogram.buckets[6].warnings, 1);
        assert_eq!(histogram.totals.errors, 2);
        assert_eq!(histogram.untimed, 0);

        let coarse = view.histogram(3);
        assert_eq!(coarse.step, 60_000);
        let totals: Vec<u32> = coarse.buckets.iter().map(|b| b.total).collect();
        assert_eq!(totals, [2, 1, 1]);

        view.set_query(Query {
            filters: vec![filter("level", FilterOp::Equals, "error")],
            ..Default::default()
        })
        .unwrap();
        assert_eq!(view.histogram(3).totals.total, 2);
        let levels = view.distinct_values("level", 10, true);
        assert_eq!(levels.len(), 1);
        assert_eq!(view.distinct_values("level", 10, false).len(), 3);

        view.set_query(Query {
            text: "nothing matches".into(),
            ..Default::default()
        })
        .unwrap();
        let empty = view.histogram(60);
        assert!(empty.buckets.is_empty() && empty.first.is_none());
    }

    #[test]
    fn error_marks_follow_the_grid_order() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:00Z ERROR a\n2024-01-01T10:00:01Z INFO b\n\
             2024-01-01T10:00:02Z ERROR c\n2024-01-01T10:00:03Z WARN d\n\
             2024-01-01T10:00:04Z ERROR e\n",
        );
        let mut view = View::open(&[spec(&path, FormatKind::Regex)]).unwrap();
        let marks = view.error_marks(2);
        assert_eq!(marks.total, 3);
        let found: Vec<_> = marks
            .marks
            .iter()
            .map(|m| (m.position, m.row.line))
            .collect();
        assert_eq!(found, [(0, 1), (2, 3)]);

        assert_eq!(view.next_error(None, true), Some(0));
        assert_eq!(view.next_error(Some(0), true), Some(2));
        assert_eq!(view.next_error(Some(4), true), None);
        assert_eq!(view.next_error(None, false), Some(4));
        assert_eq!(view.next_error(Some(2), false), Some(0));
        assert_eq!(view.next_error(Some(0), false), None);

        // Plus récents en haut : les rangs suivent la grille.
        view.set_query(Query {
            sort: Some(crate::query::Sort {
                column: String::new(),
                descending: true,
            }),
            ..Default::default()
        })
        .unwrap();
        let lines: Vec<_> = view
            .error_marks(10)
            .marks
            .iter()
            .map(|m| m.row.line)
            .collect();
        assert_eq!(lines, [5, 3, 1]);
        assert_eq!(view.next_error(Some(0), true), Some(2));

        // Filtrée : seules les erreurs retenues comptent.
        view.set_query(Query {
            text: "c".into(),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(view.error_marks(10).total, 1);
    }

    #[test]
    fn search_highlights_cells() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            dir.path(),
            "a.log",
            "2024-01-01T10:00:00Z INFO Échec ici\n2024-01-01T10:00:00Z INFO rien\n",
        );
        let mut view = View::open(&[spec(&path, FormatKind::Regex)]).unwrap();
        view.set_query(Query {
            text: "ici".into(),
            ..Default::default()
        })
        .unwrap();
        let rows = view.rows(0, 10);
        assert_eq!(rows.len(), 1);
        let message = view
            .columns()
            .iter()
            .position(|c| c.name == "message")
            .unwrap();
        assert_eq!(rows[0].highlights.as_ref().unwrap()[message], [[6, 9]]);
    }

    #[test]
    fn empty_view_accepts_sources_and_can_be_emptied() {
        let dir = tempfile::tempdir().unwrap();
        let a = write(dir.path(), "a.log", "2024-01-01T10:00:00Z INFO a\n");
        let mut view = View::open(&[]).unwrap();
        assert_eq!(view.stats().total, 0);
        assert!(view.columns().is_empty());
        assert!(view.rows(0, 10).is_empty());

        view.add_source(&spec(&a, FormatKind::Regex)).unwrap();
        assert_eq!(column(&view, "message"), ["a"]);
        view.remove_source(0).unwrap();
        assert_eq!(view.stats().total, 0);
        assert!(view.remove_source(0).is_err());
    }

    #[test]
    fn parser_column_filters_by_format() {
        let dir = tempfile::tempdir().unwrap();
        let app = write(dir.path(), "app.log", "2024-06-16T09:00:01Z INFO start\n");
        let iis = write(
            dir.path(),
            "iis.log",
            "#Fields: date time cs-method sc-status\n2024-06-16 09:00:00 GET 200\n",
        );
        let mut view =
            View::open(&[spec(&app, FormatKind::Regex), spec(&iis, FormatKind::W3c)]).unwrap();
        assert_eq!(view.columns()[1].name, PARSER_COLUMN);
        assert_eq!(column(&view, PARSER_COLUMN), ["W3c", "Regex"]);

        let mut only_text = filter(PARSER_COLUMN, FilterOp::In, "");
        only_text.values = vec!["Regex".into()];
        view.set_query(Query {
            filters: vec![only_text],
            ..Default::default()
        })
        .unwrap();
        assert_eq!(column(&view, SOURCE_COLUMN), ["app.log"]);
        assert_eq!(view.distinct_values(PARSER_COLUMN, 10, false).len(), 2);

        let mut iis_profile = profile(FormatKind::W3c);
        iis_profile.name = "IIS".into();
        view.set_source_parser(1, &iis_profile).unwrap();
        assert_eq!(view.sources()[1].parser_name, "IIS");
        assert_eq!(view.sources()[1].profile_id, "w3c");
    }

    #[test]
    fn homonymous_sources_get_unique_names() {
        let dir = tempfile::tempdir().unwrap();
        for sub in ["srv1", "srv2"] {
            std::fs::create_dir(dir.path().join(sub)).unwrap();
        }
        let a = write(
            &dir.path().join("srv1"),
            "app.log",
            "2024-01-01T10:00:00Z INFO a\n",
        );
        let b = write(
            &dir.path().join("srv2"),
            "app.log",
            "2024-01-01T10:00:01Z INFO b\n",
        );
        let view = View::open(&[
            spec(&a, FormatKind::Regex),
            spec(&b, FormatKind::Regex),
            spec(&a, FormatKind::Regex),
        ])
        .unwrap();
        let names: Vec<_> = view.sources().into_iter().map(|s| s.name).collect();
        assert_eq!(names, ["srv1/app.log", "srv2/app.log", "srv1/app.log (2)"]);
    }

    fn folder(dir: &Path, pattern: &str) -> FolderSpec {
        FolderSpec {
            path: dir.display().to_string(),
            pattern: pattern.into(),
            recursive: false,
            offset_minutes: 0,
            profile: None,
            candidates: vec![profile(FormatKind::W3c), profile(FormatKind::Regex)],
        }
    }

    #[test]
    fn followed_folder_adds_new_files_with_detected_format() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "app-1.log", "2024-01-01T10:00:00Z INFO first\n");
        write(dir.path(), "notes.md", "ignored\n");
        let mut view = View::open(&[]).unwrap();
        view.set_scan_interval(Duration::ZERO);
        view.add_folder(folder(dir.path(), "*.log")).unwrap();
        assert_eq!(view.stats().total, 1);
        assert_eq!(view.folders()[0].files, 1);
        assert_eq!(view.sources()[0].folder, Some(0));
        assert_eq!(view.sources()[0].profile_id, "regex");

        // Nouveau fichier (rotation) : détecté au prochain passage, au format W3C.
        write(
            dir.path(),
            "iis-2.log",
            "#Fields: date time cs-method sc-status\n2024-01-01 10:00:05 GET 200\n",
        );
        let change = view.poll().unwrap();
        assert!(change.reset);
        assert_eq!(view.stats().total, 2);
        assert_eq!(column(&view, PARSER_COLUMN), ["Regex", "W3c"]);

        // Un fichier retiré à la main n'est pas réajouté.
        view.remove_source(1).unwrap();
        assert!(!view.poll().unwrap().changed);
        assert_eq!(view.stats().total, 1);

        // Un fichier supprimé n'empêche pas de suivre les autres.
        std::fs::remove_file(dir.path().join("app-1.log")).unwrap();
        write(dir.path(), "app-3.log", "2024-01-01T10:00:09Z INFO third\n");
        assert!(view.poll().unwrap().changed);
        assert_eq!(column(&view, "message"), ["first", "third"]);
    }

    #[test]
    fn emptied_folder_deletes_matching_files_and_keeps_following() {
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("archive");
        std::fs::create_dir(&sub).unwrap();
        write(dir.path(), "a.log", "2024-01-01T10:00:00Z INFO a\n");
        write(dir.path(), "notes.md", "kept\n");
        write(&sub, "old.log", "2024-01-01T09:00:00Z INFO old\n");
        let other = tempfile::tempdir().unwrap();
        let single = write(other.path(), "single.log", "2024-01-01T10:00:02Z INFO s\n");

        let mut view = View::open(&[spec(&single, FormatKind::Regex)]).unwrap();
        view.set_scan_interval(Duration::ZERO);
        let mut recursive = folder(dir.path(), "*.log");
        recursive.recursive = true;
        view.add_folder(recursive).unwrap();
        assert_eq!(view.stats().total, 3);

        // Essai à blanc : la liste, sans rien supprimer.
        let preview = view.empty_folder(0, true).unwrap();
        assert_eq!(preview.files.len(), 2);
        assert!(dir.path().join("a.log").exists());
        assert_eq!(view.stats().total, 3);

        let report = view.empty_folder(0, false).unwrap();
        assert_eq!(report.files.len(), 2);
        assert!(report.failed.is_empty());
        assert!(!dir.path().join("a.log").exists());
        assert!(!sub.join("old.log").exists());
        assert!(dir.path().join("notes.md").exists());
        assert!(single.exists());
        assert_eq!(column(&view, "message"), ["s"]);
        assert_eq!(view.folders()[0].files, 0);

        // Toujours suivi : un fichier recréé (même nom) est ajouté au prochain passage.
        write(dir.path(), "a.log", "2024-01-01T11:00:00Z INFO again\n");
        assert!(view.poll().unwrap().changed);
        assert_eq!(column(&view, "message"), ["s", "again"]);
        assert!(view.empty_folder(1, false).is_err());
    }

    #[test]
    fn folder_can_be_updated_and_removed() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a.log", "2024-01-01T10:00:00Z INFO a\n");
        write(dir.path(), "b.txt", "2024-01-01T10:00:01Z INFO b\n");
        let other = tempfile::tempdir().unwrap();
        let single = write(other.path(), "single.log", "2024-01-01T10:00:02Z INFO s\n");

        let mut view = View::open(&[spec(&single, FormatKind::Regex)]).unwrap();
        view.add_folder(folder(dir.path(), "*.log")).unwrap();
        assert_eq!(view.stats().total, 2);

        let mut wider = folder(dir.path(), "*.log;*.txt");
        wider.profile = Some(profile(FormatKind::Regex));
        view.update_folder(0, wider).unwrap();
        assert_eq!(view.folders()[0].files, 2);
        assert_eq!(view.folders()[0].profile_id.as_deref(), Some("regex"));
        assert_eq!(view.stats().total, 3);

        view.remove_folder(0).unwrap();
        assert!(view.folders().is_empty());
        assert_eq!(column(&view, "message"), ["s"]);
        assert!(view
            .add_folder(folder(&dir.path().join("missing"), "*"))
            .is_err());
    }
}
