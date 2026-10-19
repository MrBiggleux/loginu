import { useEffect, useReducer, useRef } from 'react';
import { backend } from '../lib/backend';
import type { GroupInfo, LogRow } from '../lib/types';
import { groupKey } from '../store/views';

const BLOCK = 200;

/** Lignes visibles d'un groupe : `[start, end]` (rangs dans le groupe). */
export interface GroupRange {
  group: number;
  start: number;
  end: number;
}

interface Options {
  viewId: number;
  groups: GroupInfo[];
  /** Change quand les lignes affichées doivent être rechargées (requête, ajouts, groupes). */
  version: string;
  ranges: GroupRange[];
}

/**
 * Comme `useRows`, mais par groupe : les blocs sont rangés sous la clé du groupe (sa
 * valeur), pour qu'un groupe qui change de place garde ses lignes à l'écran pendant
 * le rechargement.
 */
export function useGroupRows({ viewId, groups, version, ranges }: Options) {
  const cache = useRef(new Map<string, LogRow>());
  const loaded = useRef(new Set<string>());
  const pending = useRef(new Set<string>());
  const token = useRef(0);
  const [tick, redraw] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    token.current++;
    loaded.current.clear();
    pending.current.clear();
  }, [viewId, version]);

  const wanted = ranges.map((r) => `${r.group}:${r.start}-${r.end}`).join(',');
  useEffect(() => {
    const current = token.current;
    for (const { group, start, end } of ranges) {
      const info = groups[group];
      if (!info) continue;
      const key = groupKey(info);
      const first = Math.floor(start / BLOCK);
      const last = Math.floor(Math.min(end, info.count - 1) / BLOCK);
      for (let block = first; block <= last; block++) {
        const id = `${key}\u0001${block}`;
        if (loaded.current.has(id) || pending.current.has(id)) continue;
        pending.current.add(id);
        backend
          .getGroupRows(viewId, group, block * BLOCK, BLOCK)
          .then((rows) => {
            if (token.current !== current) return;
            rows.forEach((row, i) => cache.current.set(`${key}\u0001${block * BLOCK + i}`, row));
            loaded.current.add(id);
            pending.current.delete(id);
            redraw();
          })
          .catch(() => pending.current.delete(id));
      }
    }
    // `wanted` résume `ranges` ; `tick` relance après un bloc arrivé pendant un rechargement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewId, version, wanted, tick]);

  return (group: GroupInfo, index: number) =>
    index < group.count ? cache.current.get(`${groupKey(group)}\u0001${index}`) : undefined;
}
