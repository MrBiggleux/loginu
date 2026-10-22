import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open, save } from '@tauri-apps/plugin-dialog';
import { engineCommands } from './commands';
import type { Backend } from './index';
import type { UpdateEvent } from '../types';

export const tauriBackend: Backend = {
  kind: 'tauri',

  async pickFiles() {
    const selected = await open({
      multiple: true,
      directory: false,
      filters: [
        { name: 'Logs', extensions: ['log', 'txt', 'out', 'err', 'xml', 'json', 'csv'] },
        { name: 'Profils CPU', extensions: ['json', 'cpuprofile'] },
        { name: 'Traces réseau (HAR)', extensions: ['har'] },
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

  async pickSavePath(defaultName, kind) {
    const filters = {
      csv: [{ name: 'CSV', extensions: ['csv'] }],
      text: [{ name: 'Logs', extensions: ['log', 'txt'] }],
      workspace: [{ name: 'Loginu', extensions: ['loggy.json', 'json'] }],
    }[kind];
    return save({ defaultPath: defaultName, filters });
  },

  async pickWorkspace() {
    const selected = await open({
      multiple: false,
      directory: false,
      filters: [{ name: 'Loginu', extensions: ['loggy.json', 'json'] }],
    });
    return typeof selected === 'string' ? selected : null;
  },

  exportView: (id, path, format, columns, headers, spans) =>
    invoke('export_view', { id, path, format, columns, headers, spans }),
  startIngest: (config, maxMb) => invoke('start_ingest', { config, maxMb }),
  stopIngest: () => invoke('stop_ingest'),
  profilerProcesses: (path) => invoke('profiler_processes', { path }),
  profilerStart: (path, pid, name) => invoke('profiler_start', { path, pid, name }),
  profilerStop: (pid) => invoke('profiler_stop', { pid }),
  profilerSessions: () => invoke('profiler_sessions'),
  dotnetLaunch: (path, request) => invoke('dotnet_launch', { path, request }),
  dotnetLaunchStop: (id) => invoke('dotnet_launch_stop', { id }),
  dotnetLaunches: () => invoke('dotnet_launches'),
  dotnetEnv: (path, shell) => invoke('dotnet_env', { path, shell }),
  sqlExecute: (path, request) => invoke('sql_execute', { path, request }),
  datanukiConnections: () => invoke('datanuki_connections'),
  dotnetEf6: (path, action, target, dryRun) =>
    invoke('dotnet_ef6', { path, action, target, dryRun }),

  async pickDotnetTarget(kind) {
    const filters =
      kind === 'app'
        ? [{ name: '.NET', extensions: ['csproj', 'fsproj', 'vbproj', 'dll', 'exe'] }]
        : [{ name: '.NET Framework', extensions: ['config', 'exe'] }];
    const selected = await open({ multiple: false, directory: false, filters });
    return typeof selected === 'string' ? selected : null;
  },

  ...engineCommands(invoke),

  onUpdate: (handler) => listen<UpdateEvent>('view-updated', (e) => handler(e.payload)),

  onFileDrop: (handler) =>
    getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === 'drop' && event.payload.paths.length > 0) {
        handler(event.payload.paths);
      }
    }),
};
