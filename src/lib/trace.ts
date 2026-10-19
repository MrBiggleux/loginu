// Cascade d'une trace : arbre des spans, lignes affichées, bornes, chemin critique,
// graduations. Fonctions pures, testées à part (`trace.test.ts`).
import type { Trace, TraceLog, TraceSpan } from './types';

/** Identifiant d'un évènement dans la vue (deux sources peuvent avoir le même `spanId`). */
export const spanKey = (span: Pick<TraceSpan, 'source' | 'index'>) =>
  `${span.source}:${span.index}`;

export interface SpanNode {
  span: TraceSpan;
  children: SpanNode[];
}

const byStart = (a: SpanNode, b: SpanNode) =>
  a.span.start - b.span.start || b.span.duration - a.span.duration;

/**
 * Arbre des spans d'après `parentSpanId`. Un span dont le parent n'est pas dans la trace
 * (span racine, ou parent pas encore reçu) est une racine. Frères rangés par début.
 */
export function buildTree(spans: TraceSpan[]): SpanNode[] {
  const nodes = new Map<string, SpanNode>();
  for (const span of spans) nodes.set(span.spanId, { span, children: [] });
  const roots: SpanNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.span.parentSpanId && nodes.get(node.span.parentSpanId);
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }
  const sort = (list: SpanNode[]) => {
    list.sort(byStart);
    list.forEach((n) => sort(n.children));
  };
  sort(roots);
  return roots;
}

export interface TraceRow {
  span: TraceSpan;
  depth: number;
  hasChildren: boolean;
  collapsed: boolean;
}

/** Lignes affichées, en profondeur d'abord ; les enfants d'un span replié sont masqués. */
export function visibleRows(roots: SpanNode[], collapsed: ReadonlySet<string>): TraceRow[] {
  const rows: TraceRow[] = [];
  const walk = (node: SpanNode, depth: number) => {
    const key = spanKey(node.span);
    const isCollapsed = collapsed.has(key);
    rows.push({
      span: node.span,
      depth,
      hasChildren: node.children.length > 0,
      collapsed: isCollapsed,
    });
    if (!isCollapsed) node.children.forEach((child) => walk(child, depth + 1));
  };
  roots.forEach((root) => walk(root, 0));
  return rows;
}

/** Début et durée totale de la trace (spans et logs), au moins 1 ms. */
export function traceBounds(trace: Trace) {
  let start = Infinity;
  let end = -Infinity;
  for (const s of trace.spans) {
    start = Math.min(start, s.start);
    end = Math.max(end, s.start + s.duration);
  }
  for (const l of trace.logs) {
    if (l.ts === null) continue;
    start = Math.min(start, l.ts);
    end = Math.max(end, l.ts);
  }
  if (!Number.isFinite(start)) return { start: 0, total: 1 };
  return { start, total: Math.max(end - start, 1) };
}

/**
 * Chemin critique : la suite de spans qui détermine la durée totale. Depuis chaque racine,
 * on remonte le temps : l'enfant qui finit le plus tard (avant la borne courante) est
 * critique, puis la borne devient son début, et ainsi de suite ; même chose dans chacun.
 */
export function criticalPath(roots: SpanNode[]): Set<string> {
  const path = new Set<string>();
  const end = (n: SpanNode) => n.span.start + n.span.duration;
  const visit = (node: SpanNode) => {
    path.add(spanKey(node.span));
    let bound = end(node);
    const children = [...node.children].sort((a, b) => end(b) - end(a));
    for (const child of children) {
      if (end(child) <= bound + 0.001 && child.span.start >= node.span.start - 0.001) {
        visit(child);
        bound = child.span.start;
      }
    }
  };
  // Racine la plus longue d'abord : c'est elle qui fait la durée de la trace.
  const longest = [...roots].sort((a, b) => end(b) - end(a))[0];
  if (longest) visit(longest);
  return path;
}

/**
 * Logs rangés sur la ligne de leur span ; quand ce span est masqué (branche repliée), sur
 * celle de son plus proche ancêtre affiché. Les autres vont sur la ligne « Logs ».
 */
export function logsByRow(trace: Trace, rows: TraceRow[]) {
  const visible = new Set(rows.map((r) => r.span.spanId));
  const parentOf = new Map(trace.spans.map((s) => [s.spanId, s.parentSpanId]));
  const byRow = new Map<string, TraceLog[]>();
  const loose: TraceLog[] = [];
  for (const log of trace.logs) {
    let id = log.spanId;
    const seen = new Set<string>();
    while (id && !visible.has(id) && !seen.has(id)) {
      seen.add(id);
      id = parentOf.get(id) ?? '';
    }
    if (id && visible.has(id)) {
      byRow.set(id, [...(byRow.get(id) ?? []), log]);
    } else {
      loose.push(log);
    }
  }
  return { byRow, loose };
}

/** Graduations « rondes » (1, 2 ou 5 × 10ⁿ ms) : environ `count` sur la durée totale. */
export function ticks(total: number, count = 5): number[] {
  const raw = total / Math.max(count, 1);
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let t = 0; t <= total + step * 0.001; t += step) out.push(Number(t.toPrecision(12)));
  return out;
}

/** Type d'opération affiché (couleur de la barre) : HTTP, SQL, RPC, messages, interne. */
export function operationOf(span: TraceSpan): 'http' | 'db' | 'rpc' | 'messaging' | 'internal' {
  const op = span.operation;
  return op === 'http' || op === 'db' || op === 'rpc' || op === 'messaging' ? op : 'internal';
}

/** Span en erreur : statut d'erreur, ou niveau ERROR (réponse HTTP 5xx). */
export const isError = (span: TraceSpan) =>
  span.status === 'error' || span.level === 'ERROR' || span.level === 'FATAL';
