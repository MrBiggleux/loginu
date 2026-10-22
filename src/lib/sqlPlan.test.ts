import { describe, expect, it } from 'vitest';
import { hottest, planMetric, planRows, prettyRaw } from './sqlPlan';
import type { ExecutionPlan, PlanNode } from './types';

const node = (id: number, parent: number | null, patch: Partial<PlanNode> = {}): PlanNode => ({
  id,
  parent,
  operation: `op${id}`,
  object: '',
  detail: '',
  warnings: [],
  extra: {},
  ...patch,
});

const plan = (nodes: PlanNode[]): ExecutionPlan => ({
  nodes,
  raw: '[{"Plan":{}}]',
  rawFormat: 'json',
  warnings: [],
});

describe('plans d’exécution', () => {
  const p = plan([
    node(0, null, { cost: 100, actualMs: 10, estimatedRows: 5, actualRows: 4 }),
    node(1, 0, { cost: 90, actualMs: 2, estimatedRows: 10, actualRows: 1000 }),
    node(2, 1, { cost: 30, actualMs: 1 }),
    node(3, 0, { cost: 5, actualMs: 7 }),
  ]);

  it('calcule la part propre de chaque nœud, au temps réel s’il est connu', () => {
    expect(planMetric(p)).toBe('time');
    const rows = planRows(p, 'time');
    expect(rows.map((r) => [r.node.id, r.depth])).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
      [3, 1],
    ]);
    // 10 ms au total, dont 2 + 7 dans les enfants : 1 ms propre.
    expect(rows.map((r) => r.self)).toEqual([1, 1, 1, 7]);
    expect(rows[3].share).toBeCloseTo(0.7);
    expect(hottest(rows)).toBe(3);
    const byCost = planRows(p, 'cost');
    expect(byCost.map((r) => r.self)).toEqual([5, 60, 30, 5]);
    expect(hottest(byCost)).toBe(1);
  });

  it('signale les estimations très éloignées et replie les sous-arbres', () => {
    const rows = planRows(p, 'cost');
    expect(rows[1].misestimate).toBe(100);
    expect(rows[0].misestimate).toBeCloseTo(1.25);
    expect(rows[2].misestimate).toBeNull();
    expect(planRows(p, 'cost', new Set([1])).map((r) => r.node.id)).toEqual([0, 1, 3]);
    expect(planMetric(plan([node(0, null, { cost: 1 })]))).toBe('cost');
  });

  it('met en forme le plan brut', () => {
    expect(prettyRaw(p)).toBe('[\n  {\n    "Plan": {}\n  }\n]');
    expect(prettyRaw({ ...p, rawFormat: 'text', raw: 'Plan hash' })).toBe('Plan hash');
  });
});
