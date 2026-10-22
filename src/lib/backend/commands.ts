import type { Backend } from './index';
import type { Query } from '../types';

/** Appel d'une commande du moteur par son nom : `invoke` (Tauri) ou `POST /api/…` (serveur). */
export type Call = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

type EngineCommands = Pick<
  Backend,
  | 'readWorkspace'
  | 'writeWorkspace'
  | 'selectionText'
  | 'setCorrelation'
  | 'related'
  | 'trace'
  | 'flame'
  | 'listStreams'
  | 'removeStream'
  | 'classifyPaths'
  | 'pathsExist'
  | 'progress'
  | 'cancelProgress'
  | 'detect'
  | 'openView'
  | 'closeView'
  | 'reloadView'
  | 'addSource'
  | 'removeSource'
  | 'setSourceParser'
  | 'addFolder'
  | 'updateFolder'
  | 'removeFolder'
  | 'setSourceOffset'
  | 'setQuery'
  | 'getRows'
  | 'getEntry'
  | 'distinctValues'
  | 'histogram'
  | 'setGrouping'
  | 'getGroups'
  | 'getGroupRows'
  | 'locate'
  | 'positionAt'
  | 'errorMarks'
  | 'nextError'
  | 'setLive'
  | 'setPollInterval'
>;

// Le moteur ne connaît pas les champs réservés à l'interface (id, groupe).
const toEngineQuery = (query: Query) => ({
  ...query,
  filters: query.filters.map(({ id: _id, group: _group, ...filter }) => filter),
});

/**
 * Commandes du moteur, communes à l'application de bureau et au serveur : mêmes noms et
 * mêmes arguments que les commandes Rust (`src-tauri/src/lib.rs`, `Engine::dispatch`).
 */
export const engineCommands = (call: Call): EngineCommands => ({
  readWorkspace: (path) => call('read_workspace', { path }),
  writeWorkspace: (path, content) => call('write_workspace', { path, content }),
  selectionText: (id, spans) => call('selection_text', { id, spans }),
  setCorrelation: (names) => call('set_correlation', { names }),
  related: (id, source, index, limit) => call('related', { id, source, index, limit }),
  trace: (id, source, index, limit) => call('trace', { id, source, index, limit }),
  flame: (id, mode) => call('flame', { id, mode: mode ?? null }),
  listStreams: () => call('list_streams'),
  removeStream: (name) => call('remove_stream', { name }),
  classifyPaths: (paths) => call('classify_paths', { paths }),
  pathsExist: (paths) => call('paths_exist', { paths }),
  progress: () => call('progress'),
  cancelProgress: () => call('cancel_progress'),
  detect: (path, candidates) => call('detect', { path, candidates }),
  openView: (sources) => call('open_view', { sources }),
  closeView: (id) => call('close_view', { id }),
  reloadView: (id) => call('reload_view', { id }),
  addSource: (id, source) => call('add_source', { id, source }),
  removeSource: (id, index) => call('remove_source', { id, index }),
  setSourceParser: (id, index, profile) => call('set_source_parser', { id, index, profile }),
  addFolder: (id, folder) => call('add_folder', { id, folder }),
  updateFolder: (id, index, folder) => call('update_folder', { id, index, folder }),
  removeFolder: (id, index) => call('remove_folder', { id, index }),
  setSourceOffset: (id, index, minutes) => call('set_source_offset', { id, index, minutes }),
  setQuery: (id, query) => call('set_query', { id, query: toEngineQuery(query) }),
  getRows: (id, start, count) => call('get_rows', { id, start, count }),
  getEntry: (id, source, index) => call('get_entry', { id, source, index }),
  distinctValues: (id, column, limit, filtered = false, search) =>
    call('distinct_values', { id, column, limit, filtered, search: search || null }),
  histogram: (id, buckets) => call('histogram', { id, buckets }),
  setGrouping: (id, grouping) => call('set_grouping', { id, grouping }),
  getGroups: (id) => call('get_groups', { id }),
  getGroupRows: (id, group, start, count) => call('get_group_rows', { id, group, start, count }),
  locate: (id, position) => call('locate', { id, position }),
  positionAt: (id, ts) => call('position_at', { id, ts }),
  errorMarks: (id, limit) => call('error_marks', { id, limit }),
  nextError: (id, from, forward) => call('next_error', { id, from, forward }),
  setLive: (id, live) => call('set_live', { id, live }),
  setPollInterval: (ms) => call('set_poll_interval', { ms }),
});
