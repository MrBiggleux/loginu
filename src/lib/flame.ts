// Profil de la vue (flame graph) : construction (moteur de démonstration, même règle que
// `crates/loginu-core/src/flame.rs`) et mise en page du flame graph. Fonctions pures.

import type { EndpointStats, FlameNode } from './types';

const MAX_DEPTH = 64;
const MAX_CHILDREN = 60;
const MIN_SHARE = 0.0005;
const SLOWEST = 8;
/** Endpoints détaillés au plus (comme `MAX_ENDPOINTS` du moteur). */
export const MAX_ENDPOINTS = 500;
/** Nœud qui réunit les petits nœuds d'un même parent. */
export const OTHERS = '…';

export interface SpanInput {
  traceId: string;
  spanId: string;
  parentSpanId: string;
  name: string;
  service: string;
  operation: string;
  error: boolean;
  start: number;
  duration: number;
  source: number;
  index: number;
  position: number | null;
}

interface Building {
  node: FlameNode;
  durations: number[];
  children: Map<string, Building>;
}

const building = (name: string): Building => ({
  node: {
    name,
    service: '',
    operation: '',
    total: 0,
    selfTime: 0,
    count: 0,
    errors: 0,
    p50: 0,
    p95: 0,
    children: [],
  },
  durations: [],
  children: new Map(),
});

function childOf(parent: Building, name: string) {
  let child = parent.children.get(name);
  if (!child) parent.children.set(name, (child = building(name)));
  return child;
}

/** Médiane et 95e centile (rang le plus proche). */
export function centiles(values: number[]): [number, number] {
  if (!values.length) return [0, 0];
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) =>
    sorted[Math.min(sorted.length, Math.max(1, Math.ceil(q * sorted.length))) - 1];
  return [at(0.5), at(0.95)];
}

/** Arbre final : enfants triés par temps total, petits nœuds réunis sous « … ». */
function finish(b: Building, threshold: number, withCentiles: boolean): FlameNode {
  const node = { ...b.node };
  if (withCentiles) [node.p50, node.p95] = centiles(b.durations);
  const kids = [...b.children.values()].sort((x, y) => y.node.total - x.node.total);
  let kept = 0;
  while (kept < kids.length && kept < MAX_CHILDREN && kids[kept].node.total >= threshold) kept++;
  if (kids.length === kept + 1) kept = kids.length;
  node.children = kids.slice(0, kept).map((k) => finish(k, threshold, withCentiles));
  const rest = kids.slice(kept);
  if (rest.length) {
    const total = rest.reduce((s, k) => s + k.node.total, 0);
    node.children.push({
      ...building(OTHERS).node,
      total,
      selfTime: total,
      count: rest.reduce((s, k) => s + k.node.count, 0),
      errors: rest.reduce((s, k) => s + k.node.errors, 0),
    });
  }
  return node;
}

/** Spans cumulés par chemin d'appel (racine → feuilles de chaque trace), et par endpoint. */
export function flameFromSpans(spans: SpanInput[]) {
  const byTrace = new Map<string, SpanInput[]>();
  for (const span of spans) {
    const list = byTrace.get(span.traceId);
    if (list) list.push(span);
    else byTrace.set(span.traceId, [span]);
  }
  const top = building('');
  const endpoints = new Map<string, SpanInput[]>();
  const visit = (
    parent: Building,
    span: SpanInput,
    kids: Map<SpanInput, SpanInput[]>,
    depth: number,
  ) => {
    const b = childOf(parent, span.name);
    const children = kids.get(span) ?? [];
    const inner = children.reduce((s, k) => s + k.duration, 0);
    if (!b.node.service) {
      b.node.service = span.service;
      b.node.operation = span.operation;
    }
    b.node.total += span.duration;
    b.node.selfTime += Math.max(0, span.duration - inner);
    b.node.count += 1;
    b.node.errors += span.error ? 1 : 0;
    b.durations.push(span.duration);
    if (depth < MAX_DEPTH) for (const kid of children) visit(b, kid, kids, depth + 1);
  };
  for (const members of byTrace.values()) {
    const ids = new Map(members.map((s) => [s.spanId, s]));
    const kids = new Map<SpanInput, SpanInput[]>();
    const roots: SpanInput[] = [];
    for (const span of members) {
      const parent = ids.get(span.parentSpanId);
      if (parent && parent !== span) kids.set(parent, [...(kids.get(parent) ?? []), span]);
      else roots.push(span);
    }
    for (const root of roots) {
      endpoints.set(root.name, [...(endpoints.get(root.name) ?? []), root]);
      visit(top, root, kids, 0);
      top.node.total += root.duration;
      top.node.count += 1;
      top.node.errors += root.error ? 1 : 0;
    }
  }
  const root = finish(top, top.node.total * MIN_SHARE, true);
  root.p50 = root.p95 = 0;
  const stats: EndpointStats[] = [...endpoints.entries()].map(([name, list]) => {
    const durations = list.map((s) => s.duration);
    const [p50, p95] = centiles(durations);
    return {
      name,
      service: list[0].service,
      operation: list[0].operation,
      count: list.length,
      errors: list.filter((s) => s.error).length,
      mean: durations.reduce((a, b) => a + b, 0) / list.length,
      p50,
      p95,
      max: Math.max(...durations),
      slowest: [...list]
        .sort((a, b) => b.duration - a.duration)
        .slice(0, SLOWEST)
        .map(({ source, index, position, start, duration, error }) => ({
          source,
          index,
          position,
          start,
          duration,
          error,
        })),
    };
  });
  stats.sort((a, b) => b.mean * b.count - a.mean * a.count);
  return {
    root,
    // Comme le moteur : les plus coûteux seulement (noms variables : un endpoint par span).
    endpoints: stats.slice(0, MAX_ENDPOINTS),
    endpointCount: stats.length,
    traces: byTrace.size,
  };
}

/** Piles échantillonnées (cadres de la racine à la feuille) cumulées. */
export function flameFromSamples(
  samples: { frames: string[]; weight: number; count?: number }[],
): FlameNode {
  const top = building('');
  for (const { frames, weight, count = 1 } of samples) {
    let b = top;
    top.node.total += weight;
    top.node.count += count;
    for (const frame of frames) {
      b = childOf(b, frame);
      b.node.total += weight;
      b.node.count += count;
    }
    b.node.selfTime += weight;
  }
  return finish(top, top.node.total * MIN_SHARE, false);
}

/** Cadres d'une pile repliée (`main;Load;Query`), racine d'abord. */
export const splitStack = (stack: string) =>
  stack
    .split(';')
    .map((f) => f.trim())
    .filter(Boolean);

// --- Mise en page -----------------------------------------------------------------

/** Rectangle d'un nœud du flame graph, en fractions de la largeur. */
export interface FlameRect {
  node: FlameNode;
  /** Chemin depuis la racine (indices des enfants), clé stable du nœud. */
  path: string;
  depth: number;
  x: number;
  width: number;
}

/** Nœud au bout d'un chemin (`"0.2.1"`), et ses ancêtres. */
export function nodeAt(root: FlameNode, path: string): FlameNode[] {
  const chain = [root];
  if (!path) return chain;
  for (const i of path.split('.').map(Number)) {
    const next = chain[chain.length - 1].children[i];
    if (!next) break;
    chain.push(next);
  }
  return chain;
}

/**
 * Rectangles du flame graph, la racine en haut. Zoom sur `focus` : le nœud prend toute
 * la largeur, ses ancêtres aussi (pour remonter d'un clic), ses descendants à l'échelle ;
 * les nœuds plus étroits que `minWidth` (fraction) sont omis.
 */
export function flameLayout(root: FlameNode, focus: string, minWidth: number): FlameRect[] {
  const chain = nodeAt(root, focus);
  const rects: FlameRect[] = [];
  const focusPath = focus ? focus.split('.') : [];
  chain.forEach((node, depth) => {
    rects.push({ node, path: focusPath.slice(0, depth).join('.'), depth, x: 0, width: 1 });
  });
  const base = chain[chain.length - 1];
  const scale = base.total > 0 ? 1 / base.total : 0;
  const walk = (node: FlameNode, path: string, depth: number, x: number) => {
    let offset = x;
    node.children.forEach((child, i) => {
      const width = child.total * scale;
      const childPath = path ? `${path}.${i}` : String(i);
      if (width >= minWidth) {
        rects.push({ node: child, path: childPath, depth, x: offset, width });
        walk(child, childPath, depth + 1, offset);
      }
      offset += width;
    });
  };
  walk(base, focusPath.join('.'), chain.length, 0);
  return rects;
}

/** Le nœud ou l'un de ses descendants correspond à la recherche (sans casse). */
export const nameMatches = (node: FlameNode, search: string) =>
  !!search && node.name.toLowerCase().includes(search.toLowerCase());

/** Part totale des nœuds correspondant à la recherche (sans compter deux fois un chemin). */
export function matchedShare(root: FlameNode, search: string): number {
  if (!search || root.total <= 0) return 0;
  const sum = (node: FlameNode): number =>
    nameMatches(node, search) ? node.total : node.children.reduce((s, c) => s + sum(c), 0);
  return root.children.reduce((s, c) => s + sum(c), 0) / root.total;
}

/** Chemin le plus coûteux : à chaque niveau, l'enfant au plus grand temps total. */
export function hottestPath(root: FlameNode): string[] {
  const paths: string[] = [];
  let node = root;
  let path = '';
  while (node.children.length) {
    const i = node.children.reduce((best, c, j, all) => (c.total > all[best].total ? j : best), 0);
    path = path ? `${path}.${i}` : String(i);
    paths.push(path);
    node = node.children[i];
  }
  return paths;
}

/** Couleur stable d'un service : une des couleurs de sources, d'après un hachage du nom. */
export function serviceColor(service: string, colors: number): number {
  let h = 0;
  for (const c of service) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h) % colors;
}

/** Noms des nœuds d'un chemin d'indices (`"0.2"` → `["GET /orders", "Load"]`). */
export const pathNames = (root: FlameNode, path: string) =>
  nodeAt(root, path)
    .slice(1)
    .map((n) => n.name);

/**
 * Chemin d'indices d'une suite de noms : le zoom et les branches dépliées survivent aux
 * mises à jour du profil (nouvelles lignes), qui changent l'ordre des enfants. S'arrête au
 * premier nom absent.
 */
export function resolveNames(root: FlameNode, names: string[]): string {
  const indices: number[] = [];
  let node = root;
  for (const name of names) {
    const i = node.children.findIndex((c) => c.name === name);
    if (i < 0) break;
    indices.push(i);
    node = node.children[i];
  }
  return indices.join('.');
}
