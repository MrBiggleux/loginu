import { describe, expect, it } from 'vitest';
import {
  buildTree,
  criticalPath,
  logsByRow,
  spanKey,
  ticks,
  traceBounds,
  visibleRows,
} from './trace';
import type { Trace, TraceLog, TraceSpan } from './types';

let next = 0;
const span = (spanId: string, parent: string, start: number, duration: number): TraceSpan => ({
  source: 0,
  index: next++,
  position: null,
  spanId,
  parentSpanId: parent,
  name: spanId,
  service: 'api',
  kind: '',
  operation: '',
  status: '',
  level: 'INFO',
  start,
  duration,
  attributes: [],
});
const log = (spanId: string, ts: number): TraceLog => ({
  source: 0,
  index: next++,
  position: null,
  spanId,
  ts,
  level: 'INFO',
  message: `log ${spanId}`,
});

// GET (0 → 100) : SQL (5 → 25), puis appel HTTP (30 → 90) qui contient un cache (40 → 45).
const get = span('get', '', 0, 100);
const sql = span('sql', 'get', 5, 20);
const http = span('http', 'get', 30, 60);
const cache = span('cache', 'http', 40, 5);
const orphan = span('orphan', 'inconnu', 50, 10);
const trace: Trace = {
  traceId: 't',
  spans: [cache, http, sql, get, orphan],
  logs: [log('cache', 42), log('', 120), log('sql', 10)],
  truncated: false,
};

describe('cascade d’une trace', () => {
  const roots = buildTree(trace.spans);

  it('construit l’arbre et range les frères par début', () => {
    expect(roots.map((r) => r.span.spanId)).toEqual(['get', 'orphan']);
    expect(roots[0].children.map((c) => c.span.spanId)).toEqual(['sql', 'http']);
    const rows = visibleRows(roots, new Set());
    expect(rows.map((r) => `${r.depth}:${r.span.spanId}`)).toEqual([
      '0:get',
      '1:sql',
      '1:http',
      '2:cache',
      '0:orphan',
    ]);
  });

  it('masque les enfants d’une branche repliée et y range leurs logs', () => {
    const rows = visibleRows(roots, new Set([spanKey(http)]));
    expect(rows.map((r) => r.span.spanId)).toEqual(['get', 'sql', 'http', 'orphan']);
    expect(rows[2].collapsed).toBe(true);
    const { byRow, loose } = logsByRow(trace, rows);
    expect(byRow.get('http')?.map((l) => l.ts)).toEqual([42]);
    expect(byRow.get('sql')?.map((l) => l.ts)).toEqual([10]);
    expect(loose.map((l) => l.ts)).toEqual([120]);
  });

  it('mesure la trace, logs compris', () => {
    expect(traceBounds(trace)).toEqual({ start: 0, total: 120 });
    expect(traceBounds({ ...trace, spans: [], logs: [] })).toEqual({ start: 0, total: 1 });
  });

  it('trouve le chemin critique', () => {
    const path = criticalPath(roots);
    // L'appel HTTP finit le plus tard, puis le SQL, qui finit avant son début.
    expect([...path].sort()).toEqual([get, sql, http, cache].map(spanKey).sort());
  });

  it('gradue la ligne de temps avec des pas ronds', () => {
    expect(ticks(100)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(ticks(182.4)).toEqual([0, 50, 100, 150]);
    expect(ticks(3.5)).toEqual([0, 1, 2, 3]);
  });
});
