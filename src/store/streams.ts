import { create } from 'zustand';
import { backend } from '../lib/backend';
import type { IngestConfig, IngestStatus, StreamInfo } from '../lib/types';
import { added } from '../lib/notifications';
import { notify } from './notifications';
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
/** Première liste lue : les flux déjà là (serveur Loginu) ne sont pas annoncés. */
let listed = false;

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
  // Une application (ou un émetteur syslog, un exportateur OpenTelemetry…) envoie des logs.
  if (listed) {
    for (const s of added(previous, streams, (x) => x.name)) {
      notify({
        kind: 'info',
        source: 'stream',
        text: {
          key: s.remote ? 'notifications.newStreamFrom' : 'notifications.newStream',
          params: { name: s.name, protocol: s.protocol.toUpperCase(), remote: s.remote },
        },
      });
    }
  }
  listed = true;
  if (JSON.stringify(previous) !== JSON.stringify(streams)) {
    useStreams.setState({ streams, checkedAt });
  } else if (streams.length > 0) {
    useStreams.setState({ checkedAt });
  }
}

/** Adresses d'écoute lisibles : `HTTP 127.0.0.1:5341 · UDP 127.0.0.1:7071`. */
const listening = (status: IngestStatus) =>
  (
    [
      ['HTTP', status.http],
      ['UDP', status.udp],
      ['Syslog', status.syslog],
      ['OTLP', status.otlp],
    ] as const
  )
    .filter(([, address]) => address)
    .map(([name, address]) => `${name} ${address}`)
    .join(' · ');

/**
 * Changements de l'écoute appliqués l'un après l'autre : deux réglages rapprochés ne se
 * disputent pas les ports.
 */
let applying: Promise<void> = Promise.resolve();

/** Démarre, reconfigure ou arrête l'écoute selon les réglages (dans l'ordre des appels). */
export function applyIngest(settings: IngestSettings) {
  applying = applying.then(() => applyNow(settings)).catch(() => undefined);
  return applying;
}

async function applyNow(settings: IngestSettings) {
  clearInterval(timer);
  // Serveur Loginu : la réception est toujours active, réglée au lancement du serveur.
  if (!settings.enabled && backend.kind !== 'server') {
    await backend.stopIngest().catch(() => undefined);
    // Réception coupée : ses erreurs de ports ne sont plus d'actualité.
    useViews.getState().dismissGroup('ingest');
    if (useStreams.getState().status)
      notify({ kind: 'info', source: 'ingest', text: { key: 'notifications.ingestStopped' } });
    useStreams.setState({ status: null });
    await refresh();
    return;
  }
  try {
    const status = await backend.startIngest(ingestConfig(settings), settings.maxMb);
    const before = useStreams.getState().status;
    useStreams.setState({ status });
    const addresses = listening(status);
    // Démarrage, ou écoute modifiée (ports, protocoles) : une ligne, pas à chaque réglage.
    if (addresses && addresses !== (before ? listening(before) : '')) {
      notify({
        kind: 'success',
        source: 'ingest',
        text: {
          key: before ? 'notifications.ingestRestarted' : 'notifications.ingestStarted',
          params: { addresses },
        },
      });
    }
    // Une seule notification d'écoute à la fois : la nouvelle remplace l'ancienne, et
    // disparaît quand tous les ports sont ouverts.
    if (status.error) useViews.getState().toast(status.error, 'error', 'ingest');
    else useViews.getState().dismissGroup('ingest');
  } catch (error) {
    useViews.getState().toast(error, 'error', 'ingest');
  }
  await refresh();
  timer = setInterval(() => void refresh(), LIST_INTERVAL);
}

/** Au démarrage : écoute selon les réglages, puis à chaque modification. */
export function startIngest() {
  void applyIngest(useSettings.getState().ingest);
  // Saisie d'un port chiffre par chiffre, interrupteurs basculés à la suite : un seul
  // changement, une fois les réglages stables.
  let pending: ReturnType<typeof setTimeout> | undefined;
  useSettings.subscribe((state, previous) => {
    if (state.ingest === previous.ingest) return;
    clearTimeout(pending);
    pending = setTimeout(() => void applyIngest(useSettings.getState().ingest), APPLY_DELAY);
  });
}

/** Délai avant d'appliquer un changement des réglages de réception. */
const APPLY_DELAY = 400;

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
