//! Réception OpenTelemetry (OTLP/HTTP) : `POST /v1/traces` et `POST /v1/logs`, en protobuf
//! (par défaut côté .NET) ou en JSON, éventuellement compressés en gzip. Ce sont les routes
//! des exportateurs OTLP standard (`AddOtlpExporter`), sans réglage propre à Loginu.
//!
//! Chaque span et chaque log devient une ligne JSON, dans un flux par service
//! (`otel-<service.name>`), lu avec le format JSON :
//! - span : début, `duration` (ms), `kind`, `status`, `traceId`, `spanId`, `parentSpanId`,
//!   attributs (`http.route`, `db.statement`…) et exception enregistrée ;
//! - log : niveau (`severityNumber` ou `severityText`), catégorie (portée d'instrumentation),
//!   message ou modèle `{OriginalFormat}` de `ILogger`, `traceId`, `spanId` et attributs.

use std::cmp::Reverse;
use std::io::Read;
use std::net::SocketAddr;

use axum::body::Bytes;
use axum::extract::ConnectInfo;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use flate2::read::GzDecoder;
use loginu_core::stream::{self, sanitize_name};
use loginu_core::FormatKind;
use prost::Message;
use serde_json::{Map, Value};

/// Taille maximale d'un envoi une fois décompressé.
const MAX_INFLATED: u64 = 64 * 1024 * 1024;

// --- Messages OTLP (opentelemetry-proto, v1), réduits aux champs lus ----------------

#[derive(Clone, PartialEq, Message)]
pub(crate) struct ExportTraceServiceRequest {
    #[prost(message, repeated, tag = "1")]
    pub resource_spans: Vec<ResourceSpans>,
}

#[derive(Clone, PartialEq, Message)]
pub(crate) struct ResourceSpans {
    #[prost(message, optional, tag = "1")]
    pub resource: Option<Resource>,
    #[prost(message, repeated, tag = "2")]
    pub scope_spans: Vec<ScopeSpans>,
}

#[derive(Clone, PartialEq, Message)]
pub(crate) struct ScopeSpans {
    #[prost(message, optional, tag = "1")]
    pub scope: Option<InstrumentationScope>,
    #[prost(message, repeated, tag = "2")]
    pub spans: Vec<Span>,
}

#[derive(Clone, PartialEq, Message)]
pub(crate) struct Span {
    #[prost(bytes = "vec", tag = "1")]
    pub trace_id: Vec<u8>,
    #[prost(bytes = "vec", tag = "2")]
    pub span_id: Vec<u8>,
    #[prost(bytes = "vec", tag = "4")]
    pub parent_span_id: Vec<u8>,
    #[prost(string, tag = "5")]
    pub name: String,
    #[prost(int32, tag = "6")]
    pub kind: i32,
    #[prost(fixed64, tag = "7")]
    pub start_time_unix_nano: u64,
    #[prost(fixed64, tag = "8")]
    pub end_time_unix_nano: u64,
    #[prost(message, repeated, tag = "9")]
    pub attributes: Vec<KeyValue>,
    #[prost(message, repeated, tag = "11")]
    pub events: Vec<SpanEvent>,
    #[prost(message, optional, tag = "15")]
    pub status: Option<Status>,
}

#[derive(Clone, PartialEq, Message)]
pub(crate) struct SpanEvent {
    #[prost(fixed64, tag = "1")]
    pub time_unix_nano: u64,
    #[prost(string, tag = "2")]
    pub name: String,
    #[prost(message, repeated, tag = "3")]
    pub attributes: Vec<KeyValue>,
}

#[derive(Clone, PartialEq, Message)]
pub(crate) struct Status {
    #[prost(string, tag = "2")]
    pub message: String,
    #[prost(int32, tag = "3")]
    pub code: i32,
}

#[derive(Clone, PartialEq, Message)]
pub(crate) struct ExportLogsServiceRequest {
    #[prost(message, repeated, tag = "1")]
    pub resource_logs: Vec<ResourceLogs>,
}

#[derive(Clone, PartialEq, Message)]
pub(crate) struct ResourceLogs {
    #[prost(message, optional, tag = "1")]
    pub resource: Option<Resource>,
    #[prost(message, repeated, tag = "2")]
    pub scope_logs: Vec<ScopeLogs>,
}

#[derive(Clone, PartialEq, Message)]
pub(crate) struct ScopeLogs {
    #[prost(message, optional, tag = "1")]
    pub scope: Option<InstrumentationScope>,
    #[prost(message, repeated, tag = "2")]
    pub log_records: Vec<LogRecord>,
}

#[derive(Clone, PartialEq, Message)]
pub(crate) struct LogRecord {
    #[prost(fixed64, tag = "1")]
    pub time_unix_nano: u64,
    #[prost(int32, tag = "2")]
    pub severity_number: i32,
    #[prost(string, tag = "3")]
    pub severity_text: String,
    #[prost(message, optional, tag = "5")]
    pub body: Option<AnyValue>,
    #[prost(message, repeated, tag = "6")]
    pub attributes: Vec<KeyValue>,
    #[prost(bytes = "vec", tag = "9")]
    pub trace_id: Vec<u8>,
    #[prost(bytes = "vec", tag = "10")]
    pub span_id: Vec<u8>,
    #[prost(fixed64, tag = "11")]
    pub observed_time_unix_nano: u64,
}

#[derive(Clone, PartialEq, Message)]
pub(crate) struct Resource {
    #[prost(message, repeated, tag = "1")]
    pub attributes: Vec<KeyValue>,
}

#[derive(Clone, PartialEq, Message)]
pub(crate) struct InstrumentationScope {
    #[prost(string, tag = "1")]
    pub name: String,
}

#[derive(Clone, PartialEq, Message)]
pub(crate) struct KeyValue {
    #[prost(string, tag = "1")]
    pub key: String,
    #[prost(message, optional, tag = "2")]
    pub value: Option<AnyValue>,
}

#[derive(Clone, PartialEq, Message)]
pub(crate) struct AnyValue {
    #[prost(oneof = "any_value::Value", tags = "1, 2, 3, 4, 5, 6, 7")]
    pub value: Option<any_value::Value>,
}

pub(crate) mod any_value {
    #[derive(Clone, PartialEq, prost::Oneof)]
    pub enum Value {
        #[prost(string, tag = "1")]
        String(String),
        #[prost(bool, tag = "2")]
        Bool(bool),
        #[prost(int64, tag = "3")]
        Int(i64),
        #[prost(double, tag = "4")]
        Double(f64),
        #[prost(message, tag = "5")]
        Array(super::ArrayValue),
        #[prost(message, tag = "6")]
        Kvlist(super::KeyValueList),
        #[prost(bytes = "vec", tag = "7")]
        Bytes(Vec<u8>),
    }
}

#[derive(Clone, PartialEq, Message)]
pub(crate) struct ArrayValue {
    #[prost(message, repeated, tag = "1")]
    pub values: Vec<AnyValue>,
}

#[derive(Clone, PartialEq, Message)]
pub(crate) struct KeyValueList {
    #[prost(message, repeated, tag = "1")]
    pub values: Vec<KeyValue>,
}

// --- Routes ------------------------------------------------------------------------

pub(crate) async fn traces(
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    receive(&headers, &body, remote, |body, json| {
        let request = if json {
            traces_from_json(&serde_json::from_slice(body).ok()?)
        } else {
            ExportTraceServiceRequest::decode(body).ok()?
        };
        Some(span_lines(&request))
    })
}

pub(crate) async fn logs(
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    receive(&headers, &body, remote, |body, json| {
        let request = if json {
            logs_from_json(&serde_json::from_slice(body).ok()?)
        } else {
            ExportLogsServiceRequest::decode(body).ok()?
        };
        Some(log_lines(&request))
    })
}

/// Décompresse et décode l'envoi, range les évènements dans le flux de leur service et
/// répond comme un collecteur OTLP (réponse vide, dans l'encodage de la requête).
fn receive(
    headers: &HeaderMap,
    body: &[u8],
    remote: SocketAddr,
    decode: impl FnOnce(&[u8], bool) -> Option<Vec<(String, Order, Value)>>,
) -> Response {
    let gzip = headers
        .get(header::CONTENT_ENCODING)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.eq_ignore_ascii_case("gzip"));
    let inflated;
    let body = if gzip {
        let mut out = Vec::new();
        if GzDecoder::new(body)
            .take(MAX_INFLATED)
            .read_to_end(&mut out)
            .is_err()
        {
            return StatusCode::BAD_REQUEST.into_response();
        }
        inflated = out;
        &inflated[..]
    } else {
        body
    };
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let json = content_type.contains("json")
        || (!content_type.contains("protobuf") && body.trim_ascii_start().starts_with(b"{"));
    let Some(events) = decode(body, json) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    append(events, remote);
    if json {
        ([(header::CONTENT_TYPE, "application/json")], "{}").into_response()
    } else {
        (
            [(header::CONTENT_TYPE, "application/x-protobuf")],
            Vec::new(),
        )
            .into_response()
    }
}

/// Ordre d'un évènement dans son envoi : début en nanosecondes, puis le plus long d'abord
/// (un span parent commence souvent dans la même milliseconde que son premier enfant).
type Order = (u64, Reverse<u64>);

/// Une ligne JSON par évènement, dans le flux de son service, par ordre de début : un span
/// est exporté à sa fin, donc après ses enfants.
fn append(mut events: Vec<(String, Order, Value)>, remote: SocketAddr) {
    events.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));
    for group in events.chunk_by(|a, b| a.0 == b.0) {
        let mut lines = Vec::new();
        for (_, _, event) in group {
            if serde_json::to_writer(&mut lines, event).is_ok() {
                lines.push(b'\n');
            }
        }
        stream::append(
            &sanitize_name(&format!("otel-{}", group[0].0)),
            FormatKind::Json,
            "otlp",
            &remote.to_string(),
            &lines,
            group.len() as u64,
        );
    }
}

// --- Conversion en lignes JSON ------------------------------------------------------

/// Service émetteur (`service.name`) et attributs de ressource affichés avec l'évènement.
fn resource_fields(resource: Option<&Resource>) -> (String, Map<String, Value>) {
    let mut service = String::new();
    let mut fields = Map::new();
    for kv in resource.map_or(&[][..], |r| &r.attributes) {
        match kv.key.as_str() {
            "service.name" => service = any_text(kv.value.as_ref()),
            "service.version"
            | "service.namespace"
            | "service.instance.id"
            | "host.name"
            | "deployment.environment"
            | "deployment.environment.name" => {
                fields.insert(kv.key.clone(), any_json(kv.value.as_ref()));
            }
            // Description du SDK (telemetry.sdk.*), processus… : peu utiles à l'affichage.
            _ => {}
        }
    }
    if service.is_empty() {
        service = "inconnu".to_owned();
    }
    (service, fields)
}

/// Événements « span » : (service, ordre, ligne JSON).
pub(crate) fn span_lines(request: &ExportTraceServiceRequest) -> Vec<(String, Order, Value)> {
    let mut out = Vec::new();
    for resource_spans in &request.resource_spans {
        let (service, resource) = resource_fields(resource_spans.resource.as_ref());
        for scope_spans in &resource_spans.scope_spans {
            let scope = scope_spans.scope.as_ref().map_or("", |s| s.name.as_str());
            for span in &scope_spans.spans {
                let duration = span
                    .end_time_unix_nano
                    .saturating_sub(span.start_time_unix_nano);
                out.push((
                    service.clone(),
                    (span.start_time_unix_nano, Reverse(duration)),
                    span_json(span, &service, scope, &resource),
                ));
            }
        }
    }
    out
}

fn span_json(span: &Span, service: &str, scope: &str, resource: &Map<String, Value>) -> Value {
    let duration = span
        .end_time_unix_nano
        .saturating_sub(span.start_time_unix_nano);
    let status_code = span.status.as_ref().map_or(0, |s| s.code);
    let attribute = |key: &str| span.attributes.iter().find(|kv| kv.key == key);
    let http_status = attribute("http.response.status_code")
        .or_else(|| attribute("http.status_code"))
        .and_then(|kv| any_text(kv.value.as_ref()).parse::<u16>().ok());

    let text = |keys: &[&str]| {
        keys.iter()
            .find_map(|key| attribute(key))
            .map(|kv| any_text(kv.value.as_ref()))
            .filter(|t| !t.is_empty())
    };
    let operation = span_operation(&span.attributes);
    // Message lisible : la requête SQL, l'URL d'un appel sortant, sinon le nom du span
    // (`GET api/orders/{id}`, nom de la base pour SqlClient).
    let message = match operation {
        "db" => text(&["db.query.text", "db.statement"]),
        "http" if span.kind == 3 => text(&["url.full", "http.url"]).map(|url| {
            match text(&["http.request.method", "http.method"]) {
                Some(method) => format!("{method} {url}"),
                None => url,
            }
        }),
        _ => None,
    }
    .unwrap_or_else(|| span.name.clone());

    let mut event = Map::new();
    event.insert(
        "timestamp".into(),
        nanos_to_ms(span.start_time_unix_nano).into(),
    );
    event.insert("level".into(), span_level(status_code, http_status).into());
    event.insert("logger".into(), scope.into());
    event.insert("message".into(), message.into());
    event.insert("type".into(), "span".into());
    event.insert("service".into(), service.into());
    event.insert("name".into(), span.name.clone().into());
    event.insert("kind".into(), span_kind(span.kind).into());
    event.insert("operation".into(), operation.into());
    // Millisecondes, à la microseconde près.
    event.insert(
        "duration".into(),
        ((duration / 1000) as f64 / 1000.0).into(),
    );
    event.insert("status".into(), status_name(status_code).into());
    if let Some(message) = span
        .status
        .as_ref()
        .map(|s| &s.message)
        .filter(|m| !m.is_empty())
    {
        event.insert("statusMessage".into(), message.clone().into());
    }
    event.insert("traceId".into(), hex(&span.trace_id).into());
    event.insert("spanId".into(), hex(&span.span_id).into());
    if !span.parent_span_id.is_empty() {
        event.insert("parentSpanId".into(), hex(&span.parent_span_id).into());
    }
    // Exception enregistrée sur le span (`Activity.AddException`, instrumentations).
    if let Some(exception) = span.events.iter().find(|e| e.name == "exception") {
        let text = exception_text(&exception.attributes);
        if !text.is_empty() {
            event.insert("exception".into(), text.into());
        }
    }
    insert_attributes(&mut event, &span.attributes);
    for (key, value) in resource {
        event.entry(key.clone()).or_insert_with(|| value.clone());
    }
    Value::Object(event)
}

/// Niveau d'un span : en erreur, ou réponse HTTP 5xx → ERROR ; 4xx → WARN.
fn span_level(status_code: i32, http_status: Option<u16>) -> &'static str {
    match (status_code, http_status) {
        (2, _) | (_, Some(500..)) => "ERROR",
        (_, Some(400..=499)) => "WARN",
        _ => "INFO",
    }
}

/// Nature de l'opération d'après les conventions sémantiques de ses attributs : `db`
/// (SQL, Redis…), `http`, `rpc`, `messaging`, ou vide (traitement interne).
fn span_operation(attributes: &[KeyValue]) -> &'static str {
    const PREFIXES: [(&str, &str); 5] = [
        ("db.", "db"),
        ("http.", "http"),
        ("url.", "http"),
        ("rpc.", "rpc"),
        ("messaging.", "messaging"),
    ];
    PREFIXES
        .iter()
        .find(|(prefix, _)| attributes.iter().any(|kv| kv.key.starts_with(prefix)))
        .map_or("", |(_, operation)| operation)
}

fn span_kind(kind: i32) -> &'static str {
    match kind {
        1 => "internal",
        2 => "server",
        3 => "client",
        4 => "producer",
        5 => "consumer",
        _ => "",
    }
}

fn status_name(code: i32) -> &'static str {
    match code {
        1 => "ok",
        2 => "error",
        _ => "",
    }
}

/// Événements « log » : (service, ordre, ligne JSON).
pub(crate) fn log_lines(request: &ExportLogsServiceRequest) -> Vec<(String, Order, Value)> {
    let mut out = Vec::new();
    for resource_logs in &request.resource_logs {
        let (service, resource) = resource_fields(resource_logs.resource.as_ref());
        for scope_logs in &resource_logs.scope_logs {
            let scope = scope_logs.scope.as_ref().map_or("", |s| s.name.as_str());
            for record in &scope_logs.log_records {
                let time = match record.time_unix_nano {
                    0 => record.observed_time_unix_nano,
                    time => time,
                };
                out.push((
                    service.clone(),
                    (time, Reverse(0)),
                    log_json(record, nanos_to_ms(time), &service, scope, &resource),
                ));
            }
        }
    }
    out
}

fn log_json(
    record: &LogRecord,
    time: i64,
    service: &str,
    scope: &str,
    resource: &Map<String, Value>,
) -> Value {
    let level = severity_level(record.severity_number)
        .map_or_else(|| record.severity_text.clone(), str::to_owned);
    let body = any_text(record.body.as_ref());
    // `ILogger` : modèle du message dans `{OriginalFormat}`, paramètres en attributs. Le
    // corps est le modèle lui-même, sauf avec `IncludeFormattedMessage`.
    let template = record
        .attributes
        .iter()
        .find(|kv| kv.key == "{OriginalFormat}")
        .map(|kv| any_text(kv.value.as_ref()));

    let mut event = Map::new();
    event.insert("timestamp".into(), time.into());
    event.insert("level".into(), level.into());
    event.insert("logger".into(), scope.into());
    if template.as_deref() != Some(body.as_str()) {
        event.insert("message".into(), body.into());
    }
    if let Some(template) = template {
        event.insert("messageTemplate".into(), template.into());
    }
    event.insert("type".into(), "log".into());
    event.insert("service".into(), service.into());
    if !record.trace_id.is_empty() {
        event.insert("traceId".into(), hex(&record.trace_id).into());
        event.insert("spanId".into(), hex(&record.span_id).into());
    }
    let exception = exception_text(&record.attributes);
    if !exception.is_empty() {
        event.insert("exception".into(), exception.into());
    }
    let attributes: Vec<KeyValue> = record
        .attributes
        .iter()
        .filter(|kv| kv.key != "{OriginalFormat}" && !kv.key.starts_with("exception."))
        .cloned()
        .collect();
    insert_attributes(&mut event, &attributes);
    for (key, value) in resource {
        event.entry(key.clone()).or_insert_with(|| value.clone());
    }
    Value::Object(event)
}

/// `SeverityNumber` OTLP (1 à 24, par groupes de quatre) → niveau commun.
fn severity_level(number: i32) -> Option<&'static str> {
    Some(match number {
        1..=4 => "TRACE",
        5..=8 => "DEBUG",
        9..=12 => "INFO",
        13..=16 => "WARN",
        17..=20 => "ERROR",
        21..=24 => "FATAL",
        _ => return None,
    })
}

/// Texte d'une exception (conventions `exception.*`) : la pile d'appels, qui commence par
/// le type et le message, sinon `type: message`.
fn exception_text(attributes: &[KeyValue]) -> String {
    let get = |key: &str| {
        attributes
            .iter()
            .find(|kv| kv.key == key)
            .map(|kv| any_text(kv.value.as_ref()))
            .unwrap_or_default()
    };
    let stack = get("exception.stacktrace");
    if !stack.is_empty() {
        return stack;
    }
    match (get("exception.type"), get("exception.message")) {
        (kind, message) if kind.is_empty() => message,
        (kind, message) if message.is_empty() => kind,
        (kind, message) => format!("{kind}: {message}"),
    }
}

/// Attributs ajoutés à l'évènement, sans écraser les champs déjà posés.
fn insert_attributes(event: &mut Map<String, Value>, attributes: &[KeyValue]) {
    for kv in attributes {
        event
            .entry(kv.key.clone())
            .or_insert_with(|| any_json(kv.value.as_ref()));
    }
}

fn any_json(value: Option<&AnyValue>) -> Value {
    use any_value::Value as V;
    match value.and_then(|v| v.value.as_ref()) {
        None => Value::Null,
        Some(V::String(s)) => s.clone().into(),
        Some(V::Bool(b)) => (*b).into(),
        Some(V::Int(i)) => (*i).into(),
        Some(V::Double(d)) => serde_json::Number::from_f64(*d).map_or(Value::Null, Value::Number),
        Some(V::Array(a)) => a.values.iter().map(|v| any_json(Some(v))).collect(),
        Some(V::Kvlist(list)) => Value::Object(
            list.values
                .iter()
                .map(|kv| (kv.key.clone(), any_json(kv.value.as_ref())))
                .collect(),
        ),
        Some(V::Bytes(bytes)) => hex(bytes).into(),
    }
}

fn any_text(value: Option<&AnyValue>) -> String {
    match any_json(value) {
        Value::Null => String::new(),
        Value::String(s) => s,
        other => other.to_string(),
    }
}

fn nanos_to_ms(nanos: u64) -> i64 {
    (nanos / 1_000_000) as i64
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

// --- OTLP/JSON -------------------------------------------------------------------------
// Noms en lowerCamelCase (ceux de la spécification ; snake_case accepté aussi), entiers
// 64 bits en texte ou en nombre, identifiants en hexadécimal, énumérations en nombre ou par
// leur nom.

fn field<'a>(value: &'a Value, camel: &str) -> Option<&'a Value> {
    let object = value.as_object()?;
    object.get(camel).or_else(|| {
        let snake: String = camel
            .chars()
            .flat_map(|c| {
                let lower = c.to_ascii_lowercase();
                (c.is_ascii_uppercase())
                    .then_some('_')
                    .into_iter()
                    .chain(std::iter::once(lower))
            })
            .collect();
        object.get(&snake)
    })
}

fn list<'a>(value: &'a Value, camel: &str) -> &'a [Value] {
    field(value, camel)
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

fn text(value: &Value, camel: &str) -> String {
    field(value, camel)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn number(value: &Value, camel: &str) -> u64 {
    match field(value, camel) {
        Some(Value::String(s)) => s.parse().unwrap_or(0),
        Some(Value::Number(n)) => n.as_u64().unwrap_or(0),
        _ => 0,
    }
}

/// Énumération : nombre, ou nom (`SPAN_KIND_SERVER`, `STATUS_CODE_ERROR`…) parmi `names`.
fn enumeration(value: &Value, camel: &str, names: &[&str]) -> i32 {
    match field(value, camel) {
        Some(Value::Number(n)) => n.as_i64().unwrap_or(0) as i32,
        Some(Value::String(s)) => names
            .iter()
            .position(|name| s.ends_with(name))
            .map_or(0, |i| i as i32),
        _ => 0,
    }
}

/// Identifiant hexadécimal (`traceId`, `spanId`) en octets.
fn id(value: &Value, camel: &str) -> Vec<u8> {
    let text = text(value, camel);
    (0..text.len() / 2)
        .filter_map(|i| u8::from_str_radix(text.get(i * 2..i * 2 + 2)?, 16).ok())
        .collect()
}

fn any_from_json(value: &Value) -> AnyValue {
    use any_value::Value as V;
    let value = value.as_object().and_then(|object| {
        let (key, inner) = object.iter().next()?;
        Some(match key.as_str() {
            "stringValue" | "string_value" => V::String(inner.as_str()?.to_owned()),
            "boolValue" | "bool_value" => V::Bool(inner.as_bool()?),
            "intValue" | "int_value" => V::Int(match inner {
                Value::String(s) => s.parse().ok()?,
                other => other.as_i64()?,
            }),
            "doubleValue" | "double_value" => V::Double(inner.as_f64()?),
            "arrayValue" | "array_value" => V::Array(ArrayValue {
                values: list(inner, "values").iter().map(any_from_json).collect(),
            }),
            "kvlistValue" | "kvlist_value" => V::Kvlist(KeyValueList {
                values: attributes_from_json(inner, "values"),
            }),
            "bytesValue" | "bytes_value" => V::String(inner.as_str()?.to_owned()),
            _ => return None,
        })
    });
    AnyValue { value }
}

fn attributes_from_json(value: &Value, camel: &str) -> Vec<KeyValue> {
    list(value, camel)
        .iter()
        .map(|kv| KeyValue {
            key: text(kv, "key"),
            value: field(kv, "value").map(any_from_json),
        })
        .collect()
}

fn resource_from_json(value: &Value) -> Option<Resource> {
    field(value, "resource").map(|r| Resource {
        attributes: attributes_from_json(r, "attributes"),
    })
}

fn scope_from_json(value: &Value) -> Option<InstrumentationScope> {
    field(value, "scope").map(|s| InstrumentationScope {
        name: text(s, "name"),
    })
}

pub(crate) fn traces_from_json(value: &Value) -> ExportTraceServiceRequest {
    const KINDS: [&str; 6] = [
        "UNSPECIFIED",
        "INTERNAL",
        "SERVER",
        "CLIENT",
        "PRODUCER",
        "CONSUMER",
    ];
    const CODES: [&str; 3] = ["UNSET", "OK", "ERROR"];
    let resource_spans = list(value, "resourceSpans")
        .iter()
        .map(|rs| ResourceSpans {
            resource: resource_from_json(rs),
            scope_spans: list(rs, "scopeSpans")
                .iter()
                .map(|ss| ScopeSpans {
                    scope: scope_from_json(ss),
                    spans: list(ss, "spans")
                        .iter()
                        .map(|span| Span {
                            trace_id: id(span, "traceId"),
                            span_id: id(span, "spanId"),
                            parent_span_id: id(span, "parentSpanId"),
                            name: text(span, "name"),
                            kind: enumeration(span, "kind", &KINDS),
                            start_time_unix_nano: number(span, "startTimeUnixNano"),
                            end_time_unix_nano: number(span, "endTimeUnixNano"),
                            attributes: attributes_from_json(span, "attributes"),
                            events: list(span, "events")
                                .iter()
                                .map(|e| SpanEvent {
                                    time_unix_nano: number(e, "timeUnixNano"),
                                    name: text(e, "name"),
                                    attributes: attributes_from_json(e, "attributes"),
                                })
                                .collect(),
                            status: field(span, "status").map(|s| Status {
                                message: text(s, "message"),
                                code: enumeration(s, "code", &CODES),
                            }),
                        })
                        .collect(),
                })
                .collect(),
        })
        .collect();
    ExportTraceServiceRequest { resource_spans }
}

pub(crate) fn logs_from_json(value: &Value) -> ExportLogsServiceRequest {
    let resource_logs = list(value, "resourceLogs")
        .iter()
        .map(|rl| ResourceLogs {
            resource: resource_from_json(rl),
            scope_logs: list(rl, "scopeLogs")
                .iter()
                .map(|sl| ScopeLogs {
                    scope: scope_from_json(sl),
                    log_records: list(sl, "logRecords")
                        .iter()
                        .map(|r| LogRecord {
                            time_unix_nano: number(r, "timeUnixNano"),
                            observed_time_unix_nano: number(r, "observedTimeUnixNano"),
                            severity_number: severity_from_json(r),
                            severity_text: text(r, "severityText"),
                            body: field(r, "body").map(any_from_json),
                            attributes: attributes_from_json(r, "attributes"),
                            trace_id: id(r, "traceId"),
                            span_id: id(r, "spanId"),
                        })
                        .collect(),
                })
                .collect(),
        })
        .collect();
    ExportLogsServiceRequest { resource_logs }
}

/// `severityNumber` : nombre, ou nom (`SEVERITY_NUMBER_WARN`, `SEVERITY_NUMBER_ERROR2`…).
fn severity_from_json(record: &Value) -> i32 {
    const NAMES: [&str; 6] = ["TRACE", "DEBUG", "INFO", "WARN", "ERROR", "FATAL"];
    match field(record, "severityNumber") {
        Some(Value::String(s)) => {
            let name = s.trim_start_matches("SEVERITY_NUMBER_");
            let base = name.trim_end_matches(|c: char| c.is_ascii_digit());
            let rank: i32 = name[base.len()..].parse().unwrap_or(1);
            NAMES
                .iter()
                .position(|n| *n == base)
                .map_or(0, |i| i as i32 * 4 + rank.clamp(1, 4))
        }
        _ => number(record, "severityNumber") as i32,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use loginu_core::source::Source;
    use loginu_core::ParserConfig;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// 19/10/2026 07:41:02 UTC, en nanosecondes.
    const T0: u64 = 1_792_395_662_000_000_000;

    fn kv(key: &str, value: any_value::Value) -> KeyValue {
        KeyValue {
            key: key.into(),
            value: Some(AnyValue { value: Some(value) }),
        }
    }

    fn string(key: &str, value: &str) -> KeyValue {
        kv(key, any_value::Value::String(value.into()))
    }

    /// Requête ASP.NET Core en erreur et sa requête SQL (exemple fictif).
    fn traces(service: &str) -> ExportTraceServiceRequest {
        let server = Span {
            trace_id: vec![0x9a; 16],
            span_id: vec![1; 8],
            name: "GET api/orders/{id}".into(),
            kind: 2,
            start_time_unix_nano: T0,
            end_time_unix_nano: T0 + 182_456_000,
            attributes: vec![
                string("http.route", "api/orders/{id}"),
                string("http.request.method", "GET"),
                kv("http.response.status_code", any_value::Value::Int(500)),
            ],
            ..Default::default()
        };
        let sql = Span {
            trace_id: vec![0x9a; 16],
            span_id: vec![2; 8],
            parent_span_id: vec![1; 8],
            name: "commandes".into(),
            kind: 3,
            start_time_unix_nano: T0 + 20_000_000,
            end_time_unix_nano: T0 + 54_000_000,
            attributes: vec![string(
                "db.statement",
                "SELECT * FROM Orders WHERE Id = @id",
            )],
            events: vec![SpanEvent {
                time_unix_nano: T0 + 54_000_000,
                name: "exception".into(),
                attributes: vec![
                    string("exception.type", "Microsoft.Data.SqlClient.SqlException"),
                    string("exception.message", "Timeout expired"),
                ],
            }],
            status: Some(Status {
                message: "Timeout expired".into(),
                code: 2,
            }),
        };
        ExportTraceServiceRequest {
            resource_spans: vec![ResourceSpans {
                resource: Some(Resource {
                    attributes: vec![
                        string("service.name", service),
                        string("telemetry.sdk.language", "dotnet"),
                        string("host.name", "srv-app-01"),
                    ],
                }),
                scope_spans: vec![ScopeSpans {
                    scope: Some(InstrumentationScope {
                        name: "Microsoft.AspNetCore".into(),
                    }),
                    // Ordre d'export : l'enfant se termine avant son parent.
                    spans: vec![sql, server],
                }],
            }],
        }
    }

    /// Évènements reçus dans le flux, lus comme dans une vue.
    fn read_stream(name: &str) -> Source {
        let mut source = Source::new(
            format!("stream://{name}"),
            &ParserConfig {
                format: FormatKind::Json,
                ..Default::default()
            },
        )
        .unwrap();
        source.poll().unwrap();
        source
    }

    fn column(source: &Source, entry: usize, name: &str) -> String {
        source.entries()[entry]
            .field(source.column_index(name).unwrap())
            .to_owned()
    }

    #[test]
    fn converts_protobuf_spans_to_events() {
        let body = traces("otlp-test-spans").encode_to_vec();
        let request = ExportTraceServiceRequest::decode(&body[..]).unwrap();
        let events = span_lines(&request);
        append(events, "127.0.0.1:4318".parse().unwrap());

        let s = read_stream("otel-otlp-test-spans");
        assert_eq!(s.entries().len(), 2);
        // Rangés par début : la requête HTTP avant sa requête SQL.
        assert_eq!(column(&s, 0, "message"), "GET api/orders/{id}");
        assert_eq!(column(&s, 0, "kind"), "server");
        assert_eq!(column(&s, 0, "duration"), "182.456");
        assert_eq!(column(&s, 0, "level"), "ERROR");
        assert_eq!(column(&s, 0, "logger"), "Microsoft.AspNetCore");
        assert_eq!(column(&s, 0, "http.route"), "api/orders/{id}");
        assert_eq!(column(&s, 0, "traceId"), "9a".repeat(16));
        assert_eq!(column(&s, 0, "host.name"), "srv-app-01");
        assert_eq!(s.entries()[0].ts, Some(1_792_395_662_000));
        assert_eq!(s.column_index("telemetry.sdk.language"), None);

        assert_eq!(column(&s, 0, "operation"), "http");
        // Span SQL : la requête en message, le nom du span (la base) à part.
        assert_eq!(
            column(&s, 1, "message"),
            "SELECT * FROM Orders WHERE Id = @id"
        );
        assert_eq!(column(&s, 1, "name"), "commandes");
        assert_eq!(column(&s, 1, "operation"), "db");
        assert_eq!(column(&s, 1, "parentSpanId"), "0101010101010101");
        assert_eq!(column(&s, 1, "status"), "error");
        assert_eq!(column(&s, 1, "level"), "ERROR");
        assert_eq!(
            column(&s, 1, "db.statement"),
            "SELECT * FROM Orders WHERE Id = @id"
        );
        assert_eq!(
            column(&s, 1, "exception"),
            "Microsoft.Data.SqlClient.SqlException: Timeout expired"
        );
    }

    #[test]
    fn puts_a_parent_before_a_child_started_in_the_same_millisecond() {
        let span = |id: u8, start: u64, end: u64| Span {
            span_id: vec![id; 8],
            name: format!("span {id}"),
            start_time_unix_nano: start,
            end_time_unix_nano: end,
            ..Default::default()
        };
        let mut request = traces("otlp-test-ordre");
        // L'enfant (2) commence 300 µs après son parent (1), et finit avant lui.
        request.resource_spans[0].scope_spans[0].spans = vec![
            span(2, T0 + 300_000, T0 + 5_000_000),
            span(1, T0, T0 + 9_000_000),
            span(3, T0 + 300_000, T0 + 1_000_000),
        ];
        append(span_lines(&request), "127.0.0.1:4318".parse().unwrap());
        let s = read_stream("otel-otlp-test-ordre");
        let names: Vec<String> = (0..3).map(|i| column(&s, i, "message")).collect();
        assert_eq!(names, ["span 1", "span 2", "span 3"]);
    }

    #[test]
    fn converts_dotnet_json_logs_to_events() {
        // OTLP/JSON d'un `ILogger` .NET (exemple fictif) : modèle `{OriginalFormat}` dans le
        // corps, paramètres en attributs, énumérations par leur nom.
        let json = serde_json::json!({
            "resourceLogs": [{
                "resource": { "attributes": [
                    { "key": "service.name", "value": { "stringValue": "otlp-test-logs" } }
                ]},
                "scopeLogs": [{
                    "scope": { "name": "Acme.Orders.OrderService" },
                    "logRecords": [{
                        "timeUnixNano": "1792395662250000000",
                        "severityNumber": "SEVERITY_NUMBER_WARN",
                        "severityText": "Warning",
                        "body": { "stringValue": "Commande {OrderId} lente ({Elapsed} ms)" },
                        "attributes": [
                            { "key": "OrderId", "value": { "intValue": "42" } },
                            { "key": "Elapsed", "value": { "doubleValue": 812.5 } },
                            { "key": "{OriginalFormat}", "value": { "stringValue": "Commande {OrderId} lente ({Elapsed} ms)" } }
                        ],
                        "traceId": "9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a",
                        "spanId": "0101010101010101"
                    }, {
                        "observedTimeUnixNano": 1792395663000000000u64,
                        "severityNumber": 17,
                        "body": { "stringValue": "Paiement refusé" },
                        "attributes": [
                            { "key": "exception.type", "value": { "stringValue": "Stripe.CardException" } },
                            { "key": "exception.stacktrace", "value": { "stringValue": "Stripe.CardException: card_declined\n   at Acme.Payments.Charge()" } }
                        ]
                    }]
                }]
            }]
        });
        append(
            log_lines(&logs_from_json(&json)),
            "127.0.0.1:4318".parse().unwrap(),
        );

        let s = read_stream("otel-otlp-test-logs");
        assert_eq!(s.entries().len(), 2);
        assert_eq!(column(&s, 0, "message"), "Commande 42 lente (812.5 ms)");
        assert_eq!(column(&s, 0, "level"), "WARN");
        assert_eq!(column(&s, 0, "logger"), "Acme.Orders.OrderService");
        assert_eq!(column(&s, 0, "traceId"), "9a".repeat(16));
        assert_eq!(column(&s, 0, "OrderId"), "42");
        assert_eq!(s.entries()[0].ts, Some(1_792_395_662_250));
        assert_eq!(column(&s, 1, "level"), "ERROR");
        assert!(column(&s, 1, "exception").contains("card_declined"));
        assert_eq!(s.entries()[1].ts, Some(1_792_395_663_000));
        assert_eq!(s.column_index("exception.type"), None);
    }

    #[test]
    fn reads_enum_names_and_snake_case_in_json() {
        let json = serde_json::json!({
            "resource_spans": [{ "scope_spans": [{ "spans": [{
                "trace_id": "0af7651916cd43dd8448eb211c80319c",
                "span_id": "b7ad6b7169203331",
                "name": "Traitement",
                "kind": "SPAN_KIND_INTERNAL",
                "start_time_unix_nano": 1_000_000_000u64,
                "end_time_unix_nano": 3_500_000_000u64,
                "status": { "code": "STATUS_CODE_OK" }
            }]}]}]
        });
        let events = span_lines(&traces_from_json(&json));
        let (service, start, event) = &events[0];
        assert_eq!(service, "inconnu");
        assert_eq!(*start, (1_000_000_000, Reverse(2_500_000_000)));
        assert_eq!(event["kind"], "internal");
        assert_eq!(event["status"], "ok");
        assert_eq!(event["duration"], 2500.0);
        assert_eq!(event["spanId"], "b7ad6b7169203331");
        assert_eq!(event["level"], "INFO");
        assert_eq!(event["operation"], "");

        // Appel HTTP sortant : méthode et URL complète en message.
        let client = Span {
            name: "GET".into(),
            kind: 3,
            attributes: vec![
                string("http.request.method", "GET"),
                string("url.full", "https://stock.acme.local/api/items/42"),
            ],
            ..Default::default()
        };
        let event = span_json(&client, "api", "System.Net.Http", &Map::new());
        assert_eq!(
            event["message"],
            "GET https://stock.acme.local/api/items/42"
        );
        assert_eq!(event["operation"], "http");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn receives_gzip_protobuf_over_http() {
        use flate2::write::GzEncoder;
        use std::io::Write;

        let listener = crate::listen(&crate::IngestConfig {
            otlp: Some("127.0.0.1:0".parse().unwrap()),
            ..Default::default()
        })
        .await;
        let addr = listener.status().otlp.unwrap();

        let mut gzip = GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gzip.write_all(&traces("otlp-test-http").encode_to_vec())
            .unwrap();
        let body = gzip.finish().unwrap();
        let mut request = format!(
            "POST /v1/traces HTTP/1.1\r\nHost: x\r\nContent-Type: application/x-protobuf\r\n\
             Content-Encoding: gzip\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        )
        .into_bytes();
        request.extend_from_slice(&body);
        let mut tcp = tokio::net::TcpStream::connect(addr).await.unwrap();
        tcp.write_all(&request).await.unwrap();
        let mut reply = String::new();
        tcp.read_to_string(&mut reply).await.unwrap();
        assert!(reply.starts_with("HTTP/1.1 200"), "{reply}");
        assert!(reply.contains("application/x-protobuf"), "{reply}");

        let streams = stream::list();
        let info = streams
            .iter()
            .find(|s| s.name == "otel-otlp-test-http")
            .unwrap();
        assert_eq!(info.events, 2);
        assert_eq!(info.protocol, "otlp");

        // Corps illisible : refusé.
        let request = "POST /v1/logs HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\n\
             Content-Length: 3\r\nConnection: close\r\n\r\n{x}";
        let mut tcp = tokio::net::TcpStream::connect(addr).await.unwrap();
        tcp.write_all(request.as_bytes()).await.unwrap();
        let mut reply = String::new();
        tcp.read_to_string(&mut reply).await.unwrap();
        assert!(reply.starts_with("HTTP/1.1 400"), "{reply}");
    }
}
