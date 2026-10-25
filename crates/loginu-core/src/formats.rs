//! Décodeurs des formats structurés : log4j XML, W3C (IIS), lignes JSON (Serilog CLEF…)
//! et syslog RFC 5424.
//!
//! Ils produisent des [`Decoded`] : le texte de l'évènement, les plages de ses
//! colonnes fixes et de ses colonnes découvertes (propriétés, champs W3C).

use std::borrow::Cow;
use std::collections::HashMap;

use memchr::memmem;
use rayon::prelude::*;

use crate::parser::{Span, EMPTY};
use crate::time::{format_local, parse_utc};

pub(crate) struct Decoded {
    pub line: u32,
    pub line_count: u32,
    /// Texte recherchable : le texte lisible de l'évènement (`raw_len` premiers octets),
    /// suivi des valeurs des autres colonnes.
    pub text: String,
    pub raw_len: usize,
    /// Plages des colonnes fixes du format, dans l'ordre de déclaration.
    pub fixed: Vec<Span>,
    /// Colonnes découvertes : (nom, plage).
    pub dynamic: Vec<(String, Span)>,
    pub ts: Option<i64>,
}

impl Decoded {
    fn new(line: u32, line_count: u32, raw: String) -> Self {
        Self {
            line,
            line_count,
            raw_len: raw.len(),
            text: raw,
            fixed: Vec::new(),
            dynamic: Vec::new(),
            ts: None,
        }
    }

    /// Ajoute une valeur après le texte lisible et retourne sa plage.
    fn push(&mut self, value: &str) -> Span {
        if value.is_empty() {
            return EMPTY;
        }
        self.text.push('\n');
        let start = self.text.len() as u32;
        self.text.push_str(value);
        (start, self.text.len() as u32)
    }

    fn push_dynamic(&mut self, name: &str, value: &str) {
        let span = self.push(value);
        if span != EMPTY {
            self.dynamic.push((name.to_owned(), span));
        }
    }
}

// --- XML minimal -------------------------------------------------------------

fn unescape(text: &str) -> Cow<'_, str> {
    if !text.contains('&') {
        return Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(pos) = rest.find('&') {
        out.push_str(&rest[..pos]);
        rest = &rest[pos..];
        let semi = rest.as_bytes().iter().take(12).position(|&b| b == b';');
        let decoded = semi.and_then(|semi| {
            let entity = &rest[1..semi];
            let ch = match entity {
                "lt" => Some('<'),
                "gt" => Some('>'),
                "amp" => Some('&'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                _ => {
                    let code = match entity.strip_prefix("#x").or(entity.strip_prefix("#X")) {
                        Some(hex) => u32::from_str_radix(hex, 16).ok(),
                        None => entity.strip_prefix('#').and_then(|d| d.parse().ok()),
                    };
                    code.and_then(char::from_u32)
                }
            };
            ch.map(|c| (c, semi))
        });
        match decoded {
            Some((c, semi)) => {
                out.push(c);
                rest = &rest[semi + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    Cow::Owned(out)
}

/// Attributs `nom="valeur"` d'une balise.
fn attributes(tag: &str) -> Vec<(&str, Cow<'_, str>)> {
    let bytes = tag.as_bytes();
    let mut attrs = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
            i += 1;
        }
        let name_start = i;
        while i < bytes.len() && bytes[i] != b'=' && !bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let name = &tag[name_start..i];
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() || bytes[i] != b'=' {
            break;
        }
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let Some(&quote) = bytes.get(i).filter(|q| matches!(q, b'"' | b'\'')) else {
            break;
        };
        i += 1;
        let value_start = i;
        while i < bytes.len() && bytes[i] != quote {
            i += 1;
        }
        attrs.push((name, unescape(&tag[value_start..i.min(bytes.len())])));
        i += 1;
    }
    attrs
}

/// Contenu texte d'un élément (sections CDATA comprises), sauts de ligne normalisés.
fn element_text(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}");
    let after = xml.find(&open)? + open.len();
    let rest = &xml[after..];
    if !rest.starts_with(['>', ' ', '/', '\t', '\r', '\n']) {
        return None;
    }
    let gt = rest.find('>')?;
    if rest[..gt].ends_with('/') {
        return Some(String::new());
    }
    let content_start = after + gt + 1;
    let close = format!("</{tag}>");
    let end = xml[content_start..].find(&close)? + content_start;
    let mut content = &xml[content_start..end];

    let mut out = String::with_capacity(content.len());
    while let Some(pos) = content.find("<![CDATA[") {
        out.push_str(&unescape(&content[..pos]));
        let data = &content[pos + 9..];
        let data_end = data.find("]]>").unwrap_or(data.len());
        out.push_str(&data[..data_end]);
        content = &data[(data_end + 3).min(data.len())..];
    }
    out.push_str(&unescape(content));
    Some(out.replace("\r\n", "\n"))
}

/// Attributs de chaque balise `<tag …>` du document.
fn tag_attributes<'a>(xml: &'a str, tag: &str) -> Vec<Vec<(&'a str, Cow<'a, str>)>> {
    let open = format!("<{tag} ");
    xml.match_indices(&open)
        .filter_map(|(pos, _)| {
            let start = pos + open.len();
            let end = xml[start..].find('>')? + start;
            Some(attributes(&xml[start..end]))
        })
        .collect()
}

// --- log4j XML ---------------------------------------------------------------

pub(crate) const LOG4J_COLUMNS: [&str; 5] = ["timestamp", "level", "thread", "logger", "message"];
const EVENT_OPEN: &str = "<log4j:event";
const EVENT_CLOSE: &[u8] = b"</log4j:event>";

#[derive(Debug, Default)]
pub(crate) struct Log4jDecoder {
    buffer: Vec<u8>,
    /// Lignes déjà consommées.
    lines: u32,
}

impl Log4jDecoder {
    pub fn lines(&self) -> u32 {
        self.lines
    }

    /// Ajoute des octets lus et retourne les évènements complets.
    pub fn feed(&mut self, data: &[u8]) -> Vec<Decoded> {
        self.buffer.extend_from_slice(data);
        let finder = memmem::Finder::new(EVENT_CLOSE);

        let mut chunks = Vec::new();
        let mut consumed = 0;
        while let Some(pos) = finder.find(&self.buffer[consumed..]) {
            let end = consumed + pos + EVENT_CLOSE.len();
            let chunk = &self.buffer[consumed..end];
            let open = memmem::find(chunk, EVENT_OPEN.as_bytes()).unwrap_or(0);
            let before = memchr::memchr_iter(b'\n', &chunk[..open]).count() as u32;
            let inside = memchr::memchr_iter(b'\n', &chunk[open..]).count() as u32;
            chunks.push((consumed + open, end, self.lines + before + 1, inside + 1));
            self.lines += before + inside;
            consumed = end;
        }

        let buffer = &self.buffer;
        let decoded: Vec<Decoded> = chunks
            .par_iter()
            .map(|&(start, end, line, count)| {
                parse_event(
                    &crate::encoding::decode_text(&buffer[start..end]),
                    line,
                    count,
                )
            })
            .collect();
        self.buffer.drain(..consumed);
        decoded
    }
}

fn parse_event(xml: &str, line: u32, line_count: u32) -> Decoded {
    let Some(tag_end) = xml.find('>') else {
        let mut d = Decoded::new(line, line_count, xml.trim().to_owned());
        d.fixed = vec![EMPTY, EMPTY, EMPTY, EMPTY, (0, d.raw_len as u32)];
        return d;
    };
    let attrs = attributes(xml.get(EVENT_OPEN.len()..tag_end).unwrap_or(""));
    let attr = |name: &str| {
        attrs
            .iter()
            .find(|(n, _)| *n == name)
            .map_or("", |(_, v)| v.as_ref())
    };
    let body = &xml[tag_end..];

    let message = element_text(body, "log4j:message").unwrap_or_default();
    let throwable = element_text(body, "log4j:throwable").filter(|t| !t.trim().is_empty());

    let mut d = Decoded::new(line, line_count, message);
    let message_span = (0, d.raw_len as u32);
    let exception_span = throwable.map(|t| {
        d.text.push('\n');
        let start = d.text.len() as u32;
        d.text.push_str(t.trim_end());
        (start, d.text.len() as u32)
    });
    d.raw_len = d.text.len();

    d.ts = attr("timestamp").trim().parse::<i64>().ok();
    let timestamp =
        d.ts.map_or_else(|| attr("timestamp").to_owned(), format_local);
    let level = attr("level").to_owned();
    let thread = attr("thread").to_owned();
    let logger = attr("logger").to_owned();
    d.fixed = vec![
        d.push(&timestamp),
        d.push(&level),
        d.push(&thread),
        d.push(&logger),
        message_span,
    ];

    if let Some(span) = exception_span {
        d.dynamic.push(("exception".into(), span));
    }
    if let Some(ndc) = element_text(body, "log4j:NDC") {
        d.push_dynamic("ndc", &ndc);
    }
    if let Some(location) = tag_attributes(body, "log4j:locationInfo").first() {
        for (name, value) in location {
            d.push_dynamic(name, value);
        }
    }
    for data in tag_attributes(body, "log4j:data") {
        let get = |key: &str| {
            data.iter()
                .find(|(n, _)| *n == key)
                .map(|(_, v)| v.as_ref())
        };
        if let (Some(name), Some(value)) = (get("name"), get("value")) {
            d.push_dynamic(name, value);
        }
    }
    d
}

// --- Lignes JSON (Serilog CLEF, objets JSON) -----------------------------------

pub(crate) const JSON_COLUMNS: [&str; 4] = ["timestamp", "level", "logger", "message"];

const JSON_TIME: [&str; 7] = [
    "@t",
    "timestamp",
    "@timestamp",
    "time",
    "ts",
    "date",
    "datetime",
];
const JSON_LEVEL: [&str; 6] = ["@l", "level", "lvl", "severity", "loglevel", "log.level"];
/// `log` : Docker json-file ; `short_message` : GELF (Graylog).
const JSON_MESSAGE: [&str; 7] = [
    "@m",
    "message",
    "msg",
    "renderedmessage",
    "text",
    "log",
    "short_message",
];
const JSON_TEMPLATE: [&str; 2] = ["@mt", "messagetemplate"];
const JSON_LOGGER: [&str; 4] = ["sourcecontext", "logger", "logger_name", "category"];
/// `full_message` : texte complet d'un message GELF (souvent une pile d'appels).
const JSON_EXCEPTION: [&str; 6] = [
    "@x",
    "exception",
    "error",
    "stack",
    "stack_trace",
    "full_message",
];
/// Clés techniques de Serilog, sans intérêt à l'affichage.
const JSON_SKIPPED: [&str; 2] = ["@r", "@i"];
/// Serilog CLEF (3.1 et plus) : identifiants de l'activité en cours, sous leur nom
/// OpenTelemetry, pour relier les logs aux traces.
const JSON_RENAMED: [(&str, &str); 2] = [("@tr", "traceId"), ("@sp", "spanId")];

/// Texte JSON d'une ligne : sans espaces autour, ni le séparateur RS (0x1E) qui précède
/// chaque objet d'un flux JSON Text Sequences (RFC 7464, `journalctl -o json-seq`).
pub(crate) fn json_text(line: &str) -> &str {
    line.trim().trim_start_matches('\u{1e}').trim_start()
}

/// Un évènement par ligne : objet JSON (format compact de Serilog « CLEF », Serilog.Sinks.Http,
/// pino, bunyan, structlog, GELF, Docker json-file, journald…). Les clés usuelles donnent
/// l'horodatage, le niveau, le logger et le message ; les autres deviennent des propriétés
/// (objets aplatis en `a:b`).
pub(crate) fn decode_json_line(line: &str, line_no: u32) -> Option<Decoded> {
    let trimmed = json_text(line);
    if trimmed.is_empty() {
        return None;
    }
    let object = match serde_json::from_str::<serde_json::Value>(trimmed) {
        Ok(serde_json::Value::Object(object)) => object,
        // Ligne qui n'est pas un objet JSON : affichée telle quelle.
        _ => {
            let mut d = Decoded::new(line_no, 1, line.to_owned());
            d.fixed = vec![EMPTY, EMPTY, EMPTY, (0, d.raw_len as u32)];
            return Some(d);
        }
    };

    if object.contains_key("__REALTIME_TIMESTAMP") {
        let fields = object.iter().map(|(k, v)| (k.clone(), journald_value(v)));
        return Some(decode_props(journald_props(fields), line_no));
    }
    let mut props = flatten_object(&object);
    // GELF : champs additionnels préfixés par `_`, version du format sans intérêt.
    if object.contains_key("short_message") {
        props.retain(|(k, _)| k != "version");
        for (key, _) in &mut props {
            if let Some(name) = key.strip_prefix('_') {
                *key = name.to_owned();
            }
        }
    }
    // Docker json-file : la ligne écrite par l'application est dans `log`.
    if object.contains_key("log") && object.contains_key("stream") {
        if let Some(index) = props.iter().position(|(k, _)| k == "log") {
            let content = props.remove(index).1;
            props = with_content(content.trim_end_matches(['\n', '\r']), props);
        }
    }
    Some(decode_props(props, line_no))
}

/// Champs journald sans intérêt à l'affichage (position dans le journal, horloge monotone).
const JOURNALD_SKIPPED: [&str; 5] = [
    "__CURSOR",
    "__MONOTONIC_TIMESTAMP",
    "__SEQNUM",
    "__SEQNUM_ID",
    "_SOURCE_MONOTONIC_TIMESTAMP",
];

/// Entrée journald (`journalctl -o json`) : horodatage en microsecondes, priorité et facility
/// syslog en nombres, programme dans `SYSLOG_IDENTIFIER` (à défaut `_COMM`). Les autres champs
/// gardent leur nom journald (`_SYSTEMD_UNIT`, `_PID`…), celui des filtres de `journalctl`.
fn journald_props(fields: impl IntoIterator<Item = (String, String)>) -> Vec<(String, String)> {
    let mut head = Vec::new();
    let mut props = Vec::new();
    for (key, value) in fields {
        match key.as_str() {
            "__REALTIME_TIMESTAMP" => {
                if let Ok(us) = value.trim().parse::<i64>() {
                    head.push(("timestamp".to_owned(), (us / 1000).to_string()));
                }
            }
            "PRIORITY" => head.push(("level".to_owned(), value)),
            "MESSAGE" => head.push(("message".to_owned(), value)),
            "SYSLOG_IDENTIFIER" => head.push(("logger".to_owned(), value)),
            "SYSLOG_FACILITY" => {
                let name = value
                    .parse::<usize>()
                    .ok()
                    .and_then(|f| SYSLOG_FACILITIES.get(f));
                props.push((
                    "facility".to_owned(),
                    name.map_or(value, |n| (*n).to_owned()),
                ));
            }
            key if JOURNALD_SKIPPED.contains(&key) => {}
            _ if value.is_empty() => {}
            _ => props.push((key, value)),
        }
    }
    if !head.iter().any(|(k, _)| k == "logger") {
        if let Some((_, comm)) = props.iter().find(|(k, _)| k == "_COMM") {
            head.push(("logger".to_owned(), comm.clone()));
        }
    }
    head.extend(props);
    head
}

/// Format d'export du journal (`journalctl -o export`, `systemd-journal-remote`) : une
/// entrée par bloc de champs terminé par une ligne vide. Un champ texte s'écrit
/// `NOM=valeur` ; un champ binaire (texte sur plusieurs lignes, couleurs ANSI…) `NOM`, puis
/// sa taille sur 8 octets (petit-boutiste), ses octets et une fin de ligne. Lu en octets, sans
/// découpage en lignes ni transcodage préalables.
#[derive(Debug, Default)]
pub(crate) struct JournalExportDecoder {
    buffer: Vec<u8>,
    lines: u32,
}

/// Taille au-delà de laquelle un champ binaire est jugé corrompu.
const MAX_EXPORT_FIELD: u64 = 64 << 20;

impl JournalExportDecoder {
    pub fn lines(&self) -> u32 {
        self.lines
    }

    /// Ajoute des octets lus et retourne les entrées complètes.
    pub fn feed(&mut self, data: &[u8]) -> Vec<Decoded> {
        self.buffer.extend_from_slice(data);
        let mut entries = Vec::new();
        let mut consumed = 0;
        while let Some((fields, end)) = export_entry(&self.buffer[consumed..]) {
            let chunk = &self.buffer[consumed..consumed + end];
            let newlines = memchr::memchr_iter(b'\n', chunk).count() as u32;
            if !fields.is_empty() {
                // Lignes de l'entrée, sans la ligne vide qui la termine.
                entries.push((fields, self.lines + 1, newlines.saturating_sub(1).max(1)));
            }
            self.lines += newlines;
            consumed += end;
        }
        self.buffer.drain(..consumed);
        entries
            .into_par_iter()
            .map(|(fields, line, count)| {
                let mut d = decode_props(journald_props(fields), line);
                d.line_count = count;
                d
            })
            .collect()
    }
}

/// Champs d'une entrée complète au début de `data`, et sa taille ligne vide comprise ;
/// `None` si l'entrée n'est pas encore entièrement écrite. Une ligne vide seule donne une
/// entrée sans champ.
fn export_entry(data: &[u8]) -> Option<(Vec<(String, String)>, usize)> {
    let mut fields = Vec::new();
    let mut i = 0;
    loop {
        if *data.get(i)? == b'\n' {
            return Some((fields, i + 1));
        }
        let end = i + memchr::memchr(b'\n', &data[i..])?;
        let line = &data[i..end];
        if let Some(eq) = memchr::memchr(b'=', line) {
            let name = String::from_utf8_lossy(&line[..eq]).into_owned();
            fields.push((
                name,
                crate::encoding::decode_text(&line[eq + 1..]).into_owned(),
            ));
            i = end + 1;
            continue;
        }
        let name = String::from_utf8_lossy(line).into_owned();
        let size_at = end + 1;
        let size = u64::from_le_bytes(data.get(size_at..size_at + 8)?.try_into().ok()?);
        let start = size_at + 8;
        let value = (size <= MAX_EXPORT_FIELD)
            .then(|| start + size as usize)
            .filter(|&stop| data.len() <= stop || data[stop] == b'\n');
        match value {
            Some(stop) => {
                let bytes = data.get(start..stop)?;
                data.get(stop)?;
                fields.push((name, strip_ansi(&crate::encoding::decode_text(bytes))));
                i = stop + 1;
            }
            // Taille incohérente : nom sans valeur, la suite est relue comme des lignes.
            None => {
                fields.push((name, String::new()));
                i = end + 1;
            }
        }
    }
}

/// Début d'un fichier au format d'export du journal : `__CURSOR=` en tête, ou un horodatage
/// `__REALTIME_TIMESTAMP=` parmi les premières lignes.
pub(crate) fn is_journal_export(text: &str, lines: &[&str]) -> bool {
    text.starts_with("__CURSOR=")
        || lines
            .iter()
            .take(40)
            .any(|l| l.starts_with("__REALTIME_TIMESTAMP="))
}

/// Valeur d'un champ journald : texte, ou tableau d'octets pour un texte qui n'est pas de
/// l'UTF-8 affichable (couleurs ANSI, autre encodage). `null` : champ de plus de 4 Ko omis par
/// `journalctl` (sauf avec `--all`).
fn journald_value(value: &serde_json::Value) -> String {
    use serde_json::Value;
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Array(items) if !items.is_empty() && items.iter().all(Value::is_u64) => {
            let bytes: Vec<u8> = items
                .iter()
                .filter_map(|b| b.as_u64().and_then(|b| u8::try_from(b).ok()))
                .collect();
            strip_ansi(&crate::encoding::decode_text(&bytes))
        }
        // Champ présent plusieurs fois : ses valeurs, une par ligne.
        Value::Array(items) => items
            .iter()
            .map(journald_value)
            .collect::<Vec<_>>()
            .join("\n"),
        other => other.to_string(),
    }
}

/// Texte sans ses séquences d'échappement ANSI (`ESC [ … lettre` : couleurs, styles).
fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c != '\u{1b}' {
            out.push(c);
        } else if chars.clone().next() == Some('[') {
            chars.next();
            for c in chars.by_ref() {
                if ('@'..='~').contains(&c) {
                    break;
                }
            }
        }
    }
    out
}

/// Propriétés d'un objet JSON ; `Properties` (Serilog.Sinks.Http) sans préfixe.
fn flatten_object(object: &serde_json::Map<String, serde_json::Value>) -> Vec<(String, String)> {
    let mut props: Vec<(String, String)> = Vec::new();
    for (key, value) in object {
        if key.eq_ignore_ascii_case("properties") && value.is_object() {
            flatten("", value, &mut props);
        } else {
            flatten(key, value, &mut props);
        }
    }
    props
}

/// Ligne écrite par une application dans un conteneur (Docker, Kubernetes) : souvent elle-même
/// en JSON ou en logfmt, sinon du texte dont le premier mot peut être un niveau
/// (`INFO …`, `[WARN] …`, `fail: …`). L'enveloppe (`outer` : flux, horodatage…) est ajoutée ;
/// son horodatage ne sert que si la ligne n'a pas le sien.
fn with_content(content: &str, mut outer: Vec<(String, String)>) -> Vec<(String, String)> {
    let mut inner = match serde_json::from_str::<serde_json::Value>(content.trim()) {
        Ok(serde_json::Value::Object(object)) => flatten_object(&object),
        _ => parse_logfmt(content).unwrap_or_else(|| {
            let mut props = vec![("message".to_owned(), content.to_owned())];
            if let Some(level) = leading_level(content) {
                props.push(("level".to_owned(), level.to_owned()));
            }
            props
        }),
    };
    let is_time = |k: &str| JSON_TIME.iter().any(|t| k.eq_ignore_ascii_case(t));
    if inner.iter().any(|(k, _)| is_time(k)) {
        outer.retain(|(k, _)| !is_time(k));
    }
    inner.extend(outer);
    inner
}

/// Premier mot d'un texte s'il s'agit d'un niveau connu (au moins trois lettres).
fn leading_level(text: &str) -> Option<&str> {
    let word = text.split_whitespace().next()?;
    let word = word.trim_matches(['[', ']', ':', '(', ')']);
    (word.len() >= 3 && crate::level::normalize(word).is_some()).then_some(word)
}

/// Niveau numérique : 0 à 7 (gravités syslog, GELF), 10 à 60 (pino, bunyan).
fn numeric_level(level: &str) -> Option<&'static str> {
    let value: u8 = level.trim().parse().ok()?;
    Some(match value {
        0 => "EMERG",
        1 => "ALERT",
        2 => "CRIT",
        3 => "ERR",
        4 => "WARNING",
        5 => "NOTICE",
        6 => "INFO",
        7 => "DEBUG",
        10 => "TRACE",
        20 => "DEBUG",
        30 => "INFO",
        40 => "WARN",
        50 => "ERROR",
        60 => "FATAL",
        _ => return None,
    })
}

/// Évènement à partir de ses propriétés (JSON aplati, logfmt, contenu d'un conteneur).
fn decode_props(mut props: Vec<(String, String)>, line_no: u32) -> Decoded {
    // Serilog CLEF (`@t`), y compris dans un conteneur : niveau absent = Information.
    let clef = props.iter().any(|(k, _)| k == "@t");
    let time = take(&mut props, &JSON_TIME);
    let level = take(&mut props, &JSON_LEVEL)
        .map(|l| numeric_level(&l).map_or(l, str::to_owned))
        .unwrap_or_else(|| {
            if clef {
                "Information".to_owned()
            } else {
                String::new()
            }
        });
    let template = take(&mut props, &JSON_TEMPLATE);
    let logger = take(&mut props, &JSON_LOGGER).unwrap_or_default();
    let exception = take(&mut props, &JSON_EXCEPTION).filter(|x| !x.trim().is_empty());
    props.retain(|(k, _)| !JSON_SKIPPED.contains(&k.as_str()));
    for (key, _) in &mut props {
        if let Some((_, name)) = JSON_RENAMED.iter().find(|(from, _)| key == from) {
            *key = (*name).to_owned();
        }
    }
    let message = take(&mut props, &JSON_MESSAGE)
        .or_else(|| template.as_deref().map(|t| render_template(t, &props)))
        .unwrap_or_default();

    let mut d = Decoded::new(line_no, 1, message.replace("\r\n", "\n"));
    let message_span = (0, d.raw_len as u32);
    let exception_span = exception.map(|x| {
        d.text.push('\n');
        let start = d.text.len() as u32;
        d.text.push_str(x.replace("\r\n", "\n").trim_end());
        (start, d.text.len() as u32)
    });
    d.raw_len = d.text.len();

    d.ts = time.as_deref().and_then(json_time);
    let timestamp = d.ts.map_or_else(|| time.unwrap_or_default(), format_local);
    d.fixed = vec![
        d.push(&timestamp),
        d.push(&level),
        d.push(&logger),
        message_span,
    ];
    if let Some(span) = exception_span {
        d.dynamic.push(("exception".into(), span));
    }
    if let Some(template) = template {
        d.push_dynamic("messageTemplate", &template);
    }
    for (name, value) in props {
        d.push_dynamic(&name, &value);
    }
    d
}

// --- Docker json-file : lignes coupées ----------------------------------------------

/// Docker json-file coupe les lignes de plus de 16 Ko en plusieurs entrées : seule la
/// dernière a un `log` terminé par `\n`. Les morceaux d'un même flux (stdout, stderr, qui
/// peuvent s'entrelacer) sont recollés en un seul évènement, horodaté par le premier.
#[derive(Debug, Default)]
pub(crate) struct DockerJoiner {
    /// Par flux : première ligne, nombre de lignes, objet du premier morceau, texte reçu.
    pending: HashMap<String, (u32, u32, serde_json::Map<String, serde_json::Value>, String)>,
}

/// Ligne à décoder : texte JSON, numéro de sa première ligne, nombre de lignes du fichier.
pub(crate) type JoinedLine<'a> = (Cow<'a, str>, u32, u32);

impl DockerJoiner {
    /// `None` pour un morceau en attente de la suite.
    pub fn push<'a>(&mut self, line: &'a str, line_no: u32) -> Option<JoinedLine<'a>> {
        let whole = Some((Cow::Borrowed(line), line_no, 1));
        // Cas courant, sans analyse JSON : pas du Docker, ou ligne complète sans morceau
        // en attente.
        let complete = match docker_log_complete(line) {
            None => return whole,
            Some(true) if self.pending.is_empty() => return whole,
            Some(complete) => complete,
        };
        let Ok(serde_json::Value::Object(object)) = serde_json::from_str(line.trim()) else {
            return whole;
        };
        let text = |key: &str| object.get(key).and_then(|v| v.as_str()).unwrap_or("");
        let stream = text("stream").to_owned();
        let log = text("log").to_owned();
        let Some((first, count, mut base, mut joined)) = self.pending.remove(&stream) else {
            if !complete {
                self.pending.insert(stream, (line_no, 1, object, log));
                return None;
            }
            return whole;
        };
        joined.push_str(&log);
        if !complete {
            self.pending
                .insert(stream, (first, count + 1, base, joined));
            return None;
        }
        base.insert("log".into(), serde_json::Value::String(joined));
        let json = serde_json::to_string(&base).ok()?;
        Some((Cow::Owned(json), first, count + 1))
    }
}

/// Entrée Docker json-file (`"log":"…"` et `"stream":"…"`) : son `log` se termine-t-il par
/// une fin de ligne ? `None` si ce n'est pas une entrée Docker. Lu dans le texte JSON, sans
/// l'analyser : `\n` y est échappé (`\\n`).
fn docker_log_complete(line: &str) -> Option<bool> {
    const KEY: &str = r#""log":""#;
    if !line.contains(r#""stream":""#) {
        return None;
    }
    let start = line.find(KEY)? + KEY.len();
    let b = line.as_bytes();
    let mut i = start;
    while i < b.len() {
        match b[i] {
            b'\\' => i += 2,
            b'"' => {
                let value = &b[start..i];
                // `\n` final : une barre oblique non échappée suivie de `n`.
                let slashes = value
                    .iter()
                    .rev()
                    .skip(1)
                    .take_while(|&&c| c == b'\\')
                    .count();
                return Some(value.ends_with(b"n") && slashes % 2 == 1);
            }
            _ => i += 1,
        }
    }
    None
}

// --- JSON indenté sur plusieurs lignes ------------------------------------------------

/// Taille au-delà de laquelle un objet JSON indenté sans fin est abandonné (lu tel quel).
const MAX_PRETTY_BYTES: usize = 1 << 20;

/// Assemble les lignes JSON en évènements : objets indentés sur plusieurs lignes
/// (`journalctl -o json-pretty`, `JSON.stringify(x, null, 2)`, jq, Newtonsoft `Indented`…),
/// puis lignes Docker coupées (`DockerJoiner`). Un objet indenté commence par une ligne `{`
/// seule et se termine quand ses accolades et crochets sont refermés.
#[derive(Debug, Default)]
pub(crate) struct JsonJoiner {
    /// Objet indenté en cours : première ligne, nombre de lignes, texte, profondeur.
    pretty: Option<(u32, u32, String, usize)>,
    docker: DockerJoiner,
}

impl JsonJoiner {
    /// Ajoute à `out` les évènements complets ; une ligne d'un objet inachevé attend la suite.
    pub fn push<'a>(&mut self, line: &'a str, line_no: u32, out: &mut Vec<JoinedLine<'a>>) {
        if let Some((first, count, mut text, depth)) = self.pretty.take() {
            if line.starts_with(['{', '\u{1e}']) {
                // Objet précédent jamais refermé (ses lignes sont en retrait) : lu tel quel,
                // et la ligne est lue normalement.
                out.push((Cow::Owned(text), first, count));
            } else {
                text.push('\n');
                text.push_str(line);
                match json_depth(depth, line) {
                    0 => out.push((Cow::Owned(text), first, count + 1)),
                    _ if text.len() > MAX_PRETTY_BYTES => {
                        out.push((Cow::Owned(text), first, count + 1));
                    }
                    depth => self.pretty = Some((first, count + 1, text, depth)),
                }
                return;
            }
        }
        if json_text(line) == "{" {
            self.pretty = Some((line_no, 1, line.to_owned(), 1));
            return;
        }
        out.extend(self.docker.push(line, line_no));
    }
}

/// Profondeur d'imbrication (accolades, crochets) après une ligne, hors chaînes. Une chaîne
/// JSON ne s'étend jamais sur plusieurs lignes : chaque ligne est lue hors chaîne au départ.
fn json_depth(mut depth: usize, line: &str) -> usize {
    let mut in_string = false;
    let mut escaped = false;
    for c in line.bytes() {
        match c {
            _ if escaped => escaped = false,
            b'\\' if in_string => escaped = true,
            b'"' => in_string = !in_string,
            b'{' | b'[' if !in_string => depth += 1,
            b'}' | b']' if !in_string => depth = depth.saturating_sub(1),
            _ => {}
        }
    }
    depth
}

/// Part des lignes d'un échantillon qui forment des objets JSON (une ligne ou indentés) ;
/// les lignes vides et l'objet inachevé de la fin ne comptent pas.
pub(crate) fn json_ratio(lines: &[&str]) -> f64 {
    let mut joiner = JsonJoiner::default();
    let mut joined = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        joiner.push(line, i as u32 + 1, &mut joined);
    }
    let (mut objects, mut total) = (0, 0);
    for (text, _, count) in &joined {
        let text = json_text(text);
        if text.is_empty() {
            continue;
        }
        total += count;
        if text.starts_with('{')
            && serde_json::from_str::<serde_json::Value>(text).is_ok_and(|v| v.is_object())
        {
            objects += count;
        }
    }
    if total == 0 {
        0.0
    } else {
        f64::from(objects) / f64::from(total)
    }
}

// --- logfmt (Go, Grafana, Heroku) ------------------------------------------------

/// Paires `clé=valeur` d'une ligne logfmt (valeurs entre guillemets avec `\"` et `\\`, clé
/// seule = `true`). `None` si la ligne n'en est pas une : elle doit commencer par une paire
/// et en compter au moins deux.
fn parse_logfmt(line: &str) -> Option<Vec<(String, String)>> {
    let b = line.as_bytes();
    let mut pairs = Vec::new();
    let mut with_value = 0;
    let mut i = 0;
    loop {
        while b.get(i) == Some(&b' ') || b.get(i) == Some(&b'\t') {
            i += 1;
        }
        if i >= b.len() {
            break;
        }
        let start = i;
        while i < b.len() && !matches!(b[i], b'=' | b' ' | b'\t' | b'"') {
            i += 1;
        }
        if i == start {
            return None;
        }
        let key = &line[start..i];
        if b.get(i) != Some(&b'=') {
            // Une première « clé » sans valeur : c'est du texte, pas du logfmt.
            if pairs.is_empty() {
                return None;
            }
            pairs.push((key.to_owned(), "true".to_owned()));
            continue;
        }
        i += 1;
        let mut value = String::new();
        if b.get(i) == Some(&b'"') {
            i += 1;
            loop {
                match b.get(i)? {
                    b'\\' if matches!(b.get(i + 1), Some(b'"' | b'\\')) => {
                        value.push(b[i + 1] as char);
                        i += 2;
                    }
                    b'"' => {
                        i += 1;
                        break;
                    }
                    _ => {
                        let ch = line[i..].chars().next()?;
                        value.push(ch);
                        i += ch.len_utf8();
                    }
                }
            }
        } else {
            let start = i;
            while i < b.len() && !matches!(b[i], b' ' | b'\t') {
                i += 1;
            }
            value.push_str(&line[start..i]);
        }
        with_value += 1;
        pairs.push((key.to_owned(), value));
    }
    (with_value >= 2).then_some(pairs)
}

/// Ligne logfmt ? (détection du format)
pub(crate) fn is_logfmt_line(line: &str) -> bool {
    parse_logfmt(line).is_some()
}

/// Une ligne logfmt : mêmes colonnes et mêmes clés usuelles que le JSON (`time`, `level`,
/// `msg`…). Sans message, la ligne entière en tient lieu ; une ligne qui n'est pas du
/// logfmt est affichée telle quelle.
pub(crate) fn decode_logfmt_line(line: &str, line_no: u32) -> Option<Decoded> {
    if line.trim().is_empty() {
        return None;
    }
    let mut props = parse_logfmt(line).unwrap_or_default();
    if !props
        .iter()
        .any(|(k, _)| JSON_MESSAGE.iter().any(|m| k.eq_ignore_ascii_case(m)))
    {
        props.push(("message".to_owned(), line.to_owned()));
    }
    Some(decode_props(props, line_no))
}

// --- Kubernetes CRI (containerd, CRI-O) -----------------------------------------

/// `HORODATAGE FLUX ÉTIQUETTE CONTENU` : `2026-10-19T09:41:02.123456789Z stdout F message`.
/// L'étiquette `P` marque une ligne partielle (plus de 16 Ko) : elle est recollée aux
/// suivantes jusqu'à la ligne `F`.
#[derive(Debug, Default)]
pub(crate) struct CriDecoder {
    /// Ligne partielle en attente : (première ligne, nombre de lignes, contenu).
    partial: Option<(u32, u32, String)>,
}

/// En-tête d'une ligne CRI : (horodatage, flux, partielle ?, contenu).
fn parse_cri(line: &str) -> Option<(&str, &str, bool, &str)> {
    let mut parts = line.splitn(4, ' ');
    let time = parts.next()?;
    let stream = parts.next()?;
    let tag = parts.next()?;
    let content = parts.next().unwrap_or("");
    let b = time.as_bytes();
    let iso =
        b.len() > 10 && b[..4].iter().all(u8::is_ascii_digit) && b[4] == b'-' && b[10] == b'T';
    let known = matches!(stream, "stdout" | "stderr");
    let tag_ok = tag.starts_with('F') || tag.starts_with('P');
    (iso && known && tag_ok).then_some((time, stream, tag.starts_with('P'), content))
}

/// Ligne CRI ? (détection du format)
pub(crate) fn is_cri_line(line: &str) -> bool {
    parse_cri(line).is_some()
}

impl CriDecoder {
    /// `None` pour une ligne vide ou partielle (rendue avec la ligne qui la termine).
    pub fn decode_line(&mut self, line: &str, line_no: u32) -> Option<Decoded> {
        if line.trim().is_empty() {
            return None;
        }
        let Some((time, stream, partial, content)) = parse_cri(line) else {
            return Some(decode_props(
                vec![("message".to_owned(), line.to_owned())],
                line_no,
            ));
        };
        if partial {
            match &mut self.partial {
                Some((_, count, text)) => {
                    *count += 1;
                    text.push_str(content);
                }
                None => self.partial = Some((line_no, 1, content.to_owned())),
            }
            return None;
        }
        let (first, count, content) = match self.partial.take() {
            Some((first, count, mut text)) => {
                text.push_str(content);
                (first, count + 1, text)
            }
            None => (line_no, 1, content.to_owned()),
        };
        let outer = vec![
            ("time".to_owned(), time.to_owned()),
            ("stream".to_owned(), stream.to_owned()),
        ];
        let mut d = decode_props(with_content(&content, outer), first);
        d.line_count = count;
        Some(d)
    }
}

/// Retire et renvoie la première propriété portant l'un des noms (sans tenir compte de la casse).
fn take(props: &mut Vec<(String, String)>, keys: &[&str]) -> Option<String> {
    let index = props
        .iter()
        .position(|(k, _)| keys.iter().any(|w| k.eq_ignore_ascii_case(w)))?;
    Some(props.remove(index).1)
}

/// Valeurs texte des propriétés : objets aplatis (`request:path`), tableaux en JSON.
fn flatten(prefix: &str, value: &serde_json::Value, out: &mut Vec<(String, String)>) {
    use serde_json::Value;
    match value {
        Value::Null => {}
        Value::String(s) => out.push((prefix.to_owned(), s.clone())),
        Value::Object(object) => {
            for (key, value) in object {
                let name = if prefix.is_empty() {
                    key.clone()
                } else {
                    format!("{prefix}:{key}")
                };
                flatten(&name, value, out);
            }
        }
        other => out.push((prefix.to_owned(), other.to_string())),
    }
}

/// Horodatage JSON : date ISO, ou nombre (secondes ou millisecondes depuis 1970).
fn json_time(text: &str) -> Option<i64> {
    match text.trim().parse::<f64>() {
        Ok(n) if n > 1e11 => Some(n as i64),
        Ok(n) if n > 0.0 => Some((n * 1000.0) as i64),
        _ => crate::time::parse_timestamp(text),
    }
}

/// Rendu d'un modèle de message Serilog : `{Nom}` remplacé par la propriété `Nom`.
fn render_template(template: &str, props: &[(String, String)]) -> String {
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        let after = &rest[open + 1..];
        if let Some(stripped) = after.strip_prefix('{') {
            out.push('{');
            rest = stripped;
            continue;
        }
        let Some(close) = after.find('}') else {
            out.push_str(&rest[open..]);
            return out;
        };
        // `{@Objet}`, `{$Valeur}`, `{Nom:format}`, `{Nom,10}` : seul le nom compte.
        let name = after[..close].trim_start_matches(['@', '$']);
        let name = name.split([':', ',']).next().unwrap_or(name);
        match props.iter().find(|(k, _)| k == name) {
            Some((_, value)) => out.push_str(value),
            None => out.push_str(&rest[open..open + close + 2]),
        }
        rest = &after[close + 1..];
    }
    out.push_str(rest);
    out.replace("}}", "}")
}

// --- W3C (IIS) ---------------------------------------------------------------

pub(crate) const W3C_COLUMNS: [&str; 3] = ["timestamp", "level", "message"];

#[derive(Debug, Default)]
pub(crate) struct W3cDecoder {
    fields: Vec<String>,
    /// `#Time Format: Local` (pare-feu Windows) : heures locales ; sinon UTC (IIS, HTTPERR).
    local_time: bool,
}

impl W3cDecoder {
    /// `None` pour les lignes d'en-tête et les lignes vides.
    pub fn decode_line(&mut self, line: &str, line_no: u32) -> Option<Decoded> {
        if let Some(directive) = line.strip_prefix('#') {
            if let Some(fields) = directive.strip_prefix("Fields:") {
                self.fields = fields.split_whitespace().map(str::to_owned).collect();
            } else if let Some(format) = directive.strip_prefix("Time Format:") {
                self.local_time = format.trim().eq_ignore_ascii_case("local");
            }
            return None;
        }
        if line.trim().is_empty() {
            return None;
        }

        let mut d = Decoded::new(line_no, 1, line.to_owned());
        if self.fields.is_empty() {
            d.fixed = vec![EMPTY, EMPTY, (0, line.len() as u32)];
            return Some(d);
        }

        let mut tokens = Vec::with_capacity(self.fields.len());
        let mut pos = 0;
        for token in line.split(' ') {
            tokens.push((pos as u32, (pos + token.len()) as u32));
            pos += token.len() + 1;
        }
        let token = |i: Option<usize>| i.and_then(|i| tokens.get(i)).copied();
        let text = |span: Span| &line[span.0 as usize..span.1 as usize];
        let field = |name: &str| self.fields.iter().position(|f| f == name);

        let date = token(field("date"));
        let time = token(field("time"));
        let mut timestamp = EMPTY;
        if let (Some(date), Some(time)) = (date, time) {
            d.ts = if self.local_time {
                crate::time::parse_timestamp(&format!("{} {}", text(date), text(time)))
            } else {
                parse_utc(text(date), text(time))
            };
            timestamp = if date.1 + 1 == time.0 {
                (date.0, time.1)
            } else {
                d.push(&format!("{} {}", text(date), text(time)))
            };
        }

        let value = |name: &str| {
            token(field(name))
                .map(text)
                .filter(|v| !v.is_empty() && *v != "-")
        };
        // Niveau : code HTTP (IIS, HTTPERR), action (pare-feu : DROP), ou raison d'un rejet
        // de HTTP.sys sans code (HTTPERR ; une connexion inactive fermée est normale).
        let level = match (value("sc-status"), value("action"), value("s-reason")) {
            (Some(s), _, _) if s.starts_with('5') => "ERROR",
            (Some(s), _, _) if s.starts_with('4') => "WARN",
            (Some(_), _, _) => "INFO",
            (None, Some(action), _) if action.eq_ignore_ascii_case("DROP") => "WARN",
            (None, Some(_), _) => "INFO",
            (None, None, Some(reason)) if reason.starts_with("Timer_ConnectionIdle") => "INFO",
            (None, None, Some(_)) => "WARN",
            (None, None, None) => "",
        };
        let level_span = d.push(level);

        // Résumé lisible (requête, ou connexion filtrée par le pare-feu), pour les vues
        // fusionnées avec des logs applicatifs.
        let mut summary = String::new();
        if let Some(action) = value("action") {
            let endpoint = |ip: &str, port: &str| match (value(ip), value(port)) {
                (Some(ip), Some(port)) => format!("{ip}:{port}"),
                (Some(ip), None) => ip.to_owned(),
                _ => "?".to_owned(),
            };
            summary.push_str(&format!(
                "{action} {} {} → {}",
                value("protocol").unwrap_or(""),
                endpoint("src-ip", "src-port"),
                endpoint("dst-ip", "dst-port"),
            ));
            if let Some(path) = value("path") {
                summary.push_str(&format!(" ({path})"));
            }
        }
        if let Some(method) = value("cs-method") {
            summary.push_str(method);
            summary.push(' ');
        }
        if let Some(uri) = value("cs-uri-stem").or_else(|| value("cs-uri")) {
            summary.push_str(uri);
            if let Some(query) = value("cs-uri-query") {
                summary.push('?');
                summary.push_str(query);
            }
        }
        if let Some(status) = value("sc-status") {
            summary.push_str(" → ");
            summary.push_str(status);
        }
        if let Some(ms) = value("time-taken") {
            summary.push_str(&format!(" ({ms} ms)"));
        }
        if let Some(reason) = value("s-reason") {
            summary.push_str(&format!(" [{reason}]"));
        }
        let message = if summary.trim().is_empty() {
            (0, line.len() as u32)
        } else {
            d.push(summary.trim())
        };
        d.fixed = vec![timestamp, level_span, message];

        for (name, &span) in self.fields.iter().zip(&tokens) {
            if name != "date" && name != "time" {
                d.dynamic.push((name.clone(), span));
            }
        }
        Some(d)
    }
}

// --- Syslog RFC 5424 ------------------------------------------------------------

/// RFC 5424 : `<PRI>VERSION HORODATAGE HÔTE APPLICATION PROCESSUS MSGID [DONNÉES] MESSAGE`,
/// et RFC 3164 précédé de sa priorité : `<PRI>Mmm jj hh:mm:ss HÔTE APPLICATION[PROCESSUS]:
/// MESSAGE`. Le niveau et la facility viennent de la priorité ; les paramètres des
/// données structurées deviennent des colonnes `id:param`.
pub(crate) const SYSLOG_COLUMNS: [&str; 8] = [
    "timestamp",
    "level",
    "facility",
    "host",
    "app",
    "procid",
    "msgid",
    "message",
];

/// Gravités syslog (0 à 7), harmonisées ensuite comme les autres niveaux.
const SYSLOG_SEVERITIES: [&str; 8] = [
    "EMERG", "ALERT", "CRIT", "ERR", "WARNING", "NOTICE", "INFO", "DEBUG",
];
const SYSLOG_FACILITIES: [&str; 24] = [
    "kern", "user", "mail", "daemon", "auth", "syslog", "lpr", "news", "uucp", "cron", "authpriv",
    "ftp", "ntp", "audit", "alert", "clock", "local0", "local1", "local2", "local3", "local4",
    "local5", "local6", "local7",
];

/// En-tête d'une ligne RFC 5424 : plages dans la ligne.
struct SyslogHeader {
    pri: Option<u8>,
    /// Horodatage, hôte, application, processus, MSGID (vides pour la valeur nulle `-`).
    fields: [Span; 5],
    /// Paramètres des données structurées : (`id:param`, valeur sans échappements).
    data: Vec<(String, String)>,
    message: Span,
}

/// Découpe une ligne syslog ; `None` si ce n'en est pas une.
/// - RFC 5424 : la priorité est facultative, certains modèles de fichiers (rsyslog,
///   syslog-ng) l'omettent ;
/// - RFC 3164 (BSD), reconnu seulement avec sa priorité : c'est ce qu'envoient par le
///   réseau les équipements et de nombreux démons.
fn parse_syslog(line: &str) -> Option<SyslogHeader> {
    let b = line.as_bytes();
    let mut i = 0;
    let mut pri = None;
    if b.first() == Some(&b'<') {
        let close = b.iter().take(5).position(|&c| c == b'>')?;
        let value: u8 = line[1..close].parse().ok()?;
        if value > 191 {
            return None;
        }
        pri = Some(value);
        i = close + 1;
    }
    parse_5424(line, i, pri).or_else(|| pri.map(|pri| parse_bsd(line, i, pri)))
}

/// Suite d'une ligne RFC 5424, à partir de la version.
fn parse_5424(line: &str, mut i: usize, pri: Option<u8>) -> Option<SyslogHeader> {
    let b = line.as_bytes();
    // VERSION : un ou deux chiffres, puis une espace.
    let digits = b[i..].iter().take_while(|c| c.is_ascii_digit()).count();
    if !(1..=2).contains(&digits) || b.get(i + digits) != Some(&b' ') {
        return None;
    }
    i += digits + 1;

    let mut fields = [EMPTY; 5];
    for field in &mut fields {
        let end = b[i..]
            .iter()
            .position(|&c| c == b' ')
            .map_or(b.len(), |p| i + p);
        if end == i {
            return None;
        }
        if &line[i..end] != "-" {
            *field = (i as u32, end as u32);
        }
        i = (end + 1).min(b.len());
    }
    // L'horodatage doit en être un (ou la valeur nulle).
    if fields[0] != EMPTY && !b[fields[0].0 as usize].is_ascii_digit() {
        return None;
    }

    let mut data = Vec::new();
    match b.get(i) {
        Some(b'-') => i += 1,
        Some(b'[') => {
            while b.get(i) == Some(&b'[') {
                i = parse_sd_element(line, i, &mut data)?;
            }
        }
        // Rien après le MSGID : ni données, ni message.
        None => {}
        _ => return None,
    }
    if b.get(i).is_some_and(|&c| c != b' ') {
        return None;
    }
    let mut start = (i + 1).min(b.len());
    // Message UTF-8 précédé de son BOM (prévu par la RFC).
    if line[start..].starts_with('\u{feff}') {
        start += '\u{feff}'.len_utf8();
    }
    Some(SyslogHeader {
        pri,
        fields,
        data,
        message: (start as u32, b.len() as u32),
    })
}

/// Suite d'une ligne RFC 3164 après sa priorité : `Mmm jj hh:mm:ss hôte tag[pid]: message`.
/// Une partie absente ou inattendue reste dans le message : la priorité suffit à donner
/// le niveau et la facility.
fn parse_bsd(line: &str, mut i: usize, pri: u8) -> SyslogHeader {
    let b = line.as_bytes();
    let mut fields = [EMPTY; 5];
    // Horodatage : « Oct 19 09:41:02 » (jour complété par une espace), ou ISO (rsyslog).
    let rest = &b[i..];
    let bsd_time = rest.len() > 15
        && rest[0].is_ascii_alphabetic()
        && rest[3] == b' '
        && rest[6] == b' '
        && rest[9] == b':'
        && rest[12] == b':'
        && rest[15] == b' ';
    let time_len = if bsd_time {
        Some(15)
    } else if rest.len() > 10 && rest[..4].iter().all(u8::is_ascii_digit) && rest[4] == b'-' {
        rest.iter().position(|&c| c == b' ')
    } else {
        None
    };
    if let Some(len) = time_len {
        fields[0] = (i as u32, (i + len) as u32);
        i += len + 1;
        // Hôte, sauf si le mot suivant est déjà le tag (`su:`).
        if let Some(space) = b[i..].iter().position(|&c| c == b' ') {
            if space > 0 && b[i + space - 1] != b':' {
                fields[1] = (i as u32, (i + space) as u32);
                i += space + 1;
            }
        }
    }
    // Tag : `app[pid]: ` ou `app: ` (commence par une lettre, sans espace, 48 caractères
    // au plus ; un numéro de séquence comme `123: ` n'en est pas un).
    let rest = &line[i..];
    let starts_with_letter = rest.as_bytes().first().is_some_and(u8::is_ascii_alphabetic);
    if let Some(colon) = rest
        .find(": ")
        .filter(|&c| starts_with_letter && c <= 48 && !rest[..c].contains(' '))
    {
        let tag = &rest[..colon];
        match tag.find('[') {
            Some(open) if tag.ends_with(']') => {
                fields[2] = (i as u32, (i + open) as u32);
                fields[3] = ((i + open + 1) as u32, (i + colon - 1) as u32);
            }
            _ => fields[2] = (i as u32, (i + colon) as u32),
        }
        i += colon + 2;
    }
    SyslogHeader {
        pri: Some(pri),
        fields,
        data: Vec::new(),
        message: (i as u32, b.len() as u32),
    }
}

/// `[id nom="valeur" …]` à partir de `i` ; renvoie la position après `]`. Dans les
/// valeurs, `\"`, `\\` et `\]` sont échappés.
fn parse_sd_element(line: &str, mut i: usize, out: &mut Vec<(String, String)>) -> Option<usize> {
    let b = line.as_bytes();
    i += 1;
    let id_end = i + b[i..].iter().position(|&c| c == b' ' || c == b']')?;
    let id = &line[i..id_end];
    i = id_end;
    loop {
        match b.get(i)? {
            b']' => return Some(i + 1),
            b' ' => i += 1,
            _ => {
                let eq = i + b[i..].iter().position(|&c| c == b'=')?;
                let name = &line[i..eq];
                if b.get(eq + 1) != Some(&b'"') {
                    return None;
                }
                i = eq + 2;
                let mut value = String::new();
                loop {
                    match b.get(i)? {
                        b'\\' if matches!(b.get(i + 1), Some(b'"' | b'\\' | b']')) => {
                            value.push(b[i + 1] as char);
                            i += 2;
                        }
                        b'"' => break,
                        _ => {
                            let ch = line[i..].chars().next()?;
                            value.push(ch);
                            i += ch.len_utf8();
                        }
                    }
                }
                i += 1;
                out.push((format!("{id}:{name}"), value));
            }
        }
    }
}

/// Ligne syslog RFC 5424 ? (détection du format)
pub(crate) fn is_syslog_line(line: &str) -> bool {
    parse_syslog(line).is_some()
}

/// Une ligne syslog RFC 5424. Une ligne qui n'en est pas une est affichée telle quelle.
pub(crate) fn decode_syslog_line(line: &str, line_no: u32) -> Option<Decoded> {
    if line.trim().is_empty() {
        return None;
    }
    let mut d = Decoded::new(line_no, 1, line.to_owned());
    let Some(header) = parse_syslog(line) else {
        d.fixed = vec![EMPTY; SYSLOG_COLUMNS.len()];
        d.fixed[SYSLOG_COLUMNS.len() - 1] = (0, d.raw_len as u32);
        return Some(d);
    };
    let [time, host, app, procid, msgid] = header.fields;
    let time_text = &line[time.0 as usize..time.1 as usize];
    d.ts = crate::time::parse_timestamp(time_text);
    let timestamp = match d.ts {
        Some(ts) => d.push(&format_local(ts)),
        None => time,
    };
    let (level, facility) = match header.pri {
        Some(pri) => (
            d.push(SYSLOG_SEVERITIES[usize::from(pri % 8)]),
            d.push(SYSLOG_FACILITIES[usize::from(pri / 8)]),
        ),
        None => (EMPTY, EMPTY),
    };
    d.fixed = vec![
        timestamp,
        level,
        facility,
        host,
        app,
        procid,
        msgid,
        header.message,
    ];
    for (name, value) in header.data {
        d.push_dynamic(&name, &value);
    }
    Some(d)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn field(d: &Decoded, span: Span) -> &str {
        &d.text[span.0 as usize..span.1 as usize]
    }

    fn dynamic<'a>(d: &'a Decoded, name: &str) -> &'a str {
        let span = d.dynamic.iter().find(|(n, _)| n == name).unwrap().1;
        field(d, span)
    }

    const LOG4J: &str = r#"<log4j:event logger="My.App" timestamp="1718536805123" level="ERROR" thread="9">
  <log4j:message><![CDATA[Échec <commande> 1007]]></log4j:message>
  <log4j:throwable><![CDATA[System.NullReferenceException: boom
   at OrderService.Process(Int32 id)]]></log4j:throwable>
</log4j:event>
<log4j:event logger="Default" timestamp="1718536806000" level="DEBUG" thread="1"><log4j:message>SELECT &quot;A&quot;
FROM T</log4j:message><log4j:properties><log4j:data name="service:name" value="IHub &amp; co" /></log4j:properties><log4j:locationInfo class="C" method="M" file="F.cs" line="194" /></log4j:event>
"#;

    #[test]
    fn decodes_json_lines() {
        let clef = r#"{"@t":"2024-06-16T09:00:05.123Z","@mt":"Commande {OrderId} créée par {User}","OrderId":42,"User":"alice","SourceContext":"Shop.Orders","RequestPath":"/api","Http":{"Method":"POST"},"@r":["x"],"@tr":"0af7651916cd43dd8448eb211c80319c","@sp":"b7ad6b7169203331"}"#;
        let d = decode_json_line(clef, 3).unwrap();
        assert_eq!(d.ts, Some(1_718_528_405_123));
        assert_eq!(field(&d, d.fixed[1]), "Information");
        assert_eq!(field(&d, d.fixed[2]), "Shop.Orders");
        assert_eq!(field(&d, d.fixed[3]), "Commande 42 créée par alice");
        assert_eq!(dynamic(&d, "Http:Method"), "POST");
        assert_eq!(dynamic(&d, "OrderId"), "42");
        assert!(d.dynamic.iter().all(|(n, _)| n != "@r"));
        // Activité en cours (Serilog 3.1 et plus) : reliée aux traces OpenTelemetry.
        assert_eq!(dynamic(&d, "traceId"), "0af7651916cd43dd8448eb211c80319c");
        assert_eq!(dynamic(&d, "spanId"), "b7ad6b7169203331");

        let plain = r#"{"time":1718528405,"level":"warn","msg":"lent","err":null,"exception":"Boom\n at X"}"#;
        let d = decode_json_line(plain, 1).unwrap();
        assert_eq!(d.ts, Some(1_718_528_405_000));
        assert_eq!(field(&d, d.fixed[1]), "warn");
        assert_eq!(&d.text[..d.raw_len], "lent\nBoom\n at X");

        let text = decode_json_line("pas du JSON", 2).unwrap();
        assert_eq!(field(&text, text.fixed[3]), "pas du JSON");
        assert!(decode_json_line("  ", 4).is_none());
    }

    #[test]
    fn decodes_log4j_events_across_chunks() {
        let mut decoder = Log4jDecoder::default();
        let (a, b) = LOG4J.as_bytes().split_at(100);
        assert!(decoder.feed(a).is_empty());
        let events = decoder.feed(b);
        assert_eq!(events.len(), 2);

        let first = &events[0];
        assert_eq!((first.line, first.line_count), (1, 5));
        assert_eq!(first.ts, Some(1_718_536_805_123));
        assert_eq!(field(first, first.fixed[1]), "ERROR");
        assert_eq!(field(first, first.fixed[3]), "My.App");
        assert_eq!(field(first, first.fixed[4]), "Échec <commande> 1007");
        assert!(dynamic(first, "exception").starts_with("System.NullReferenceException"));
        assert!(first.text[..first.raw_len].contains("at OrderService"));

        let second = &events[1];
        assert_eq!((second.line, second.line_count), (6, 2));
        assert_eq!(field(second, second.fixed[4]), "SELECT \"A\"\nFROM T");
        assert_eq!(dynamic(second, "service:name"), "IHub & co");
        assert_eq!(dynamic(second, "line"), "194");
        // Le saut de ligne final n'est consommé qu'avec l'évènement suivant.
        assert_eq!(decoder.lines(), 6);
    }

    #[test]
    fn unescapes_entities() {
        assert_eq!(
            unescape("a &lt;b&gt; &#233;&#x41; &unknown; &"),
            "a <b> éA &unknown; &"
        );
    }

    #[test]
    fn decodes_w3c_lines() {
        let mut decoder = W3cDecoder::default();
        assert!(decoder
            .decode_line("#Software: Microsoft Internet Information Services 10.0", 1)
            .is_none());
        assert!(decoder
            .decode_line(
                "#Fields: date time cs-method cs-uri-stem sc-status time-taken",
                2
            )
            .is_none());
        let d = decoder
            .decode_line("2024-06-16 09:00:02 POST /api/orders 500 87", 3)
            .unwrap();
        assert_eq!(field(&d, d.fixed[0]), "2024-06-16 09:00:02");
        assert_eq!(field(&d, d.fixed[1]), "ERROR");
        assert_eq!(field(&d, d.fixed[2]), "POST /api/orders → 500 (87 ms)");
        assert_eq!(dynamic(&d, "cs-uri-stem"), "/api/orders");
        assert_eq!(dynamic(&d, "time-taken"), "87");
        assert_eq!(d.ts, Some(1_718_528_402_000));
    }

    #[test]
    fn decodes_syslog_5424_header_priority_and_structured_data() {
        let line = "<165>1 2003-10-11T22:14:15.003Z mymachine.example.com evntslog - ID47 \
                    [exampleSDID@32473 iut=\"3\" eventSource=\"Application\"][meta note=\"a \\\"b\\\" \\] c\"] \u{feff}An application event";
        let d = decode_syslog_line(line, 7).unwrap();
        let fixed: Vec<&str> = d.fixed.iter().map(|&s| field(&d, s)).collect();
        // Horodatage converti en heure locale : seul l'instant est vérifié.
        assert_eq!(d.ts, Some(1_065_910_455_003));
        assert_eq!(
            fixed[1..],
            [
                "NOTICE",
                "local4",
                "mymachine.example.com",
                "evntslog",
                "",
                "ID47",
                "An application event"
            ]
        );
        assert_eq!(dynamic(&d, "exampleSDID@32473:iut"), "3");
        assert_eq!(dynamic(&d, "exampleSDID@32473:eventSource"), "Application");
        assert_eq!(dynamic(&d, "meta:note"), "a \"b\" ] c");
        // Le texte lisible est la ligne d'origine.
        assert_eq!(&d.text[..d.raw_len], line);
    }

    #[test]
    fn syslog_5424_without_priority_message_or_data() {
        let d = decode_syslog_line("1 2026-10-19T09:41:00Z srv app - - -", 1).unwrap();
        assert_eq!(field(&d, d.fixed[1]), "");
        assert_eq!(field(&d, d.fixed[3]), "srv");
        assert_eq!(field(&d, d.fixed[7]), "");
        assert!(d.ts.is_some());

        // Pas du syslog : ligne affichée telle quelle, dans le message. Le syslog BSD sans
        // priorité relève du format texte « Syslog BSD ».
        for line in [
            "Oct 19 09:41:02 srv-01 sshd[1234]: Accepted publickey",
            "<999>1 2026-10-19T09:41:00Z srv app - - - x",
            "texte libre",
        ] {
            assert!(!is_syslog_line(line), "{line}");
            let d = decode_syslog_line(line, 1).unwrap();
            assert_eq!(field(&d, d.fixed[7]), line);
        }
    }

    #[test]
    fn decodes_bsd_syslog_with_priority() {
        let values = |line: &str| -> Vec<String> {
            let d = decode_syslog_line(line, 1).unwrap();
            d.fixed.iter().map(|&s| field(&d, s).to_owned()).collect()
        };
        // Exemple de la RFC 3164 : hôte, tag, gravité 2 (CRIT), facility 4 (auth).
        let v =
            values("<34>Oct 11 22:14:15 mymachine su: 'su root' failed for lonvick on /dev/pts/8");
        assert_eq!(v[1..7], ["CRIT", "auth", "mymachine", "su", "", ""]);
        assert_eq!(v[7], "'su root' failed for lonvick on /dev/pts/8");
        assert!(decode_syslog_line("<34>Oct 11 22:14:15 x y: z", 1)
            .unwrap()
            .ts
            .is_some());

        // Processus, jour sur un chiffre, horodatage ISO (rsyslog), tag sans hôte.
        let v = values("<86>Oct  9 08:00:01 srv-01 sshd[884]: Accepted publickey");
        assert_eq!(v[3..7], ["srv-01", "sshd", "884", ""]);
        let v = values("<13>2026-10-19T09:41:02.118+02:00 srv-02 cron[12]: (root) CMD (purge)");
        assert_eq!(v[3..5], ["srv-02", "cron"]);
        assert_eq!(v[7], "(root) CMD (purge)");
        let v = values("<13>Oct 19 09:41:02 kernel: eth0 link up");
        assert_eq!(v[3..5], ["", "kernel"]);

        // Format inconnu après la priorité : tout dans le message, niveau quand même.
        let v = values(
            "<189>123: *Oct 19 09:41:02: %LINK-3-UPDOWN: Interface Gi0/1, changed state to up",
        );
        assert_eq!(v[1..3], ["NOTICE", "local7"]);
        assert!(v[7].starts_with("123: *Oct 19"));
    }

    #[test]
    fn parses_logfmt_pairs_and_rejects_plain_text() {
        let pairs = parse_logfmt(r#"level=info msg="a \"b\" \\ c" empty= flag x=1"#).unwrap();
        assert_eq!(
            pairs,
            [
                ("level".into(), "info".into()),
                ("msg".into(), r#"a "b" \ c"#.into()),
                ("empty".into(), String::new()),
                ("flag".into(), "true".into()),
                ("x".into(), "1".into()),
            ]
        );
        assert!(parse_logfmt("Commande 42 créée pour user=alice").is_none());
        assert!(parse_logfmt("level=info").is_none());
        assert!(parse_logfmt(r#"msg="non terminé level=info"#).is_none());
        assert!(!is_logfmt_line("2026-10-19 09:41:02 INFO a=b c=d"));
    }

    #[test]
    fn maps_numeric_levels_and_leading_level_words() {
        assert_eq!(numeric_level("3"), Some("ERR"));
        assert_eq!(numeric_level("30"), Some("INFO"));
        assert_eq!(numeric_level("60"), Some("FATAL"));
        assert_eq!(numeric_level("35"), None);
        assert_eq!(leading_level("[WARN] disque"), Some("WARN"));
        assert_eq!(leading_level("fail: Kestrel[13]"), Some("fail"));
        assert_eq!(leading_level("Info du jour"), Some("Info"));
        assert_eq!(leading_level("I am fine"), None);
        assert_eq!(leading_level("Démarrage"), None);
    }

    #[test]
    fn reads_journald_json_seq_and_multiple_values() {
        let line = "\u{1e}{\"__REALTIME_TIMESTAMP\":\"1792395660000000\",\"PRIORITY\":\"2\",\
            \"MESSAGE\":\"Disque plein\",\"TAG\":[\"a\",\"b\"],\"BIG\":null}";
        let d = decode_json_line(line, 1).unwrap();
        assert_eq!(field(&d, d.fixed[1]), "CRIT");
        assert_eq!(field(&d, d.fixed[3]), "Disque plein");
        assert_eq!(d.ts, Some(1_792_395_660_000));
        let props: Vec<_> = d
            .dynamic
            .iter()
            .map(|(k, s)| (k.as_str(), field(&d, *s)))
            .collect();
        assert_eq!(props, [("TAG", "a\nb")]);
        assert_eq!(strip_ansi("\u{1b}[1;31mErreur\u{1b}[0m fin"), "Erreur fin");
    }

    #[test]
    fn splits_journal_export_entries() {
        // Ligne vide seule, puis une entrée ; la suivante est incomplète.
        let data = b"\nA=1\nB=x=y\n\nC=2\n";
        let (fields, end) = export_entry(data).unwrap();
        assert!(fields.is_empty());
        let (fields, end2) = export_entry(&data[end..]).unwrap();
        assert_eq!(
            fields,
            [("A".into(), "1".into()), ("B".into(), "x=y".into())]
        );
        assert_eq!(export_entry(&data[end + end2..]), None);

        // Taille incohérente : le nom reste sans valeur et la suite est relue en lignes.
        let mut data = b"MESSAGE\n".to_vec();
        data.extend_from_slice(&u64::MAX.to_le_bytes());
        data.extend_from_slice(b"\nPRIORITY=3\n\n");
        let (fields, _) = export_entry(&data).unwrap();
        assert_eq!(fields[0], ("MESSAGE".into(), String::new()));
        assert_eq!(fields.last().unwrap(), &("PRIORITY".into(), "3".into()));

        assert!(is_journal_export("__CURSOR=s=1", &["__CURSOR=s=1"]));
        assert!(!is_journal_export(
            "level=info msg=a",
            &["level=info msg=a"]
        ));
    }

    #[test]
    fn joins_pretty_printed_json_objects() {
        let text = "{\n  \"msg\": \"a } ] \\\" {\",\n  \"tags\": [\n    1\n  ]\n}\n\
            {\"msg\":\"compact\"}\n{\n  \"msg\": \"jamais refermé\",\n{\"msg\":\"suite\"}";
        let mut joiner = JsonJoiner::default();
        let mut out = Vec::new();
        for (i, line) in text.lines().enumerate() {
            joiner.push(line, i as u32 + 1, &mut out);
        }
        let out: Vec<_> = out
            .iter()
            .map(|(t, l, c)| (t.lines().count(), *l, *c))
            .collect();
        assert_eq!(out, [(6, 1, 6), (1, 7, 1), (2, 8, 2), (1, 10, 1)]);
        assert_eq!(json_depth(0, r#"  "a": { "b": [1, "]"], "#), 1);

        assert_eq!(json_ratio(&text.lines().collect::<Vec<_>>()), 8.0 / 10.0);
        assert_eq!(json_ratio(&["{", "  \"a\": 1", "}", "{", "  \"b\""]), 1.0);
        assert_eq!(json_ratio(&["texte", "{ pas du JSON }"]), 0.0);
    }

    #[test]
    fn joins_docker_lines_split_beyond_16_kb() {
        let entry = |log: &str, stream: &str, time: &str| {
            serde_json::json!({ "log": log, "stream": stream, "time": time }).to_string()
        };
        let mut joiner = DockerJoiner::default();
        let mut out = Vec::new();
        let lines = [
            entry("début ", "stdout", "2026-10-19T07:41:00Z"),
            entry("erreur complète\n", "stderr", "2026-10-19T07:41:01Z"),
            entry("milieu ", "stdout", "2026-10-19T07:41:02Z"),
            entry("fin\n", "stdout", "2026-10-19T07:41:03Z"),
            entry("suivante\n", "stdout", "2026-10-19T07:41:04Z"),
        ];
        for (i, line) in lines.iter().enumerate() {
            if let Some((text, first, count)) = joiner.push(line, i as u32 + 1) {
                let value: serde_json::Value = serde_json::from_str(&text).unwrap();
                out.push((value["log"].as_str().unwrap().to_owned(), first, count));
            }
        }
        assert_eq!(
            out,
            [
                ("erreur complète\n".to_owned(), 2, 1),
                ("début milieu fin\n".to_owned(), 1, 3),
                ("suivante\n".to_owned(), 5, 1),
            ]
        );
        // Ni Docker, ni morceau : la ligne passe telle quelle, sans analyse.
        assert!(matches!(
            joiner.push(r#"{"@m":"a"}"#, 6),
            Some((Cow::Borrowed(_), 6, 1))
        ));
        assert_eq!(
            docker_log_complete(r#"{"log":"a\\n","stream":"stdout"}"#),
            Some(false)
        );
        assert_eq!(
            docker_log_complete(r#"{"log":"a\n","stream":"stdout"}"#),
            Some(true)
        );
    }
}
