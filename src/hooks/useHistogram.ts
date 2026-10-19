import { useEffect, useState } from 'react';
import { backend } from '../lib/backend';
import type { Histogram } from '../lib/types';
import type { ViewTab } from '../store/views';

/**
 * Histogramme de la vue filtrée, recalculé quand la vue change. Le délai regroupe les
 * mises à jour rapprochées du suivi en temps réel (`buckets` à 0 : rien à calculer).
 */
export function useHistogram(tab: ViewTab, buckets: number) {
  const [histogram, setHistogram] = useState<Histogram | null>(null);
  useEffect(() => {
    if (buckets === 0) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      backend
        .histogram(tab.id, buckets)
        .then((h) => !cancelled && setHistogram(h))
        // La vue a pu être fermée entre-temps.
        .catch(() => {});
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tab.id, tab.generation, tab.dataVersion, buckets]);
  return histogram;
}
