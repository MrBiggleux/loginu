import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Panneaux disponibles (voir components/dock/panels.tsx). */
export type PanelId = 'sources' | 'detail' | 'stats';
export type DockSide = 'left' | 'right' | 'bottom';

export const PANEL_IDS: PanelId[] = ['sources', 'detail', 'stats'];
export const DOCK_SIDES: DockSide[] = ['left', 'right', 'bottom'];

export interface DockAreaState {
  /** Panneaux de la zone, dans l'ordre de leurs onglets. */
  panels: PanelId[];
  active: PanelId | null;
  /** Largeur (gauche, droite) ou hauteur (bas), en pixels. */
  size: number;
  open: boolean;
}

interface Drag {
  panel: PanelId;
  x: number;
  y: number;
  /** Zone survolée, où le panneau sera déposé. */
  over: DockSide | null;
}

interface LayoutState {
  areas: Record<DockSide, DockAreaState>;
  drag: Drag | null;

  /** Affiche un panneau (zone ouverte, onglet actif). */
  reveal: (panel: PanelId) => void;
  /** Clic dans la barre d'activité : affiche le panneau, ou replie sa zone s'il est déjà visible. */
  toggle: (panel: PanelId) => void;
  setActive: (side: DockSide, panel: PanelId) => void;
  setOpen: (side: DockSide, open: boolean) => void;
  move: (panel: PanelId, side: DockSide) => void;
  resize: (side: DockSide, size: number) => void;
  setDrag: (drag: Drag | null) => void;
  reset: () => void;
}

export const SIZE_LIMITS: Record<DockSide, [number, number]> = {
  left: [200, 720],
  right: [200, 720],
  bottom: [110, 900],
};

const defaultAreas = (): Record<DockSide, DockAreaState> => ({
  left: { panels: ['sources'], active: 'sources', size: 300, open: true },
  right: { panels: ['stats'], active: 'stats', size: 340, open: false },
  bottom: { panels: ['detail'], active: 'detail', size: 250, open: false },
});

export const sideOf = (areas: Record<DockSide, DockAreaState>, panel: PanelId) =>
  DOCK_SIDES.find((side) => areas[side].panels.includes(panel)) ?? null;

export const isPanelVisible = (areas: Record<DockSide, DockAreaState>, panel: PanelId) => {
  const side = sideOf(areas, panel);
  return !!side && areas[side].open && areas[side].active === panel;
};

/**
 * Disposition des panneaux (persistée). Astuce React/zustand : `partialize` choisit ce
 * qui est enregistré ; l'état du glisser-déposer, transitoire, ne l'est pas.
 */
export const useLayout = create<LayoutState>()(
  persist(
    (set, get) => {
      const patchArea = (side: DockSide, patch: Partial<DockAreaState>) =>
        set((s) => ({ areas: { ...s.areas, [side]: { ...s.areas[side], ...patch } } }));

      return {
        areas: defaultAreas(),
        drag: null,

        reveal(panel) {
          const side = sideOf(get().areas, panel);
          if (side) patchArea(side, { active: panel, open: true });
        },

        toggle(panel) {
          const { areas } = get();
          const side = sideOf(areas, panel);
          if (!side) return;
          if (isPanelVisible(areas, panel)) patchArea(side, { open: false });
          else patchArea(side, { active: panel, open: true });
        },

        setActive: (side, panel) => patchArea(side, { active: panel, open: true }),

        setOpen: (side, open) => patchArea(side, { open }),

        move(panel, target) {
          const { areas } = get();
          const from = sideOf(areas, panel);
          if (!from || from === target) return;
          const remaining = areas[from].panels.filter((p) => p !== panel);
          set({
            areas: {
              ...areas,
              [from]: {
                ...areas[from],
                panels: remaining,
                active: areas[from].active === panel ? (remaining[0] ?? null) : areas[from].active,
                open: areas[from].open && remaining.length > 0,
              },
              [target]: {
                ...areas[target],
                panels: [...areas[target].panels, panel],
                active: panel,
                open: true,
              },
            },
          });
        },

        resize(side, size) {
          const [min, max] = SIZE_LIMITS[side];
          patchArea(side, { size: Math.round(Math.min(max, Math.max(min, size))) });
        },

        setDrag: (drag) => set({ drag }),

        reset: () => set({ areas: defaultAreas() }),
      };
    },
    {
      name: 'loggy-layout',
      version: 1,
      partialize: (s) => ({ areas: s.areas }),
      // Un panneau ajouté dans une version future rejoint sa zone par défaut.
      merge: (persisted, current) => {
        const areas = (persisted as Partial<LayoutState>)?.areas;
        if (!areas || DOCK_SIDES.some((side) => !areas[side])) return current;
        const defaults = defaultAreas();
        for (const panel of PANEL_IDS) {
          if (!sideOf(areas, panel)) {
            const side = sideOf(defaults, panel)!;
            areas[side] = { ...areas[side], panels: [...areas[side].panels, panel] };
          }
        }
        for (const side of DOCK_SIDES) {
          areas[side].panels = areas[side].panels.filter((p) => PANEL_IDS.includes(p));
        }
        return { ...current, areas };
      },
    },
  ),
);
