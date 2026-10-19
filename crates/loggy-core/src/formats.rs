//! Décodeurs des formats structurés : log4j XML, W3C (IIS) et lignes JSON (Serilog CLEF…).
//!
//! Ils produisent des [`Decoded`] : le texte de l'évènement, les plages de ses
//! colonnes fixes et de ses colonnes découvertes (propriétés, champs W3C).

use std::borrow::Cow;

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
                parse_event(&String::from_utf8_lossy(&buffer[start..end]), line, count)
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
const JSON_MESSAGE: [&str; 5] = ["@m", "message", "msg", "renderedmessage", "text"];
const JSON_TEMPLATE: [&str; 2] = ["@mt", "messagetemplate"];
const JSON_LOGGER: [&str; 4] = ["sourcecontext", "logger", "logger_name", "category"];
const JSON_EXCEPTION: [&str; 5] = ["@x", "exception", "error", "stack", "stack_trace"];
/// Clés techniques de Serilog, sans intérêt à l'affichage.
const JSON_SKIPPED: [&str; 3] = ["@r", "@i", "@tr"];

/// Un évènement par ligne : objet JSON (format compact de Serilog « CLEF », Serilog.Sinks.Http,
/// pino, bunyan, structlog…). Les clés usuelles donnent l'horodatage, le niveau, le logger
/// et le message ; les autres deviennent des propriétés (objets aplatis en `a:b`).
pub(crate) fn decode_json_line(line: &str, line_no: u32) -> Option<Decoded> {
    let trimmed = line.trim();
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

    // Propriétés aplaties ; `Properties` (Serilog.Sinks.Http) sans préfixe.
    let mut props: Vec<(String, String)> = Vec::new();
    for (key, value) in &object {
        if key.eq_ignore_ascii_case("properties") && value.is_object() {
            flatten("", value, &mut props);
        } else {
            flatten(key, value, &mut props);
        }
    }
    let time = take(&mut props, &JSON_TIME);
    let clef = object.contains_key("@t");
    // CLEF : niveau absent = Information.
    let level = take(&mut props, &JSON_LEVEL).unwrap_or_else(|| {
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
    Some(d)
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
}

impl W3cDecoder {
    /// `None` pour les lignes d'en-tête et les lignes vides.
    pub fn decode_line(&mut self, line: &str, line_no: u32) -> Option<Decoded> {
        if let Some(directive) = line.strip_prefix('#') {
            if let Some(fields) = directive.strip_prefix("Fields:") {
                self.fields = fields.split_whitespace().map(str::to_owned).collect();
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
            d.ts = parse_utc(text(date), text(time));
            timestamp = if date.1 + 1 == time.0 {
                (date.0, time.1)
            } else {
                d.push(&format!("{} {}", text(date), text(time)))
            };
        }

        let level = match token(field("sc-status")).map(text) {
            Some(s) if s.starts_with('5') => "ERROR",
            Some(s) if s.starts_with('4') => "WARN",
            Some(_) => "INFO",
            None => "",
        };
        let level_span = d.push(level);

        // Résumé lisible de la requête, pour les vues fusionnées avec des logs applicatifs.
        let value = |name: &str| {
            token(field(name))
                .map(text)
                .filter(|v| !v.is_empty() && *v != "-")
        };
        let mut summary = String::new();
        if let Some(method) = value("cs-method") {
            summary.push_str(method);
            summary.push(' ');
        }
        if let Some(uri) = value("cs-uri-stem") {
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
        let clef = r#"{"@t":"2024-06-16T09:00:05.123Z","@mt":"Commande {OrderId} créée par {User}","OrderId":42,"User":"alice","SourceContext":"Shop.Orders","RequestPath":"/api","Http":{"Method":"POST"},"@r":["x"]}"#;
        let d = decode_json_line(clef, 3).unwrap();
        assert_eq!(d.ts, Some(1_718_528_405_123));
        assert_eq!(field(&d, d.fixed[1]), "Information");
        assert_eq!(field(&d, d.fixed[2]), "Shop.Orders");
        assert_eq!(field(&d, d.fixed[3]), "Commande 42 créée par alice");
        assert_eq!(dynamic(&d, "Http:Method"), "POST");
        assert_eq!(dynamic(&d, "OrderId"), "42");
        assert!(d.dynamic.iter().all(|(n, _)| n != "@r"));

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
}
