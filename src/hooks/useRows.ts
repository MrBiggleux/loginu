import { useEffect, useReducer, useRef } from 'react';
import { backend } from '../lib/backend';
import type { LogRow } from '../lib/types';

const BLOCK = 200;

interface Options {
  viewId: number;
  matched: number;
  /** Changement de requête, de colonnes… : tout est rechargé. */
  generation: number;
  /** Ajout ou modification en fin de vue : rechargement à partir de `invalidFrom`. */
  dataVersion: number;
  invalidFrom: number;
  start: number;
  end: number;
}

/**
 * Charge les lignes visibles par blocs de 200 et les garde en cache.
 *
 * Astuce React : le cache vit dans un `useRef` (le modifier ne provoque pas de rendu),
 * et `useReducer` sert de « bouton » pour redessiner quand un bloc arrive. Pendant un
 * rechargement, les anciennes lignes restent affichées : pas de clignotement.
 */
export function useRows({
  viewId,
  matched,
  generation,
  dataVersion,
  invalidFrom,
  start,
  end,
}: Options) {
  const cache = useRef(new Map<number, LogRow>());
  /** Nombre de lignes chargées par bloc. */
  const loaded = useRef(new Map<number, number>());
  const pending = useRef(new Set<number>());
  const token = useRef(0);
  const [version, redraw] = useReducer((n: number) => n + 1, 0);

  // Nouvelle vue ou nouvelle requête : les blocs sont à recharger (le cache sert de
  // remplaçant visuel jusqu'à l'arrivée des nouvelles lignes).
  useEffect(() => {
    token.current++;
    loaded.current.clear();
    pending.current.clear();
  }, [viewId, generation]);

  useEffect(() => {
    const firstBlock = Math.floor(invalidFrom / BLOCK);
    for (const block of [...loaded.current.keys()]) {
      if (block >= firstBlock) loaded.current.delete(block);
    }
  }, [viewId, dataVersion, invalidFrom]);

  useEffect(() => {
    if (matched === 0) {
      if (cache.current.size > 0) {
        cache.current.clear();
        redraw();
      }
      return;
    }
    const current = token.current;
    const first = Math.floor(Math.max(0, start) / BLOCK);
    const last = Math.floor(Math.min(end, matched - 1) / BLOCK);
    for (let block = first; block <= last; block++) {
      const needed = Math.min(BLOCK, matched - block * BLOCK);
      if ((loaded.current.get(block) ?? -1) >= needed || pending.current.has(block)) continue;
      pending.current.add(block);
      backend
        .getRows(viewId, block * BLOCK, BLOCK)
        .then((rows) => {
          if (token.current !== current) return;
          rows.forEach((row, i) => cache.current.set(block * BLOCK + i, row));
          // Lignes au-delà de la fin (vue plus courte qu'avant) : retirées.
          if (rows.length < BLOCK) {
            for (const key of cache.current.keys()) if (key >= matched) cache.current.delete(key);
          }
          loaded.current.set(block, rows.length);
          pending.current.delete(block);
          // Le rendu réexécute cet effet (via `version`) : si la vue a grandi pendant
          // la requête, le bloc incomplet est redemandé.
          redraw();
        })
        .catch(() => pending.current.delete(block));
    }
  }, [viewId, matched, generation, dataVersion, start, end, version]);

  return (position: number) => (position < matched ? cache.current.get(position) : undefined);
}
