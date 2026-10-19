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
