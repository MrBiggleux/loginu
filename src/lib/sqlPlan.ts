// Plans d'exécution SQL (Explain) : arbre, part propre de chaque nœud, nœud le plus coûteux,
// estimations très éloignées de la réalité. Fonctions pures, testées à part
// (`sqlPlan.test.ts`). Les plans sont lus par le compagnon (`loginu-dotnet sql`).

import type { ExecutionPlan, PlanNode } from './types';

export interface PlanRow {
  node: PlanNode;
  depth: number;
  hasChildren: boolean;
  /** Part propre (hors enfants) de la mesure choisie, de 0 à 1 du total du plan. */
  share: number;
  /** Mesure propre (coût ou ms), hors enfants. */
  self: number;
  /** Rapport entre lignes réelles et estimées (≥ 1, dans un sens ou l'autre), si connu. */
  misestimate: number | null;
}

/** Mesure des barres : le temps réel s'il est connu (plan réel), sinon le coût estimé. */
export type PlanMetric = 'time' | 'cost';

export const planMetric = (plan: ExecutionPlan): PlanMetric =>
  plan.nodes.some((n) => n.actualMs !== undefined) ? 'time' : 'cost';

const value = (node: PlanNode, metric: PlanMetric) =>
  (metric === 'time' ? node.actualMs : node.cost) ?? 0;

/** Écart d'estimation à partir duquel un nœud est signalé. */
export const MISESTIMATE = 10;

/**
 * Lignes de l'arbre dans l'ordre d'affichage (parent puis enfants), sans les sous-arbres
 * repliés (`folded` : ids). La part propre d'un nœud est sa mesure moins celle de ses
 * enfants (les bases cumulent), rapportée au total du plan.
 */
export function planRows(
  plan: ExecutionPlan,
  metric: PlanMetric,
  folded: Set<number> = new Set(),
): PlanRow[] {
  const children = new Map<number | null, PlanNode[]>();
  const ids = new Set(plan.nodes.map((n) => n.id));
  for (const node of plan.nodes) {
    // Parent inconnu (plan incomplet) : à la racine.
    const parent = node.parent !== null && ids.has(node.parent) ? node.parent : null;
    children.set(parent, [...(children.get(parent) ?? []), node]);
  }
  const roots = children.get(null) ?? [];
  const total = roots.reduce((sum, n) => sum + value(n, metric), 0);
  const rows: PlanRow[] = [];
  const walk = (node: PlanNode, depth: number) => {
    const kids = children.get(node.id) ?? [];
    const self = Math.max(0, value(node, metric) - kids.reduce((s, k) => s + value(k, metric), 0));
    const { estimatedRows: est, actualRows: act } = node;
    const misestimate =
      est !== undefined && act !== undefined
        ? Math.max(act, 1) / Math.max(est, 1) >= 1
          ? Math.max(act, 1) / Math.max(est, 1)
          : Math.max(est, 1) / Math.max(act, 1)
        : null;
    rows.push({
      node,
      depth,
      hasChildren: kids.length > 0,
      share: total > 0 ? self / total : 0,
      self,
      misestimate,
    });
    if (!folded.has(node.id)) kids.forEach((k) => walk(k, depth + 1));
  };
  roots.forEach((r) => walk(r, 0));
  return rows;
}

/** Nœud dont la part propre est la plus grande (le point chaud du plan). */
export function hottest(rows: PlanRow[]): number | null {
  const best = rows.reduce<PlanRow | null>((a, r) => (!a || r.share > a.share ? r : a), null);
  return best && best.share > 0 ? best.node.id : null;
}

/** Plan brut lisible : JSON indenté, XML tel quel, texte tel quel. */
export function prettyRaw(plan: ExecutionPlan): string {
  if (plan.rawFormat !== 'json') return plan.raw;
  try {
    return JSON.stringify(JSON.parse(plan.raw), null, 2);
  } catch {
    return plan.raw;
  }
}
