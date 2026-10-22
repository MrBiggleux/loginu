//! Profil d'une vue : où part le temps sur l'ensemble des requêtes (spans OpenTelemetry
//! cumulés par chemin d'appel), ou du processeur (piles échantillonnées d'un profil CPU).
//! Le résultat est un arbre pour le flame graph et l'arbre d'appels, et des statistiques
//! par endpoint. Fonctions pures : `View::flame` leur passe les évènements filtrés.

use rayon::prelude::*;
use rustc_hash::FxHashMap;
use serde::Serialize;

/// Profondeur maximale d'un chemin : protège d'un cycle de `parentSpanId`.
const MAX_DEPTH: usize = 64;
/// Enfants gardés par nœud, les plus coûteux d'abord ; les autres sont réunis.
const MAX_CHILDREN: usize = 60;
/// Part du total en dessous de laquelle un nœud est réuni avec ses voisins (« autres »).
const MIN_SHARE: f64 = 0.0005;
/// Requêtes les plus lentes gardées par endpoint.
const SLOWEST: usize = 8;
/// Endpoints détaillés au plus : les plus coûteux (durée totale). Des noms de spans
/// variables (messages rendus) en donnent des centaines de milliers.
pub const MAX_ENDPOINTS: usize = 500;
/// Nom du nœud qui réunit les petits nœuds d'un même parent.
pub const OTHERS: &str = "…";

/// Ce que cumule le profil.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FlameMode {
    /// Spans des traces : temps passé par endpoint, méthode, requête SQL…
    Spans,
    /// Piles échantillonnées d'un profil CPU (colonne `frames` : pile repliée).
    Samples,
}

/// Un span de la vue, réduit à ce que le profil utilise.
#[derive(Debug, Clone)]
pub struct SpanInput {
    pub trace_id: String,
    pub span_id: String,
    pub parent_span_id: String,
    /// Nom affiché et clé de regroupement : route, requête SQL, URL appelée…
    pub name: String,
    pub service: String,
    pub operation: String,
    pub error: bool,
    pub start: i64,
    /// Durée en millisecondes.
    pub duration: f64,
    pub source: u16,
    pub index: u32,
    pub position: Option<usize>,
}

/// Une pile échantillonnée : cadres de la racine (`main`) à la feuille, et son poids.
#[derive(Debug, Clone)]
pub struct SampleInput {
    pub frames: Vec<String>,
    pub weight: f64,
    /// Échantillons cumulés par la ligne (colonne `samples`, 1 à défaut).
    pub count: u64,
}

/// Nœud du flame graph et de l'arbre d'appels : un chemin d'appel (noms des parents, puis
/// le sien), cumulé sur toutes les requêtes ou tous les échantillons.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlameNode {
    pub name: String,
    pub service: String,
    pub operation: String,
    /// Temps total (ou nombre d'échantillons), enfants compris.
    pub total: f64,
    /// Temps propre : hors enfants.
    pub self_time: f64,
    /// Appels (spans) ou échantillons.
    pub count: u64,
    pub errors: u64,
    /// Durée médiane et 95e centile d'un appel (spans seulement).
    pub p50: f64,
    pub p95: f64,
    pub children: Vec<FlameNode>,
}

/// Requête lente d'un endpoint, à ouvrir dans le panneau Trace.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpanRef {
    pub source: u16,
    pub index: u32,
    pub position: Option<usize>,
    pub start: i64,
    pub duration: f64,
    pub error: bool,
}

/// Statistiques d'un endpoint : span racine d'une trace (requête reçue, tâche…).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EndpointStats {
    pub name: String,
    pub service: String,
    pub operation: String,
    pub count: u64,
    pub errors: u64,
    pub mean: f64,
    pub p50: f64,
    pub p95: f64,
    pub max: f64,
    pub slowest: Vec<SpanRef>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlameProfile {
    pub mode: FlameMode,
    /// `ms` (durées) ou `samples` (nombre d'échantillons).
    pub unit: &'static str,
    /// Racine virtuelle : ses enfants sont les endpoints (spans) ou les threads (piles).
    pub root: FlameNode,
    pub endpoints: Vec<EndpointStats>,
    /// Nombre d'endpoints, au-delà des `MAX_ENDPOINTS` détaillés.
    pub endpoint_count: usize,
    /// Spans ou échantillons cumulés.
    pub items: usize,
    pub traces: usize,
    /// La vue contient des spans, des piles échantillonnées : modes proposés.
    pub has_spans: bool,
    pub has_samples: bool,
}

/// Nœud en construction : enfants par nom, durées gardées pour les centiles.
#[derive(Default)]
struct Building {
    name: String,
    service: String,
    operation: String,
    total: f64,
    self_time: f64,
    count: u64,
    errors: u64,
    durations: Vec<f32>,
    children: FxHashMap<String, usize>,
}

struct Arena {
    nodes: Vec<Building>,
}

impl Arena {
    fn new() -> Self {
        Self {
            nodes: vec![Building::default()],
        }
    }

    fn child(&mut self, parent: usize, name: &str) -> usize {
        if let Some(&i) = self.nodes[parent].children.get(name) {
            return i;
        }
        let i = self.nodes.len();
        self.nodes.push(Building {
            name: name.to_owned(),
            ..Building::default()
        });
        self.nodes[parent].children.insert(name.to_owned(), i);
        i
    }

    /// Arbre final : enfants triés par temps total, petits nœuds réunis.
    fn finish(&mut self, index: usize, threshold: f64, with_centiles: bool) -> FlameNode {
        let node = &mut self.nodes[index];
        let (p50, p95) = if with_centiles {
            centiles(&mut node.durations)
        } else {
            (0.0, 0.0)
        };
        let mut ids: Vec<usize> = node.children.values().copied().collect();
        let mut out = FlameNode {
            name: std::mem::take(&mut node.name),
            service: std::mem::take(&mut node.service),
            operation: std::mem::take(&mut node.operation),
            total: node.total,
            self_time: node.self_time,
            count: node.count,
            errors: node.errors,
            p50,
            p95,
            children: Vec::new(),
        };
        ids.sort_by(|&a, &b| self.nodes[b].total.total_cmp(&self.nodes[a].total));
        let kept = ids
            .iter()
            .take(MAX_CHILDREN)
            .take_while(|&&id| self.nodes[id].total >= threshold)
            .count();
        // Un seul petit nœud : gardé tel quel plutôt que réuni sous « … ».
        let kept = if ids.len() == kept + 1 {
            ids.len()
        } else {
            kept
        };
        for &id in &ids[..kept] {
            out.children.push(self.finish(id, threshold, with_centiles));
        }
        if kept < ids.len() {
            let rest = &ids[kept..];
            let sum = |f: fn(&Building) -> u64| rest.iter().map(|&i| f(&self.nodes[i])).sum();
            let total: f64 = rest.iter().map(|&i| self.nodes[i].total).sum();
            out.children.push(FlameNode {
                name: OTHERS.to_owned(),
                service: String::new(),
                operation: String::new(),
                total,
                self_time: total,
                count: sum(|n| n.count),
                errors: sum(|n| n.errors),
                p50: 0.0,
                p95: 0.0,
                children: Vec::new(),
            });
        }
        out
    }
}

/// Médiane et 95e centile (méthode du rang le plus proche).
fn centiles(values: &mut [f32]) -> (f64, f64) {
    if values.is_empty() {
        return (0.0, 0.0);
    }
    let mut at = |q: f64| {
        let rank = ((q * values.len() as f64).ceil() as usize).clamp(1, values.len()) - 1;
        let (_, v, _) = values.select_nth_unstable_by(rank, f32::total_cmp);
        f64::from(*v)
    };
    (at(0.5), at(0.95))
}

/// Profil des spans : chaque trace est parcourue de ses racines (span sans parent connu)
/// vers ses feuilles, et chaque chemin de noms cumule durée, temps propre et appels.
pub fn from_spans(spans: &[SpanInput]) -> (FlameNode, Vec<EndpointStats>, usize, usize) {
    // Spans regroupés par trace : un tri des index plutôt qu'une table de listes (des
    // centaines de milliers de traces, souvent d'un seul span).
    let mut order: Vec<usize> = (0..spans.len()).collect();
    order.par_sort_unstable_by(|&a, &b| spans[a].trace_id.cmp(&spans[b].trace_id));
    let mut arena = Arena::new();
    let mut endpoints: FxHashMap<&str, (Vec<f32>, Vec<usize>, u64)> = FxHashMap::default();
    let mut traces = 0;
    let no_children = FxHashMap::default();
    for members in order.chunk_by(|&a, &b| spans[a].trace_id == spans[b].trace_id) {
        traces += 1;
        let mut children: FxHashMap<usize, Vec<usize>> = FxHashMap::default();
        let mut roots = Vec::new();
        if let [single] = members {
            roots.push(*single);
        } else {
            let ids: FxHashMap<&str, usize> = members
                .iter()
                .map(|&i| (spans[i].span_id.as_str(), i))
                .collect();
            for &i in members {
                match ids.get(spans[i].parent_span_id.as_str()) {
                    Some(&parent) if parent != i => children.entry(parent).or_default().push(i),
                    _ => roots.push(i),
                }
            }
        }
        let children = if children.is_empty() {
            &no_children
        } else {
            &children
        };
        for root in roots {
            let span = &spans[root];
            let entry = endpoints.entry(span.name.as_str()).or_default();
            entry.0.push(span.duration as f32);
            entry.1.push(root);
            entry.2 += u64::from(span.error);
            visit(&mut arena, 0, root, spans, children, 0);
            let top = &mut arena.nodes[0];
            top.total += span.duration;
            top.count += 1;
            top.errors += u64::from(span.error);
        }
    }

    let total = arena.nodes[0].total;
    let mut root = arena.finish(0, total * MIN_SHARE, true);
    root.p50 = 0.0;
    root.p95 = 0.0;

    let endpoint_count = endpoints.len();
    let cost = |durations: &[f32]| durations.iter().map(|&d| f64::from(d)).sum::<f64>();
    let mut endpoints: Vec<_> = endpoints.into_iter().collect();
    if endpoints.len() > MAX_ENDPOINTS {
        endpoints.select_nth_unstable_by(MAX_ENDPOINTS - 1, |a, b| {
            cost(&b.1 .0).total_cmp(&cost(&a.1 .0))
        });
        endpoints.truncate(MAX_ENDPOINTS);
    }
    let mut stats: Vec<EndpointStats> = endpoints
        .into_iter()
        .map(|(name, (mut durations, mut roots, errors))| {
            let first = &spans[roots[0]];
            let count = durations.len() as u64;
            let sum: f64 = durations.iter().map(|&d| f64::from(d)).sum();
            let max = durations.iter().copied().fold(0.0_f32, f32::max);
            let (p50, p95) = centiles(&mut durations);
            roots.sort_by(|&a, &b| spans[b].duration.total_cmp(&spans[a].duration));
            EndpointStats {
                name: name.to_owned(),
                service: first.service.clone(),
                operation: first.operation.clone(),
                count,
                errors,
                mean: sum / count as f64,
                p50,
                p95,
                max: f64::from(max),
                slowest: roots
                    .iter()
                    .take(SLOWEST)
                    .map(|&i| {
                        let s = &spans[i];
                        SpanRef {
                            source: s.source,
                            index: s.index,
                            position: s.position,
                            start: s.start,
                            duration: s.duration,
                            error: s.error,
                        }
                    })
                    .collect(),
            }
        })
        .collect();
    // Les endpoints qui coûtent le plus au total d'abord.
    stats.sort_by(|a, b| (b.mean * b.count as f64).total_cmp(&(a.mean * a.count as f64)));
    (root, stats, traces, endpoint_count)
}

fn visit(
    arena: &mut Arena,
    parent: usize,
    span: usize,
    spans: &[SpanInput],
    children: &FxHashMap<usize, Vec<usize>>,
    depth: usize,
) {
    let s = &spans[span];
    let node = arena.child(parent, &s.name);
    let kids = children.get(&span).map_or(&[][..], Vec::as_slice);
    // Temps propre : la durée moins celle des enfants (bornée à zéro : des enfants
    // parallèles peuvent durer plus longtemps, au total, que leur parent).
    let inner: f64 = kids.iter().map(|&k| spans[k].duration).sum();
    {
        let n = &mut arena.nodes[node];
        if n.service.is_empty() {
            n.service.clone_from(&s.service);
            n.operation.clone_from(&s.operation);
        }
        n.total += s.duration;
        n.self_time += (s.duration - inner).max(0.0);
        n.count += 1;
        n.errors += u64::from(s.error);
        n.durations.push(s.duration as f32);
    }
    if depth < MAX_DEPTH {
        for &kid in kids {
            visit(arena, node, kid, spans, children, depth + 1);
        }
    }
}

/// Profil des piles échantillonnées : chaque cadre de la pile cumule le poids de
/// l'échantillon, la feuille en compte aussi le temps propre.
pub fn from_samples(samples: &[SampleInput]) -> FlameNode {
    let mut arena = Arena::new();
    for sample in samples {
        let mut node = 0;
        arena.nodes[0].total += sample.weight;
        arena.nodes[0].count += sample.count;
        for frame in sample.frames.iter().take(MAX_DEPTH * 4) {
            node = arena.child(node, frame);
            let n = &mut arena.nodes[node];
            n.total += sample.weight;
            n.count += sample.count;
        }
        arena.nodes[node].self_time += sample.weight;
    }
    let total = arena.nodes[0].total;
    arena.finish(0, total * MIN_SHARE, false)
}

/// Cadres d'une pile « repliée » (`main;Service.Load;SqlCommand.Execute`), racine d'abord.
pub fn split_stack(stack: &str) -> Vec<String> {
    stack
        .split(';')
        .map(str::trim)
        .filter(|f| !f.is_empty())
        .map(str::to_owned)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn span(trace: &str, id: &str, parent: &str, name: &str, duration: f64) -> SpanInput {
        SpanInput {
            trace_id: trace.into(),
            span_id: id.into(),
            parent_span_id: parent.into(),
            name: name.into(),
            service: "api".into(),
            operation: "http".into(),
            error: name.contains("FAIL"),
            start: 0,
            duration,
            source: 0,
            index: id.len() as u32,
            position: None,
        }
    }

    fn find<'a>(node: &'a FlameNode, path: &[&str]) -> &'a FlameNode {
        path.iter().fold(node, |n, name| {
            n.children
                .iter()
                .find(|c| c.name == *name)
                .unwrap_or_else(|| panic!("{name} absent de {}", n.name))
        })
    }

    #[test]
    fn cumulates_spans_by_call_path() {
        let spans = vec![
            span("t1", "a", "", "GET /orders", 100.0),
            span("t1", "b", "a", "OrderService.Load", 70.0),
            span("t1", "c", "b", "SELECT orders", 50.0),
            span("t2", "d", "", "GET /orders", 300.0),
            span("t2", "e", "d", "OrderService.Load", 250.0),
            span("t2", "f", "e", "SELECT orders", 200.0),
            span("t2", "g", "e", "SELECT items", 40.0),
            // Parent inconnu (hors de la vue filtrée) : le span devient une racine.
            span("t3", "h", "absent", "GET /FAIL", 10.0),
        ];
        let (root, endpoints, traces, _) = from_spans(&spans);
        assert_eq!(traces, 3);
        assert_eq!(root.total, 410.0);
        assert_eq!(root.count, 3);
        let get = find(&root, &["GET /orders"]);
        assert_eq!((get.total, get.count), (400.0, 2));
        assert_eq!(get.self_time, 30.0 + 50.0);
        let load = find(&root, &["GET /orders", "OrderService.Load"]);
        assert_eq!(load.self_time, 20.0 + 10.0);
        let select = find(
            &root,
            &["GET /orders", "OrderService.Load", "SELECT orders"],
        );
        assert_eq!(
            (select.total, select.count, select.p50, select.p95),
            (250.0, 2, 50.0, 200.0)
        );
        // Enfants triés par temps total.
        assert_eq!(load.children[0].name, "SELECT orders");

        assert_eq!(endpoints[0].name, "GET /orders");
        assert_eq!(endpoints[0].mean, 200.0);
        assert_eq!(endpoints[0].max, 300.0);
        assert_eq!(endpoints[0].slowest[0].duration, 300.0);
        assert_eq!(endpoints[1].errors, 1);
    }

    #[test]
    fn keeps_the_costliest_endpoints() {
        // Des noms variables (messages rendus) : un endpoint par span.
        let spans: Vec<SpanInput> = (0..MAX_ENDPOINTS + 20)
            .map(|i| span(&format!("t{i}"), "a", "", &format!("GET /{i}"), i as f64))
            .collect();
        let (_, endpoints, traces, count) = from_spans(&spans);
        assert_eq!((traces, count), (MAX_ENDPOINTS + 20, MAX_ENDPOINTS + 20));
        assert_eq!(endpoints.len(), MAX_ENDPOINTS);
        assert_eq!(endpoints[0].name, format!("GET /{}", MAX_ENDPOINTS + 19));
        assert!(endpoints.iter().all(|e| e.mean >= 20.0));
    }

    #[test]
    fn groups_small_nodes_and_survives_cycles() {
        let mut spans = vec![span("t", "root", "", "job", 100_000.0)];
        for i in 0..200 {
            spans.push(span(
                "t",
                &format!("s{i}"),
                "root",
                &format!("SELECT {i}"),
                1.0,
            ));
        }
        // Cycle : x → y → x.
        spans.push(span("u", "x", "y", "loop", 1.0));
        spans.push(span("u", "y", "x", "loop", 1.0));
        let (root, _, _, _) = from_spans(&spans);
        let job = find(&root, &["job"]);
        assert_eq!(job.children.len(), 1);
        assert_eq!(job.children[0].name, OTHERS);
        assert_eq!(job.children[0].count, 200);
        // Le cycle n'a pas de racine : ignoré, sans boucle infinie.
        assert!(root.children.iter().all(|c| c.name != "loop"));
    }

    #[test]
    fn cumulates_sampled_stacks() {
        let samples = [
            ("main;Load;Query", 3.0),
            ("main;Load;Query", 2.0),
            ("main;Load", 1.0),
            ("main;Render", 4.0),
        ]
        .map(|(stack, weight)| SampleInput {
            frames: split_stack(stack),
            weight,
            count: 1,
        });
        let root = from_samples(&samples);
        assert_eq!(root.total, 10.0);
        let load = find(&root, &["main", "Load"]);
        assert_eq!((load.total, load.self_time, load.count), (6.0, 1.0, 3));
        assert_eq!(find(&root, &["main", "Load", "Query"]).self_time, 5.0);
        assert_eq!(find(&root, &["main"]).children[0].name, "Load");
    }
}
