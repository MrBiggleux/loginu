import { create } from 'zustand';
import { backend } from '../lib/backend';
import type { IngestConfig, IngestStatus, StreamInfo } from '../lib/types';
import { useSettings, type IngestSettings } from './settings';
import { useViews } from './views';

interface StreamsState {
  /** Écoute en cours (`null` : réception désactivée). */
  status: IngestStatus | null;
  streams: StreamInfo[];
  /** Heure de la dernière mise à jour de la liste (flux actifs : reçus juste avant). */
  checkedAt: number;
}

/** Réception de logs par le réseau : état de l'écoute et flux reçus. */
export const useStreams = create<StreamsState>()(() => ({
  status: null,
  streams: [],
  checkedAt: 0,
}));

const LIST_INTERVAL = 2000;
let timer: ReturnType<typeof setInterval> | undefined;

export function ingestConfig(settings: IngestSettings): IngestConfig {
  const host = settings.remote ? '0.0.0.0' : '127.0.0.1';
  return {
    http: settings.http ? `${host}:${settings.httpPort}` : null,
    udp: settings.udp ? `${host}:${settings.udpPort}` : null,
    syslog: settings.syslog ? `${host}:${settings.syslogPort}` : null,
    otlp: settings.otlp ? `${host}:${settings.otlpPort}` : null,
  };
}

async function refresh() {
  const streams = await backend.listStreams().catch(() => null);
  if (!streams) return;
  const previous = useStreams.getState().streams;
  const checkedAt = Date.now();
  if (JSON.stringify(previous) !== JSON.stringify(streams)) {
    useStreams.setState({ streams, checkedAt });
  } else if (streams.length > 0) {
    useStreams.setState({ checkedAt });
  }
}

/** Démarre, redémarre ou arrête l'écoute selon les réglages. */
export async function applyIngest(settings: IngestSettings) {
  clearInterval(timer);
  // Serveur Loggy : la réception est toujours active, réglée au lancement du serveur.
  if (!settings.enabled && backend.kind !== 'server') {
    await backend.stopIngest().catch(() => undefined);
    useStreams.setState({ status: null });
    await refresh();
    return;
  }
  try {
    const status = await backend.startIngest(ingestConfig(settings), settings.maxMb);
    useStreams.setState({ status });
    if (status.error) useViews.getState().toast(status.error);
  } catch (error) {
    useViews.getState().toast(error);
  }
  await refresh();
  timer = setInterval(() => void refresh(), LIST_INTERVAL);
}

/** Au démarrage : écoute selon les réglages, puis à chaque modification. */
export function startIngest() {
  void applyIngest(useSettings.getState().ingest);
  useSettings.subscribe((state, previous) => {
    if (state.ingest !== previous.ingest) void applyIngest(state.ingest);
  });
}

export async function forgetStream(name: string) {
  await backend.removeStream(name);
  await refresh();
}

/** Attente de la réception (démarrage de l'écoute, premier évènement d'un flux). */
const WAIT_STEP_MS = 250;

/**
 * Réception HTTP active, pour les fonctions .NET qui y envoient leurs données : activée
 * (dans les réglages) si besoin. Renvoie `false` si elle n'a pas pu démarrer (port pris…).
 */
export async function ensureHttpIngest(): Promise<boolean> {
  if (useStreams.getState().status?.http) return true;
  const { ingest, set } = useSettings.getState();
  set({ ingest: { ...ingest, enabled: true, http: true } });
  for (let waited = 0; waited < 5000; waited += WAIT_STEP_MS) {
    if (useStreams.getState().status?.http) return true;
    await new Promise((r) => setTimeout(r, WAIT_STEP_MS));
  }
  return !!useStreams.getState().status?.http;
}

/** Ouvre un flux dans une vue dès qu'il existe (premiers évènements reçus). */
export async function openStreamWhenReady(source: string, timeoutMs = 20_000) {
  const path = `stream://${source}`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const streams = await backend.listStreams().catch(() => []);
    if (streams.some((s) => s.path === path)) {
      const views = useViews.getState();
      if (!views.tabs.some((tab) => tab.sources.some((s) => s.path === path)))
        await views.openPaths([path]);
      return true;
    }
    await new Promise((r) => setTimeout(r, 2 * WAIT_STEP_MS));
  }
  return false;
}
