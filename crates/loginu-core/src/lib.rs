//! Moteur de Loginu : lecture incrémentale de fichiers de log (texte, log4j XML, W3C, JSON)
//! de flux reçus par le réseau et de documents récupérés par URL,
//! découpage en colonnes, fusion chronologique de plusieurs sources, recherche et
//! filtres. Indépendant de l'interface, et testable seul.
//!
//! L'analyse (formats, décodeur par octets, niveaux, horodatages, profils intégrés, filtres
//! d'un évènement) vient du kit du Bestiaire, `bestiaire-logparse` (sous-module
//! `vendor/bestiaire`) : ses modules sont repris ici sous leurs noms habituels. Corriger
//! là-bas, puis monter le sous-module.

pub use bestiaire_logparse::{
    ansi, cpu_profile, decoder, encoding, har, level, parser, profiles, query, time,
};

mod detect;
pub mod engine;
pub mod error;
pub mod export;
pub mod flame;
pub mod folder;
pub mod group;
pub mod progress;
pub mod remote;
mod sort;
pub mod source;
pub mod stats;
pub mod stream;
pub mod view;

pub use decoder::{Entry, LineDecoder};
pub use detect::{detect_format, detect_format_bytes};
pub use engine::{Engine, UpdateEvent, ViewInfo};
pub use error::{Error, ErrorCode};
pub use export::{ExportFormat, Span};
pub use flame::{EndpointStats, FlameMode, FlameNode, FlameProfile, SpanRef};
pub use group::{GroupInfo, GroupOrder, GroupPosition, GroupSpec};
pub use parser::{Column, ColumnKind, CustomColumn, FormatKind, ParserConfig, RAW_SOURCE};
pub use profiles::{builtin_profiles, BuiltinProfile, RAW_PROFILE_ID};
pub use query::{ColumnFilter, FilterOp, Query, Sort, LINE_COLUMN, TEXT_COLUMN, TIME_COLUMN};
pub use stats::{Bucket, Histogram};
pub use stream::{StreamInfo, STREAM_SCHEME};
pub use view::{
    EmptiedFolder, EntryDetail, ErrorMark, ErrorMarks, FolderInfo, FolderSpec, Profile, Related,
    RelatedEvent, Row, SourceInfo, SourceSpec, Trace, TraceLog, TraceSpan, ValueCount, View,
    ViewChange, ViewStats, CORRELATION_COLUMN, PARSER_COLUMN, SOURCE_COLUMN,
};
