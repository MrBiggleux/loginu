import { browse } from '../../store/fileBrowser';
import type { UpdateEvent } from '../types';
import { engineCommands } from './commands';
import type { Backend } from './index';
import { noAi } from './demoAi';
import { noUpdates } from './demoUpdates';

/** Ce que le serveur dit de lui-même (`GET /api/info`). */
export interface ServerInfo {
  server: true;
  version: string;
  /** Un jeton d'accès est exigé. */
  auth: boolean;
  /** Dossiers lisibles. */
  roots: string[];
  udp: string | null;
  /** Réception syslog (UDP et TCP), option `--syslog`. */
  syslog: string | null;
}

export interface DirEntry {
  name: string;
  path: string;
  dir: boolean;
  size: number;
  modified: number | null;
}

export interface Listing {
  path: string | null;
  parent: string | null;
  entries: DirEntry[];
}

const TOKEN_KEY = 'loggy-token';

/** Jeton : `?token=` dans l'adresse (retiré ensuite), sinon celui de la session. */
function initialToken() {
  const url = new URL(window.location.href);
  const fromUrl = url.searchParams.get('token');
  if (fromUrl) {
    url.searchParams.delete('token');
    window.history.replaceState(null, '', url);
    sessionStorage.setItem(TOKEN_KEY, fromUrl);
    return fromUrl;
  }
  return sessionStorage.getItem(TOKEN_KEY);
}

let token: string | null = null;

/** Demande le jeton à l'utilisateur (refusé ou absent). */
function askToken() {
  const given = window.prompt('Loginu : jeton d’accès au serveur / server access token');
  if (given) {
    token = given.trim();
    sessionStorage.setItem(TOKEN_KEY, token);
  }
  return !!given;
}

async function request(path: string, body?: unknown, retry = true): Promise<Response> {
  const response = await fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body ?? null),
  });
  if (response.status === 401 && retry && askToken()) return request(path, body, false);
  if (!response.ok) {
    // Erreur structurée du moteur (code, sujet), traduite par l'interface.
    throw await response.json().catch(() => new Error(`${response.status} ${response.statusText}`));
  }
  return response;
}

const call = async <T>(command: string, args?: Record<string, unknown>): Promise<T> =>
  (await (await request(`/api/${command}`, args ?? {})).json()) as T;

export const listDir = (path: string | null) => call<Listing>('list_dir', { path });

/** Vues ouvertes par ce navigateur, signalées au serveur pour qu'il ne les ferme pas. */
const openViews = new Set<number>();
const KEEPALIVE_MS = 60_000;

/** Télécharge un contenu sous le nom `name`. */
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Le serveur Loginu (`loginu-server`) : les commandes du moteur en JSON, les mises à jour
 * par Server-Sent Events, et un navigateur de fichiers du serveur à la place des dialogues.
 */
export function httpBackend(info: ServerInfo): Backend {
  token = initialToken();
  if (info.auth && !token) askToken();
  setInterval(() => {
    if (openViews.size > 0) void request('/api/keepalive', { ids: [...openViews] });
  }, KEEPALIVE_MS);

  const commands = engineCommands(call);
  return {
    kind: 'server',
    ...commands,

    pickFiles: () => browse('files'),
    pickFolder: async () => (await browse('folder'))[0] ?? null,
    pickWorkspace: async () => (await browse('workspace'))[0] ?? null,
    // Les exports sont téléchargés : le nom suffit. Un espace de travail est enregistré
    // sur le serveur, dans un dossier autorisé.
    pickSavePath: async (defaultName, kind) =>
      kind === 'workspace' ? ((await browse('save', defaultName))[0] ?? null) : defaultName,

    async exportView(id, path, format, columns, headers, spans) {
      const response = await request('/api/export', { id, format, columns, headers, spans });
      download(await response.blob(), path);
      return Number(response.headers.get('x-loginu-events') ?? 0);
    },

    async openView(sources) {
      const view = await commands.openView(sources);
      openViews.add(view.id);
      return view;
    },

    async closeView(id) {
      openViews.delete(id);
      await commands.closeView(id);
    },

    // La réception est assurée par le serveur lui-même (même port, et UDP s'il est activé).
    startIngest: async () => ({
      http: window.location.host,
      udp: info.udp,
      syslog: info.syslog,
      syslogTcp: info.syslog,
      // OTLP : sur le port principal du serveur (`/v1/traces`, `/v1/logs`).
      otlp: window.location.host,
      error: null,
    }),
    stopIngest: async () => undefined,

    // Profileur .NET : lancé à côté de l'application de bureau seulement. Sur un serveur,
    // `loginu-dotnet profile --pid … --loginu <adresse du serveur>` en ligne de commande.
    profilerProcesses: async () => {
      throw { code: 'profilerUnavailable' };
    },
    profilerStart: async () => {
      throw { code: 'profilerUnavailable' };
    },
    profilerStop: async () => undefined,
    profilerSessions: async () => [],
    // Fonctions .NET : celles de l'application de bureau (le serveur n'a pas de compagnon).
    dotnetLaunch: async () => {
      throw { code: 'profilerUnavailable' };
    },
    dotnetLaunchStop: async () => undefined,
    dotnetLaunches: async () => [],
    dotnetEnv: async () => {
      throw { code: 'profilerUnavailable' };
    },
    dotnetEf6: async () => {
      throw { code: 'profilerUnavailable' };
    },
    // Supprimer des fichiers du serveur depuis le navigateur : non (lecture seule).
    emptyFolder: async () => {
      throw { code: 'emptyFolderUnavailable' };
    },
    // Requêtes SQL : depuis l'application de bureau (compagnon .NET sur le poste).
    sqlExecute: async () => {
      throw { code: 'sqlUnavailable' };
    },
    // Les connexions de Datanuki sont celles du poste de l'utilisateur, pas du serveur.
    datanukiConnections: async () => ({ found: false, path: '', connections: [] }),
    pickDotnetTarget: async () => null,

    async onUpdate(handler) {
      const url = `/api/updates${token ? `?token=${encodeURIComponent(token)}` : ''}`;
      const source = new EventSource(url);
      source.addEventListener('view-updated', (e) =>
        handler(JSON.parse((e as MessageEvent<string>).data) as UpdateEvent),
      );
      return () => source.close();
    },

    // Pas de glisser-déposer de fichiers locaux : ils ne sont pas sur le serveur.
    onFileDrop: async () => () => undefined,

    openUrl: async (url) => void window.open(url, '_blank', 'noopener'),
    // Les URL s'ouvrent depuis l'application de bureau (trousseau du poste).
    setUrlAuth: async (host) => {
      throw { code: 'urlUnsupported', subject: host };
    },
    urlAuthKinds: async (hosts) => hosts.map(() => null),
    // Aides IA : celles de l'application de bureau (clés dans le trousseau du poste) ; le
    // serveur n'en propose pas, rien n'apparaît.
    ...noAi,
    ...noUpdates,
  };
}
