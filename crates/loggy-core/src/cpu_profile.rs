//! Profils CPU déjà capturés, convertis en évènements pour la vue et le panneau Profil :
//!
//! - **speedscope** (`dotnet-trace convert --format speedscope`, py-spy, rbspy…), profils
//!   échantillonnés ou à évènements d'entrée / sortie ;
//! - **Chrome trace** (`traceEvents` : évènements `B`/`E` et `X`, DevTools, Perfetto) ;
//! - **profil V8** (`.cpuprofile` : `node --cpu-prof`, DevTools).
//!
//! Chaque évènement produit cumule, sur une fenêtre de temps et un thread, les échantillons
//! d'une même pile : `frames` (pile repliée `racine;…;feuille`), `samples`, `weight` (ms),
//! `thread`, `offset` (ms depuis le début) et `message` (la fonction en haut de la pile).
//! L'horodatage n'est donné que si le profil est daté (temps absolus) : la plupart ne le
//! sont pas (horloge monotone).

use std::collections::HashMap;

use serde_json::{json, Map, Value};

/// Fenêtre de cumul des échantillons (ms) ; doublée tant qu'il y aurait trop d'évènements.
const WINDOW_MS: f64 = 100.0;
const MAX_EVENTS: usize = 200_000;
/// Horodatages absolus : en microsecondes, après l'an 2000.
const EPOCH_2000_US: f64 = 946_684_800_000_000.0;

/// Le texte (début du fichier) est-il un profil CPU reconnu ?
pub fn detect(text: &str) -> bool {
    let start = text.trim_start();
    if !(start.starts_with('{') || start.starts_with('[')) {
        return false;
    }
    let head = &start[..start.len().min(16 * 1024)];
    head.contains("speedscope.app/file-format-schema")
        || head.contains("\"traceEvents\"")
        || (head.contains("\"nodes\"") && head.contains("\"callFrame\""))
        || (start.starts_with('[') && head.contains("\"ph\"") && head.contains("\"ts\""))
}

/// Entrée (`true`) ou sortie d'une fonction : instant (ms), sens, cadre.
type Edge = (f64, bool, u32);
/// Cumul d'une pile sur une fenêtre : début, échantillons, poids.
type Cell = (f64, u64, f64);

/// Intervalle pendant lequel une pile était active (ou un échantillon de cette pile).
struct Slice {
    thread: String,
    /// Début, en ms depuis le début du profil.
    at: f64,
    /// Poids : durée en ms, ou nombre d'échantillons (`timed` faux).
    weight: f64,
    stack: Vec<u32>,
}

struct Converted {
    frames: Vec<String>,
    slices: Vec<Slice>,
    /// Les poids sont des durées (ms) ; sinon des nombres d'échantillons.
    timed: bool,
    /// Début du profil en ms UTC, s'il est daté.
    epoch_ms: Option<f64>,
    name: String,
}

/// Convertit un profil en lignes JSON (une par évènement). `Err` : format non reconnu.
pub fn convert(data: &[u8]) -> Result<Vec<String>, String> {
    let value: Value = serde_json::from_slice(data).map_err(|e| e.to_string())?;
    let converted = if value.get("profiles").is_some() && value.get("shared").is_some() {
        speedscope(&value)?
    } else if value.get("nodes").is_some() && value.get("samples").is_some() {
        v8(&value)?
    } else if let Some(events) = value.get("traceEvents").and_then(Value::as_array) {
        chrome(events)
    } else if let Some(events) = value.as_array() {
        chrome(events)
    } else {
        return Err("profil CPU non reconnu".into());
    };
    Ok(lines(converted))
}

/// Pile active entre deux évènements d'entrée / sortie : convertie en tranches.
fn evented(thread: &str, mut events: Vec<Edge>, slices: &mut Vec<Slice>) {
    // Sorties avant entrées au même instant : une fonction finit, la suivante commence.
    events.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
    let mut stack: Vec<u32> = Vec::new();
    let mut last = events.first().map_or(0.0, |e| e.0);
    for (at, open, frame) in events {
        if at > last && !stack.is_empty() {
            slices.push(Slice {
                thread: thread.to_owned(),
                at: last,
                weight: at - last,
                stack: stack.clone(),
            });
        }
        last = at;
        if open {
            stack.push(frame);
        } else if let Some(i) = stack.iter().rposition(|&f| f == frame) {
            // Sortie d'une fonction qui n'est pas en haut de la pile (profil tronqué) :
            // ses appels sont refermés avec elle.
            stack.truncate(i);
        }
    }
}

/// Facteur vers la milliseconde d'une unité speedscope (`None` : pas une durée).
fn unit_ms(unit: &str) -> Option<f64> {
    match unit {
        "nanoseconds" => Some(1e-6),
        "microseconds" => Some(1e-3),
        "milliseconds" => Some(1.0),
        "seconds" => Some(1e3),
        _ => None,
    }
}

fn speedscope(value: &Value) -> Result<Converted, String> {
    let frames: Vec<String> = value["shared"]["frames"]
        .as_array()
        .ok_or("speedscope : `shared.frames` absent")?
        .iter()
        .map(|f| frame_name(f["name"].as_str().unwrap_or("?"), f["file"].as_str()))
        .collect();
    let mut slices = Vec::new();
    let mut timed = true;
    for profile in value["profiles"].as_array().into_iter().flatten() {
        let thread = profile["name"].as_str().unwrap_or("").to_owned();
        let factor = unit_ms(profile["unit"].as_str().unwrap_or("none"));
        timed &= factor.is_some();
        let factor = factor.unwrap_or(1.0);
        let start = profile["startValue"].as_f64().unwrap_or(0.0);
        match profile["type"].as_str() {
            Some("sampled") => {
                let samples = profile["samples"].as_array().cloned().unwrap_or_default();
                let weights = profile["weights"].as_array().cloned().unwrap_or_default();
                let mut at = start;
                for (i, sample) in samples.iter().enumerate() {
                    let weight = weights.get(i).and_then(Value::as_f64).unwrap_or(1.0);
                    let stack = indices(sample);
                    if !stack.is_empty() {
                        slices.push(Slice {
                            thread: thread.clone(),
                            at: (at - start) * factor,
                            weight: weight * factor,
                            stack,
                        });
                    }
                    at += weight;
                }
            }
            Some("evented") => {
                let events = profile["events"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|e| {
                        let at = (e["at"].as_f64()? - start) * factor;
                        let frame = u32::try_from(e["frame"].as_u64()?).ok()?;
                        Some((at, e["type"].as_str()? == "O", frame))
                    })
                    .collect();
                evented(&thread, events, &mut slices);
            }
            _ => {}
        }
    }
    Ok(Converted {
        frames,
        slices,
        timed,
        epoch_ms: None,
        name: value["name"].as_str().unwrap_or("").to_owned(),
    })
}

fn indices(value: &Value) -> Vec<u32> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| u32::try_from(v.as_u64()?).ok())
        .collect()
}

/// Nom d'un cadre : la fonction, et le fichier quand le nom seul est ambigu (`(anonymous)`).
fn frame_name(name: &str, file: Option<&str>) -> String {
    let name = if name.is_empty() { "(anonyme)" } else { name };
    match file.filter(|f| !f.is_empty()) {
        Some(file) if name.starts_with('(') => {
            let short = file.rsplit(['/', '\\']).next().unwrap_or(file);
            format!("{name} {short}")
        }
        _ => name.to_owned(),
    }
}

/// Profil V8 (`.cpuprofile`) : arbre de nœuds, échantillons et écarts entre eux (µs).
fn v8(value: &Value) -> Result<Converted, String> {
    let nodes = value["nodes"]
        .as_array()
        .ok_or("cpuprofile : `nodes` absent")?;
    let mut frames = Vec::new();
    let mut index: HashMap<u64, u32> = HashMap::new();
    let mut parent: HashMap<u64, u64> = HashMap::new();
    for node in nodes {
        let Some(id) = node["id"].as_u64() else {
            continue;
        };
        let call = &node["callFrame"];
        index.insert(id, frames.len() as u32);
        frames.push(frame_name(
            call["functionName"].as_str().unwrap_or(""),
            call["url"].as_str(),
        ));
        for child in node["children"].as_array().into_iter().flatten() {
            if let Some(child) = child.as_u64() {
                parent.insert(child, id);
            }
        }
    }
    let samples = value["samples"].as_array().cloned().unwrap_or_default();
    let deltas = value["timeDeltas"].as_array().cloned().unwrap_or_default();
    let start_us = value["startTime"].as_f64().unwrap_or(0.0);
    let mut times = Vec::with_capacity(samples.len());
    let mut t = 0.0;
    for i in 0..samples.len() {
        t += deltas.get(i).and_then(Value::as_f64).unwrap_or(0.0);
        times.push(t / 1000.0);
    }
    let end_ms = (value["endTime"].as_f64().unwrap_or(start_us) - start_us) / 1000.0;
    let mut slices = Vec::new();
    let mut stacks: HashMap<u64, Vec<u32>> = HashMap::new();
    for (i, sample) in samples.iter().enumerate() {
        let Some(id) = sample.as_u64() else { continue };
        let stack = stacks
            .entry(id)
            .or_insert_with(|| {
                let mut chain = Vec::new();
                let mut node = Some(id);
                while let Some(n) = node {
                    if let Some(&i) = index.get(&n) {
                        chain.push(i);
                    }
                    node = parent.get(&n).copied();
                    if chain.len() > 512 {
                        break;
                    }
                }
                chain.reverse();
                // La racine `(root)` n'apporte rien au flame graph.
                if chain
                    .first()
                    .is_some_and(|&f| frames[f as usize] == "(root)")
                {
                    chain.remove(0);
                }
                chain
            })
            .clone();
        let next = times.get(i + 1).copied().unwrap_or(end_ms.max(times[i]));
        if !stack.is_empty() {
            slices.push(Slice {
                thread: String::new(),
                at: times[i],
                weight: (next - times[i]).max(0.0),
                stack,
            });
        }
    }
    Ok(Converted {
        frames,
        slices,
        timed: true,
        epoch_ms: absolute(start_us),
        name: String::new(),
    })
}

/// Début du profil en ms UTC, si son horloge est absolue.
fn absolute(start_us: f64) -> Option<f64> {
    (start_us > EPOCH_2000_US && start_us < EPOCH_2000_US * 4.0).then_some(start_us / 1000.0)
}

/// Chrome trace : évènements de durée `B`/`E` (début, fin) et `X` (complets, avec `dur`),
/// par processus et thread ; les noms des threads viennent des métadonnées `M`.
fn chrome(events: &[Value]) -> Converted {
    let mut frames = Vec::new();
    let mut frame_ids: HashMap<String, u32> = HashMap::new();
    let mut threads: HashMap<(u64, u64), Vec<Edge>> = HashMap::new();
    let mut names: HashMap<(u64, u64), String> = HashMap::new();
    let mut start = f64::INFINITY;
    let id = |v: &Value| {
        v.as_u64()
            .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
    };
    for event in events {
        let key = (
            id(&event["pid"]).unwrap_or(0),
            id(&event["tid"]).unwrap_or(0),
        );
        let ph = event["ph"].as_str().unwrap_or("");
        if ph == "M" && event["name"] == "thread_name" {
            if let Some(name) = event["args"]["name"].as_str() {
                names.insert(key, name.to_owned());
            }
            continue;
        }
        let Some(ts) = event["ts"].as_f64() else {
            continue;
        };
        let name = event["name"].as_str().unwrap_or("?");
        let mut frame = || {
            *frame_ids.entry(name.to_owned()).or_insert_with(|| {
                frames.push(name.to_owned());
                frames.len() as u32 - 1
            })
        };
        let list = threads.entry(key).or_default();
        match ph {
            "B" => list.push((ts, true, frame())),
            "E" => list.push((ts, false, frame())),
            "X" => {
                let f = frame();
                let dur = event["dur"].as_f64().unwrap_or(0.0);
                list.push((ts, true, f));
                list.push((ts + dur, false, f));
            }
            _ => continue,
        }
        start = start.min(ts);
    }
    let start = if start.is_finite() { start } else { 0.0 };
    let mut slices = Vec::new();
    let mut keys: Vec<_> = threads.keys().copied().collect();
    keys.sort_unstable();
    for key in keys {
        let thread = names
            .get(&key)
            .cloned()
            .unwrap_or_else(|| format!("{}:{}", key.0, key.1));
        let events = threads
            .remove(&key)
            .unwrap_or_default()
            .into_iter()
            .map(|(ts, open, f)| ((ts - start) / 1000.0, open, f))
            .collect();
        evented(&thread, events, &mut slices);
    }
    Converted {
        frames,
        slices,
        timed: true,
        epoch_ms: absolute(start),
        name: String::new(),
    }
}

/// Cumule les tranches par fenêtre, thread et pile, puis les écrit en lignes JSON.
fn lines(c: Converted) -> Vec<String> {
    let end = c.slices.iter().map(|s| s.at).fold(0.0_f64, f64::max);
    let mut window = WINDOW_MS;
    // Assez de fenêtres pour la chronologie, pas trop d'évènements pour la grille.
    while (end / window) as usize * 8 > MAX_EVENTS {
        window *= 2.0;
    }
    let mut cells: HashMap<(u64, &str, &[u32]), Cell> = HashMap::new();
    for s in &c.slices {
        let bucket = (s.at / window).floor().max(0.0) as u64;
        let cell = cells
            .entry((bucket, s.thread.as_str(), s.stack.as_slice()))
            .or_insert((s.at, 0, 0.0));
        cell.0 = cell.0.min(s.at);
        cell.1 += 1;
        cell.2 += s.weight;
    }
    let mut cells: Vec<_> = cells.into_iter().collect();
    cells.sort_by(|a, b| a.1 .0.total_cmp(&b.1 .0).then(a.0 .1.cmp(b.0 .1)));
    cells
        .into_iter()
        .map(|((_, thread, stack), (at, samples, weight))| {
            let folded: Vec<&str> = stack
                .iter()
                .filter_map(|&f| c.frames.get(f as usize).map(String::as_str))
                .collect();
            let mut event = Map::new();
            if let Some(epoch) = c.epoch_ms {
                event.insert("timestamp".into(), json!((epoch + at).round() as i64));
            }
            event.insert(
                "message".into(),
                json!(folded.last().copied().unwrap_or_default()),
            );
            if !thread.is_empty() {
                event.insert("thread".into(), json!(thread));
            }
            if !c.name.is_empty() {
                event.insert("profile".into(), json!(c.name));
            }
            event.insert("offset".into(), json!(round3(at)));
            event.insert("frames".into(), json!(folded.join(";")));
            event.insert("samples".into(), json!(samples));
            if c.timed {
                event.insert("weight".into(), json!(round3(weight)));
            }
            Value::Object(event).to_string()
        })
        .collect()
}

fn round3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(lines: &[String]) -> Vec<Value> {
        lines
            .iter()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect()
    }

    #[test]
    fn reads_sampled_and_evented_speedscope_profiles() {
        let text = include_str!("../../../samples/cpu-profile.speedscope.json");
        assert!(detect(text));
        let events = parsed(&convert(text.as_bytes()).unwrap());
        let total: f64 = events.iter().map(|e| e["weight"].as_f64().unwrap()).sum();
        // Profil évènementiel (thread 1) : 0 → 30 ms ; échantillonné (thread 2) : 4 × 5 ms.
        assert!((total - 50.0).abs() < 1e-9, "{total}");
        let load = events
            .iter()
            .find(|e| {
                e["frames"] == "Program.Main;OrderService.Load;SqlCommand.ExecuteReader"
                    && e["thread"] == "Thread 1"
            })
            .unwrap();
        assert_eq!(load["message"], "SqlCommand.ExecuteReader");
        // Évènements à l'origine du profil (`startValue`) : de 10 à 20 ms.
        assert_eq!(
            (load["offset"].as_f64(), load["weight"].as_f64()),
            (Some(10.0), Some(10.0))
        );
        assert!(events.iter().all(|e| e.get("timestamp").is_none()));
    }

    #[test]
    fn reads_chrome_traces_and_v8_cpu_profiles() {
        let text = include_str!("../../../samples/cpu-profile.trace.json");
        assert!(detect(text));
        let events = parsed(&convert(text.as_bytes()).unwrap());
        let weight = |frames: &str| -> f64 {
            events
                .iter()
                .filter(|e| e["frames"] == frames)
                .map(|e| e["weight"].as_f64().unwrap())
                .sum()
        };
        assert_eq!(weight("HandleRequest"), 2.0);
        assert_eq!(weight("HandleRequest;QueryDatabase"), 6.0);
        assert_eq!(events[0]["thread"], "worker");

        let text = include_str!("../../../samples/cpu-profile.cpuprofile");
        assert!(detect(text));
        let events = parsed(&convert(text.as_bytes()).unwrap());
        assert!(events
            .iter()
            .any(|e| e["frames"] == "main;handle;parse" && e["samples"] == 2));
        // `startTime` en µs depuis 1970 : le profil est daté.
        assert!(events[0]["timestamp"].as_i64().unwrap() > 1_700_000_000_000);
    }

    #[test]
    fn rejects_other_json() {
        assert!(!detect(r#"{"@t":"2026-10-19T07:41:01Z","@m":"Bonjour"}"#));
        assert!(convert(br#"{"a":1}"#).is_err());
    }
}
