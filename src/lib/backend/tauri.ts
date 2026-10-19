import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';
import type { Backend } from './index';
import type { Query, UpdateEvent } from '../types';

// Le moteur ne connaît pas les champs réservés à l'interface (id, groupe).
const toEngineQuery = (query: Query) => ({
  ...query,
  filters: query.filters.map(({ id: _id, group: _group, ...filter }) => filter),
});

export const tauriBackend: Backend = {
  kind: 'tauri',

  async pickFiles() {
    const selected = await open({
      multiple: true,
      directory: false,
      filters: [
        { name: 'Logs', extensions: ['log', 'txt', 'out', 'err', 'xml', 'json', 'csv'] },
        { name: 'Tous les fichiers', extensions: ['*'] },
      ],
    });
    if (!selected) return [];
    return Array.isArray(selected) ? selected : [selected];
  },

  async pickFolder() {
    const selected = await open({ multiple: false, directory: true });
    return typeof selected === 'string' ? selected : null;
  },

  classifyPaths: (paths) => invoke('classify_paths', { paths }),
  detect: (path, candidates) => invoke('detect', { path, candidates }),
  openView: (sources) => invoke('open_view', { sources }),
  closeView: (id) => invoke('close_view', { id }),
  reloadView: (id) => invoke('reload_view', { id }),
  addSource: (id, source) => invoke('add_source', { id, source }),
  removeSource: (id, index) => invoke('remove_source', { id, index }),
  setSourceParser: (id, index, profile) => invoke('set_source_parser', { id, index, profile }),
  addFolder: (id, folder) => invoke('add_folder', { id, folder }),
  updateFolder: (id, index, folder) => invoke('update_folder', { id, index, folder }),
  removeFolder: (id, index) => invoke('remove_folder', { id, index }),
  setSourceOffset: (id, index, minutes) => invoke('set_source_offset', { id, index, minutes }),
  setQuery: (id, query) => invoke('set_query', { id, query: toEngineQuery(query) }),
  getRows: (id, start, count) => invoke('get_rows', { id, start, count }),
  getEntry: (id, source, index) => invoke('get_entry', { id, source, index }),
  distinctValues: (id, column, limit, filtered = false) =>
    invoke('distinct_values', { id, column, limit, filtered }),
  histogram: (id, buckets) => invoke('histogram', { id, buckets }),
  setGrouping: (id, grouping) => invoke('set_grouping', { id, grouping }),
  getGroups: (id) => invoke('get_groups', { id }),
  getGroupRows: (id, group, start, count) => invoke('get_group_rows', { id, group, start, count }),
  locate: (id, position) => invoke('locate', { id, position }),
  positionAt: (id, ts) => invoke('position_at', { id, ts }),
  setLive: (id, live) => invoke('set_live', { id, live }),
  setPollInterval: (ms) => invoke('set_poll_interval', { ms }),

  onUpdate: (handler) => listen<UpdateEvent>('view-updated', (e) => handler(e.payload)),

  onFileDrop: (handler) =>
    getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === 'drop' && event.payload.paths.length > 0) {
        handler(event.payload.paths);
      }
    }),
};
