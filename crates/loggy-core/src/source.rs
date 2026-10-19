//! Une source : un fichier (ou un flux reçu par le réseau, voir `stream.rs`) lu de façon
//! incrémentale et découpé en évènements.

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use rayon::prelude::*;

use crate::error::Result;
use crate::formats::{
    decode_json_line, Decoded, Log4jDecoder, W3cDecoder, JSON_COLUMNS, LOG4J_COLUMNS, W3C_COLUMNS,
};
use crate::parser::{
    Column, ColumnKind, Columns, CustomColumns, FormatKind, LinePattern, ParserConfig, Span, EMPTY,
};
use crate::stream;
use crate::time::parse_timestamp;

/// Taille maximale lue d'un coup, pour limiter le pic mémoire sur les gros fichiers.
const READ_CHUNK: u64 = 8 * 1024 * 1024;

/// Un évènement : une ligne, un bloc multi-lignes ou un évènement XML.
#[derive(Debug, Clone)]
pub struct Entry {
    /// Numéro (base 1) de la première ligne dans le fichier.
    pub line: u32,
    pub line_count: u32,
    /// Horodatage en millisecondes UTC (hérité de l'évènement précédent si absent).
    pub ts: Option<i64>,
    /// Texte lisible (`raw_len` premiers octets) suivi d'éventuelles valeurs ajoutées.
    text: String,
    raw_len: u32,
    spans: Vec<Span>,
}

impl Entry {
    /// Texte de l'évènement tel qu'affiché dans le détail.
    pub fn raw(&self) -> &str {
        &self.text[..self.raw_len as usize]
    }

    /// Texte sur lequel porte la recherche (le texte lisible et toutes les valeurs).
    pub fn text(&self) -> &str {
        &self.text
    }

    pub fn field(&self, column: usize) -> &str {
        self.spans
            .get(column)
            .map_or("", |&(start, end)| &self.text[start as usize..end as usize])
    }

    fn set_span(&mut self, column: usize, span: Span) {
        if self.spans.len() <= column {
            self.spans.resize(column + 1, EMPTY);
        }
        self.spans[column] = span;
    }

    /// Ajoute une valeur après le texte lisible.
    fn push_value(&mut self, column: usize, value: &str) {
        self.text.push('\n');
        let start = self.text.len() as u32;
        self.text.push_str(value);
        self.set_span(column, (start, self.text.len() as u32));
    }

    /// Retire les valeurs ajoutées après le texte lisible.
    fn drop_values(&mut self) {
        let raw_len = self.raw_len;
        self.text.truncate(raw_len as usize);
        for span in &mut self.spans {
            if span.1 > raw_len {
                *span = EMPTY;
            }
        }
    }

    fn append_line(&mut self, line: &str) {
        self.drop_values();
        self.text.push('\n');
        self.text.push_str(line);
        self.raw_len = self.text.len() as u32;
        self.line_count += 1;
    }
}

#[derive(Debug)]
enum Decoder {
    Lines(LinePattern),
    W3c(W3cDecoder),
    Log4j(Log4jDecoder),
    Json,
}

/// Ce qui a changé lors d'une lecture.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SourceChange {
    /// Les évènements `first_changed..` sont nouveaux ou modifiés.
    pub first_changed: usize,
    /// Nombre d'évènements avant la lecture.
    pub old_len: usize,
    /// Le fichier a été tronqué ou remplacé : tout a été relu.
    pub reset: bool,
    pub columns_changed: bool,
}

#[derive(Debug)]
pub struct Source {
    path: PathBuf,
    name: String,
    config: ParserConfig,
    decoder: Decoder,
    custom: CustomColumns,
    columns: Columns,
    entries: Vec<Entry>,
    lines: u32,
    offset: u64,
    size: u64,
    /// Octets d'une ligne pas encore terminée par `\n`.
    pending: Vec<u8>,
    /// La dernière ligne lue est `pending`, affichée provisoirement.
    provisional: bool,
    /// Flux réseau : génération du tampon lu (voir `stream::read`).
    stream_generation: u64,
}

impl Source {
    /// Prépare la source (sans lire le fichier : voir [`Source::poll`]).
    pub fn new(path: impl Into<PathBuf>, config: &ParserConfig) -> Result<Self> {
        let path = path.into();
        let mut columns = Columns::default();
        let decoder = match config.format {
            FormatKind::Regex => Decoder::Lines(LinePattern::new(config, &mut columns)?),
            FormatKind::Log4jXml => {
                for name in LOG4J_COLUMNS {
                    columns.ensure(name, ColumnKind::Pattern);
                }
                Decoder::Log4j(Log4jDecoder::default())
            }
            FormatKind::W3c => {
                for name in W3C_COLUMNS {
                    columns.ensure(name, ColumnKind::Pattern);
                }
                Decoder::W3c(W3cDecoder::default())
            }
            FormatKind::Json => {
                for name in JSON_COLUMNS {
                    columns.ensure(name, ColumnKind::Pattern);
                }
                Decoder::Json
            }
        };
        if !config.default_level.trim().is_empty() {
            columns.ensure("level", ColumnKind::Pattern);
        }
        let custom = CustomColumns::new(config, &mut columns)?;
        let name = path.file_name().map_or_else(
            || path.display().to_string(),
            |n| n.to_string_lossy().into(),
        );
        Ok(Self {
            path,
            name,
            config: config.clone(),
            decoder,
            custom,
            columns,
            entries: Vec::new(),
            lines: 0,
            offset: 0,
            size: 0,
            pending: Vec::new(),
            provisional: false,
            stream_generation: 0,
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    pub fn config(&self) -> &ParserConfig {
        &self.config
    }

    pub fn columns(&self) -> &[Column] {
        self.columns.list()
    }

    pub fn column_index(&self, name: &str) -> Option<usize> {
        self.columns.get(name)
    }

    pub fn entries(&self) -> &[Entry] {
        &self.entries
    }

    pub fn line_count(&self) -> u32 {
        self.lines
    }

    pub fn size(&self) -> u64 {
        self.size
    }

    /// Lit ce qui a été ajouté au fichier (ou au flux) depuis le dernier appel.
    pub fn poll(&mut self) -> io::Result<Option<SourceChange>> {
        if let Some(name) = self.path.to_str().and_then(stream::stream_name) {
            let name = name.to_owned();
            return self.poll_stream(&name);
        }
        let mut file = File::open(&self.path)?;
        let len = file.metadata()?.len();
        let mut reset = false;
        if len < self.offset {
            // Fichier tronqué ou remplacé (rotation) : on repart de zéro.
            self.clear()?;
            reset = true;
        }
        self.size = len;
        let old_len = self.entries.len();
        let columns_before = self.columns.list().len();
        if len == self.offset {
            return Ok(reset.then_some(SourceChange {
                first_changed: 0,
                old_len: 0,
                reset,
                columns_changed: true,
            }));
        }

        let mut first_changed = old_len;
        if self.provisional {
            first_changed = self.pop_last_line();
            self.provisional = false;
        }

        file.seek(SeekFrom::Start(self.offset))?;
        let mut buffer = Vec::new();
        while self.offset < len {
            let want = (len - self.offset).min(READ_CHUNK);
            buffer.clear();
            let read = (&mut file).take(want).read_to_end(&mut buffer)?;
            if read == 0 {
                break;
            }
            let data = match self.offset {
                0 => buffer.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&buffer[..]),
                _ => &buffer[..],
            };
            self.offset += read as u64;
            let data = data.to_vec();
            first_changed = first_changed.min(self.feed(&data));
        }
        first_changed = first_changed.min(self.show_pending());

        let changed = first_changed < self.entries.len() || self.entries.len() != old_len;
        Ok((changed || reset).then_some(SourceChange {
            first_changed: if reset { 0 } else { first_changed },
            old_len: if reset { 0 } else { old_len },
            reset,
            columns_changed: reset || self.columns.list().len() != columns_before,
        }))
    }

    /// Lit ce qui a été ajouté à un flux réseau ; repart de zéro si son début a été oublié.
    fn poll_stream(&mut self, name: &str) -> io::Result<Option<SourceChange>> {
        let read = stream::read(name, self.stream_generation, self.offset as usize)
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "stream not found"))?;
        let mut reset = false;
        if read.generation != self.stream_generation {
            self.clear()?;
            self.stream_generation = read.generation;
            reset = true;
        }
        self.size = read.len as u64;
        let old_len = self.entries.len();
        let columns_before = self.columns.list().len();
        if read.data.is_empty() {
            return Ok(reset.then_some(SourceChange {
                first_changed: 0,
                old_len: 0,
                reset,
                columns_changed: true,
            }));
        }
        let mut first_changed = old_len;
        if self.provisional {
            first_changed = self.pop_last_line();
            self.provisional = false;
        }
        self.offset += read.data.len() as u64;
        first_changed = first_changed.min(self.feed(&read.data));
        first_changed = first_changed.min(self.show_pending());
        Ok(Some(SourceChange {
            first_changed: if reset { 0 } else { first_changed },
            old_len: if reset { 0 } else { old_len },
            reset,
            columns_changed: reset || self.columns.list().len() != columns_before,
        }))
    }

    /// Décode des octets lus ; retourne le premier évènement modifié.
    fn feed(&mut self, data: &[u8]) -> usize {
        match &mut self.decoder {
            Decoder::Log4j(decoder) => {
                let decoded = decoder.feed(data);
                self.lines = decoder.lines();
                self.push_decoded(decoded)
            }
            _ => {
                let lines = split_lines(&mut self.pending, data);
                self.push_lines(lines)
            }
        }
    }

    /// Dernière ligne sans `\n` : affichée tout de suite, relue quand elle sera complète.
    fn show_pending(&mut self) -> usize {
        if matches!(self.decoder, Decoder::Lines(_)) && !self.pending.is_empty() {
            let line = decode_line(&self.pending);
            self.provisional = true;
            return self.push_lines(vec![line]);
        }
        self.entries.len()
    }

    /// Change de format et relit le fichier.
    pub fn set_parser(&mut self, config: &ParserConfig) -> Result<()> {
        *self = Self::new(self.path.clone(), config)?;
        Ok(())
    }

    fn clear(&mut self) -> io::Result<()> {
        let fresh = Self::new(self.path.clone(), &self.config)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
        *self = fresh;
        Ok(())
    }

    /// Lignes de texte (formats regex et W3C). Retourne le premier évènement modifié.
    fn push_lines(&mut self, lines: Vec<String>) -> usize {
        let mut first_changed = self.entries.len();
        match &mut self.decoder {
            Decoder::Lines(pattern) => {
                // Le motif principal est le coût dominant : évalué en parallèle.
                let pattern = &*pattern;
                let matches: Vec<Option<Vec<Span>>> = lines
                    .par_iter()
                    .map_init(
                        || pattern.locations(),
                        |locs, l| pattern.match_with(locs, l),
                    )
                    .collect();
                for (line, spans) in lines.into_iter().zip(matches) {
                    self.lines += 1;
                    match spans {
                        None if pattern.is_multiline() && !self.entries.is_empty() => {
                            let index = self.entries.len() - 1;
                            first_changed = first_changed.min(index);
                            self.entries[index].append_line(&line);
                        }
                        spans => {
                            let spans = spans.unwrap_or_else(|| pattern.fallback_spans(&line));
                            self.entries.push(Entry {
                                line: self.lines,
                                line_count: 1,
                                ts: None,
                                raw_len: line.len() as u32,
                                text: line,
                                spans,
                            });
                        }
                    }
                }
            }
            Decoder::W3c(decoder) => {
                let mut decoded = Vec::new();
                for line in lines {
                    self.lines += 1;
                    decoded.extend(decoder.decode_line(&line, self.lines));
                }
                return self.push_decoded(decoded);
            }
            Decoder::Json => {
                let first = self.lines + 1;
                self.lines += lines.len() as u32;
                let decoded: Vec<Decoded> = lines
                    .par_iter()
                    .enumerate()
                    .filter_map(|(i, line)| decode_json_line(line, first + i as u32))
                    .collect();
                return self.push_decoded(decoded);
            }
            Decoder::Log4j(_) => unreachable!("log4j est lu par blocs"),
        }
        self.finalize_from(first_changed);
        first_changed
    }

    /// Évènements des formats structurés.
    fn push_decoded(&mut self, decoded: Vec<Decoded>) -> usize {
        let first = self.entries.len();
        for d in decoded {
            let mut spans = d.fixed;
            for (name, span) in d.dynamic {
                let column = self.columns.ensure(&name, ColumnKind::Property);
                if spans.len() <= column {
                    spans.resize(column + 1, EMPTY);
                }
                spans[column] = span;
            }
            self.entries.push(Entry {
                line: d.line,
                line_count: d.line_count,
                ts: d.ts,
                text: d.text,
                raw_len: d.raw_len as u32,
                spans,
            });
        }
        self.finalize_from(first);
        first
    }

    /// Colonnes personnalisées, niveau par défaut et horodatage des évènements `first..`.
    fn finalize_from(&mut self, first: usize) {
        if first >= self.entries.len() {
            return;
        }
        let columns = &self.columns;
        let custom = &self.custom;
        let default_level = self.config.default_level.trim();
        let level = columns.get("level").filter(|_| !default_level.is_empty());
        let timestamp = columns.get("timestamp");
        let structured = !matches!(self.decoder, Decoder::Lines(_));

        self.entries[first..].par_iter_mut().for_each(|entry| {
            if !custom.is_empty() {
                let raw_len = entry.raw_len as usize;
                custom.extract(columns, &entry.text, raw_len, &mut entry.spans);
            }
            if let Some(level) = level {
                if entry.field(level).trim().is_empty() {
                    entry.push_value(level, default_level);
                }
            }
            if !structured || entry.ts.is_none() {
                entry.ts = timestamp.and_then(|c| parse_timestamp(entry.field(c)));
            }
        });

        // Évènements sans horodatage lisible : celui du précédent, pour le tri.
        let mut previous = first.checked_sub(1).and_then(|i| self.entries[i].ts);
        for entry in &mut self.entries[first..] {
            match entry.ts {
                Some(ts) => previous = Some(ts),
                None => entry.ts = previous,
            }
        }
    }

    /// Retire la dernière ligne lue. Retourne l'index du premier évènement modifié.
    fn pop_last_line(&mut self) -> usize {
        let Some(entry) = self.entries.last_mut() else {
            return 0;
        };
        self.lines -= 1;
        if entry.line_count > 1 {
            entry.drop_values();
            let cut = entry.raw().rfind('\n').unwrap_or(0);
            entry.text.truncate(cut);
            entry.raw_len = cut as u32;
            entry.line_count -= 1;
            let index = self.entries.len() - 1;
            self.finalize_from(index);
            index
        } else {
            self.entries.pop();
            self.entries.len()
        }
    }
}

/// Découpe en lignes ; la fin incomplète reste dans `pending`. Le décodage UTF-8 de
/// chaque ligne est fait en parallèle.
fn split_lines(pending: &mut Vec<u8>, data: &[u8]) -> Vec<String> {
    let Some(first_end) = memchr::memchr(b'\n', data) else {
        pending.extend_from_slice(data);
        return Vec::new();
    };
    pending.extend_from_slice(&data[..first_end]);
    let first = decode_line(pending);
    pending.clear();

    let mut bounds = Vec::new();
    let base = first_end + 1;
    let mut start = base;
    for end in memchr::memchr_iter(b'\n', &data[base..]) {
        bounds.push((start, base + end));
        start = base + end + 1;
    }
    pending.extend_from_slice(&data[start..]);

    let mut lines = Vec::with_capacity(bounds.len() + 1);
    lines.push(first);
    lines.par_extend(bounds.par_iter().map(|&(s, e)| decode_line(&data[s..e])));
    lines
}

fn decode_line(bytes: &[u8]) -> String {
    let bytes = bytes.strip_suffix(b"\r").unwrap_or(bytes);
    String::from_utf8_lossy(bytes).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parser::{CustomColumn, RAW_SOURCE};
    use std::io::Write;

    fn regex_config(multiline: bool) -> ParserConfig {
        ParserConfig {
            pattern: r"^(?<timestamp>\S+ \S+) (?<level>INFO|WARN|ERROR) (?<message>.*)$".into(),
            multiline,
            custom_columns: vec![CustomColumn {
                name: "exception".into(),
                source: RAW_SOURCE.into(),
                pattern: r"(\w+Exception)".into(),
            }],
            ..Default::default()
        }
    }

    fn append(path: &Path, text: &str) {
        let mut f = std::fs::OpenOptions::new().append(true).open(path).unwrap();
        f.write_all(text.as_bytes()).unwrap();
    }

    fn open(text: &str, config: &ParserConfig) -> (tempfile::TempDir, PathBuf, Source) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("app.log");
        std::fs::write(&path, text).unwrap();
        let mut source = Source::new(&path, config).unwrap();
        source.poll().unwrap();
        (dir, path, source)
    }

    fn column(source: &Source, entry: usize, name: &str) -> String {
        source.entries()[entry]
            .field(source.column_index(name).unwrap())
            .to_owned()
    }

    #[test]
    fn groups_multiline_entries_and_extracts_custom_columns() {
        let (_dir, _, s) = open(
            "2024-01-01 10:00:00 INFO a\n2024-01-01 10:00:01 ERROR b\n  at Foo\nIoException\n",
            &regex_config(true),
        );
        assert_eq!(s.entries().len(), 2);
        assert_eq!(s.entries()[1].line_count, 3);
        assert_eq!(column(&s, 1, "exception"), "IoException");
        assert_eq!(s.line_count(), 4);
        assert!(s.entries()[1].ts > s.entries()[0].ts);
    }

    #[test]
    fn tails_appended_lines_and_partial_line() {
        let (_dir, path, mut s) = open(
            "\u{feff}2024-01-01 10:00:00 INFO one\r\n2024-01-01 10:00:01 WARN tw",
            &regex_config(true),
        );
        assert_eq!(column(&s, 1, "message"), "tw");
        assert_eq!(s.poll().unwrap(), None);

        append(&path, "o\n2024-01-01 10:00:02 ERROR three\n  at stack");
        let change = s.poll().unwrap().unwrap();
        assert_eq!((change.first_changed, change.old_len), (1, 2));
        assert_eq!(column(&s, 1, "message"), "two");
        assert_eq!(s.entries()[2].line_count, 2);
        assert_eq!(s.line_count(), 4);
    }

    #[test]
    fn truncation_resets_the_source() {
        let (_dir, path, mut s) = open(
            "2024-01-01 10:00:00 INFO a\n2024-01-01 10:00:00 INFO b\n",
            &regex_config(false),
        );
        std::fs::write(&path, "2024-01-01 10:00:00 INFO c\n").unwrap();
        assert!(s.poll().unwrap().unwrap().reset);
        assert_eq!(s.entries().len(), 1);
        assert_eq!(column(&s, 0, "message"), "c");
    }

    #[test]
    fn delimited_blocks_with_default_level() {
        let config = ParserConfig {
            pattern: r"^-{3,} Exception Log Entry -{3,}\s*$".into(),
            multiline: true,
            default_level: "ERROR".into(),
            custom_columns: vec![
                CustomColumn {
                    name: "timestamp".into(),
                    source: RAW_SOURCE.into(),
                    pattern: r"TimeStamp: (?<value>[^\n]*)".into(),
                },
                CustomColumn {
                    name: "message".into(),
                    source: RAW_SOURCE.into(),
                    pattern: r"Entry -+[^\n]*\n(?<value>[^\n]*)".into(),
                },
            ],
            ..Default::default()
        };
        let text = "------- Exception Log Entry ------- \nKey cannot be null.\nExceptionManager.TimeStamp: 5/4/2021 7:14:45 PM\n\
                    ------- Exception Log Entry ------- \nORA-12899\nExceptionManager.TimeStamp: 13/05/2021 16:05:52\n";
        let (_dir, path, mut s) = open(text, &config);
        assert_eq!(s.entries().len(), 2);
        assert_eq!(column(&s, 0, "level"), "ERROR");
        assert_eq!(column(&s, 0, "message"), "Key cannot be null.");
        assert_eq!(column(&s, 1, "timestamp"), "13/05/2021 16:05:52");
        assert!(s.entries()[0].ts.unwrap() < s.entries()[1].ts.unwrap());

        // Une continuation recalcule les valeurs ajoutées sans les dupliquer.
        append(&path, "More details\n");
        s.poll().unwrap();
        assert_eq!(column(&s, 1, "level"), "ERROR");
        assert!(s.entries()[1].raw().ends_with("More details"));
        assert_eq!(s.entries()[1].text().matches("ERROR").count(), 1);
    }

    #[test]
    fn reads_log4j_and_discovers_properties() {
        let config = ParserConfig {
            format: FormatKind::Log4jXml,
            ..Default::default()
        };
        let event = |ts: u64, msg: &str| {
            format!(
                "<log4j:event logger=\"L\" timestamp=\"{ts}\" level=\"INFO\" thread=\"1\"><log4j:message>{msg}</log4j:message>\
                 <log4j:properties><log4j:data name=\"correlationId\" value=\"c-{ts}\" /></log4j:properties></log4j:event>\r\n"
            )
        };
        let (_dir, path, mut s) = open(&event(1000, "a"), &config);
        assert_eq!(s.entries().len(), 1);
        assert_eq!(column(&s, 0, "correlationId"), "c-1000");
        assert_eq!(s.entries()[0].ts, Some(1000));

        let next = event(2000, "b");
        append(&path, &next[..40]);
        assert_eq!(s.poll().unwrap(), None);
        append(&path, &next[40..]);
        let change = s.poll().unwrap().unwrap();
        assert_eq!((change.first_changed, change.columns_changed), (1, false));
        assert_eq!(column(&s, 1, "message"), "b");
    }

    #[test]
    fn reads_w3c() {
        let config = ParserConfig {
            format: FormatKind::W3c,
            ..Default::default()
        };
        let (_dir, _, s) = open(
            "#Software: IIS\n#Fields: date time cs-method sc-status\n2024-06-16 09:00:00 GET 200\n2024-06-16 09:00:02 POST 500\n",
            &config,
        );
        assert_eq!(s.entries().len(), 2);
        assert_eq!(column(&s, 1, "level"), "ERROR");
        assert_eq!(column(&s, 1, "cs-method"), "POST");
        assert_eq!(s.entries()[1].line, 4);
    }
}
