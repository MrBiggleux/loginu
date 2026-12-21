import type {
  AiChunk,
  AppUpdateInfo,
  AppUpdateProgress,
  AppUpdateStatus,
  CopilotDeviceCode,
  AiExplainRequest,
  AiFilterRequest,
  AiKeyedService,
  AiPolicy,
  AiService,
  AiStatus,
  AiSummaryRequest,
  AiText,
  CopilotStatus,
  EmptiedFolder,
  EntryDetail,
  ErrorMarks,
  ExportFormat,
  SaveKind,
  Span,
  FolderSpec,
  GroupInfo,
  GroupPosition,
  GroupSpec,
  Histogram,
  Profile,
  LogRow,
  ParserConfig,
  IngestConfig,
  IngestStatus,
  Progress,
  Query,
  Related,
  Trace,
  FlameMode,
  FlameProfile,
  StreamInfo,
  DotnetProcess,
  EnvShell,
  LaunchRequest,
  LaunchSession,
  ProfilerSession,
  SourceSpec,
  SqlRequest,
  DatanukiConnections,
  SqlResult,
  UpdateEvent,
  UrlAuth,
  UrlAuthKind,
  ValueCount,
  ViewInfo,
  ViewStats,
} from '../types';

/**
 * Contrat entre l'interface et le moteur. Trois implémentations :
 * - `tauri`  : le vrai moteur Rust, dans l'application de bureau ;
 * - `server` : le moteur Rust du serveur Loginu (`loginu-server`), depuis un navigateur ;
 * - `demo`   : une simulation en mémoire, pour développer l'interface dans un navigateur.
 */
export interface Backend {
  readonly kind: 'tauri' | 'demo' | 'server';
  pickFiles(): Promise<string[]>;
  pickFolder(): Promise<string | null>;
  /** Chemin d'enregistrement choisi par l'utilisateur (`null` : annulé). */
  pickSavePath(defaultName: string, kind: SaveKind): Promise<string | null>;
  /** Espace de travail à ouvrir (`.loginu.json`), ou `null`. */
  pickWorkspace(): Promise<string | null>;
  readWorkspace(path: string): Promise<string>;
  writeWorkspace(path: string, content: string): Promise<void>;
  /** Écrit les évènements (toute la vue filtrée, ou `spans`) ; renvoie leur nombre. */
  exportView(
    id: number,
    path: string,
    format: ExportFormat,
    columns: string[],
    headers: string[],
    spans: Span[] | null,
  ): Promise<number>;
  /** Texte complet des évènements désignés, pour le presse-papiers. */
  selectionText(id: number, spans: Span[]): Promise<string>;
  /**
   * Réception de logs par le réseau (HTTP, UDP) : (re)démarre l'écoute ; chaque flux reçu
   * est gardé en mémoire (`maxMb` au plus) et s'ouvre comme un fichier (`stream://nom`).
   */
  startIngest(config: IngestConfig, maxMb: number): Promise<IngestStatus>;
  stopIngest(): Promise<void>;
  listStreams(): Promise<StreamInfo[]>;
  removeStream(name: string): Promise<boolean>;
  /**
   * Profileur .NET en direct (application de bureau) : le compagnon `loginu-dotnet` (chemin
   * `path`, vide : celui du PATH) liste les processus .NET et s'attache à l'un d'eux ; ses
   * piles arrivent par la réception HTTP dans le flux de la session.
   */
  profilerProcesses(path: string): Promise<DotnetProcess[]>;
  profilerStart(path: string, pid: number, name: string): Promise<ProfilerSession>;
  profilerStop(pid: number): Promise<void>;
  profilerSessions(): Promise<ProfilerSession[]>;
  /**
   * Application .NET lancée par Loginu avec son startup hook (`loginu-dotnet run`) : ses
   * requêtes SQL d'EF Core et d'EF6 (et sa sortie console, son profil CPU si demandés)
   * arrivent par la réception HTTP, sans modifier son code.
   */
  dotnetLaunch(path: string, request: LaunchRequest): Promise<LaunchSession>;
  dotnetLaunchStop(id: number): Promise<void>;
  dotnetLaunches(): Promise<LaunchSession[]>;
  /** Variables d'environnement qui branchent une application lancée ailleurs (IIS, Visual Studio). */
  dotnetEnv(path: string, shell: EnvShell): Promise<string>;
  /**
   * Intercepteur EF6 d'une application .NET Framework (dossier, .exe ou .config) : copie
   * des DLL et déclaration dans le .config (ou simulation), ou retrait. Renvoie le compte rendu.
   */
  dotnetEf6(
    path: string,
    action: 'install' | 'uninstall',
    target: string,
    dryRun: boolean,
  ): Promise<string>;
  /**
   * Requête sur une base SQL Server, PostgreSQL ou Oracle, par le compagnon
   * (`loginu-dotnet sql`) : lignes renvoyées, lignes modifiées, durée, ou erreur du serveur.
   */
  sqlExecute(path: string, request: SqlRequest): Promise<SqlResult>;
  /** Connexions enregistrées dans Datanuki sur ce poste (application de bureau seulement). */
  datanukiConnections(): Promise<DatanukiConnections>;
  /** Choix d'une application .NET : projet, DLL ou exécutable (`app`), .config ou .exe (`framework`). */
  pickDotnetTarget(kind: 'app' | 'framework'): Promise<string | null>;
  /** Avancement des lectures en cours (barre de progression des ouvertures). */
  progress(): Promise<Progress>;
  /**
   * Annule les ouvertures en cours (fichiers, dossiers, espace de travail) : elles échouent
   * avec l'erreur `cancelled`. La surveillance des vues déjà ouvertes continue.
   */
  cancelProgress(): Promise<void>;
  /** Pour chaque chemin, `true` s'il existe encore (éléments récents de l'accueil). */
  pathsExist(paths: string[]): Promise<boolean[]>;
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
  /**
   * Supprime du disque les fichiers d'un dossier suivi qui correspondent à son motif, et les
   * retire de la vue (application de bureau seulement). Avec `dryRun`, rien n'est supprimé :
   * renvoie la liste des fichiers concernés.
   */
  emptyFolder(id: number, index: number, dryRun: boolean): Promise<EmptiedFolder>;
  setSourceOffset(id: number, index: number, minutes: number): Promise<ViewInfo>;
  setQuery(id: number, query: Query): Promise<ViewStats>;
  getRows(id: number, start: number, count: number): Promise<LogRow[]>;
  getEntry(id: number, source: number, index: number): Promise<EntryDetail>;
  /**
   * Colonnes de corrélation équivalentes (`correlationId`, `X-Correlation-Id`…), réunies
   * dans la colonne `@correlation` de toutes les vues ; renvoie les vues modifiées.
   */
  setCorrelation(names: string[]): Promise<ViewInfo[]>;
  /** Évènements de la vue portant le même identifiant de corrélation (`null` : aucun). */
  related(id: number, source: number, index: number, limit: number): Promise<Related | null>;
  /** Trace de l'évènement : spans et logs de même `traceId` (`null` : pas d'identifiant). */
  trace(id: number, source: number, index: number, limit: number): Promise<Trace | null>;
  /**
   * Profil de la vue filtrée : spans cumulés par chemin d'appel et par endpoint, ou piles
   * échantillonnées (colonne `frames`). `mode` absent : les spans s'il y en a.
   */
  flame(id: number, mode?: FlameMode): Promise<FlameProfile>;
  /**
   * Valeurs les plus fréquentes d'une colonne, sur toute la vue ou la vue filtrée ;
   * `search` : seulement celles qui le contiennent (sans tenir compte de la casse).
   */
  distinctValues(
    id: number,
    column: string,
    limit: number,
    filtered?: boolean,
    search?: string,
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
  /** Erreurs de la vue filtrée dans l'ordre de la grille : leur nombre et les `limit` premières. */
  errorMarks(id: number, limit: number): Promise<ErrorMarks>;
  /**
   * Rang de l'erreur suivante (`forward`) ou précédente après le rang `from` ; sans `from`,
   * la première ou la dernière. `null` : aucune (pas de reprise au début).
   */
  nextError(id: number, from: number | null, forward: boolean): Promise<number | null>;
  setLive(id: number, live: boolean): Promise<void>;
  setPollInterval(ms: number): Promise<void>;
  onUpdate(handler: (event: UpdateEvent) => void): Promise<() => void>;
  /** Ouvre une page dans le navigateur (créer une clé d'API, installer un serveur local). */
  openUrl(url: string): Promise<void>;
  /**
   * Logs ouverts par URL : enregistre (ou, avec `null`, supprime) l'authentification jointe
   * aux requêtes vers `host` (`hôte` ou `hôte:port`), dans le trousseau du système.
   */
  setUrlAuth(host: string, auth: UrlAuth | null): Promise<void>;
  /** Pour chaque hôte, le type d'authentification enregistrée, ou `null`. */
  urlAuthKinds(hosts: string[]): Promise<(UrlAuthKind | null)[]>;

  /* Aides IA (src-tauri/src/ai.rs) : clés dans le trousseau, jamais renvoyées ici. */
  /** Règle du poste (`LOGINU_AI`) ; le serveur Loginu n'en propose pas (désactivées). */
  aiPolicy(): Promise<AiPolicy>;
  /** Clés d'API enregistrées (présence seulement). */
  aiStatus(): Promise<AiStatus>;
  /** Enregistre (ou, avec `null`, supprime) la clé d'API d'un fournisseur (dont le compatible). */
  setAiKey(provider: AiKeyedService | 'compatible', key: string | null): Promise<void>;
  /** Vérifie la clé saisie, sinon celle enregistrée (liste des modèles : gratuit). */
  aiCheck(provider: AiKeyedService, key: string | null): Promise<void>;
  /**
   * Modèles d'un serveur local, ou d'un point d'accès compatible OpenAI (`provider`) avec la
   * clé saisie (`key`), sinon celle du trousseau : sert aussi de test de connexion.
   */
  aiLocalModels(endpoint: string, provider?: AiService, key?: string | null): Promise<string[]>;
  /** GitHub Copilot CLI : présente ou non, sa version et le compte connecté (sans requête). */
  copilotStatus(): Promise<CopilotStatus>;
  /**
   * Connecte GitHub Copilot CLI au compte GitHub par code (`copilot login --device-code`) :
   * `onCode` reçoit le code à saisir sur GitHub ; la promesse se résout une fois l'accès
   * autorisé.
   */
  copilotLogin(onCode: (code: CopilotDeviceCode) => void): Promise<void>;
  /** Annule la connexion en cours (la promesse de `copilotLogin` échoue). */
  copilotLoginCancel(): Promise<void>;
  /** Explique un évènement ; le texte arrive aussi par `onAiChunk`. */
  aiExplain(request: AiExplainRequest, opId: string): Promise<AiText>;
  /** Filtres (JSON) d'après une recherche décrite en langage naturel. */
  aiFilters(request: AiFilterRequest, opId: string): Promise<AiText>;
  /** Analyse des évènements sélectionnés, ou des erreurs de la vue. */
  aiSummary(request: AiSummaryRequest, opId: string): Promise<AiText>;
  /** Interrompt une demande (le texte reçu est gardé). */
  aiCancel(opId: string): Promise<void>;
  onAiChunk(handler: (chunk: AiChunk) => void): () => void;
  onFileDrop(handler: (paths: string[]) => void): Promise<() => void>;

  /* Mises à jour automatiques depuis les releases GitHub (application de bureau,
  src-tauri/src/updates.rs) ; le serveur Loginu et la démo n'en installent pas. */
  /** Mises à jour possibles sur ce poste (`LOGINU_UPDATES`), version en cours. */
  appUpdateStatus(): Promise<AppUpdateStatus>;
  /**
   * Release plus récente que la version en cours (`null` : à jour), avec le changelog de son
   * tag dans `language`. Erreur `updateUnavailable` : la dernière release n'a pas de mise à
   * jour pour cette installation.
   */
  appUpdateCheck(language: string): Promise<AppUpdateInfo | null>;
  /** Télécharge le paquet trouvé et vérifie sa signature ; rien n'est installé. */
  appUpdateDownload(onProgress: (progress: AppUpdateProgress) => void): Promise<void>;
  /** Installe le paquet téléchargé et redémarre (ne revient qu'en cas d'échec). */
  appUpdateInstall(): Promise<void>;
}

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Interface servie par `loginu-server` : il répond à `/api/info` (le serveur de Vite non). */
async function serverInfo() {
  if (isTauri || typeof window === 'undefined') return null;
  try {
    const response = await fetch('/api/info');
    const info = (await response.json()) as import('./http').ServerInfo;
    return response.ok && info?.server ? info : null;
  } catch {
    return null;
  }
}

const server = await serverInfo();

// Import dynamique : le code Tauri n'est pas chargé dans le navigateur, et inversement.
export const backend: Backend = isTauri
  ? (await import('./tauri')).tauriBackend
  : server
    ? (await import('./http')).httpBackend(server)
    : (await import('./demo')).demoBackend;
