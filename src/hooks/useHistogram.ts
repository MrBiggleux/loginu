import { useEffect, useState } from 'react';
import { backend } from '../lib/backend';
import type { Histogram } from '../lib/types';
import type { ViewTab } from '../store/views';
import { useLiveVersion } from './useLiveVersion';

/**
 * Histogramme de la vue filtrée, recalculé quand la vue change (au plus chaque seconde
 * pendant un suivi en temps réel ; `buckets` à 0 : rien à calculer).
 */
export function useHistogram(tab: ViewTab, buckets: number) {
  const [histogram, setHistogram] = useState<Histogram | null>(null);
  const version = useLiveVersion(tab.generation, tab.dataVersion, 1000);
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
  }, [tab.id, version, buckets]);
  return histogram;
}
