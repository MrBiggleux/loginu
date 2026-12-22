import { Channel, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open, save } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import { engineCommands } from './commands';
import type { Backend } from './index';
import type { AiChunk, AppUpdateProgress, CopilotDeviceCode, UpdateEvent } from '../types';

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
      workspace: [{ name: 'Loginu', extensions: ['loginu.json', 'json'] }],
    }[kind];
    return save({ defaultPath: defaultName, filters });
  },

  async pickWorkspace() {
    const selected = await open({
      multiple: false,
      directory: false,
      // Espaces de travail des versions ≤ 0.2 (`.loggy.json`) compris : extension `json`.
      filters: [{ name: 'Loginu', extensions: ['loginu.json', 'loggy.json', 'json'] }],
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
  emptyFolder: (id, index, dryRun) => invoke('empty_folder', { id, index, dryRun }),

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

  openUrl: (url) => openUrl(url),
  setUrlAuth: (host, auth) => invoke('set_url_auth', { host, auth }),
  urlAuthKinds: (hosts) => invoke('url_auth_kinds', { hosts }),
  aiPolicy: () => invoke('ai_policy'),
  aiStatus: () => invoke('ai_status'),
  setAiKey: (provider, key) => invoke('set_ai_key', { provider, key }),
  aiCheck: (provider, key) => invoke('ai_check', { provider, key }),
  aiLocalModels: (endpoint, provider, key) =>
    invoke('ai_local_models', { endpoint, provider: provider ?? null, key: key ?? null }),
  copilotStatus: () => invoke('copilot_status'),
  async copilotLogin(onCode) {
    // Écoute posée avant de lancer la connexion : le code arrive pendant la commande.
    const unlisten = await listen<CopilotDeviceCode>('loginu://copilot-code', (e) =>
      onCode(e.payload),
    );
    try {
      await invoke('copilot_login');
    } finally {
      unlisten();
    }
  },
  copilotLoginCancel: () => invoke('copilot_login_cancel'),
  aiExplain: (request, opId) => invoke('ai_explain', { request, opId }),
  aiFilters: (request, opId) => invoke('ai_filters', { request, opId }),
  aiSummary: (request, opId) => invoke('ai_summary', { request, opId }),
  aiCancel: (opId) => invoke('ai_cancel', { opId }),
  onAiChunk(handler) {
    const unlisten = listen<AiChunk>('loginu://ai', (e) => handler(e.payload));
    return () => void unlisten.then((stop) => stop());
  },

  onFileDrop: (handler) =>
    getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === 'drop' && event.payload.paths.length > 0) {
        handler(event.payload.paths);
      }
    }),

  appUpdateStatus: () => invoke('update_status'),
  appUpdateCheck: (language) => invoke('update_check', { language }),
  appUpdateDownload(onProgress) {
    // Astuce React (et Tauri) : un `Channel` reçoit les messages d'une commande en cours,
    // dans l'ordre, sans évènement global à écouter puis à retirer.
    const onProgressChannel = new Channel<AppUpdateProgress>();
    onProgressChannel.onmessage = onProgress;
    return invoke('update_download', { onProgress: onProgressChannel });
  },
  appUpdateInstall: () => invoke('update_install'),
};
