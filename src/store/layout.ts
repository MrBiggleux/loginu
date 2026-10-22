import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Panneaux disponibles (voir components/dock/panels.tsx). */
export type PanelId = 'sources' | 'detail' | 'stats' | 'trace' | 'profile' | 'bookmarks';
/**
 * Zones d'ancrage : à gauche, à droite, sous la grille (`bottom`, largeur partagée avec la
 * grille, entre les zones latérales) et en bas de la fenêtre (`footer`, toute la largeur,
 * sous les zones latérales), comme dans Visual Studio.
 */
export type DockSide = 'left' | 'right' | 'bottom' | 'footer';

export const PANEL_IDS: PanelId[] = ['sources', 'detail', 'stats', 'trace', 'profile', 'bookmarks'];
export const DOCK_SIDES: DockSide[] = ['left', 'right', 'bottom', 'footer'];

/** Zones du bas : groupes côte à côte, taille = hauteur. */
export const isHorizontal = (side: DockSide) => side === 'bottom' || side === 'footer';

/**
 * Groupe de panneaux : des onglets, dont un seul est affiché. Les groupes d'une zone sont
 * superposés (zones latérales) ou côte à côte (zone du bas), et visibles en même temps.
 */
export interface DockGroup {
  /** Panneaux du groupe, dans l'ordre de leurs onglets (jamais vide). */
  panels: PanelId[];
  active: PanelId;
  open: boolean;
  /** Part de la zone occupée par le groupe, relativement aux autres groupes ouverts. */
  weight: number;
}

export interface DockAreaState {
  groups: DockGroup[];
  /** Largeur (gauche, droite) ou hauteur (bas), en pixels. */
  size: number;
}

export type Areas = Record<DockSide, DockAreaState>;

/**
 * Où déposer un panneau : en onglet d'un groupe, dans un nouveau groupe avant ou après un
 * groupe (au-dessus, en dessous, à gauche, à droite), ou dans un nouveau groupe en fin de
 * zone.
 */
export type DropTarget =
  | { side: DockSide; place: 'area' }
  | { side: DockSide; place: 'tab' | 'before' | 'after'; group: number };

interface Drag {
  panel: PanelId;
  x: number;
  y: number;
  /** Cible survolée, où le panneau sera déposé. */
  over: DropTarget | null;
}

/**
 * Disposition du panneau Détail : propriétés à côté du message (zone du bas, en largeur)
 * ou au-dessus (zones latérales, en hauteur).
 */
export type DetailLayout = 'beside' | 'stacked';

interface LayoutState {
  areas: Areas;
  /** Part des propriétés dans le panneau Détail (0 à 1), pour chaque disposition. */
  detailSplit: Record<DetailLayout, number>;
  drag: Drag | null;
  /**
   * Mode focus : la liste des évènements seule, sur toute la fenêtre (sans onglets, barre
   * d'activité, panneaux ni barre d'état). Non enregistré : chaque démarrage le quitte.
   */
  focus: boolean;

  setFocus: (focus: boolean) => void;
  /** Affiche un panneau (groupe ouvert, onglet actif). */
  reveal: (panel: PanelId) => void;
  /** Clic dans la barre d'activité : affiche le panneau, ou replie son groupe s'il est visible. */
  toggle: (panel: PanelId) => void;
  setActive: (panel: PanelId) => void;
  /** Masque un groupe (les autres groupes de la zone restent affichés). */
  hideGroup: (side: DockSide, group: number) => void;
  move: (panel: PanelId, target: DropTarget) => void;
  /**
   * Taille d'une zone : au moins sa taille minimale, au plus `max` (la place que la grille
   * peut céder, mesurée par la poignée ; pas de plafond fixe pour les grands écrans).
   */
  resize: (side: DockSide, size: number, max?: number) => void;
  /** Répartit la place entre deux groupes voisins : `ratio` revient au premier. */
  resizeGroups: (side: DockSide, first: number, second: number, ratio: number) => void;
  setDetailSplit: (layout: DetailLayout, ratio: number) => void;
  setDrag: (drag: Drag | null) => void;
  reset: () => void;
}

/** Taille minimale d'une zone ; la maximale dépend de la fenêtre (voir `resize`). */
export const MIN_SIZES: Record<DockSide, number> = {
  left: 200,
  right: 200,
  bottom: 110,
  footer: 110,
};

/** Part minimale d'un groupe quand on répartit la place entre deux groupes voisins. */
export const GROUP_RATIO_LIMITS: [number, number] = [0.15, 0.85];

const group = (panels: PanelId[], open = true): DockGroup => ({
  panels,
  active: panels[0],
  open,
  weight: 1,
});

const defaultAreas = (): Areas => ({
  left: { groups: [group(['sources'])], size: 300 },
  // Signets : en onglet à côté des statistiques.
  right: { groups: [group(['stats', 'bookmarks'], false)], size: 340 },
  bottom: { groups: [group(['detail', 'trace'], false)], size: 250 },
  // Profil : le flame graph a besoin de largeur.
  footer: { groups: [group(['profile'], false)], size: 280 },
});

export const DEFAULT_DETAIL_SPLIT: Record<DetailLayout, number> = { beside: 0.34, stacked: 0.4 };
/** Bornes de la part des propriétés : ni les propriétés ni le message ne disparaissent. */
export const DETAIL_SPLIT_LIMITS: [number, number] = [0.12, 0.88];

/** Position d'un panneau : zone et groupe. */
export function locate(areas: Areas, panel: PanelId) {
  for (const side of DOCK_SIDES) {
    const group = areas[side].groups.findIndex((g) => g.panels.includes(panel));
    if (group >= 0) return { side, group };
  }
  return null;
}

export const sideOf = (areas: Areas, panel: PanelId) => locate(areas, panel)?.side ?? null;

export const isPanelVisible = (areas: Areas, panel: PanelId) => {
  const at = locate(areas, panel);
  const g = at && areas[at.side].groups[at.group];
  return !!g && g.open && g.active === panel;
};

/**
 * Part de la zone (0 à 1) de chaque groupe ouvert, dans l'ordre des groupes. Les poids sont
 * relatifs : un groupe seul occupe toute la zone, quel que soit son poids.
 */
export function groupShares(groups: DockGroup[]) {
  const open = groups.filter((g) => g.open);
  const total = open.reduce((sum, g) => sum + g.weight, 0);
  return open.map((g) => (total > 0 ? g.weight / total : 1 / open.length));
}

/** Une zone est affichée si l'un de ses groupes est ouvert. */
export const isAreaOpen = (area: DockAreaState) => area.groups.some((g) => g.open);

/** Modifie un groupe (copie des zones, sans muter l'état). */
function patchGroup(areas: Areas, side: DockSide, index: number, patch: Partial<DockGroup>) {
  const groups = areas[side].groups.map((g, i) => (i === index ? { ...g, ...patch } : g));
  return { ...areas, [side]: { ...areas[side], groups } };
}

/**
 * Déplace un panneau vers une cible. Le groupe qu'il quitte disparaît s'il devient vide ;
 * l'indice du groupe cible en tient compte. Fonction pure, testée à part.
 */
export function movePanel(areas: Areas, panel: PanelId, target: DropTarget): Areas {
  const from = locate(areas, panel);
  if (!from) return areas;
  const source = areas[from.side].groups[from.group];
  const alone = source.panels.length === 1;
  // Déposer un panneau seul dans son groupe sur ce même groupe : rien ne change.
  if (alone && target.place !== 'area' && target.side === from.side) {
    if (target.group === from.group) return areas;
    if (target.place !== 'tab') {
      const neighbour = target.place === 'before' ? target.group - 1 : target.group + 1;
      if (neighbour === from.group) return areas;
    }
  }
  if (!alone && target.place === 'tab' && target.side === from.side) {
    if (target.group === from.group) return areas;
  }

  // Retrait du panneau.
  const result: Areas = { ...areas };
  const remaining = source.panels.filter((p) => p !== panel);
  const fromGroups = [...areas[from.side].groups];
  if (remaining.length === 0) {
    fromGroups.splice(from.group, 1);
    // Sa place revient au groupe voisin (le précédent, sinon le suivant), comme dans
    // Visual Studio : les autres groupes gardent leur taille.
    const heir = from.group > 0 ? from.group - 1 : 0;
    if (fromGroups[heir])
      fromGroups[heir] = { ...fromGroups[heir], weight: fromGroups[heir].weight + source.weight };
  } else
    fromGroups[from.group] = {
      ...source,
      panels: remaining,
      active: source.active === panel ? remaining[0] : source.active,
    };
  result[from.side] = { ...areas[from.side], groups: fromGroups };

  // Indice du groupe cible après le retrait éventuel du groupe d'origine.
  let index = target.place === 'area' ? -1 : target.group;
  if (index >= 0 && target.side === from.side && remaining.length === 0 && from.group < index) {
    index--;
  }

  const groups = [...result[target.side].groups];
  if (target.place === 'tab') {
    const g = groups[index];
    groups[index] = { ...g, panels: [...g.panels, panel], active: panel, open: true };
  } else if (target.place === 'area') {
    groups.push({ ...group([panel]), weight: 1 });
  } else {
    // Nouveau groupe à côté de la cible : il prend la moitié de sa place.
    const neighbour = groups[index];
    const weight = neighbour ? neighbour.weight / 2 : 1;
    if (neighbour) groups[index] = { ...neighbour, weight };
    groups.splice(target.place === 'before' ? index : index + 1, 0, { ...group([panel]), weight });
  }
  result[target.side] = { ...result[target.side], groups };
  return result;
}

/**
 * Disposition des panneaux (persistée). Astuce React/zustand : `partialize` choisit ce
 * qui est enregistré ; l'état du glisser-déposer, transitoire, ne l'est pas.
 */
export const useLayout = create<LayoutState>()(
  persist(
    (set, get) => {
      const patch = (panel: PanelId, changes: (g: DockGroup) => Partial<DockGroup>) => {
        const { areas } = get();
        const at = locate(areas, panel);
        if (!at) return;
        set({
          areas: patchGroup(areas, at.side, at.group, changes(areas[at.side].groups[at.group])),
        });
      };

      return {
        areas: defaultAreas(),
        detailSplit: DEFAULT_DETAIL_SPLIT,
        drag: null,
        focus: false,

        setFocus: (focus) => set({ focus }),

        reveal: (panel) => patch(panel, () => ({ active: panel, open: true })),

        toggle(panel) {
          const visible = isPanelVisible(get().areas, panel);
          patch(panel, () => (visible ? { open: false } : { active: panel, open: true }));
        },

        setActive: (panel) => patch(panel, () => ({ active: panel, open: true })),

        hideGroup: (side, index) =>
          set((s) => ({ areas: patchGroup(s.areas, side, index, { open: false }) })),

        move: (panel, target) => set((s) => ({ areas: movePanel(s.areas, panel, target) })),

        resize(side, size, max = Infinity) {
          const min = MIN_SIZES[side];
          const clamped = Math.max(min, Math.min(Math.max(min, max), size));
          set((s) => ({
            areas: { ...s.areas, [side]: { ...s.areas[side], size: Math.round(clamped) } },
          }));
        },

        resizeGroups(side, first, second, ratio) {
          const [min, max] = GROUP_RATIO_LIMITS;
          const groups = get().areas[side].groups;
          const total = groups[first].weight + groups[second].weight;
          const part = Math.min(max, Math.max(min, ratio));
          set((s) => {
            const areas = patchGroup(s.areas, side, first, { weight: total * part });
            return { areas: patchGroup(areas, side, second, { weight: total * (1 - part) }) };
          });
        },

        setDetailSplit(layout, ratio) {
          const [min, max] = DETAIL_SPLIT_LIMITS;
          const clamped = Math.round(Math.min(max, Math.max(min, ratio)) * 1000) / 1000;
          set((s) => ({ detailSplit: { ...s.detailSplit, [layout]: clamped } }));
        },

        setDrag: (drag) => set({ drag }),

        reset: () => set({ areas: defaultAreas(), detailSplit: DEFAULT_DETAIL_SPLIT }),
      };
    },
    {
      name: 'loggy-layout',
      version: 2,
      partialize: (s) => ({ areas: s.areas, detailSplit: s.detailSplit }),
      migrate: (persisted, version) => migrateLayout(persisted, version),
      merge: (persisted, current) => mergeLayout(persisted, current),
    },
  ),
);

/**
 * Disposition enregistrée, complétée : un panneau ajouté depuis rejoint sa zone par défaut
 * (replié), une zone ajoutée depuis (bas de la fenêtre) est vide.
 */
export function mergeLayout<T extends Pick<LayoutState, 'areas' | 'detailSplit'>>(
  persisted: unknown,
  current: T,
): T {
  const saved = persisted as Partial<LayoutState> | undefined;
  const detailSplit = { ...DEFAULT_DETAIL_SPLIT, ...saved?.detailSplit };
  const areas = saved?.areas;
  const defaults = defaultAreas();
  const original: DockSide[] = ['left', 'right', 'bottom'];
  if (!areas || original.some((side) => !Array.isArray(areas[side]?.groups))) {
    return { ...current, detailSplit };
  }
  // Zone ajoutée depuis (bas de la fenêtre) : vide.
  for (const side of DOCK_SIDES) {
    if (!Array.isArray(areas[side]?.groups)) areas[side] = defaults[side];
  }
  for (const side of DOCK_SIDES) {
    areas[side].groups = areas[side].groups
      .map((g) => {
        const panels = g.panels.filter((p) => PANEL_IDS.includes(p));
        return { ...g, panels, active: panels.includes(g.active) ? g.active : panels[0] };
      })
      .filter((g) => g.panels.length > 0);
  }
  for (const panel of PANEL_IDS) {
    if (!locate(areas, panel)) {
      const side = sideOf(defaults, panel)!;
      areas[side].groups.push(group([panel], false));
    }
  }
  return { ...current, areas, detailSplit };
}

/** Version 1 : une zone = un seul groupe d'onglets (`panels`, `active`, `open`). */
interface AreaV1 {
  panels: PanelId[];
  active: PanelId | null;
  size: number;
  open: boolean;
}

/** Reprend une disposition enregistrée par une version précédente. */
export function migrateLayout(persisted: unknown, version: number) {
  const state = persisted as { areas?: Record<DockSide, AreaV1> } | undefined;
  if (version >= 2 || !state?.areas) return persisted;
  const areas = {} as Areas;
  // Zones de la version 1 (la zone du bas de la fenêtre est ajoutée par `merge`).
  for (const side of ['left', 'right', 'bottom'] as const) {
    const old = state.areas[side];
    if (!old) return { ...state, areas: undefined };
    areas[side] = {
      size: old.size,
      groups:
        old.panels.length > 0
          ? [
              {
                panels: old.panels,
                active: old.active ?? old.panels[0],
                open: old.open,
                weight: 1,
              },
            ]
          : [],
    };
  }
  return { ...state, areas };
}
