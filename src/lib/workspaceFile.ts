/**
 * Espaces de travail : les onglets (sources, formats, décalages, filtres, regroupement) et
 * leurs groupes, enregistrés dans un fichier `.loginu.json` ou gardés pour le prochain
 * démarrage. Fonctions pures, testées seules.
 */
import type { Bookmark } from './bookmarks';
import { emptyQuery, type GroupSpec, type Query } from './types';
import type { TabGroup } from '../store/tabGroups';

export const WORKSPACE_EXTENSION = '.loginu.json';
/** Extensions reconnues : la nouvelle, et celle des versions ≤ 0.2 (Loggy), encore ouverte. */
export const WORKSPACE_EXTENSIONS = [WORKSPACE_EXTENSION, '.loggy.json'];

/** Extension d'espace de travail du fichier, ou `undefined`. */
export const workspaceExtensionOf = (path: string) =>
  WORKSPACE_EXTENSIONS.find((ext) => path.toLowerCase().endsWith(ext));

export interface WorkspaceSource {
  path: string;
  profileId: string;
  offsetMinutes: number;
}

export interface WorkspaceFolder {
  path: string;
  pattern: string;
  recursive: boolean;
  offsetMinutes: number;
  profileId: string | null;
}

export interface WorkspaceTab {
  /** Titre choisi par l'utilisateur. */
  title?: string;
  /** Fichiers ouverts un à un (ceux des dossiers suivis sont retrouvés par le dossier). */
  sources: WorkspaceSource[];
  folders: WorkspaceFolder[];
  query: Query;
  grouping: GroupSpec | null;
  /** Groupe d'onglets (identifiant dans `tabGroups`). */
  groupId?: string;
  /** Suivi des fichiers en pause. */
  paused?: boolean;
  /** Signets posés sur des lignes. */
  bookmarks?: Bookmark[];
}

export interface WorkspaceFile {
  app: 'loginu';
  version: 1;
  tabs: WorkspaceTab[];
  tabGroups: TabGroup[];
  /** Index de l'onglet actif. */
  active: number;
}

/** Ce qu'il faut d'un onglet pour l'enregistrer (sous-ensemble de `ViewTab`). */
export interface TabLike {
  id: number;
  customTitle?: string;
  sources: { path: string; profileId: string; offsetMinutes: number; folder: number | null }[];
  folders: WorkspaceFolder[];
  query: Query;
  grouping: GroupSpec | null;
  groupId?: string;
  live: boolean;
  bookmarks?: Bookmark[];
}

export function snapshot(
  tabs: TabLike[],
  tabGroups: TabGroup[],
  activeId: number | null,
): WorkspaceFile {
  return {
    app: 'loginu',
    version: 1,
    tabs: tabs.map((tab) => ({
      ...(tab.customTitle ? { title: tab.customTitle } : {}),
      sources: tab.sources
        .filter((s) => s.folder === null)
        .map(({ path, profileId, offsetMinutes }) => ({ path, profileId, offsetMinutes })),
      folders: tab.folders.map(({ path, pattern, recursive, offsetMinutes, profileId }) => ({
        path,
        pattern,
        recursive,
        offsetMinutes,
        profileId,
      })),
      query: tab.query,
      grouping: tab.grouping,
      ...(tab.groupId ? { groupId: tab.groupId } : {}),
      ...(tab.live ? {} : { paused: true }),
      ...(tab.bookmarks?.length ? { bookmarks: tab.bookmarks } : {}),
    })),
    tabGroups: tabGroups.filter((g) => tabs.some((t) => t.groupId === g.id)),
    active: Math.max(
      0,
      tabs.findIndex((t) => t.id === activeId),
    ),
  };
}

/** Lit un espace de travail ; lève une erreur si le contenu n'en est pas un. */
export function parseWorkspace(text: string): WorkspaceFile {
  const data = JSON.parse(text) as Partial<WorkspaceFile> | null;
  // `loggy` : fichier enregistré par une version ≤ 0.2, relu tel quel (réécrit en `loginu`).
  if (!data || !['loginu', 'loggy'].includes(data.app as string) || !Array.isArray(data.tabs)) {
    throw new Error('not a Loginu workspace');
  }
  return {
    app: 'loginu',
    version: 1,
    tabs: data.tabs.map((tab) => ({
      ...tab,
      sources: Array.isArray(tab.sources) ? tab.sources : [],
      folders: Array.isArray(tab.folders) ? tab.folders : [],
      query: { ...emptyQuery(), ...tab.query },
      grouping: tab.grouping ?? null,
    })),
    tabGroups: Array.isArray(data.tabGroups) ? data.tabGroups : [],
    active: typeof data.active === 'number' ? data.active : 0,
  };
}

/** Applique `map` à tous les chemins de l'espace de travail. */
export function mapPaths(file: WorkspaceFile, map: (path: string) => string): WorkspaceFile {
  return {
    ...file,
    tabs: file.tabs.map((tab) => ({
      ...tab,
      sources: tab.sources.map((s) => ({ ...s, path: map(s.path) })),
      folders: tab.folders.map((f) => ({ ...f, path: map(f.path) })),
    })),
  };
}

// --- Chemins (Windows, macOS, Linux) ------------------------------------------------

const SCHEME = /^[a-z][\w+.-]*:\/\//i;
const DRIVE = /^[a-z]:[\\/]/i;

export const isAbsolute = (path: string) =>
  path.startsWith('/') || path.startsWith('\\\\') || DRIVE.test(path) || SCHEME.test(path);

const separatorOf = (path: string) => (DRIVE.test(path) || path.startsWith('\\\\') ? '\\' : '/');

/** Dossier contenant le fichier. */
export function dirName(path: string) {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return cut <= 0 ? path.slice(0, cut + 1) : path.slice(0, cut);
}

export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/**
 * Chemin raccourci par le début, pour garder la partie qui distingue deux éléments de même
 * nom : « …/Repositories/loginu/samples ».
 */
export function shortenPath(path: string, max = 34) {
  if (path.length <= max) return path;
  const separator = path.includes('\\') && !path.includes('/') ? '\\' : '/';
  const parts = path.split(/[\\/]/).filter(Boolean);
  let kept = '';
  for (let i = parts.length - 1; i >= 0; i--) {
    const next = kept ? `${parts[i]}${separator}${kept}` : parts[i];
    if (next.length + 2 > max) break;
    kept = next;
  }
  return kept ? `…${separator}${kept}` : `…${path.slice(-(max - 1))}`;
}

/** Nom affiché d'un espace de travail : nom du fichier sans `.loginu.json` (ou `.loggy.json`). */
export function workspaceName(path: string) {
  const name = baseName(path);
  const extension = workspaceExtensionOf(name);
  return extension ? name.slice(0, -extension.length) : name;
}

/** Racine (`/`, `C:`, `\\serveur\partage`) et segments d'un chemin absolu. */
function split(path: string) {
  const parts = path.split(/[\\/]+/);
  if (path.startsWith('\\\\')) {
    return { root: `\\\\${parts[1]}\\${parts[2]}`.toLowerCase(), segments: parts.slice(3) };
  }
  if (DRIVE.test(path)) return { root: parts[0].toLowerCase(), segments: parts.slice(1) };
  return { root: '/', segments: parts.slice(1) };
}

/**
 * Chemin de `target` relatif au dossier `base` (séparateur `/`), pour partager l'espace de
 * travail ; `target` inchangé s'il est sur un autre disque ou n'est pas un fichier local.
 */
export function relativePath(base: string, target: string) {
  if (SCHEME.test(target) || SCHEME.test(base) || !isAbsolute(target) || !isAbsolute(base)) {
    return target;
  }
  const from = split(base);
  const to = split(target);
  if (from.root !== to.root) return target;
  // Windows ne distingue pas la casse.
  const same = (a: string, b: string) =>
    from.root === '/' ? a === b : a.toLowerCase() === b.toLowerCase();
  const a = from.segments.filter(Boolean);
  const b = to.segments.filter(Boolean);
  let common = 0;
  while (common < a.length && common < b.length && same(a[common], b[common])) common++;
  const up = a.slice(common).map(() => '..');
  return [...up, ...b.slice(common)].join('/') || '.';
}

/** Chemin absolu d'un chemin relatif au dossier `base` (chemin absolu : inchangé). */
export function resolvePath(base: string, path: string) {
  if (isAbsolute(path)) return path;
  const separator = separatorOf(base);
  const { root, segments } = split(base);
  const out = segments.filter(Boolean);
  for (const part of path.split(/[\\/]+/)) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  const prefix = root === '/' ? '/' : base.slice(0, root.length) + separator;
  return prefix + out.join(separator);
}
