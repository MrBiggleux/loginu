/**
 * Ancrage des panneaux, comme les fenêtres d'outils de Visual Studio (modèle repris de
 * Makeneko : corriger les deux ensemble). Quatre zones : à gauche et à droite (sur toute la
 * hauteur, au-dessus de « tout en bas »), sous la grille (`bottom`, largeur partagée avec la
 * grille) et tout en bas de la fenêtre (`footer`, toute la largeur). Une zone contient un ou
 * plusieurs **groupes** d'onglets : côte à côte dans les zones du bas, superposés sur les
 * côtés. Un panneau se déplace d'un groupe à l'autre (glisser son onglet, ou menu du clic
 * droit), ouvre un nouveau groupe à côté d'un autre, se ferme, se rouvre à sa place ; une
 * zone se replie sans perdre ses panneaux. Opérations immuables, testées (`docking.test.ts`).
 */

/** Panneaux disponibles (voir components/dock/panels.tsx). */
export const PANEL_IDS = [
  'sources',
  'detail',
  'stats',
  'trace',
  'profile',
  'bookmarks',
  'analysis',
] as const;
export type PanelId = (typeof PANEL_IDS)[number];

export const ZONES = ['left', 'right', 'bottom', 'footer'] as const;
export type Zone = (typeof ZONES)[number];

/** Zone dont les groupes sont côte à côte (sinon superposés) ; sa taille est une hauteur. */
export const horizontal = (zone: Zone) => zone === 'bottom' || zone === 'footer';

/** Groupe d'onglets. */
export interface DockGroup {
  id: string;
  /** Panneaux, dans l'ordre des onglets (fermés compris : ils se rouvrent ici). */
  panels: PanelId[];
  /** Onglet affiché. */
  active: PanelId | null;
  /** Part de la zone (relative aux autres groupes). */
  weight: number;
}

export interface Docking {
  zones: Record<Zone, DockGroup[]>;
  /** Panneaux fermés (rouverts par la barre d'activité ou un raccourci). */
  hidden: PanelId[];
  /** Zones repliées : leurs panneaux restent en place, la zone est masquée. */
  collapsed: Zone[];
}

const group = (id: string, panels: PanelId[], weight = 1): DockGroup => ({
  id,
  panels,
  active: panels[0] ?? null,
  weight,
});

export const DEFAULT_DOCKING: Docking = {
  zones: {
    left: [group('left', ['sources'])],
    // Signets à côté des statistiques ; analyses IA : texte à lire, comme une discussion.
    right: [group('right', ['stats', 'bookmarks', 'analysis'])],
    bottom: [group('bottom', ['detail', 'trace'])],
    // Profil : le flame graph a besoin de largeur.
    footer: [group('footer', ['profile'])],
  },
  // Analyses IA : affichées à la première analyse.
  hidden: ['analysis'],
  collapsed: ['right', 'bottom', 'footer'],
};

let counter = 0;
const newId = () => `g${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Zone et groupe d'un panneau. */
export function locate(docking: Docking, panel: PanelId): { zone: Zone; group: DockGroup } {
  for (const zone of ZONES)
    for (const g of docking.zones[zone]) if (g.panels.includes(panel)) return { zone, group: g };
  return { zone: 'bottom', group: docking.zones.bottom[0] ?? group('bottom', []) };
}

export const zoneOf = (docking: Docking, panel: PanelId) => locate(docking, panel).zone;

/** Panneaux ouverts d'un groupe, dans l'ordre. */
export const groupPanels = (docking: Docking, g: DockGroup) =>
  g.panels.filter((p) => !docking.hidden.includes(p));

/** Onglet affiché d'un groupe : celui choisi s'il est ouvert, sinon le premier ouvert. */
export function groupActive(docking: Docking, g: DockGroup): PanelId | null {
  const open = groupPanels(docking, g);
  return g.active && open.includes(g.active) ? g.active : (open[0] ?? null);
}

/** Groupes d'une zone qui ont un panneau ouvert. */
export const visibleGroups = (docking: Docking, zone: Zone) =>
  docking.zones[zone].filter((g) => groupPanels(docking, g).length > 0);

/** Panneaux ouverts d'une zone, tous groupes confondus. */
export const openPanels = (docking: Docking, zone: Zone) =>
  docking.zones[zone].flatMap((g) => groupPanels(docking, g));

/** Onglet affiché du groupe d'un panneau. */
export const frontPanel = (docking: Docking, panel: PanelId) =>
  groupActive(docking, locate(docking, panel).group);

/** Zone visible : au moins un panneau ouvert, et pas repliée. */
export const zoneVisible = (docking: Docking, zone: Zone) =>
  !docking.collapsed.includes(zone) && openPanels(docking, zone).length > 0;

/** Panneau à l'écran : ouvert, onglet affiché de son groupe, zone visible. */
export function panelShown(docking: Docking, panel: PanelId) {
  const { zone } = locate(docking, panel);
  return (
    !docking.hidden.includes(panel) &&
    zoneVisible(docking, zone) &&
    frontPanel(docking, panel) === panel
  );
}

/** Copie des zones où `f` remplace un groupe (par son identifiant). */
function mapGroup(docking: Docking, id: string, f: (g: DockGroup) => DockGroup): Docking {
  const zones = { ...docking.zones };
  for (const zone of ZONES) zones[zone] = zones[zone].map((g) => (g.id === id ? f(g) : g));
  return { ...docking, zones };
}

/** Affiche un panneau : rouvert, sa zone dépliée, son onglet au premier plan. */
export function showPanel(docking: Docking, panel: PanelId): Docking {
  const { zone, group: g } = locate(docking, panel);
  return mapGroup(
    {
      ...docking,
      hidden: docking.hidden.filter((p) => p !== panel),
      collapsed: docking.collapsed.filter((z) => z !== zone),
    },
    g.id,
    (x) => ({ ...x, active: panel }),
  );
}

/** Ferme un panneau (son onglet disparaît de son groupe). */
export function hidePanel(docking: Docking, panel: PanelId): Docking {
  return docking.hidden.includes(panel)
    ? docking
    : { ...docking, hidden: [...docking.hidden, panel] };
}

/** Ferme les panneaux d'un groupe (ils se rouvriront dans ce groupe). */
export function hideGroup(docking: Docking, id: string): Docking {
  const g = ZONES.flatMap((z) => docking.zones[z]).find((x) => x.id === id);
  return g ? g.panels.reduce(hidePanel, docking) : docking;
}

/** Replie ou déplie une zone. */
export function setCollapsed(docking: Docking, zone: Zone, collapsed: boolean): Docking {
  const others = docking.collapsed.filter((z) => z !== zone);
  return { ...docking, collapsed: collapsed ? [...others, zone] : others };
}

/**
 * Bouton de fermeture d'un groupe (et barre d'activité) : replie la zone si le groupe y est
 * seul (ses panneaux restent en place), sinon ferme le groupe.
 */
export function closeGroup(docking: Docking, zone: Zone, id: string): Docking {
  return visibleGroups(docking, zone).length <= 1
    ? setCollapsed(docking, zone, true)
    : hideGroup(docking, id);
}

/**
 * Barre d'activité, raccourci : affiche le panneau s'il n'est pas à l'écran, sinon ferme
 * son groupe comme son bouton de fermeture.
 */
export function togglePanel(docking: Docking, panel: PanelId): Docking {
  if (!panelShown(docking, panel)) return showPanel(docking, panel);
  const { zone, group: g } = locate(docking, panel);
  return closeGroup(docking, zone, g.id);
}

/**
 * Où déposer un panneau : dans une zone (premier groupe, ou nouveau groupe si elle est
 * vide), dans un groupe à la position `index` de ses onglets, ou dans un nouveau groupe
 * avant ou après un groupe (à gauche / à droite en bas, au-dessus / au-dessous sur les côtés).
 */
export type DockTarget =
  { zone: Zone } | { group: string; index?: number } | { group: string; split: 'before' | 'after' };

/** Déplace un panneau ; il devient l'onglet affiché de son groupe, la zone se déplie. */
export function movePanel(docking: Docking, panel: PanelId, target: DockTarget): Docking {
  const from = locate(docking, panel).group;
  // Nouveau groupe à côté de son propre groupe, dont il est le seul panneau : rien à faire.
  if ('split' in target && target.group === from.id && from.panels.length === 1)
    return showPanel(docking, panel);
  const before = 'index' in target && target.group === from.id ? from.panels.indexOf(panel) : -1;

  // Retiré de son groupe ; un groupe vidé disparaît.
  const zones = {} as Record<Zone, DockGroup[]>;
  for (const zone of ZONES)
    zones[zone] = docking.zones[zone]
      .map((g) =>
        g.id === from.id
          ? {
              ...g,
              panels: g.panels.filter((p) => p !== panel),
              active: g.active === panel ? null : g.active,
            }
          : g,
      )
      .filter((g) => g.panels.length > 0 || g.id === ('group' in target ? target.group : ''));

  if ('zone' in target) {
    const list = zones[target.zone];
    const first = list.find((g) => g.panels.some((p) => !docking.hidden.includes(p))) ?? list[0];
    zones[target.zone] = first
      ? list.map((g) => (g === first ? { ...g, panels: [...g.panels, panel] } : g))
      : [group(newId(), [panel])];
  } else {
    for (const zone of ZONES) {
      const index = zones[zone].findIndex((g) => g.id === target.group);
      if (index < 0) continue;
      const g = zones[zone][index];
      const list = [...zones[zone]];
      if ('split' in target) {
        const half = g.weight / 2;
        list[index] = { ...g, weight: half };
        list.splice(
          target.split === 'before' ? index : index + 1,
          0,
          group(newId(), [panel], half),
        );
      } else {
        const panels = [...g.panels];
        // Dans le même groupe, l'indice visé compte encore le panneau déplacé.
        let at = target.index ?? panels.length;
        if (before >= 0 && before < at) at -= 1;
        panels.splice(Math.max(0, Math.min(at, panels.length)), 0, panel);
        list[index] = { ...g, panels };
      }
      zones[zone] = list.filter((x) => x.panels.length > 0);
      break;
    }
  }
  return showPanel({ ...docking, zones }, panel);
}

/** Parts des groupes d'une zone (poignées entre les groupes), par identifiant de groupe. */
export function resizeGroups(docking: Docking, sizes: Record<string, number>): Docking {
  const zones = { ...docking.zones };
  for (const zone of ZONES)
    zones[zone] = zones[zone].map((g) =>
      g.id in sizes ? { ...g, weight: Math.max(0.05, sizes[g.id]) } : g,
    );
  return { ...docking, zones };
}

const isPanel = (p: unknown): p is PanelId =>
  typeof p === 'string' && (PANEL_IDS as readonly string[]).includes(p);

/** Disposition lue : panneaux ajoutés depuis à leur place d'origine, chaque panneau une fois. */
export function normalizeDocking(saved: unknown): Docking {
  const raw = (saved ?? {}) as {
    zones?: Record<string, unknown>;
    hidden?: unknown;
    collapsed?: unknown;
  };
  if (!raw.zones) return DEFAULT_DOCKING;
  const zones: Record<Zone, DockGroup[]> = { left: [], right: [], bottom: [], footer: [] };
  const seen = new Set<PanelId>();
  const take = (list: unknown) =>
    (Array.isArray(list) ? list : []).filter((p): p is PanelId => {
      if (!isPanel(p) || seen.has(p)) return false;
      seen.add(p);
      return true;
    });
  for (const zone of ZONES) {
    const value = raw.zones[zone];
    if (!Array.isArray(value)) continue;
    for (const item of value as Partial<DockGroup>[]) {
      const panels = take(item?.panels);
      if (!panels.length) continue;
      zones[zone].push({
        id: typeof item.id === 'string' && item.id ? item.id : newId(),
        panels,
        active: isPanel(item.active) && panels.includes(item.active) ? item.active : panels[0],
        weight: typeof item.weight === 'number' && item.weight > 0 ? item.weight : 1,
      });
    }
  }
  const valid = <T extends string>(list: unknown, allowed: readonly T[]) =>
    Array.isArray(list) ? (list.filter((x) => allowed.includes(x)) as T[]) : [];
  const hidden = valid(raw.hidden, PANEL_IDS);
  // Panneaux inconnus de la disposition enregistrée : à leur place d'origine, fermés s'ils
  // le sont par défaut.
  for (const panel of PANEL_IDS) {
    if (seen.has(panel)) continue;
    const home = locate(DEFAULT_DOCKING, panel);
    const existing = zones[home.zone].find((g) => g.id === home.group.id) ?? zones[home.zone][0];
    if (existing) existing.panels.push(panel);
    else zones[home.zone].push(group(home.group.id, [panel]));
    if (DEFAULT_DOCKING.hidden.includes(panel) && !hidden.includes(panel)) hidden.push(panel);
  }
  return { zones, hidden, collapsed: valid(raw.collapsed, ZONES) };
}

/** Disposition des versions 1 et 2 de Loginu : un état `open` par groupe, taille par zone. */
interface LegacyGroup {
  panels?: unknown;
  active?: unknown;
  open?: boolean;
  weight?: number;
}
interface LegacyArea {
  groups?: LegacyGroup[];
  /** Version 1 : un seul groupe par zone. */
  panels?: unknown;
  active?: unknown;
  open?: boolean;
  size?: number;
}

/**
 * Reprend une disposition des versions précédentes (zones `areas`) : un groupe fermé y
 * devient des panneaux fermés, une zone dont aucun groupe n'est ouvert est repliée.
 */
export function fromLegacyAreas(areas: Partial<Record<Zone, LegacyArea>>): {
  docking: Docking;
  sizes: Partial<Record<Zone, number>>;
} {
  const zones: Record<Zone, DockGroup[]> = { left: [], right: [], bottom: [], footer: [] };
  const hidden: PanelId[] = [];
  const collapsed: Zone[] = [];
  const sizes: Partial<Record<Zone, number>> = {};
  for (const zone of ZONES) {
    const area = areas[zone];
    if (!area) continue;
    if (typeof area.size === 'number') sizes[zone] = area.size;
    const groups: LegacyGroup[] = Array.isArray(area.groups)
      ? area.groups
      : [{ panels: area.panels, active: area.active, open: area.open, weight: 1 }];
    const kept = groups.filter((g) => Array.isArray(g.panels) && g.panels.length > 0);
    const anyOpen = kept.some((g) => g.open !== false);
    kept.forEach((g, i) => {
      const panels = (g.panels as unknown[]).filter(isPanel);
      zones[zone].push({
        id: `${zone}${i ? `-${i}` : ''}`,
        panels,
        active: isPanel(g.active) ? g.active : (panels[0] ?? null),
        weight: typeof g.weight === 'number' && g.weight > 0 ? g.weight : 1,
      });
      // Zone repliée en entier : ses panneaux restent ouverts, la zone se déplie d'un clic.
      if (anyOpen && g.open === false) hidden.push(...panels);
    });
    if (!anyOpen) collapsed.push(zone);
  }
  return { docking: normalizeDocking({ zones, hidden, collapsed }), sizes };
}
