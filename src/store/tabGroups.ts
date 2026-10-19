/**
 * Groupes d'onglets, à la manière des navigateurs Chromium : un groupe a un nom, une
 * couleur, se replie, et ses onglets sont toujours côte à côte. Fonctions pures,
 * utilisées par le store des vues (et testées seules).
 */

export const TAB_GROUP_COLORS = [
  'grey',
  'blue',
  'red',
  'yellow',
  'green',
  'pink',
  'purple',
  'cyan',
  'orange',
] as const;
export type TabGroupColor = (typeof TAB_GROUP_COLORS)[number];

export interface TabGroup {
  id: string;
  name: string;
  color: TabGroupColor;
  collapsed: boolean;
}

interface Tabbed {
  id: number;
  groupId?: string;
}

/** Onglets d'un groupe, dans l'ordre. */
export const tabsOf = <T extends Tabbed>(tabs: T[], groupId: string) =>
  tabs.filter((t) => t.groupId === groupId);

/** Onglet qui suit le dernier onglet du groupe (`null` : le groupe est à la fin). */
export function afterGroup<T extends Tabbed>(tabs: T[], groupId: string): number | null {
  const last = tabs.findLastIndex((t) => t.groupId === groupId);
  return tabs[last + 1]?.id ?? null;
}

/**
 * Déplace un onglet juste avant `beforeId` (`null` : à la fin) et lui donne le groupe
 * `groupId` (`null` : hors groupe).
 */
export function moveTab<T extends Tabbed>(
  tabs: T[],
  id: number,
  beforeId: number | null,
  groupId: string | null,
): T[] {
  const tab = tabs.find((t) => t.id === id);
  if (!tab || beforeId === id) {
    return tab ? tabs.map((t) => (t.id === id ? withGroup(t, groupId) : t)) : tabs;
  }
  const rest = tabs.filter((t) => t.id !== id);
  const index = beforeId === null ? rest.length : rest.findIndex((t) => t.id === beforeId);
  rest.splice(index < 0 ? rest.length : index, 0, withGroup(tab, groupId));
  return rest;
}

/** Déplace tous les onglets d'un groupe juste avant `beforeId` (`null` : à la fin). */
export function moveGroup<T extends Tabbed>(tabs: T[], groupId: string, beforeId: number | null) {
  const members = tabsOf(tabs, groupId);
  if (members.some((t) => t.id === beforeId)) return tabs;
  const rest = tabs.filter((t) => t.groupId !== groupId);
  const index = beforeId === null ? rest.length : rest.findIndex((t) => t.id === beforeId);
  rest.splice(index < 0 ? rest.length : index, 0, ...members);
  return rest;
}

/**
 * Groupe d'un onglet déposé entre `left` et `right` : celui des deux voisins s'ils sont
 * dans le même groupe (ouvert), sinon celui de l'onglet s'il reste au bord de son groupe,
 * sinon aucun. `chipOf` : l'onglet est déposé juste après l'étiquette de ce groupe.
 */
export function dropGroup<T extends Tabbed>(
  dragged: T,
  left: T | undefined,
  right: T | undefined,
  groups: TabGroup[],
  chipOf?: string,
): string | null {
  const open = (id?: string) => !!id && groups.some((g) => g.id === id && !g.collapsed);
  if (chipOf && open(chipOf)) return chipOf;
  if (left?.groupId && left.groupId === right?.groupId && open(left.groupId)) {
    return left.groupId;
  }
  const own = dragged.groupId;
  if (own && (left?.groupId === own || right?.groupId === own)) return own;
  return null;
}

/** Retire les groupes qui n'ont plus d'onglet. */
export const pruneGroups = (groups: TabGroup[], tabs: Tabbed[]) =>
  groups.filter((g) => tabs.some((t) => t.groupId === g.id));

/** Première couleur non utilisée (comme Chromium), sinon la suivante dans l'ordre. */
export function nextColor(groups: TabGroup[]): TabGroupColor {
  const used = new Set(groups.map((g) => g.color));
  return (
    TAB_GROUP_COLORS.find((c) => !used.has(c)) ??
    TAB_GROUP_COLORS[groups.length % TAB_GROUP_COLORS.length]
  );
}

/** Onglet à activer quand le groupe de l'onglet actif est replié : le plus proche hors du groupe. */
export function nearestOutside<T extends Tabbed>(
  tabs: T[],
  groupId: string,
  hidden: (t: T) => boolean,
): number | null {
  const first = tabs.findIndex((t) => t.groupId === groupId);
  const last = tabs.findLastIndex((t) => t.groupId === groupId);
  const after = tabs.slice(last + 1).find((t) => !hidden(t));
  const before = tabs
    .slice(0, Math.max(0, first))
    .reverse()
    .find((t) => !hidden(t));
  return (after ?? before)?.id ?? null;
}

const withGroup = <T extends Tabbed>(tab: T, groupId: string | null): T => {
  const copy = { ...tab };
  if (groupId) copy.groupId = groupId;
  else delete copy.groupId;
  return copy;
};
