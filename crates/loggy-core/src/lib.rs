//! Moteur de Loggy : lecture incrémentale de fichiers de log (texte, log4j XML, W3C),
//! découpage en colonnes, fusion chronologique de plusieurs sources, recherche et
//! filtres. Indépendant de l'interface, et testable seul.

mod detect;
pub mod error;
pub mod folder;
mod formats;
pub mod group;
pub mod parser;
pub mod query;
pub mod source;
pub mod stats;
pub mod time;
pub mod view;

pub use detect::detect_format;
pub use error::{Error, ErrorCode};
pub use group::{GroupInfo, GroupOrder, GroupPosition, GroupSpec};
pub use parser::{Column, ColumnKind, CustomColumn, FormatKind, ParserConfig, RAW_SOURCE};
pub use query::{ColumnFilter, FilterOp, Query, LINE_COLUMN, TIME_COLUMN};
pub use stats::{Bucket, Histogram};
pub use view::{
    EntryDetail, FolderInfo, FolderSpec, Profile, Row, SourceInfo, SourceSpec, ValueCount, View,
    ViewChange, ViewStats, PARSER_COLUMN, SOURCE_COLUMN,
};
