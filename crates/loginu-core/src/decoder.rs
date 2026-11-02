//! Décodeur par octets : des octets lus (fichier, flux réseau, sortie d'un processus) aux
//! évènements, quel que soit le format. Il ne connaît ni fichier ni chemin : la lecture
//! (fichier suivi, flux en mémoire, avancement, annulation) est faite par [`crate::source`].
//!
//! Deux façons de s'en servir :
//! - [`LineDecoder::push`] et [`LineDecoder::flush`] : les évènements terminés sont rendus
//!   au fur et à mesure (sortie d'un processus) ;
//! - [`LineDecoder::feed`] et [`LineDecoder::entries`] : le décodeur garde tous les
//!   évènements et dit lesquels ont changé, avec la dernière ligne incomplète affichée
//!   provisoirement (fichier suivi en direct, voir `Source`).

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
use crate::time::parse_timestamp;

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

/// Décodeur d'un format : octets → évènements, colonnes découvertes au fil de la lecture.
#[derive(Debug)]
pub struct LineDecoder {
    config: ParserConfig,
    decoder: Decoder,
    custom: CustomColumns,
    columns: Columns,
    entries: Vec<Entry>,
    lines: u32,
    /// Octets d'une ligne pas encore terminée par `\n`.
    pending: Vec<u8>,
    /// La dernière ligne lue est `pending`, affichée provisoirement.
    provisional: bool,
    /// Le début des données a été lu (BOM repéré).
    started: bool,
    /// Données UTF-16 (repérées par leur BOM) : transcodées en UTF-8 à la lecture.
    transcoder: Option<Transcoder>,
    /// Horodatage du dernier évènement rendu par [`LineDecoder::push`], hérité par le
    /// suivant s'il n'en a pas.
    carried_ts: Option<i64>,
}

impl LineDecoder {
    pub fn new(config: &ParserConfig) -> Result<Self> {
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
        Ok(Self {
            config: config.clone(),
            decoder,
            custom,
            columns,
            entries: Vec::new(),
            lines: 0,
            pending: Vec::new(),
            provisional: false,
            started: false,
            transcoder: None,
            carried_ts: None,
        })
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

    /// Évènements gardés (tous avec [`LineDecoder::feed`] ; seulement ceux qui peuvent
    /// encore changer avec [`LineDecoder::push`]).
    pub fn entries(&self) -> &[Entry] {
        &self.entries
    }

    /// Lignes lues depuis le début.
    pub fn line_count(&self) -> u32 {
        self.lines
    }

    /// Ajoute des octets et rend les évènements terminés (ceux qui ne changeront plus). Le
    /// dernier évènement d'un format multi-lignes attend la ligne suivante ou
    /// [`LineDecoder::flush`].
    pub fn push(&mut self, data: &[u8]) -> Vec<Entry> {
        self.feed(data);
        let keep = match &self.decoder {
            Decoder::Lines(pattern) if pattern.is_multiline() => 1,
            _ => 0,
        };
        self.take_entries(self.entries.len().saturating_sub(keep))
    }

    /// Fin des données : la dernière ligne (sans `\n`) est lue et tous les évènements
    /// restants sont rendus.
    pub fn flush(&mut self) -> Vec<Entry> {
        if !self.pending.is_empty()
            && !matches!(self.decoder, Decoder::Log4j(_) | Decoder::JournalExport(_))
        {
            let line = decode_line(&self.pending);
            self.pending.clear();
            self.push_text_lines(vec![line]);
        }
        self.take_entries(self.entries.len())
    }

    fn take_entries(&mut self, count: usize) -> Vec<Entry> {
        if count == 0 {
            return Vec::new();
        }
        let taken: Vec<Entry> = self.entries.drain(..count).collect();
        if let Some(ts) = taken.last().and_then(|e| e.ts) {
            self.carried_ts = Some(ts);
        }
        taken
    }

    /// Décode des octets lus ; retourne le premier évènement modifié. Le début des données
    /// peut porter un BOM (UTF-8 retiré, UTF-16 transcodé).
    pub fn feed(&mut self, data: &[u8]) -> usize {
        let mut data = data;
        if !self.started {
            if data.is_empty() {
                return self.entries.len();
            }
            let (bom, transcoder) = Transcoder::sniff(data);
            data = &data[bom..];
            self.transcoder = transcoder;
            self.started = true;
        }
        match &mut self.transcoder {
            Some(transcoder) => {
                let data = transcoder.decode(data);
                self.feed_utf8(&data)
            }
            None => self.feed_utf8(data),
        }
    }

    fn feed_utf8(&mut self, data: &[u8]) -> usize {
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
                self.push_text_lines(lines)
            }
        }
    }

    /// Avant une nouvelle lecture : retire la ligne affichée provisoirement (elle sera relue
    /// complète). Retourne le premier évènement modifié.
    pub fn retract_provisional(&mut self) -> usize {
        if !self.provisional {
            return self.entries.len();
        }
        self.provisional = false;
        self.pop_last_line()
    }

    /// Dernière ligne sans `\n` : affichée tout de suite, relue quand elle sera complète
    /// (voir [`LineDecoder::retract_provisional`]). Retourne le premier évènement modifié.
    pub fn show_pending(&mut self) -> usize {
        if matches!(self.decoder, Decoder::Lines(_)) && !self.pending.is_empty() {
            let line = decode_line(&self.pending);
            self.provisional = true;
            return self.push_text_lines(vec![line]);
        }
        self.entries.len()
    }

    /// Lignes de texte déjà découpées (formats ligne à ligne). Retourne le premier évènement
    /// modifié.
    pub fn push_text_lines(&mut self, lines: Vec<String>) -> usize {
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
        let mut previous = match first.checked_sub(1) {
            Some(i) => self.entries[i].ts,
            None => self.carried_ts,
        };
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

    fn config(multiline: bool) -> ParserConfig {
        ParserConfig {
            pattern: r"^(?<timestamp>\S+ \S+) (?<level>INFO|WARN|ERROR) (?<message>.*)$".into(),
            multiline,
            ..Default::default()
        }
    }

    #[test]
    fn push_returns_finished_entries_only() {
        let mut decoder = LineDecoder::new(&config(true)).unwrap();
        let message = decoder.column_index("message").unwrap();
        // Coupé en pleine ligne, puis une suite d'évènement.
        assert!(decoder.push(b"2024-01-01 10:00:00 INFO un").is_empty());
        assert!(decoder.push(b"\n  suite\n").is_empty());
        let done = decoder.push(b"2024-01-01 10:00:01 WARN deux\n");
        assert_eq!(done.len(), 1);
        assert_eq!(done[0].field(message), "un");
        assert_eq!(done[0].line_count, 2);
        // La dernière ligne, sans fin de ligne, est lue par `flush`.
        assert!(decoder.push(b"pas de date").is_empty());
        let rest = decoder.flush();
        assert_eq!(rest.len(), 1);
        assert_eq!(rest[0].raw(), "2024-01-01 10:00:01 WARN deux\npas de date");
        assert_eq!(decoder.line_count(), 4);
        assert!(decoder.entries().is_empty());
    }

    #[test]
    fn push_without_multiline_inherits_timestamps() {
        let mut decoder = LineDecoder::new(&config(false)).unwrap();
        let first = decoder.push(b"\xEF\xBB\xBF2024-01-01 10:00:00 INFO a\n");
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].raw(), "2024-01-01 10:00:00 INFO a");
        let second = decoder.push(b"sans date\n");
        assert_eq!(second[0].ts, first[0].ts);
    }

    #[test]
    fn feed_keeps_entries_and_shows_the_pending_line() {
        let mut decoder = LineDecoder::new(&config(true)).unwrap();
        assert_eq!(
            decoder.feed(b"2024-01-01 10:00:00 INFO a\n2024-01-01 10:00:01 WARN b"),
            0
        );
        assert_eq!(decoder.entries().len(), 1);
        assert_eq!(decoder.show_pending(), 1);
        assert_eq!(decoder.entries().len(), 2);
        assert_eq!(decoder.retract_provisional(), 1);
        assert_eq!(decoder.feed(b"is\n"), 1);
        let message = decoder.column_index("message").unwrap();
        assert_eq!(decoder.entries()[1].field(message), "bis");
    }
}
