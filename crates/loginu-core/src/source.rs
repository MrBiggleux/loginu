//! Une source : un fichier (ou un flux reçu par le réseau, voir `stream.rs`, ou un document
//! récupéré par URL, voir `remote.rs`) lu de façon incrémentale et découpé en évènements.

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use rayon::prelude::*;

use crate::encoding::Transcoder;
use crate::error::Result;
use crate::formats::{
    decode_json_line, decode_logfmt_line, decode_syslog_line, CriDecoder, Decoded,
    JournalExportDecoder, JsonJoiner, Log4jDecoder, W3cDecoder, JSON_COLUMNS, LOG4J_COLUMNS,
    SYSLOG_COLUMNS, W3C_COLUMNS,
};
use crate::parser::{
    Column, ColumnKind, Columns, CustomColumns, FormatKind, LinePattern, ParserConfig, Span, EMPTY,
};
use crate::stream::StreamRead;
use crate::time::parse_timestamp;
use crate::{progress, remote, stream};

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
    /// Lignes JSON ; objets indentés sur plusieurs lignes et lignes Docker coupées au-delà
    /// de 16 Ko assemblés.
    Json(JsonJoiner),
    Syslog,
    Logfmt,
    Cri(CriDecoder),
    /// Lu en octets, comme log4j : les champs binaires peuvent contenir des fins de ligne.
    JournalExport(JournalExportDecoder),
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
    /// Flux réseau ou URL : génération du tampon lu (voir `stream::read`, `remote::read`).
    stream_generation: u64,
    /// Fichier UTF-16 (repéré par son BOM) : transcodé en UTF-8 à la lecture.
    transcoder: Option<Transcoder>,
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
            FormatKind::Json | FormatKind::CpuProfile | FormatKind::Har => {
                for name in JSON_COLUMNS {
                    columns.ensure(name, ColumnKind::Pattern);
                }
                Decoder::Json(JsonJoiner::default())
            }
            FormatKind::Logfmt | FormatKind::Cri => {
                for name in JSON_COLUMNS {
                    columns.ensure(name, ColumnKind::Pattern);
                }
                match config.format {
                    FormatKind::Logfmt => Decoder::Logfmt,
                    _ => Decoder::Cri(CriDecoder::default()),
                }
            }
            FormatKind::JournalExport => {
                for name in JSON_COLUMNS {
                    columns.ensure(name, ColumnKind::Pattern);
                }
                Decoder::JournalExport(JournalExportDecoder::default())
            }
            FormatKind::Syslog5424 => {
                for name in SYSLOG_COLUMNS {
                    columns.ensure(name, ColumnKind::Pattern);
                }
                Decoder::Syslog
            }
        };
        // Niveau par défaut : la colonne `level` existe toujours, sauf si une colonne
        // personnalisée la fournit (niveau extrait du message, défaut sinon).
        let custom_level = config
            .custom_columns
            .iter()
            .any(|c| c.name.trim() == "level");
        if !config.default_level.trim().is_empty() && !custom_level {
            columns.ensure("level", ColumnKind::Pattern);
        }
        let custom = CustomColumns::new(config, &mut columns)?;
        let name = match path.to_str().filter(|p| remote::is_url(p)) {
            Some(url) => remote::display_name(url),
            None => path.file_name().map_or_else(
                || path.display().to_string(),
                |n| n.to_string_lossy().into(),
            ),
        };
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
            transcoder: None,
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

    /// Lit ce qui a été ajouté au fichier (au flux, ou au document de l'URL) depuis le
    /// dernier appel.
    pub fn poll(&mut self) -> io::Result<Option<SourceChange>> {
        if let Some(path) = self.path.to_str() {
            if let Some(name) = stream::stream_name(path) {
                let read = stream::read(name, self.stream_generation, self.offset as usize)
                    .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "stream not found"))?;
                return self.poll_buffer(read);
            }
            if remote::is_url(path) {
                let url = path.to_owned();
                if matches!(self.config.format, FormatKind::CpuProfile | FormatKind::Har) {
                    return self.poll_remote_profile(&url);
                }
                let read = remote::read(&url, self.stream_generation, self.offset as usize)?;
                return self.poll_buffer(read);
            }
        }
        if matches!(self.config.format, FormatKind::CpuProfile | FormatKind::Har) {
            return self.poll_profile();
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
            // Ouverture annulée par l'utilisateur : la source, incomplète, est abandonnée.
            if progress::cancelled() {
                return Err(io::Error::new(io::ErrorKind::Interrupted, "cancelled"));
            }
            let want = (len - self.offset).min(READ_CHUNK);
            buffer.clear();
            let read = (&mut file).take(want).read_to_end(&mut buffer)?;
            if read == 0 {
                break;
            }
            let mut data = &buffer[..];
            if self.offset == 0 {
                let (bom, transcoder) = Transcoder::sniff(data);
                data = &data[bom..];
                self.transcoder = transcoder;
            }
            self.offset += read as u64;
            let data = match &mut self.transcoder {
                Some(transcoder) => transcoder.decode(data),
                None => data.to_vec(),
            };
            first_changed = first_changed.min(self.feed(&data));
            progress::advance(read as u64, &self.name);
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

    /// Profil CPU : un document JSON, relu en entier quand il change, puis converti en
    /// lignes JSON (une par pile et fenêtre de temps) lues comme un fichier JSON.
    fn poll_profile(&mut self) -> io::Result<Option<SourceChange>> {
        let mut file = File::open(&self.path)?;
        let len = file.metadata()?.len();
        if len == self.size && self.offset > 0 {
            return Ok(None);
        }
        let had = self.offset > 0;
        self.clear()?;
        let mut data = Vec::with_capacity(len as usize);
        let mut buffer = Vec::new();
        loop {
            if progress::cancelled() {
                return Err(io::Error::new(io::ErrorKind::Interrupted, "cancelled"));
            }
            buffer.clear();
            let read = (&mut file).take(READ_CHUNK).read_to_end(&mut buffer)?;
            if read == 0 {
                break;
            }
            data.extend_from_slice(&buffer);
            progress::advance(read as u64, &self.name);
        }
        self.load_profile(&data, len, had)
    }

    /// Profil CPU ou trace HAR récupéré par URL : relu en entier quand le document change.
    fn poll_remote_profile(&mut self, url: &str) -> io::Result<Option<SourceChange>> {
        let read = remote::read(url, self.stream_generation, self.offset as usize)?;
        if read.generation == self.stream_generation && read.data.is_empty() {
            return Ok(None);
        }
        let had = self.offset > 0;
        self.clear()?;
        // Génération 0 : jamais attribuée, le document entier est renvoyé.
        let read = remote::read(url, 0, 0)?;
        progress::advance(read.len as u64, &self.name);
        let change = self.load_profile(&read.data, read.len as u64, had);
        self.stream_generation = read.generation;
        change
    }

    /// Convertit un profil CPU ou une trace HAR (document entier) en évènements.
    fn load_profile(
        &mut self,
        data: &[u8],
        len: u64,
        had: bool,
    ) -> io::Result<Option<SourceChange>> {
        let lines = if self.config.format == FormatKind::Har {
            crate::har::convert(data)
        } else {
            crate::cpu_profile::convert(data)
        }
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
        self.size = len;
        self.offset = len.max(1);
        self.push_lines(lines);
        Ok(Some(SourceChange {
            first_changed: 0,
            old_len: 0,
            reset: had,
            columns_changed: true,
        }))
    }

    /// Lit ce qui a été ajouté à un flux réseau ou au document d'une URL ; repart de zéro si
    /// son début a été oublié ou s'il a été remplacé.
    fn poll_buffer(&mut self, read: StreamRead) -> io::Result<Option<SourceChange>> {
        let mut reset = false;
        if read.generation != self.stream_generation {
            // Première lecture : rien à effacer côté vue.
            reset = self.offset > 0 || !self.entries.is_empty();
            self.clear()?;
            self.stream_generation = read.generation;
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
        let mut data = &read.data[..];
        if self.offset == 0 {
            let (bom, transcoder) = Transcoder::sniff(data);
            data = &data[bom..];
            self.transcoder = transcoder;
        }
        self.offset += read.data.len() as u64;
        progress::advance(read.data.len() as u64, &self.name);
        let data = match &mut self.transcoder {
            Some(transcoder) => transcoder.decode(data),
            None => data.to_vec(),
        };
        first_changed = first_changed.min(self.feed(&data));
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
            Decoder::JournalExport(decoder) => {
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
            Decoder::Cri(decoder) => {
                let mut decoded = Vec::new();
                for line in lines {
                    self.lines += 1;
                    decoded.extend(decoder.decode_line(&line, self.lines));
                }
                return self.push_decoded(decoded);
            }
            Decoder::Json(joiner) => {
                let first = self.lines + 1;
                self.lines += lines.len() as u32;
                let mut joined = Vec::new();
                for (i, line) in lines.iter().enumerate() {
                    joiner.push(line, first + i as u32, &mut joined);
                }
                let decoded: Vec<Decoded> = joined
                    .par_iter()
                    .filter_map(|(text, line, count)| {
                        let mut d = decode_json_line(text, *line)?;
                        d.line_count = *count;
                        Some(d)
                    })
                    .collect();
                return self.push_decoded(decoded);
            }
            Decoder::Syslog | Decoder::Logfmt => {
                let decode = match self.decoder {
                    Decoder::Logfmt => decode_logfmt_line,
                    _ => decode_syslog_line,
                };
                let first = self.lines + 1;
                self.lines += lines.len() as u32;
                let decoded: Vec<Decoded> = lines
                    .par_iter()
                    .enumerate()
                    .filter_map(|(i, line)| decode(line, first + i as u32))
                    .collect();
                return self.push_decoded(decoded);
            }
            Decoder::Log4j(_) | Decoder::JournalExport(_) => {
                unreachable!("log4j et l'export du journal sont lus par blocs")
            }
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

    /// Colonnes personnalisées, niveau (par défaut, harmonisé) et horodatage des
    /// évènements `first..`.
    fn finalize_from(&mut self, first: usize) {
        if first >= self.entries.len() {
            return;
        }
        let columns = &self.columns;
        let custom = &self.custom;
        let default_level = self.config.default_level.trim();
        let level = columns.get("level");
        let timestamp = columns.get("timestamp");
        let structured = !matches!(self.decoder, Decoder::Lines(_));

        self.entries[first..].par_iter_mut().for_each(|entry| {
            if !custom.is_empty() {
                let raw_len = entry.raw_len as usize;
                custom.extract(columns, &entry.text, raw_len, &mut entry.spans);
            }
            if let Some(level) = level {
                let value = entry.field(level);
                if value.trim().is_empty() {
                    if !default_level.is_empty() {
                        entry.push_value(level, default_level);
                    }
                } else if let Some(common) = crate::level::normalize(value) {
                    // Nom commun en valeur ajoutée : le texte garde le nom d'origine.
                    if common != value {
                        entry.push_value(level, common);
                    }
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

/// Découpe en lignes ; la fin incomplète reste dans `pending`. Le décodage de chaque
/// ligne (UTF-8, sinon Windows-1252) est fait en parallèle.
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
    crate::encoding::decode_text(bytes).into_owned()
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

    /// Exemple fictif de `samples/`, lu avec les motifs des formats intégrés (copiés de
    /// `src/lib/presets.ts` : le moteur doit les accepter tels quels).
    /// Les octets sont copiés tels quels (encodage, BOM et fins de ligne compris).
    fn sample(name: &str, config: &ParserConfig) -> (tempfile::TempDir, PathBuf, Source) {
        let samples = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../samples");
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(name);
        std::fs::copy(samples.join(name), &path).unwrap();
        let mut source = Source::new(&path, config).unwrap();
        source.poll().unwrap();
        (dir, path, source)
    }

    #[test]
    fn reads_log4net_sample() {
        let config = ParserConfig {
            pattern: r"^(?<timestamp>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}[,.]\d{3}) \[(?<thread>[^\]]+)\] (?<level>[A-Z]+) +(?<logger>\S+)(?: \[[^\]]*\]| \(null\))? - (?<message>.*)$".into(),
            multiline: true,
            ..Default::default()
        };
        let (_dir, _, s) = sample("log4net.log", &config);
        assert_eq!(s.entries().len(), 9);
        assert_eq!(column(&s, 4, "level"), "ERROR");
        assert_eq!(column(&s, 4, "logger"), "Acme.Shop.Payments.PaymentGateway");
        assert_eq!(s.entries()[4].line_count, 4);
        assert_eq!(column(&s, 6, "thread"), ".NET ThreadPool Worker");
        assert!(s.entries().iter().all(|e| e.ts.is_some()));
    }

    #[test]
    fn reads_aspnetcore_console_sample() {
        let config = ParserConfig {
            pattern: r"^(?:(?<timestamp>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+)?(?<level>trce|dbug|info|warn|fail|crit): (?<logger>[^\s\[]+)\[(?<eventId>\d+)\]".into(),
            multiline: true,
            custom_columns: vec![
                CustomColumn {
                    name: "scope".into(),
                    source: RAW_SOURCE.into(),
                    pattern: r"\n[ \t]+=> (?<value>[^\r\n]*)".into(),
                },
                CustomColumn {
                    name: "message".into(),
                    source: RAW_SOURCE.into(),
                    pattern: r"^[^\n]*?\[\d+\](?:\r?\n[ \t]+=> [^\n]*)*(?:[ \t]+|\r?\n[ \t]+)(?<value>[\s\S]*?)\s*$".into(),
                },
            ],
            ..Default::default()
        };
        let (_dir, _, s) = sample("aspnetcore.log", &config);
        assert_eq!(s.entries().len(), 9);
        assert_eq!(
            column(&s, 0, "message"),
            "Now listening on: http://[::]:8080"
        );
        // Niveaux harmonisés ; le texte garde le nom d'origine.
        assert_eq!(column(&s, 3, "level"), "DEBUG");
        assert!(s.entries()[3].raw().contains(" dbug: "));
        assert_eq!(column(&s, 3, "message"), "Lecture de la commande 42");
        assert!(column(&s, 3, "scope").starts_with("SpanId:4d1f6a2b, TraceId:9a8b7c6d5e4f"));
        assert_eq!(column(&s, 4, "eventId"), "20101");
        assert!(column(&s, 4, "message").ends_with("WHERE [o].[Id] = @__id_0"));
        assert_eq!(column(&s, 6, "level"), "ERROR");
        assert_eq!(column(&s, 8, "level"), "FATAL");
        assert!(column(&s, 6, "message").contains("System.InvalidOperationException"));
        assert_eq!(s.entries()[6].line_count, 6);
        assert!(s.entries().iter().all(|e| e.ts.is_some()));
        assert_eq!(
            crate::stats::severity("fail"),
            crate::stats::Severity::Error
        );
    }

    fn errorlog_config() -> ParserConfig {
        let column = |name: &str, pattern: &str| CustomColumn {
            name: name.into(),
            source: "message".into(),
            pattern: pattern.into(),
        };
        ParserConfig {
            pattern: r"^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{2}) (?<process>\S+)\s+(?<message>.*)$".into(),
            multiline: true,
            default_level: "INFO".into(),
            custom_columns: vec![
                column("level", r"^(?<value>Error): \d+, Severity: (?:1[1-9]|2\d)\b"),
                column("errorNumber", r"^Error: (?<value>\d+),"),
                column("severity", r"Severity: (?<value>\d+)"),
            ],
            ..Default::default()
        }
    }

    #[test]
    fn reads_sqlserver_errorlog_in_utf16() {
        let (_dir, _, s) = sample("sqlserver-errorlog.log", &errorlog_config());
        assert_eq!(s.entries().len(), 17);
        // Bannière sur plusieurs lignes (lignes en retrait et ligne vide rattachées).
        assert_eq!(s.entries()[0].line_count, 5);
        assert!(s.entries()[0].raw().contains("Copyright (C) 2022"));
        assert_eq!(column(&s, 0, "process"), "Server");
        assert_eq!(column(&s, 0, "level"), "INFO");
        assert_eq!(column(&s, 7, "process"), "Logon");
        assert_eq!(column(&s, 7, "level"), "ERROR");
        assert_eq!(column(&s, 7, "errorNumber"), "18456");
        assert_eq!(column(&s, 8, "level"), "INFO");
        assert!(column(&s, 8, "message").starts_with("Login failed for user 'app_lecture'"));
        // Gravité 10 : information.
        assert_eq!(column(&s, 15, "severity"), "10");
        assert_eq!(column(&s, 15, "level"), "INFO");
        assert!(column(&s, 16, "message").ends_with("lignes archivées."));
        assert!(s.entries().iter().all(|e| e.ts.is_some()));
    }

    #[test]
    fn tails_utf16_file_cut_in_the_middle_of_a_character() {
        let utf16 =
            |text: &str| -> Vec<u8> { text.encode_utf16().flat_map(u16::to_le_bytes).collect() };
        let mut bytes = vec![0xFF, 0xFE];
        bytes.extend(utf16("2026-10-19 08:00:01.12 Server      Démarré\r\n2026-10-19 08:00:02.00 spid9s      Base « master » prête\r\n"));
        let cut = bytes.len() - 7; // en plein caractère UTF-16
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ERRORLOG");
        std::fs::write(&path, &bytes[..cut]).unwrap();
        let mut s = Source::new(&path, &errorlog_config()).unwrap();
        s.poll().unwrap();
        assert_eq!(column(&s, 0, "message"), "Démarré");

        let mut rest = bytes[cut..].to_vec();
        rest.extend(utf16(
            "2026-10-19 08:00:03.00 Logon       Error: 18456, Severity: 14, State: 8.\r\n",
        ));
        std::fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap()
            .write_all(&rest)
            .unwrap();
        s.poll().unwrap();
        assert_eq!(s.entries().len(), 3);
        assert_eq!(column(&s, 1, "message"), "Base « master » prête");
        assert_eq!(column(&s, 2, "level"), "ERROR");
    }

    fn generic_config() -> ParserConfig {
        ParserConfig {
            pattern: r"^(?<timestamp>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?)\s+\[?(?<level>TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\]?\s+(?:(?<logger>[\w.$:-]+)\s+-\s+)?(?<message>.*)$".into(),
            multiline: true,
            ..Default::default()
        }
    }

    #[test]
    fn reads_windows_1252_sample() {
        let (_dir, _, s) = sample("windows-1252.log", &generic_config());
        assert_eq!(s.entries().len(), 7);
        assert_eq!(
            column(&s, 0, "message"),
            "Démarrage du service de facturation (v3.2)"
        );
        assert!(column(&s, 2, "message").ends_with("1 249,90 €"));
        assert!(column(&s, 4, "message").starts_with("Échec de l'export"));
        assert!(s.entries()[4].raw().contains("   à Acme.Facturation"));
        assert!(s.entries().iter().all(|e| !e.raw().contains('\u{fffd}')));
    }

    #[test]
    fn tails_windows_1252_after_ascii_only_start() {
        let (_dir, path, mut s) = open(
            "2026-10-19 08:00:00,000 [INFO] Demarrage - pret\n",
            &generic_config(),
        );
        let mut more = b"2026-10-19 08:00:01,000 [WARN] Export - d\xe9j\xe0 en cours\n".to_vec();
        more.extend("2026-10-19 08:00:02,000 [INFO] Export - terminé\n".as_bytes());
        std::fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap()
            .write_all(&more)
            .unwrap();
        s.poll().unwrap();
        assert_eq!(column(&s, 1, "message"), "déjà en cours");
        assert_eq!(column(&s, 2, "message"), "terminé");
    }

    #[test]
    fn reads_syslog_5424_sample() {
        let config = ParserConfig {
            format: FormatKind::Syslog5424,
            ..Default::default()
        };
        let (_dir, _, s) = sample("syslog-5424.log", &config);
        assert_eq!(s.entries().len(), 8);
        let levels: Vec<String> = (0..8).map(|i| column(&s, i, "level")).collect();
        // Gravités syslog harmonisées (NOTICE → INFO, ERR → ERROR, CRIT → FATAL…).
        assert_eq!(
            levels,
            ["INFO", "INFO", "WARN", "ERROR", "INFO", "ERROR", "DEBUG", "FATAL"]
        );
        assert_eq!(column(&s, 0, "facility"), "local0");
        assert_eq!(column(&s, 4, "facility"), "auth");
        assert_eq!(column(&s, 1, "app"), "commandes");
        assert_eq!(column(&s, 1, "msgid"), "HTTP");
        assert_eq!(column(&s, 0, "msgid"), "");
        assert_eq!(column(&s, 1, "requete@32473:traceId"), "9a8b7c6d5e4f");
        assert_eq!(column(&s, 2, "meta:sequenceId"), "18");
        assert_eq!(column(&s, 6, "tache@32473:nom"), "purge \"nocturne\"");
        assert_eq!(column(&s, 3, "message"), "Commande 43 introuvable");
        // Fuseaux différents (+02:00 et Z) : les instants restent dans l'ordre.
        assert!(s.entries()[3].ts < s.entries()[4].ts);
        assert!(s.entries()[4].ts < s.entries()[5].ts);
    }

    fn kind(format: FormatKind) -> ParserConfig {
        ParserConfig {
            format,
            ..Default::default()
        }
    }

    #[test]
    fn reads_docker_json_file_with_nested_json_and_logfmt() {
        let (_dir, _, s) = sample("docker-json.log", &kind(FormatKind::Json));
        assert_eq!(s.entries().len(), 5);
        // Texte simple : le message sans fin de ligne, le flux en propriété.
        assert_eq!(
            column(&s, 0, "message"),
            "Démarrage du service commandes v2.4.1"
        );
        assert_eq!(column(&s, 0, "stream"), "stdout");
        // Serilog CLEF dans `log` : modèle rendu, logger, propriétés, horodatage interne.
        assert_eq!(column(&s, 1, "message"), "Commande 42 lue en 34 ms");
        assert_eq!(column(&s, 1, "logger"), "Acme.Orders.Api");
        assert_eq!(column(&s, 1, "TraceId"), "9a8b7c6d5e4f");
        assert_eq!(column(&s, 1, "level"), "INFO");
        // Niveau en tête d'une ligne de texte, logfmt dans `log`, console .NET.
        assert_eq!(column(&s, 2, "level"), "WARN");
        assert_eq!(column(&s, 3, "level"), "ERROR");
        assert_eq!(column(&s, 3, "message"), "Paiement refusé");
        assert_eq!(column(&s, 3, "order"), "43");
        assert_eq!(column(&s, 3, "stream"), "stderr");
        assert_eq!(column(&s, 4, "level"), "ERROR");
        assert_eq!(column(&s, 4, "attrs:tag"), "commandes");
        assert!(s.entries().iter().all(|e| e.ts.is_some()));
    }

    #[test]
    fn joins_docker_lines_split_beyond_16_kb_while_tailing() {
        let entry = |log: &str, stream: &str| {
            serde_json::json!({ "log": log, "stream": stream, "time": "2026-10-19T07:41:00Z" })
                .to_string()
                + "\n"
        };
        // Une ligne CLEF de plus de 16 Ko, coupée en trois, avec une ligne stderr au milieu.
        let long = format!(
            r#"{{"@l":"Error","@mt":"Réponse {{Body}}","Body":"{}"}}"#,
            "x".repeat(40_000)
        );
        let (a, rest) = long.split_at(16_384);
        let (b, c) = rest.split_at(16_384);
        let (_dir, path, mut s) = open(
            &(entry(a, "stdout") + &entry("WARN lent\n", "stderr") + &entry(b, "stdout")),
            &kind(FormatKind::Json),
        );
        assert_eq!(s.entries().len(), 1);
        assert_eq!(column(&s, 0, "level"), "WARN");

        // La fin arrive au relevé suivant : un seul évènement, sur trois lignes du fichier.
        append(
            &path,
            &(entry(&format!("{c}\n"), "stdout") + &entry("fin\n", "stdout")),
        );
        s.poll().unwrap().unwrap();
        assert_eq!(s.entries().len(), 3);
        assert_eq!(column(&s, 1, "level"), "ERROR");
        assert_eq!(column(&s, 1, "Body").len(), 40_000);
        assert_eq!((s.entries()[1].line, s.entries()[1].line_count), (1, 3));
        assert_eq!(s.entries()[2].line, 5);
        assert_eq!(column(&s, 2, "message"), "fin");
    }

    #[test]
    fn reads_kubernetes_cri_and_joins_partial_lines() {
        let (_dir, _, s) = sample("kubernetes-cri.log", &kind(FormatKind::Cri));
        assert_eq!(s.entries().len(), 5);
        assert_eq!(
            column(&s, 0, "message"),
            "Démarrage du service paiements v1.8.0"
        );
        assert_eq!(column(&s, 1, "logger"), "paiements.http");
        assert_eq!(column(&s, 1, "traceId"), "1f2e3d4c5b6a");
        // Lignes P + F recollées : un seul évènement JSON, sur deux lignes du fichier.
        assert_eq!(column(&s, 2, "message"), "Refus de la banque");
        assert_eq!(column(&s, 2, "code"), "card_declined");
        assert_eq!(column(&s, 2, "stream"), "stderr");
        assert_eq!(s.entries()[2].line_count, 2);
        assert_eq!(s.entries()[3].line, 5);
        assert_eq!(column(&s, 3, "level"), "WARN");
        assert_eq!(column(&s, 3, "attempt"), "2");
        assert_eq!(column(&s, 4, "level"), "ERROR");
        assert!(s.entries().iter().all(|e| e.ts.is_some()));
    }

    #[test]
    fn reads_journald_json() {
        let (_dir, _, s) = sample("journald.log", &kind(FormatKind::Json));
        assert_eq!(s.entries().len(), 5);
        let levels: Vec<String> = (0..5).map(|i| column(&s, i, "level")).collect();
        assert_eq!(levels, ["INFO", "INFO", "WARN", "ERROR", "DEBUG"]);
        // Microsecondes depuis 1970, ramenées en millisecondes.
        assert_eq!(s.entries()[0].ts, Some(1_792_395_660_012));
        assert_eq!(column(&s, 1, "logger"), "sshd");
        assert_eq!(column(&s, 1, "_SYSTEMD_UNIT"), "ssh.service");
        assert_eq!(column(&s, 1, "facility"), "authpriv");
        // Sans `SYSLOG_IDENTIFIER` : le nom du processus.
        assert_eq!(column(&s, 3, "logger"), "dotnet");
        assert_eq!(
            column(&s, 3, "message"),
            "Paiement refusé pour la commande 43"
        );
        // Message en octets (couleurs ANSI, Windows-1252) : décodé, sans les couleurs.
        assert_eq!(column(&s, 4, "message"), "cache : 128 entrées chargées");
        assert_eq!(column(&s, 4, "CODE_LINE"), "88");
        assert_eq!(s.column_index("__CURSOR"), None);
        assert_eq!(s.column_index("__MONOTONIC_TIMESTAMP"), None);
    }

    #[test]
    fn reads_journald_json_pretty_while_tailing() {
        let (_dir, path, mut s) = sample("journald-pretty.log", &kind(FormatKind::Json));
        assert_eq!(s.entries().len(), 4);
        assert_eq!(column(&s, 0, "logger"), "sshd");
        assert_eq!((s.entries()[0].line, s.entries()[0].line_count), (1, 16));
        assert_eq!(s.entries()[1].line, 17);
        assert_eq!(column(&s, 1, "level"), "WARN");
        assert_eq!(column(&s, 3, "message"), "cache : 128 entrées chargées");

        // Objet écrit en deux fois : affiché une fois refermé.
        append(
            &path,
            "{\n\t\"__REALTIME_TIMESTAMP\" : \"1792395665000000\",\n",
        );
        assert_eq!(s.poll().unwrap().map(|c| c.old_len), None);
        assert_eq!(s.entries().len(), 4);
        append(
            &path,
            "\t\"MESSAGE\" : \"Arrêt {propre}\",\n\t\"PRIORITY\" : \"5\"\n}\n",
        );
        s.poll().unwrap().unwrap();
        assert_eq!(s.entries().len(), 5);
        assert_eq!(column(&s, 4, "message"), "Arrêt {propre}");
        assert_eq!(column(&s, 4, "level"), "INFO");
        assert_eq!((s.entries()[4].line, s.entries()[4].line_count), (64, 5));
    }

    #[test]
    fn reads_journal_export_with_binary_fields_while_tailing() {
        let config = kind(FormatKind::JournalExport);
        let (_dir, path, mut s) = sample("journald-export.log", &config);
        assert_eq!(s.entries().len(), 4);
        let levels: Vec<String> = (0..4).map(|i| column(&s, i, "level")).collect();
        assert_eq!(levels, ["INFO", "INFO", "ERROR", "DEBUG"]);
        assert_eq!(s.entries()[0].ts, Some(1_792_395_660_012));
        assert_eq!(column(&s, 1, "logger"), "sshd");
        assert_eq!(column(&s, 1, "facility"), "authpriv");
        assert_eq!((s.entries()[1].line, s.entries()[1].line_count), (16, 14));
        // Champ binaire : message sur plusieurs lignes (pile d'appels Python).
        let message = column(&s, 2, "message");
        assert!(message.starts_with("Échec de l'envoi de la facture 43\nTraceback"));
        assert!(message.ends_with("Connection refused"));
        assert_eq!(column(&s, 2, "_SYSTEMD_UNIT"), "facturation.service");
        // Couleurs ANSI et Windows-1252 dans un champ binaire.
        assert_eq!(column(&s, 3, "message"), "cache : 128 entrées chargées");
        assert_eq!(s.column_index("__CURSOR"), None);

        // Entrée écrite en trois fois, coupée au milieu de la taille d'un champ binaire.
        let mut entry = b"__REALTIME_TIMESTAMP=1792395665000000\nPRIORITY=5\nMESSAGE\n".to_vec();
        entry.extend_from_slice(&13u64.to_le_bytes());
        entry.extend_from_slice(b"Arr\xc3\xaat\npropre\n\n");
        let lines = s.line_count();
        let file = || {
            std::fs::OpenOptions::new()
                .append(true)
                .open(&path)
                .unwrap()
        };
        for part in [&entry[..52], &entry[52..60], &entry[60..]] {
            file().write_all(part).unwrap();
            s.poll().unwrap();
        }
        assert_eq!(s.entries().len(), 5);
        assert_eq!(column(&s, 4, "message"), "Arrêt\npropre");
        assert_eq!(column(&s, 4, "level"), "INFO");
        assert_eq!(s.entries()[4].line, lines + 1);
    }

    #[test]
    fn reads_journalctl_short_iso() {
        let config = ParserConfig {
            pattern: r"^(?:(?<timestamp>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})) (?<host>\S+) (?<process>[^:\[]+?)(?:\[(?<pid>\d+)\])?: |-- )(?<message>.*)$".into(),
            multiline: true,
            custom_columns: vec![CustomColumn {
                name: "level".into(),
                source: "message".into(),
                pattern: r"^\[?(?<value>TRACE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|FATAL|CRITICAL|trace|debug|info|notice|warn|warning|error|fatal|critical|trce|dbug|fail|crit)\b".into(),
            }],
            ..Default::default()
        };
        let (_dir, _, s) = sample("journalctl-short-iso.log", &config);
        assert_eq!(s.entries().len(), 7);
        // Marqueur de démarrage : un évènement sans horodatage.
        assert_eq!(
            column(&s, 0, "message"),
            "Boot 0f3c5a9e7b2d4c18a6e1f0b9d8c7a654 --"
        );
        assert_eq!(s.entries()[0].ts, None);
        assert_eq!(column(&s, 2, "process"), "sshd");
        assert_eq!(column(&s, 2, "pid"), "3120");
        assert_eq!(column(&s, 3, "process"), "kernel");
        assert_eq!(column(&s, 3, "pid"), "");
        // Console .NET : niveau en tête, message sur la ligne de suite.
        assert_eq!(column(&s, 4, "level"), "ERROR");
        assert_eq!(s.entries()[4].line_count, 2);
        assert_eq!(column(&s, 5, "level"), "WARN");
        assert_eq!(column(&s, 6, "level"), "");
        assert_eq!(column(&s, 6, "process"), "CRON");
        // `+0200` et `+02:00` (short-iso-precise) : même fuseau.
        assert_eq!(s.entries()[1].ts, Some(1_792_395_660_000));
        assert_eq!(s.entries()[5].ts, Some(1_792_395_664_010));
    }

    #[test]
    fn reads_gelf_and_pino_numeric_levels() {
        let (_dir, _, s) = sample("gelf.log", &kind(FormatKind::Json));
        let levels: Vec<String> = (0..3).map(|i| column(&s, i, "level")).collect();
        assert_eq!(levels, ["INFO", "ERROR", "WARN"]);
        assert_eq!(column(&s, 0, "message"), "Commande 42 lue");
        assert_eq!(column(&s, 0, "service"), "commandes");
        assert_eq!(column(&s, 0, "traceId"), "9a8b7c6d5e4f");
        assert_eq!(column(&s, 0, "host"), "srv-app-01");
        assert!(column(&s, 1, "exception").contains("Stripe.CardException"));
        assert_eq!(s.column_index("version"), None);

        let (_dir, _, s) = sample("pino.log", &kind(FormatKind::Json));
        let levels: Vec<String> = (0..4).map(|i| column(&s, i, "level")).collect();
        assert_eq!(levels, ["INFO", "WARN", "ERROR", "FATAL"]);
        assert_eq!(column(&s, 2, "err:type"), "NotFoundError");
    }

    #[test]
    fn reads_logfmt() {
        let (_dir, _, s) = sample("logfmt.log", &kind(FormatKind::Logfmt));
        assert_eq!(s.entries().len(), 5);
        assert_eq!(column(&s, 0, "message"), "Démarrage de l'exporteur");
        assert_eq!(column(&s, 0, "version"), "2.4.1");
        assert_eq!(column(&s, 2, "level"), "WARN");
        assert_eq!(column(&s, 3, "err"), "connection refused");
        assert_eq!(column(&s, 3, "retry"), "true");
        // Autres clés usuelles : ts, lvl.
        assert_eq!(column(&s, 4, "level"), "INFO");
        assert_eq!(column(&s, 4, "caller"), "main.go:142");
        assert!(s.entries().iter().all(|e| e.ts.is_some()));
    }

    #[test]
    fn reads_httperr_and_windows_firewall() {
        let (_dir, _, s) = sample("httperr.log", &kind(FormatKind::W3c));
        let levels: Vec<String> = (0..3).map(|i| column(&s, i, "level")).collect();
        assert_eq!(levels, ["ERROR", "INFO", "WARN"]);
        assert_eq!(
            column(&s, 0, "message"),
            "GET /api/commandes → 503 [AppOffline]"
        );
        assert_eq!(column(&s, 1, "message"), "[Timer_ConnectionIdle]");

        let (_dir, _, s) = sample("pfirewall.log", &kind(FormatKind::W3c));
        let levels: Vec<String> = (0..3).map(|i| column(&s, i, "level")).collect();
        assert_eq!(levels, ["INFO", "WARN", "INFO"]);
        assert_eq!(
            column(&s, 1, "message"),
            "DROP TCP 203.0.113.7:41822 → 10.0.0.10:3389 (RECEIVE)"
        );
        // `#Time Format: Local` : heure locale, comme une date sans fuseau.
        assert_eq!(
            s.entries()[0].ts,
            crate::time::parse_timestamp("2026-10-19 09:41:02")
        );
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

        // log4net écrit souvent dans l'encodage du système (Windows-1252).
        let mut legacy =
            b"<log4j:event logger=\"L\" timestamp=\"3000\" level=\"WARN\" thread=\"1\">".to_vec();
        legacy.extend(b"<log4j:message>Op\xe9ration refus\xe9e</log4j:message></log4j:event>\r\n");
        std::fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap()
            .write_all(&legacy)
            .unwrap();
        s.poll().unwrap();
        assert_eq!(column(&s, 2, "message"), "Opération refusée");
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
