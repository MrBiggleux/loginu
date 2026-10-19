import type {
  EntryDetail,
  FolderSpec,
  GroupInfo,
  GroupPosition,
  GroupSpec,
  Histogram,
  Profile,
  LogRow,
  ParserConfig,
  Query,
  SourceSpec,
  UpdateEvent,
  ValueCount,
  ViewInfo,
  ViewStats,
} from '../types';

/**
 * Contrat entre l'interface et le moteur. Deux implémentations :
 * - `tauri` : le vrai moteur Rust, dans l'application de bureau ;
 * - `demo`  : une simulation en mémoire, pour développer l'interface dans un navigateur.
 */
export interface Backend {
  readonly kind: 'tauri' | 'demo';
  pickFiles(): Promise<string[]>;
  pickFolder(): Promise<string | null>;
  /** Pour chaque chemin, `true` s'il s'agit d'un dossier. */
  classifyPaths(paths: string[]): Promise<boolean[]>;
  /** Index du profil le plus adapté au fichier, ou `null`. */
  detect(path: string, candidates: ParserConfig[]): Promise<number | null>;
  openView(sources: SourceSpec[]): Promise<ViewInfo>;
  closeView(id: number): Promise<void>;
  reloadView(id: number): Promise<ViewInfo>;
  addSource(id: number, source: SourceSpec): Promise<ViewInfo>;
  removeSource(id: number, index: number): Promise<ViewInfo>;
  setSourceParser(id: number, index: number, profile: Profile): Promise<ViewInfo>;
  addFolder(id: number, folder: FolderSpec): Promise<ViewInfo>;
  updateFolder(id: number, index: number, folder: FolderSpec): Promise<ViewInfo>;
  removeFolder(id: number, index: number): Promise<ViewInfo>;
  setSourceOffset(id: number, index: number, minutes: number): Promise<ViewInfo>;
  setQuery(id: number, query: Query): Promise<ViewStats>;
  getRows(id: number, start: number, count: number): Promise<LogRow[]>;
  getEntry(id: number, source: number, index: number): Promise<EntryDetail>;
  /** Valeurs les plus fréquentes d'une colonne, sur toute la vue ou la vue filtrée. */
  distinctValues(
    id: number,
    column: string,
    limit: number,
    filtered?: boolean,
  ): Promise<ValueCount[]>;
  /** Répartition dans le temps de la vue filtrée, en `buckets` intervalles au plus. */
  histogram(id: number, buckets: number): Promise<Histogram>;
  /** Regroupe la vue filtrée selon une colonne (`null` : plus de regroupement). */
  setGrouping(id: number, grouping: GroupSpec | null): Promise<GroupInfo[]>;
  getGroups(id: number): Promise<GroupInfo[]>;
  getGroupRows(id: number, group: number, start: number, count: number): Promise<LogRow[]>;
  /** Groupe et rang de la position filtrée `position`. */
  locate(id: number, position: number): Promise<GroupPosition | null>;
  /** Première position filtrée à partir de l'instant `ts` (ms UTC). */
  positionAt(id: number, ts: number): Promise<number>;
  setLive(id: number, live: boolean): Promise<void>;
  setPollInterval(ms: number): Promise<void>;
  onUpdate(handler: (event: UpdateEvent) => void): Promise<() => void>;
  onFileDrop(handler: (paths: string[]) => void): Promise<() => void>;
}

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

// Import dynamique : le code Tauri n'est pas chargé dans le navigateur, et inversement.
export const backend: Backend = isTauri
  ? (await import('./tauri')).tauriBackend
  : (await import('./demo')).demoBackend;
