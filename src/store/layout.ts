import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  closeGroup,
  DEFAULT_DOCKING,
  fromLegacyAreas,
  hideGroup,
  hidePanel,
  movePanel,
  normalizeDocking,
  resizeGroups,
  setCollapsed,
  showPanel,
  togglePanel,
  type DockTarget,
  type Docking,
  type PanelId,
  type Zone,
} from '../lib/docking';

export type { PanelId, Zone } from '../lib/docking';

/**
 * Disposition du panneau Détail : propriétés à côté du message (zone du bas, en largeur)
 * ou au-dessus (zones latérales, en hauteur).
 */
export type DetailLayout = 'beside' | 'stacked';

interface LayoutState {
  /** Largeur (gauche, droite) ou hauteur (zones du bas) de chaque zone, en pixels. */
  sizes: Record<Zone, number>;
  /** Panneaux dans les zones, onglets affichés, panneaux fermés, zones repliées. */
  docking: Docking;
  /** Part des propriétés dans le panneau Détail (0 à 1), pour chaque disposition. */
  detailSplit: Record<DetailLayout, number>;
  /**
   * Mode focus : la liste des évènements seule, sur toute la fenêtre (sans onglets, barre
   * d'activité, panneaux ni barre d'état). Non enregistré : chaque démarrage le quitte.
   */
  focus: boolean;

  setFocus: (focus: boolean) => void;
  /** Affiche un panneau (rouvert, zone dépliée, onglet au premier plan). */
  show: (panel: PanelId) => void;
  hide: (panel: PanelId) => void;
  /** Barre d'activité : affiche le panneau, ou ferme son groupe s'il est à l'écran. */
  toggle: (panel: PanelId) => void;
  /** Bouton de fermeture d'un groupe : replie la zone s'il y est seul, sinon le ferme. */
  closeGroup: (zone: Zone, group: string) => void;
  /** Ferme les panneaux d'un groupe d'onglets. */
  hideGroup: (group: string) => void;
  /** Ancre un panneau : dans une zone, dans un groupe, ou dans un nouveau groupe à côté. */
  move: (panel: PanelId, target: DockTarget) => void;
  /** Parts des groupes d'une zone (poignée entre deux groupes). */
  resizeGroups: (weights: Record<string, number>) => void;
  collapse: (zone: Zone) => void;
  /**
   * Taille d'une zone : au moins sa taille minimale, au plus `max` (la place que la grille
   * peut céder, mesurée par la poignée ; pas de plafond fixe pour les grands écrans).
   */
  resize: (zone: Zone, size: number, max?: number) => void;
  setDetailSplit: (layout: DetailLayout, ratio: number) => void;
  /** Disposition d'origine : panneaux à leur place, tailles initiales. */
  resetLayout: () => void;
}

/** Taille minimale d'une zone ; la maximale dépend de la fenêtre (voir `resize`). */
export const MIN_SIZES: Record<Zone, number> = {
  left: 200,
  right: 200,
  bottom: 110,
  footer: 110,
};

export const DEFAULT_SIZES: Record<Zone, number> = {
  left: 300,
  right: 340,
  bottom: 250,
  footer: 280,
};

/** Parts limites d'un groupe quand on répartit la place entre deux groupes voisins. */
export const GROUP_RATIO_LIMITS: [number, number] = [0.15, 0.85];

export const DEFAULT_DETAIL_SPLIT: Record<DetailLayout, number> = { beside: 0.34, stacked: 0.4 };
/** Bornes de la part des propriétés : ni les propriétés ni le message ne disparaissent. */
export const DETAIL_SPLIT_LIMITS: [number, number] = [0.12, 0.88];

/**
 * Disposition des panneaux (persistée). Astuce React/zustand : `partialize` choisit ce
 * qui est enregistré ; le mode focus, transitoire, ne l'est pas.
 */
export const useLayout = create<LayoutState>()(
  persist(
    (set) => {
      const dock = (f: (d: Docking) => Docking) => set((s) => ({ docking: f(s.docking) }));
      return {
        sizes: DEFAULT_SIZES,
        docking: DEFAULT_DOCKING,
        detailSplit: DEFAULT_DETAIL_SPLIT,
        focus: false,

        setFocus: (focus) => set({ focus }),
        show: (panel) => dock((d) => showPanel(d, panel)),
        hide: (panel) => dock((d) => hidePanel(d, panel)),
        toggle: (panel) => dock((d) => togglePanel(d, panel)),
        closeGroup: (zone, group) => dock((d) => closeGroup(d, zone, group)),
        hideGroup: (group) => dock((d) => hideGroup(d, group)),
        move: (panel, target) => dock((d) => movePanel(d, panel, target)),
        resizeGroups: (weights) => dock((d) => resizeGroups(d, weights)),
        collapse: (zone) => dock((d) => setCollapsed(d, zone, true)),

        resize(zone, size, max = Infinity) {
          const min = MIN_SIZES[zone];
          const clamped = Math.max(min, Math.min(Math.max(min, max), size));
          set((s) => ({ sizes: { ...s.sizes, [zone]: Math.round(clamped) } }));
        },

        setDetailSplit(layout, ratio) {
          const [min, max] = DETAIL_SPLIT_LIMITS;
          const clamped = Math.round(Math.min(max, Math.max(min, ratio)) * 1000) / 1000;
          set((s) => ({ detailSplit: { ...s.detailSplit, [layout]: clamped } }));
        },

        resetLayout: () =>
          set({
            sizes: DEFAULT_SIZES,
            docking: DEFAULT_DOCKING,
            detailSplit: DEFAULT_DETAIL_SPLIT,
          }),
      };
    },
    {
      // Clé d'origine gardée (données de l'utilisateur, voir CLAUDE.md).
      name: 'loggy-layout',
      version: 3,
      partialize: (s) => ({ sizes: s.sizes, docking: s.docking, detailSplit: s.detailSplit }),
      migrate: (persisted, version) => migrateLayout(persisted, version) as never,
      merge: (persisted, current) => mergeLayout(persisted, current),
    },
  ),
);

/** Disposition enregistrée, complétée (panneaux ajoutés depuis, tailles manquantes). */
export function mergeLayout<T extends Pick<LayoutState, 'sizes' | 'docking' | 'detailSplit'>>(
  persisted: unknown,
  current: T,
): T {
  const saved = persisted as Partial<LayoutState> | undefined;
  return {
    ...current,
    sizes: { ...DEFAULT_SIZES, ...saved?.sizes },
    docking: normalizeDocking(saved?.docking),
    detailSplit: { ...DEFAULT_DETAIL_SPLIT, ...saved?.detailSplit },
  };
}

/**
 * Reprend une disposition enregistrée par une version précédente : versions 1 et 2, des
 * zones `areas` (taille et groupes ouverts ou fermés) ; version 3, le modèle de Makeneko.
 */
export function migrateLayout(persisted: unknown, version: number) {
  const state = (persisted ?? {}) as { areas?: Parameters<typeof fromLegacyAreas>[0] } & Record<
    string,
    unknown
  >;
  if (version >= 3 || !state.areas) return persisted;
  const { areas, ...rest } = state;
  const { docking, sizes } = fromLegacyAreas(areas);
  return { ...rest, docking, sizes: { ...DEFAULT_SIZES, ...sizes } };
}
