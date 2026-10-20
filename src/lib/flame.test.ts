import { describe, expect, it } from 'vitest';
import {
  flameFromSamples,
  flameFromSpans,
  flameLayout,
  hottestPath,
  matchedShare,
  nodeAt,
  OTHERS,
  splitStack,
  type SpanInput,
} from './flame';
import type { FlameNode } from './types';

const span = (trace: string, id: string, parent: string, name: string, duration: number) =>
  ({
    traceId: trace,
    spanId: id,
    parentSpanId: parent,
    name,
    service: 'api',
    operation: 'http',
    error: name.includes('FAIL'),
    start: 0,
    duration,
    source: 0,
    index: 0,
    position: null,
  }) satisfies SpanInput;

const child = (node: FlameNode, ...path: string[]) =>
  path.reduce((n, name) => n.children.find((c) => c.name === name)!, node);

describe('profil des traces', () => {
  const spans = [
    span('t1', 'a', '', 'GET /orders', 100),
    span('t1', 'b', 'a', 'Load', 70),
    span('t1', 'c', 'b', 'SELECT orders', 50),
    span('t2', 'd', '', 'GET /orders', 300),
    span('t2', 'e', 'd', 'Load', 250),
    span('t2', 'f', 'e', 'SELECT orders', 200),
    span('t3', 'g', 'absent', 'GET /FAIL', 10),
  ];

  it('cumule les spans par chemin d’appel (même règle que le moteur)', () => {
    const { root, endpoints, traces } = flameFromSpans(spans);
    expect(traces).toBe(3);
    expect(root.total).toBe(410);
    const get = child(root, 'GET /orders');
    expect([get.total, get.selfTime, get.count]).toEqual([400, 80, 2]);
    const select = child(root, 'GET /orders', 'Load', 'SELECT orders');
    expect([select.p50, select.p95]).toEqual([50, 200]);
    expect(endpoints[0]).toMatchObject({ name: 'GET /orders', mean: 200, max: 300 });
    expect(endpoints[0].slowest[0].duration).toBe(300);
    expect(endpoints[1].errors).toBe(1);
  });

  it('réunit les petits nœuds sous « … »', () => {
    const many = [span('t', 'r', '', 'job', 100_000)];
    for (let i = 0; i < 200; i++) many.push(span('t', `s${i}`, 'r', `SELECT ${i}`, 1));
    const job = child(flameFromSpans(many).root, 'job');
    expect(job.children).toHaveLength(1);
    expect(job.children[0]).toMatchObject({ name: OTHERS, count: 200 });
  });
});

describe('profil CPU', () => {
  it('cumule les piles échantillonnées', () => {
    const root = flameFromSamples(
      [
        ['main;Load;Query', 3],
        ['main;Load', 1],
        ['main;Render', 4],
      ].map(([stack, weight]) => ({
        frames: splitStack(stack as string),
        weight: weight as number,
      })),
    );
    expect(root.total).toBe(8);
    expect(child(root, 'main', 'Load')).toMatchObject({ total: 4, selfTime: 1, count: 2 });
    expect(hottestPath(root)).toEqual(['0', '0.0', '0.0.0']);
  });
});

describe('mise en page du flame graph', () => {
  const root = flameFromSamples(
    [
      ['main;A;A1', 6],
      ['main;A;A2', 2],
      ['main;B', 2],
    ].map(([stack, weight]) => ({ frames: splitStack(stack as string), weight: weight as number })),
  );

  it('place les enfants côte à côte, à la largeur de leur temps', () => {
    const rects = flameLayout(root, '', 0);
    const at = (name: string) => rects.find((r) => r.node.name === name)!;
    expect(at('main')).toMatchObject({ depth: 1, x: 0, width: 1 });
    expect(at('A')).toMatchObject({ depth: 2, x: 0, width: 0.8 });
    expect(at('B').x).toBeCloseTo(0.8);
    expect(at('A2')).toMatchObject({ depth: 3 });
    expect(at('A2').x).toBeCloseTo(0.6);
  });

  it('zoome sur un nœud : il prend toute la largeur, ses ancêtres restent au-dessus', () => {
    const rects = flameLayout(root, '0.0', 0);
    expect(nodeAt(root, '0.0').map((n) => n.name)).toEqual(['', 'main', 'A']);
    expect(rects.filter((r) => r.width === 1).map((r) => r.node.name)).toEqual(['', 'main', 'A']);
    expect(rects.find((r) => r.node.name === 'A1')!.width).toBeCloseTo(0.75);
    expect(rects.some((r) => r.node.name === 'B')).toBe(false);
  });

  it('omet les nœuds trop étroits et mesure la part trouvée par la recherche', () => {
    expect(flameLayout(root, '', 0.25).some((r) => r.node.name === 'A2')).toBe(false);
    expect(matchedShare(root, 'a')).toBeCloseTo(1); // « main » contient « a »
    expect(matchedShare(root, 'A1')).toBeCloseTo(0.6);
  });
});
