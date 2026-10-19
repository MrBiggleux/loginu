import { isGroupOpen, type ViewTab } from '../store/views';
import type { Span } from './types';

/** Liste « à plat » d'une vue groupée : un en-tête par groupe, suivi de ses lignes s'il est déplié. */
export interface GroupLayout {
  /** Position de l'en-tête de chaque groupe. */
  starts: number[];
  open: boolean[];
  count: number;
}

export function groupLayout(tab: ViewTab): GroupLayout {
  const starts: number[] = [];
  const open: boolean[] = [];
  let count = 0;
  for (const group of tab.groups) {
    const isOpen = isGroupOpen(tab, group);
    starts.push(count);
    open.push(isOpen);
    count += 1 + (isOpen ? group.count : 0);
  }
  return { starts, open, count };
}

/** Groupe et rang (-1 : l'en-tête) de la position `flat`. */
export function itemAt(layout: GroupLayout, flat: number) {
  let lo = 0;
  let hi = layout.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (layout.starts[mid] <= flat) lo = mid;
    else hi = mid - 1;
  }
  return { group: lo, index: flat - layout.starts[lo] - 1 };
}

/**
 * Plages de lignes pour le moteur, à partir de plages de positions affichées (bornes
 * incluses) : telles quelles sans regroupement, découpées par groupe sinon (les en-têtes
 * sont ignorés).
 */
export function toSpans(tab: ViewTab, ranges: [number, number][]): Span[] {
  if (!tab.grouping) return ranges.map(([a, b]) => ({ start: a, end: b + 1 }));
  const layout = groupLayout(tab);
  const spans: Span[] = [];
  for (const [a, b] of ranges) {
    let flat = a;
    while (flat <= b) {
      const { group, index } = itemAt(layout, flat);
      const groupEnd = layout.starts[group] + (layout.open[group] ? tab.groups[group].count : 0);
      const last = Math.min(b, groupEnd);
      const first = Math.max(index, 0);
      const lastIndex = last - layout.starts[group] - 1;
      if (layout.open[group] && lastIndex >= first) {
        spans.push({ group, start: first, end: lastIndex + 1 });
      }
      flat = last + 1;
    }
  }
  return spans;
}

/** Nombre d'évènements couverts par des plages. */
export const spanCount = (spans: Span[]) => spans.reduce((n, s) => n + s.end - s.start, 0);
