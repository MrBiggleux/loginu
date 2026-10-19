import { create } from 'zustand';
import { backend } from '../lib/backend';
import { t, type Translate } from '../i18n';
import {
  DEFAULT_FOLDER_PATTERN,
  RAW_PROFILE_ID,
  toParserConfig,
  toProfile,
  type ParserProfile,
} from '../lib/presets';
import { uid } from '../lib/text';
import type {
  Column,
  ColumnFilter,
  FolderInfo,
  FolderSpec,
  Query,
  SourceInfo,
  SourceSpec,
  UpdateEvent,
  ViewInfo,
  ViewStats,
} from '../lib/types';
import { emptyQuery } from '../lib/types';
import { useSettings } from './settings';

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
  /** Positions ≥ `newFrom` arrivées à `newAt` : animées à l'affichage. */
  newFrom: number | null;
  newAt: number;
  /** Demande de défilement vers une position (`nonce` pour la répéter). */
  scrollTo: { position: number; nonce: number } | null;
  /** Dernière mise à jour reçue (horodatage local). */
  updatedAt: number;
}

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
  /** Erreur ou texte, traduit à l'affichage (voir `describeError`). */
  error: unknown;
  kind: 'error' | 'info';
}

interface ViewsState {
  tabs: ViewTab[];
  activeId: number | null;
  busy: boolean;
  toasts: Toast[];

  /**
   * Ouvre des fichiers ou des dossiers (suivis) dans une nouvelle vue, ou dans `into`, ou
   * dans l'onglet actif s'il est vide.
   */
  openPaths: (paths: string[], into?: number) => Promise<void>;
  /** Suit un dossier dans la vue `id`. */
  followFolder: (id: number, path: string, settings?: Partial<FolderSettings>) => Promise<void>;
  updateFolder: (id: number, index: number, settings: Partial<FolderSettings>) => Promise<void>;
  removeFolder: (id: number, index: number) => Promise<void>;
  /** Nouvel onglet vide (bouton + des onglets). */
  newTab: () => Promise<void>;
  rename: (id: number, title: string) => void;
  closeTab: (id: number) => Promise<void>;
  activate: (id: number) => void;
  setQuery: (id: number, patch: Partial<Query>) => Promise<void>;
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
  toast: (error: unknown, kind?: Toast['kind']) => void;
  dismissToast: (id: string) => void;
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
  query: emptyQuery(),
  queryError: null,
  live: true,
  follow: false,
  selected: null,
  generation: 0,
  dataVersion: 0,
  invalidFrom: 0,
  newFrom: null,
  newAt: 0,
  scrollTo: null,
  updatedAt: Date.now(),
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
      if (querySeq.get(id) !== seq) return;
      patchTab(id, (x) => ({ stats, queryError: null, generation: x.generation + 1 }));
    } catch (error) {
      if (querySeq.get(id) === seq) patchTab(id, { queryError: error });
    }
  };

  return {
    tabs: [],
    activeId: null,
    busy: false,
    toasts: [],

    async openPaths(paths, into) {
      if (paths.length === 0) return;
      set({ busy: true });
      try {
        // Un dossier déposé ou choisi est suivi ; un fichier est ouvert.
        const isDir = await backend.classifyPaths(paths);
        const folders = paths.filter((_, i) => isDir[i]);
        const specs = await Promise.all(paths.filter((_, i) => !isDir[i]).map(specFor));

        const active = get().activeId !== null ? tab(get().activeId!) : undefined;
        let target =
          into !== undefined
            ? tab(into)
            : active?.sources.length === 0 && active.folders.length === 0
              ? active
              : undefined;
        if (target) {
          let info: ViewInfo | undefined;
          for (const spec of specs) info = await backend.addSource(target.id, spec);
          if (info) applyInfo(info);
        } else {
          const info = await backend.openView(specs);
          target = newTabState(info);
          const created = target;
          set((s) => ({ tabs: [...s.tabs, created], activeId: info.id }));
        }
        for (const folder of folders) await get().followFolder(target.id, folder);
        await sendQuery(target.id);
      } catch (error) {
        get().toast(error);
      } finally {
        set({ busy: false });
      }
    },

    async newTab() {
      try {
        const info = await backend.openView([]);
        set((s) => ({ tabs: [...s.tabs, newTabState(info)], activeId: info.id }));
      } catch (error) {
        get().toast(error);
      }
    },

    rename: (id, title) => patchTab(id, { customTitle: title.trim() || undefined }),

    async closeTab(id) {
      await backend.closeView(id).catch(() => undefined);
      set((s) => {
        const index = s.tabs.findIndex((t) => t.id === id);
        const tabs = s.tabs.filter((t) => t.id !== id);
        const activeId =
          s.activeId === id ? (tabs[Math.min(index, tabs.length - 1)]?.id ?? null) : s.activeId;
        return { tabs, activeId };
      });
    },

    activate: (id) => set({ activeId: id }),

    async setQuery(id, patch) {
      patchTab(id, (t) => ({ query: { ...t.query, ...patch } }));
      await sendQuery(id);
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
        }));
        return;
      }
      const grew = event.matched > t.stats.matched;
      patchTab(event.id, (x) => ({
        stats,
        sources: event.sources,
        dataVersion: x.dataVersion + 1,
        invalidFrom: event.firstChanged,
        newFrom: grew ? t.stats.matched : x.newFrom,
        newAt: grew ? Date.now() : x.newAt,
        updatedAt: Date.now(),
      }));
    },

    toast(error, kind = 'error') {
      const id = uid();
      set((s) => ({ toasts: [...s.toasts, { id, error, kind }] }));
      setTimeout(() => get().dismissToast(id), 6000);
    },

    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  };
});

export const useActiveTab = () => useViews((s) => s.tabs.find((t) => t.id === s.activeId) ?? null);
