import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Sections repliables du panneau Statistiques (la chronologie reste toujours dépliée). */
export type StatsSectionId = 'summary' | 'levels' | 'sources' | 'values';

interface StatsPanelState {
  /** Sections repliées, gardées d'une session à l'autre. */
  folded: StatsSectionId[];
  toggle: (id: StatsSectionId) => void;
}

export const useStatsPanel = create<StatsPanelState>()(
  persist(
    (set) => ({
      folded: [],
      toggle: (id) =>
        set((s) => ({
          folded: s.folded.includes(id) ? s.folded.filter((f) => f !== id) : [...s.folded, id],
        })),
    }),
    { name: 'loggy-stats-panel', version: 1 },
  ),
);
