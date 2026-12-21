import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { t } from '../i18n';
import { backend } from '../lib/backend';
import {
  baseName,
  dirName,
  mapPaths,
  parseWorkspace,
  relativePath,
  resolvePath,
  snapshot,
  WORKSPACE_EXTENSION,
  workspaceExtensionOf,
  type WorkspaceFile,
} from '../lib/workspaceFile';
import { useRecent } from './recent';
import { useSettings } from './settings';
import { startIngest } from './streams';
import { useViews } from './views';

interface WorkspaceState {
  /** Fichier de l'espace de travail ouvert (`null` : aucun). */
  path: string | null;
  /** Onglets de la session, rouverts au démarrage. */
  session: WorkspaceFile | null;
}

/** Espace de travail courant et dernière session (persistés). */
export const useWorkspace = create<WorkspaceState>()(
  persist(() => ({ path: null, session: null }) as WorkspaceState, {
    name: 'loggy-workspace',
  }),
);

export const isWorkspacePath = (path: string) => workspaceExtensionOf(path) !== undefined;

const current = () => {
  const { tabs, tabGroups, activeId } = useViews.getState();
  return snapshot(tabs, tabGroups, activeId);
};

/** Signale les chemins introuvables à la réouverture des onglets. */
function reportMissing(missing: string[]) {
  if (missing.length === 0) return;
  const paths = missing.map(baseName).join(', ');
  useViews.getState().toast(t('workspace.missing', { count: missing.length, paths }));
}

/** Ouvre un espace de travail (choisi par l'utilisateur sans `path`) à la place des onglets. */
export async function openWorkspace(path?: string) {
  const file = path ?? (await backend.pickWorkspace());
  if (!file) return;
  const views = useViews.getState();
  let workspace: WorkspaceFile;
  try {
    const text = await backend.readWorkspace(file);
    try {
      workspace = parseWorkspace(text);
    } catch {
      views.toast(t('workspace.invalid', { name: baseName(file) }));
      return;
    }
  } catch (error) {
    views.toast(error);
    useRecent.getState().remove(file);
    return;
  }
  // Chemins relatifs au fichier de l'espace de travail.
  const base = dirName(file);
  await views.closeTabs(views.tabs.map((tab) => tab.id));
  const missing = await views.restoreTabs(mapPaths(workspace, (p) => resolvePath(base, p)));
  useWorkspace.setState({ path: file });
  useRecent.getState().add('workspace', [file]);
  reportMissing(missing);
}

/** Enregistre les onglets dans l'espace de travail courant, ou dans un nouveau fichier. */
export async function saveWorkspace(saveAs = false) {
  const views = useViews.getState();
  let file = saveAs ? null : useWorkspace.getState().path;
  if (!file) {
    const name = useWorkspace.getState().path
      ? baseName(useWorkspace.getState().path!)
      : `${t('workspace.button')}${WORKSPACE_EXTENSION}`;
    file = await backend.pickSavePath(name, 'workspace');
    if (!file) return;
    if (!file.toLowerCase().endsWith('.json')) file += WORKSPACE_EXTENSION;
  }
  const base = dirName(file);
  const workspace = mapPaths(current(), (p) => relativePath(base, p));
  try {
    await backend.writeWorkspace(file, JSON.stringify(workspace, null, 2) + '\n');
    useWorkspace.setState({ path: file });
    useRecent.getState().add('workspace', [file]);
    views.toast(t('workspace.saved', { name: baseName(file) }), 'info');
  } catch (error) {
    views.toast(error);
  }
}

/** Rouvre les onglets de la dernière session (accueil). */
export async function resumeSession() {
  const { session } = useWorkspace.getState();
  if (session) reportMissing(await useViews.getState().restoreTabs(session));
}

/** Ferme tous les onglets et oublie l'espace de travail courant. */
export async function closeWorkspace() {
  const views = useViews.getState();
  await views.closeTabs(views.tabs.map((tab) => tab.id));
  useWorkspace.setState({ path: null });
}

let started = false;
/** Enregistrement immédiat de la session (posé par `startSession`). */
let flushSession: (() => void) | null = null;

/** Enregistre la session tout de suite (avant le redémarrage d'une mise à jour). */
export const saveSessionNow = () => flushSession?.();

/**
 * Au démarrage : rouvre les onglets de la session précédente (selon le réglage), puis
 * enregistre la session à chaque changement des onglets (au plus une fois par seconde).
 */
export async function startSession() {
  if (started) return;
  started = true;
  startIngest();
  // Colonnes de corrélation : avant les onglets, puis à chaque modification du réglage.
  await useViews.getState().applyCorrelation(useSettings.getState().correlationColumns);
  useSettings.subscribe((state, previous) => {
    if (state.correlationColumns !== previous.correlationColumns) {
      void useViews.getState().applyCorrelation(state.correlationColumns);
    }
  });
  const { session } = useWorkspace.getState();
  // Des espaces de travail ont été enregistrés : l'accueil les propose (avec la dernière
  // session) au lieu de rouvrir directement les onglets.
  const hasWorkspaces = useRecent.getState().items.some((item) => item.kind === 'workspace');
  if (hasWorkspaces) {
    useWorkspace.setState({ path: null });
  } else if (useSettings.getState().restoreSession && session && session.tabs.length > 0) {
    reportMissing(await useViews.getState().restoreTabs(session));
  } else if (!useSettings.getState().restoreSession) {
    useWorkspace.setState({ path: null });
  }

  let last = JSON.stringify(current());
  let timer: ReturnType<typeof setTimeout> | null = null;
  const save = () => {
    timer = null;
    const next = current();
    const text = JSON.stringify(next);
    if (text === last) return;
    last = text;
    useWorkspace.setState({ session: next });
  };
  useViews.subscribe((state, previous) => {
    const changed =
      state.tabs !== previous.tabs ||
      state.tabGroups !== previous.tabGroups ||
      state.activeId !== previous.activeId;
    if (changed && !timer) timer = setTimeout(save, 1000);
  });
  window.addEventListener('beforeunload', save);
  flushSession = save;
}
