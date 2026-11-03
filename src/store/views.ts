import { create } from 'zustand';
import { backend } from '../lib/backend';
import { t, type Translate } from '../i18n';
import { isEngineError } from '../i18n/errors';
import {
  DEFAULT_FOLDER_PATTERN,
  RAW_PROFILE_ID,
  toParserConfig,
  toProfile,
  type ParserProfile,
} from '../lib/presets';
import { addBookmark, type Bookmark } from '../lib/bookmarks';
import { defaultSort, isNewestFirst, isTimeSort, newRows, shiftRanges } from '../lib/sort';
import { uid } from '../lib/text';
import type {
  Column,
  ColumnFilter,
  FolderInfo,
  FolderSpec,
  GroupInfo,
  GroupSpec,
  Query,
  SortSpec,
  SourceInfo,
  SourceSpec,
  UpdateEvent,
  ViewInfo,
  ViewStats,
} from '../lib/types';
import { emptyQuery, isStreamPath } from '../lib/types';
import { isUrlPath, urlHost, urlName } from '../lib/url';
import { baseName, type WorkspaceFile, type WorkspaceTab } from '../lib/workspaceFile';
import { notify } from './notifications';
import { useRecent } from './recent';
import { useSettings } from './settings';
import {
  afterGroup,
  dropGroup,
  moveGroup,
  moveTab,
  nearestOutside,
  nextColor,
  pruneGroups,
  tabsOf,
  type TabGroup,
} from './tabGroups';

export interface Selection {
  source: number;
  index: number;
}

/** Un onglet : une vue sur une ou plusieurs sources. */
export interface ViewTab {
  id: number;
  /** Titre automatique, d'après les sources. */
  title: string;
  /** Titre choisi par l'utilisateur (double-clic sur l'onglet). */
  customTitle?: string;
  columns: Column[];
  sources: SourceInfo[];
  /** Dossiers suivis : leurs nouveaux fichiers sont ajoutés automatiquement. */
  folders: FolderInfo[];
  stats: ViewStats;
  query: Query;
  /** Erreur de la dernière requête (erreur du moteur, traduite à l'affichage). */
  queryError: unknown;
  live: boolean;
  /** Défilement automatique vers les nouvelles lignes. */
  follow: boolean;
  selected: Selection | null;
  /** Incrémenté quand toutes les lignes affichées doivent être rechargées. */
  generation: number;
  /** Incrémenté quand les lignes à partir de `invalidFrom` doivent être rechargées. */
  dataVersion: number;
  invalidFrom: number;
  /** Rangs `[newFrom, newTo)` arrivés à `newAt` : animés à l'affichage. */
  newFrom: number | null;
  newTo: number;
  newAt: number;
  /**
   * Lignes arrivées en tête de grille (plus récents en haut) depuis le dernier rendu : la
   * grille décale d'autant le défilement et la ligne courante, pour ne pas sauter.
   */
  shiftedBy: number;
  /** Demande de défilement vers une position (`nonce` pour la répéter). */
  scrollTo: { position: number; nonce: number } | null;
  /** Dernière mise à jour reçue (horodatage local). */
  updatedAt: number;
  /** Groupe d'onglets (barre de titre). */
  groupId?: string;
  /** Regroupement des entrées selon une colonne. */
  grouping: GroupSpec | null;
  groups: GroupInfo[];
  /** Incrémenté à chaque nouvelle liste de groupes (les lignes affichées sont rechargées). */
  groupsVersion: number;
  /** Groupes dépliés : tous (`open`) ou aucun, sauf ceux de `except` (voir `groupKey`). */
  groupFold: { open: boolean; except: string[] };
  /** Lignes sélectionnées (Maj / Ctrl + clic) : plages de positions affichées, bornes incluses. */
  marked: [number, number][];
  /** Point de départ des sélections par plage (Maj + clic). */
  markAnchor: number | null;
  /** Signets posés sur des lignes (panneau Signets), enregistrés avec l'onglet. */
  bookmarks: Bookmark[];
}

/** Clé d'un groupe d'entrées (le groupe « autres valeurs » a une clé à part). */
export const groupKey = (group: GroupInfo) => (group.values > 1 ? '\u0000others' : group.value);

export const isGroupOpen = (tab: ViewTab, group: GroupInfo) =>
  tab.groupFold.open !== tab.groupFold.except.includes(groupKey(group));

/** Réglages modifiables d'un dossier suivi. */
export interface FolderSettings {
  pattern: string;
  recursive: boolean;
  offsetMinutes: number;
  /** Profil imposé, ou `null` pour la détection automatique. */
  profileId: string | null;
}

export interface Toast {
  id: string;
  /** Notifications d'un même sujet (`ingest`…) : la nouvelle remplace l'ancienne. */
  group?: string;
  /** Erreur ou texte, traduit à l'affichage (voir `describeError`). */
  error: unknown;
  kind: 'error' | 'info';
}

interface ViewsState {
  tabs: ViewTab[];
  tabGroups: TabGroup[];
  activeId: number | null;
  busy: boolean;
  /** Opération longue en cours (indicateur d'avancement). */
  busyLabel: string | null;
  /** Annulation demandée par l'utilisateur pendant l'opération longue. */
  cancelling: boolean;
  toasts: Toast[];

  /** Annule l'opération longue en cours : les onglets déjà ouverts restent. */
  cancelBusy: () => Promise<void>;

  /**
   * Ouvre des fichiers ou des dossiers (suivis) dans une nouvelle vue, ou dans `into`, ou
   * dans l'onglet actif s'il est vide.
   */
  openPaths: (paths: string[], into?: number) => Promise<void>;
  /**
   * Rouvre les onglets d'un espace de travail (ou de la session précédente), après les
   * onglets existants ; renvoie les chemins introuvables.
   */
  restoreTabs: (file: WorkspaceFile) => Promise<string[]>;
  /** Colonnes de corrélation équivalentes, pour toutes les vues. */
  applyCorrelation: (names: string[]) => Promise<void>;
  /** Suit un dossier dans la vue `id`. */
  followFolder: (id: number, path: string, settings?: Partial<FolderSettings>) => Promise<void>;
  updateFolder: (id: number, index: number, settings: Partial<FolderSettings>) => Promise<void>;
  removeFolder: (id: number, index: number) => Promise<void>;
  /** Supprime du disque les fichiers d'un dossier suivi (après confirmation) ; il reste suivi. */
  emptyFolder: (id: number, index: number) => Promise<void>;
  /** Nouvel onglet vide (bouton + des onglets), éventuellement dans un groupe. */
  newTab: (groupId?: string) => Promise<void>;
  rename: (id: number, title: string) => void;
  closeTab: (id: number) => Promise<void>;
  closeTabs: (ids: number[]) => Promise<void>;
  activate: (id: number) => void;
  /** Glisser-déposer d'un onglet : juste avant `beforeId` (`null` : à la fin). */
  dropTab: (id: number, beforeId: number | null, chipOf?: string) => void;
  dropTabGroup: (groupId: string, beforeId: number | null) => void;
  /** Crée un groupe contenant l'onglet, et renvoie son identifiant. */
  createTabGroup: (tabId: number) => string;
  addTabToGroup: (tabId: number, groupId: string) => void;
  removeTabFromGroup: (tabId: number) => void;
  updateTabGroup: (groupId: string, patch: Partial<Omit<TabGroup, 'id'>>) => void;
  toggleTabGroup: (groupId: string) => void;
  ungroupTabs: (groupId: string) => void;
  /** Regroupe les entrées selon une colonne (`null` : plus de regroupement). */
  setGrouping: (id: number, grouping: GroupSpec | null) => Promise<void>;
  toggleGroupFold: (id: number, group: GroupInfo) => void;
  setAllGroupsOpen: (id: number, open: boolean) => void;
  setMarks: (id: number, marked: [number, number][], anchor: number | null) => void;
  setQuery: (id: number, patch: Partial<Query>) => Promise<void>;
  /** Ordre de la grille (`null` : celui de la vue, du plus ancien au plus récent). */
  setSort: (id: number, sort: SortSpec | null) => Promise<void>;
  /** Pose un signet (rien si la ligne en a déjà un). */
  addBookmark: (id: number, bookmark: Bookmark) => void;
  updateBookmark: (id: number, bookmarkId: string, patch: Partial<Bookmark>) => void;
  removeBookmark: (id: number, bookmarkId: string) => void;
  clearBookmarks: (id: number) => void;
  addFilters: (
    id: number,
    filters: Omit<ColumnFilter, 'id'>[],
    replaceGroup?: string,
  ) => Promise<void>;
  /** Fait défiler la liste jusqu'à l'évènement sélectionné, s'il est visible. */
  revealSelected: (id: number) => Promise<void>;
  removeFilter: (id: number, filterId: string) => void;
  toggleFilter: (id: number, filterId: string) => void;
  setSourceProfile: (id: number, index: number, profileId: string) => Promise<void>;
  setSourceOffset: (id: number, index: number, minutes: number) => Promise<void>;
  removeSource: (id: number, index: number) => Promise<void>;
  reapplyProfile: (profileId: string) => Promise<void>;
  toggleLive: (id: number) => Promise<void>;
  setFollow: (id: number, follow: boolean) => void;
  select: (id: number, selection: Selection | null) => void;
  reload: (id: number) => Promise<void>;
  jumpToTime: (id: number, ts: number) => Promise<void>;
  scrollToPosition: (id: number, position: number) => void;
  handleUpdate: (event: UpdateEvent) => void;
  toast: (error: unknown, kind?: Toast['kind'], group?: string) => void;
  dismissToast: (id: string) => void;
  /** Retire les notifications d'un sujet (le problème signalé est réglé). */
  dismissGroup: (group: string) => void;
}

/** Titre automatique (vide pour un onglet sans source : « Nouvel onglet », traduit). */
const titleOf = (sources: SourceInfo[]) =>
  sources.length === 0
    ? ''
    : sources.length === 1
      ? sources[0].name
      : `${sources[0].name} + ${sources.length - 1}`;

export const tabTitle = (tab: ViewTab, t: Translate) =>
  tab.customTitle || tab.title || t('tabs.newTab');

const newTabState = (info: ViewInfo): ViewTab => ({
  id: info.id,
  title: titleOf(info.sources),
  columns: info.columns,
  sources: info.sources,
  folders: info.folders,
  stats: info,
  query: { ...emptyQuery(), sort: defaultSort(useSettings.getState().newestFirst) },
  queryError: null,
  live: true,
  follow: false,
  selected: null,
  generation: 0,
  dataVersion: 0,
  invalidFrom: 0,
  newFrom: null,
  newTo: 0,
  newAt: 0,
  shiftedBy: 0,
  scrollTo: null,
  updatedAt: Date.now(),
  grouping: null,
  groups: [],
  groupsVersion: 0,
  groupFold: { open: false, except: [] },
  marked: [],
  markAnchor: null,
  bookmarks: [],
});

/** Choisit le profil de chaque fichier : détection automatique parmi les profils. */
async function specFor(path: string): Promise<SourceSpec> {
  const profiles = useSettings.getState().profiles;
  const index = await backend.detect(path, profiles.map(toParserConfig));
  const profile: ParserProfile =
    (index !== null ? profiles[index] : undefined) ??
    profiles.find((p) => p.id === RAW_PROFILE_ID) ??
    profiles[profiles.length - 1];
  return { path, profile: toProfile(profile, t), offsetMinutes: 0 };
}

/** Spécification complète d'un dossier suivi (les profils servent à la détection). */
function folderSpec(path: string, settings: FolderSettings): FolderSpec {
  const profiles = useSettings.getState().profiles;
  const forced = profiles.find((p) => p.id === settings.profileId);
  return {
    path,
    pattern: settings.pattern,
    recursive: settings.recursive,
    offsetMinutes: settings.offsetMinutes,
    profile: forced ? toProfile(forced, t) : null,
    candidates: profiles.map((p) => toProfile(p, t)),
  };
}

const DEFAULT_FOLDER_SETTINGS: FolderSettings = {
  pattern: DEFAULT_FOLDER_PATTERN,
  recursive: false,
  offsetMinutes: 0,
  profileId: null,
};

// Numéro de séquence par vue : seule la dernière requête lancée est prise en compte.
const querySeq = new Map<number, number>();

export const useViews = create<ViewsState>()((set, get) => {
  const patchTab = (id: number, patch: Partial<ViewTab> | ((t: ViewTab) => Partial<ViewTab>)) =>
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === id ? { ...t, ...(typeof patch === 'function' ? patch(t) : patch) } : t,
      ),
    }));

  const tab = (id: number) => get().tabs.find((t) => t.id === id);

  /** Nouvel état de la vue après une modification de ses sources. */
  const applyInfo = (info: ViewInfo) =>
    patchTab(info.id, (t) => ({
      columns: info.columns,
      sources: info.sources,
      folders: info.folders,
      title: titleOf(info.sources),
      stats: info,
      generation: t.generation + 1,
      selected: null,
      updatedAt: Date.now(),
    }));

  const sendQuery = async (id: number) => {
    const t = tab(id);
    if (!t) return;
    const seq = (querySeq.get(id) ?? 0) + 1;
    querySeq.set(id, seq);
    try {
      const stats = await backend.setQuery(id, t.query);
      const groups = t.grouping ? await backend.getGroups(id) : [];
      if (querySeq.get(id) !== seq) return;
      patchTab(id, (x) => ({
        stats,
        groups,
        queryError: null,
        generation: x.generation + 1,
        groupsVersion: x.groupsVersion + 1,
        marked: [],
        markAnchor: null,
      }));
    } catch (error) {
      if (querySeq.get(id) === seq) patchTab(id, { queryError: error });
    }
  };

  /** Nouvelle liste de groupes d'entrées, après des lignes ajoutées. */
  const refreshGroups = async (id: number) => {
    if (!tab(id)?.grouping) return;
    const groups = await backend.getGroups(id).catch(() => null);
    if (groups) patchTab(id, (x) => ({ groups, groupsVersion: x.groupsVersion + 1 }));
  };

  /** Applique une nouvelle liste d'onglets en retirant les groupes vides. */
  const setTabs = (tabs: ViewTab[]) =>
    set((s) => ({ tabs, tabGroups: pruneGroups(s.tabGroups, tabs) }));

  const isHidden = (t: ViewTab) =>
    !!t.groupId && !!get().tabGroups.find((g) => g.id === t.groupId)?.collapsed;

  return {
    tabs: [],
    tabGroups: [],
    activeId: null,
    busy: false,
    busyLabel: null,
    cancelling: false,
    toasts: [],

    async cancelBusy() {
      if (!get().busy || get().cancelling) return;
      set({ cancelling: true });
      await backend.cancelProgress().catch(() => undefined);
    },

    async openPaths(paths, into) {
      if (paths.length === 0) return;
      set({
        busy: true,
        busyLabel:
          paths.length === 1
            ? isUrlPath(paths[0])
              ? t('progress.openUrl', { name: urlName(paths[0]), host: urlHost(paths[0]) })
              : t('progress.openFile', { name: baseName(paths[0]) })
            : t('progress.openFiles', { count: paths.length }),
      });
      let target: ViewTab | undefined;
      try {
        // Un dossier déposé ou choisi est suivi ; un fichier est ouvert.
        const isDir = await backend.classifyPaths(paths);
        const folders = paths.filter((_, i) => isDir[i]);
        const files = paths.filter((_, i) => !isDir[i]);
        const specs = await Promise.all(files.map(specFor));
        useRecent.getState().add('folder', folders);
        useRecent.getState().add(
          'file',
          files.filter((p) => !isStreamPath(p) && !isUrlPath(p)),
        );
        useRecent.getState().add('url', files.filter(isUrlPath));

        const active = get().activeId !== null ? tab(get().activeId!) : undefined;
        target =
          into !== undefined
            ? tab(into)
            : active?.sources.length === 0 && active.folders.length === 0
              ? active
              : undefined;
        if (target) {
          let info: ViewInfo | undefined;
          try {
            for (const spec of specs) info = await backend.addSource(target.id, spec);
          } finally {
            // Ajout annulé en cours de route : les fichiers déjà ajoutés restent affichés.
            if (info) applyInfo(info);
          }
        } else {
          const info = await backend.openView(specs);
          target = newTabState(info);
          const created = target;
          set((s) => ({ tabs: [...s.tabs, created], activeId: info.id }));
        }
        for (const folder of folders) {
          if (get().cancelling) throw { code: 'cancelled' };
          await get().followFolder(target.id, folder);
        }
        await sendQuery(target.id);
      } catch (error) {
        if (isCancelled(error)) {
          get().toast(t('progress.cancelled'), 'info');
          if (target) await sendQuery(target.id);
        } else get().toast(error);
      } finally {
        set({ busy: false, busyLabel: null, cancelling: false });
      }
    },

    async restoreTabs(file) {
      set({ busy: true });
      const missing: string[] = [];
      const created: ViewTab[] = [];
      let cancelled = false;
      try {
        for (const [index, saved] of file.tabs.entries()) {
          set({
            busyLabel: t('progress.restore', { current: index + 1, total: file.tabs.length }),
          });
          const view = get().cancelling ? null : await openSaved(saved, missing);
          // Annulation : les onglets déjà rouverts restent, les suivants sont abandonnés.
          if (!view) {
            cancelled = true;
            break;
          }
          created.push({
            ...newTabState(view.info),
            customTitle: saved.title || undefined,
            groupId: saved.groupId,
            // Espace de travail d'avant le tri : l'ordre par défaut des réglages.
            query: {
              ...emptyQuery(),
              sort: defaultSort(useSettings.getState().newestFirst),
              ...saved.query,
            },
            grouping: view.grouping,
            live: !saved.paused,
            bookmarks: saved.bookmarks ?? [],
          });
        }
        // Nouveaux identifiants de groupes d'onglets : pas de collision avec les groupes ouverts.
        const ids = new Map(file.tabGroups.map((g) => [g.id, uid()]));
        for (const tab of created) if (tab.groupId) tab.groupId = ids.get(tab.groupId);
        const tabGroups = file.tabGroups.map((g) => ({ ...g, id: ids.get(g.id)! }));
        set((s) => {
          const tabs = [...s.tabs, ...created];
          return {
            tabs,
            tabGroups: pruneGroups([...s.tabGroups, ...tabGroups], tabs),
            activeId: created[file.active]?.id ?? created[0]?.id ?? s.activeId,
          };
        });
        for (const tab of created) await sendQuery(tab.id);
        if (cancelled)
          get().toast(
            t('progress.restoreCancelled', { count: created.length, total: file.tabs.length }),
            'info',
          );
      } catch (error) {
        get().toast(error);
      } finally {
        set({ busy: false, busyLabel: null, cancelling: false });
      }
      return missing;
    },

    async applyCorrelation(names) {
      try {
        const infos = await backend.setCorrelation(names);
        for (const info of infos) {
          applyInfo(info);
          await sendQuery(info.id);
        }
      } catch (error) {
        get().toast(error);
      }
    },

    async newTab(groupId) {
      try {
        const info = await backend.openView([]);
        const created = newTabState(info);
        set((s) => {
          if (!groupId) return { tabs: [...s.tabs, created], activeId: info.id };
          const tabs = moveTab([...s.tabs, created], info.id, afterGroup(s.tabs, groupId), groupId);
          const tabGroups = s.tabGroups.map((g) =>
            g.id === groupId ? { ...g, collapsed: false } : g,
          );
          return { tabs, tabGroups, activeId: info.id };
        });
      } catch (error) {
        get().toast(error);
      }
    },

    rename: (id, title) => patchTab(id, { customTitle: title.trim() || undefined }),

    closeTab: (id) => get().closeTabs([id]),

    async closeTabs(ids) {
      await Promise.all(ids.map((id) => backend.closeView(id).catch(() => undefined)));
      set((s) => {
        const index = s.tabs.findIndex((t) => t.id === s.activeId);
        const tabs = s.tabs.filter((t) => !ids.includes(t.id));
        const tabGroups = pruneGroups(s.tabGroups, tabs);
        if (s.activeId === null || !ids.includes(s.activeId)) return { tabs, tabGroups };
        // Onglet actif fermé : son voisin, de préférence visible (hors groupe replié).
        const hidden = (t: ViewTab) =>
          !!t.groupId && !!tabGroups.find((g) => g.id === t.groupId)?.collapsed;
        const candidates = [
          ...tabs.slice(Math.min(index, tabs.length)),
          ...tabs.slice(0, index).reverse(),
        ];
        const next = candidates.find((t) => !hidden(t)) ?? candidates[0];
        const groupsOpen = tabGroups.map((g) =>
          g.id === next?.groupId ? { ...g, collapsed: false } : g,
        );
        return { tabs, tabGroups: groupsOpen, activeId: next?.id ?? null };
      });
    },

    activate(id) {
      const groupId = tab(id)?.groupId;
      set((s) => ({
        activeId: id,
        tabGroups: s.tabGroups.map((g) => (g.id === groupId ? { ...g, collapsed: false } : g)),
      }));
    },

    dropTab(id, beforeId, chipOf) {
      const { tabs, tabGroups } = get();
      const dragged = tab(id);
      if (!dragged) return;
      const rest = tabs.filter((t) => t.id !== id);
      const index = beforeId === null ? rest.length : rest.findIndex((t) => t.id === beforeId);
      const groupId = dropGroup(dragged, rest[index - 1], rest[index], tabGroups, chipOf);
      setTabs(moveTab(tabs, id, beforeId, groupId));
    },

    dropTabGroup(groupId, beforeId) {
      const { tabs } = get();
      const rest = tabs.filter((t) => t.groupId !== groupId);
      let index = beforeId === null ? rest.length : rest.findIndex((t) => t.id === beforeId);
      // Pas de groupe dans un groupe : on se place avant le groupe traversé.
      const inside = rest[index - 1]?.groupId;
      if (inside && inside === rest[index]?.groupId) {
        index = rest.findIndex((t) => t.groupId === inside);
      }
      setTabs(moveGroup(tabs, groupId, rest[index]?.id ?? null));
    },

    createTabGroup(tabId) {
      const groupId = uid();
      const current = tab(tabId)?.groupId;
      set((s) => ({
        tabs: moveTab(
          s.tabs,
          tabId,
          current ? afterGroup(s.tabs, current) : nextOf(s.tabs, tabId),
          groupId,
        ),
        tabGroups: [
          ...s.tabGroups,
          { id: groupId, name: '', color: nextColor(s.tabGroups), collapsed: false },
        ],
      }));
      set((s) => ({ tabGroups: pruneGroups(s.tabGroups, s.tabs) }));
      return groupId;
    },

    addTabToGroup(tabId, groupId) {
      const { tabs } = get();
      const rest = tabs.filter((t) => t.id !== tabId);
      setTabs(moveTab(tabs, tabId, afterGroup(rest, groupId), groupId));
    },

    removeTabFromGroup(tabId) {
      const groupId = tab(tabId)?.groupId;
      if (!groupId) return;
      const { tabs } = get();
      const rest = tabs.filter((t) => t.id !== tabId);
      setTabs(moveTab(tabs, tabId, afterGroup(rest, groupId), null));
    },

    updateTabGroup: (groupId, patch) =>
      set((s) => ({
        tabGroups: s.tabGroups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)),
      })),

    toggleTabGroup(groupId) {
      const group = get().tabGroups.find((g) => g.id === groupId);
      if (!group) return;
      const collapsed = !group.collapsed;
      set((s) => ({
        tabGroups: s.tabGroups.map((g) => (g.id === groupId ? { ...g, collapsed } : g)),
      }));
      // L'onglet actif ne peut pas être caché : on active le plus proche hors du groupe.
      const active = get().activeId;
      if (collapsed && active !== null && tab(active)?.groupId === groupId) {
        const next = nearestOutside(get().tabs, groupId, isHidden);
        if (next !== null) set({ activeId: next });
      }
    },

    ungroupTabs: (groupId) =>
      setTabs(get().tabs.map((t) => (t.groupId === groupId ? { ...t, groupId: undefined } : t))),

    async setGrouping(id, grouping) {
      try {
        const groups = await backend.setGrouping(id, grouping);
        patchTab(id, (x) => ({
          grouping,
          groups,
          groupsVersion: x.groupsVersion + 1,
          generation: x.generation + 1,
          marked: [],
          markAnchor: null,
          // Même colonne (changement d'ordre) : les groupes dépliés le restent.
          groupFold:
            grouping && x.grouping?.column === grouping.column
              ? x.groupFold
              : { open: false, except: [] },
        }));
      } catch (error) {
        get().toast(error);
      }
    },

    toggleGroupFold: (id, group) =>
      patchTab(id, (x) => {
        const key = groupKey(group);
        const except = x.groupFold.except.includes(key)
          ? x.groupFold.except.filter((k) => k !== key)
          : [...x.groupFold.except, key];
        return { groupFold: { open: x.groupFold.open, except }, marked: [], markAnchor: null };
      }),

    setAllGroupsOpen: (id, open) =>
      patchTab(id, { groupFold: { open, except: [] }, marked: [], markAnchor: null }),

    setMarks: (id, marked, markAnchor) => patchTab(id, { marked, markAnchor }),

    async setQuery(id, patch) {
      patchTab(id, (t) => ({ query: { ...t.query, ...patch } }));
      await sendQuery(id);
    },

    addBookmark: (id, bookmark) =>
      patchTab(id, (x) => ({ bookmarks: addBookmark(x.bookmarks, bookmark) })),

    updateBookmark: (id, bookmarkId, patch) =>
      patchTab(id, (x) => ({
        bookmarks: x.bookmarks.map((b) => (b.id === bookmarkId ? { ...b, ...patch } : b)),
      })),

    removeBookmark: (id, bookmarkId) =>
      patchTab(id, (x) => ({ bookmarks: x.bookmarks.filter((b) => b.id !== bookmarkId) })),

    clearBookmarks: (id) => patchTab(id, { bookmarks: [] }),

    async setSort(id, sort) {
      // Le moteur garde la sélection d'évènements : seul leur ordre est recalculé.
      await get().setQuery(id, { sort });
    },

    async addFilters(id, filters, replaceGroup) {
      const t = tab(id);
      if (!t) return;
      const kept = replaceGroup
        ? t.query.filters.filter((f) => f.group !== replaceGroup)
        : t.query.filters;
      await get().setQuery(id, {
        filters: [...kept, ...filters.map((f) => ({ ...f, id: uid() }))],
      });
    },

    async revealSelected(id) {
      const selected = tab(id)?.selected;
      if (!selected) return;
      const detail = await backend.getEntry(id, selected.source, selected.index).catch(() => null);
      if (detail?.position != null) get().scrollToPosition(id, detail.position);
    },

    removeFilter(id, filterId) {
      const t = tab(id);
      const target = t?.query.filters.find((f) => f.id === filterId);
      if (!t || !target) return;
      void get().setQuery(id, {
        filters: t.query.filters.filter((f) =>
          target.group ? f.group !== target.group : f.id !== filterId,
        ),
      });
    },

    toggleFilter(id, filterId) {
      const t = tab(id);
      const target = t?.query.filters.find((f) => f.id === filterId);
      if (!t || !target) return;
      const enabled = !target.enabled;
      void get().setQuery(id, {
        filters: t.query.filters.map((f) =>
          f.id === filterId || (target.group && f.group === target.group) ? { ...f, enabled } : f,
        ),
      });
    },

    async setSourceProfile(id, index, profileId) {
      const profile = useSettings.getState().profiles.find((p) => p.id === profileId);
      if (!profile || !tab(id)) return;
      try {
        applyInfo(await backend.setSourceParser(id, index, toProfile(profile, t)));
        await sendQuery(id);
      } catch (error) {
        get().toast(error);
      }
    },

    async setSourceOffset(id, index, minutes) {
      try {
        applyInfo(await backend.setSourceOffset(id, index, minutes));
        await sendQuery(id);
      } catch (error) {
        get().toast(error);
      }
    },

    async removeSource(id, index) {
      try {
        applyInfo(await backend.removeSource(id, index));
        await sendQuery(id);
      } catch (error) {
        get().toast(error);
      }
    },

    async followFolder(id, path, settings) {
      try {
        const spec = folderSpec(path, { ...DEFAULT_FOLDER_SETTINGS, ...settings });
        applyInfo(await backend.addFolder(id, spec));
        await sendQuery(id);
      } catch (error) {
        // Annulé pendant une ouverture : `openPaths` le signale une seule fois.
        if (isCancelled(error) && get().busy) throw error;
        get().toast(error);
      }
    },

    async updateFolder(id, index, settings) {
      const folder = tab(id)?.folders[index];
      if (!folder) return;
      try {
        const spec = folderSpec(folder.path, { ...folder, ...settings });
        applyInfo(await backend.updateFolder(id, index, spec));
        await sendQuery(id);
      } catch (error) {
        get().toast(error);
      }
    },

    async removeFolder(id, index) {
      try {
        applyInfo(await backend.removeFolder(id, index));
        await sendQuery(id);
      } catch (error) {
        get().toast(error);
      }
    },

    async emptyFolder(id, index) {
      const folder = tab(id)?.folders[index];
      if (!folder) return;
      try {
        const { view, files, failed } = await backend.emptyFolder(id, index, false);
        applyInfo(view);
        await sendQuery(id);
        const name = folder.path.split(/[\\/]/).filter(Boolean).pop() ?? folder.path;
        if (files.length > 0 || failed.length === 0) {
          get().toast(t('sources.emptied', { count: files.length, name }), 'info');
        }
        if (failed.length > 0) {
          const list = failed.map(baseName).join(', ');
          get().toast(t('sources.emptyFailed', { count: failed.length, files: list }));
        }
      } catch (error) {
        get().toast(error);
      }
    },

    async reapplyProfile(profileId) {
      for (const view of get().tabs) {
        // Les dossiers reçoivent la nouvelle liste de profils (détection des fichiers à venir).
        for (const index of view.folders.keys()) await get().updateFolder(view.id, index, {});
        const sources = tab(view.id)?.sources ?? [];
        for (const [index, source] of sources.entries()) {
          if (source.profileId === profileId) {
            await get().setSourceProfile(view.id, index, profileId);
          }
        }
      }
    },

    async toggleLive(id) {
      const t = tab(id);
      if (!t) return;
      await backend.setLive(id, !t.live);
      patchTab(id, { live: !t.live });
    },

    setFollow: (id, follow) => patchTab(id, { follow }),

    select: (id, selected) => patchTab(id, { selected }),

    async reload(id) {
      try {
        applyInfo(await backend.reloadView(id));
        await sendQuery(id);
      } catch (error) {
        get().toast(error);
      }
    },

    async jumpToTime(id, ts) {
      const position = await backend.positionAt(id, ts);
      get().scrollToPosition(id, position);
    },

    scrollToPosition: (id, position) =>
      patchTab(id, (t) => ({
        follow: false,
        scrollTo: { position, nonce: (t.scrollTo?.nonce ?? 0) + 1 },
      })),

    handleUpdate(event) {
      const t = tab(event.id);
      if (!t) return;
      const stats: ViewStats = {
        total: event.total,
        matched: event.matched,
        lines: event.lines,
        size: event.size,
      };
      if (event.reset) {
        patchTab(event.id, (x) => ({
          stats,
          columns: event.columns,
          sources: event.sources,
          folders: event.folders,
          generation: x.generation + 1,
          newFrom: null,
          updatedAt: Date.now(),
          marked: [],
          markAnchor: null,
        }));
        void refreshGroups(event.id);
        return;
      }
      const fresh = newRows(t.query.sort, t.stats.matched, event.matched);
      // Plus récents en haut : les lignes déjà affichées descendent d'autant de rangs.
      const shift = fresh && isNewestFirst(t.query.sort) ? fresh[1] : 0;
      const sortedByColumn = !isTimeSort(t.query.sort) && event.matched !== t.stats.matched;
      patchTab(event.id, (x) => ({
        stats,
        sources: event.sources,
        dataVersion: x.dataVersion + 1,
        invalidFrom: event.firstChanged,
        newFrom: fresh ? fresh[0] : x.newFrom,
        newTo: fresh ? fresh[1] : x.newTo,
        newAt: fresh ? Date.now() : x.newAt,
        shiftedBy: x.shiftedBy + shift,
        // Rangs de la sélection multiple : décalés avec les lignes, ou oubliés quand un tri
        // par colonne a inséré des lignes n'importe où.
        ...(shift > 0 && {
          marked: shiftRanges(x.marked, shift),
          markAnchor: x.markAnchor === null ? null : x.markAnchor + shift,
        }),
        ...(sortedByColumn && { marked: [], markAnchor: null }),
        updatedAt: Date.now(),
      }));
      void refreshGroups(event.id);
    },

    toast(error, kind = 'error', group) {
      // Toujours noté dans le centre de notifications, à relire plus tard.
      notify({ kind, source: group === 'ingest' ? 'ingest' : 'app', error });
      const id = uid();
      const key = toastKey(error);
      // Même message déjà affiché (erreur répétée) : pas de doublon.
      if (get().toasts.some((x) => x.kind === kind && toastKey(x.error) === key)) return;
      set((s) => ({
        toasts: [
          ...s.toasts.filter((x) => !group || x.group !== group),
          { id, error, kind, group },
        ].slice(-MAX_TOASTS),
      }));
      // Une information s'efface seule ; une erreur reste jusqu'à ce qu'on la ferme, pour
      // ne pas disparaître avant d'avoir été lue (pendant une ouverture longue, par exemple).
      if (kind === 'info') setTimeout(() => get().dismissToast(id), 6000);
    },

    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

    dismissGroup: (group) => set((s) => ({ toasts: s.toasts.filter((t) => t.group !== group) })),
  };
});

/** Notifications affichées au plus : au-delà, les plus anciennes sont retirées. */
const MAX_TOASTS = 5;

/** Identité d'une notification, pour ne pas répéter le même message. */
function toastKey(error: unknown) {
  if (isEngineError(error)) return `${error.code}|${error.subject ?? ''}|${error.detail ?? ''}`;
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * Ouvre la vue d'un onglet enregistré : ses fichiers (un à un si l'un d'eux manque), ses
 * dossiers suivis, la pause et le regroupement. Les chemins introuvables vont dans `missing`.
 */
async function openSaved(saved: WorkspaceTab, missing: string[]) {
  try {
    return await openSavedView(saved, missing);
  } catch (error) {
    if (isCancelled(error)) return null;
    throw error;
  }
}

/** Erreur du moteur levée par une ouverture annulée (`cancelProgress`). */
const isCancelled = (error: unknown) => isEngineError(error) && error.code === 'cancelled';

async function openSavedView(saved: WorkspaceTab, missing: string[]) {
  const profiles = useSettings.getState().profiles;
  const specs = await Promise.all(
    saved.sources.map(async (source): Promise<SourceSpec> => {
      const profile = profiles.find((p) => p.id === source.profileId);
      if (!profile) return { ...(await specFor(source.path)), offsetMinutes: source.offsetMinutes };
      return {
        path: source.path,
        profile: toProfile(profile, t),
        offsetMinutes: source.offsetMinutes,
      };
    }),
  );
  let info: ViewInfo;
  try {
    info = await backend.openView(specs);
  } catch (error) {
    if (isCancelled(error)) throw error;
    info = await backend.openView([]);
    for (const spec of specs) {
      try {
        info = await backend.addSource(info.id, spec);
      } catch (error) {
        if (isCancelled(error)) return discard(info.id, error);
        // Un flux réseau n'existe qu'une fois reçu : il n'est pas signalé.
        if (!isStreamPath(spec.path)) missing.push(spec.path);
      }
    }
  }
  for (const folder of saved.folders) {
    try {
      info = await backend.addFolder(info.id, folderSpec(folder.path, folder));
    } catch (error) {
      if (isCancelled(error)) return discard(info.id, error);
      missing.push(folder.path);
    }
  }
  if (saved.paused) await backend.setLive(info.id, false);
  // Le regroupement est calculé par la première requête (`sendQuery`).
  let grouping: GroupSpec | null = null;
  if (saved.grouping) {
    try {
      await backend.setGrouping(info.id, saved.grouping);
      grouping = saved.grouping;
    } catch {
      // Colonne disparue (format modifié) : l'onglet s'ouvre sans regroupement.
    }
  }
  return { info, grouping };
}

/** Ferme la vue d'un onglet abandonné en cours d'ouverture, puis relève l'erreur. */
async function discard(id: number, error: unknown): Promise<never> {
  await backend.closeView(id).catch(() => undefined);
  throw error;
}

/** Onglet suivant (`null` : dernier). */
const nextOf = (tabs: ViewTab[], id: number) =>
  tabs[tabs.findIndex((t) => t.id === id) + 1]?.id ?? null;

export const tabsOfGroup = (tabs: ViewTab[], groupId: string) => tabsOf(tabs, groupId);

export const useActiveTab = () => useViews((s) => s.tabs.find((t) => t.id === s.activeId) ?? null);
