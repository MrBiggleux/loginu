// Types partagés avec le moteur Rust (crates/loginu-core). Les noms suivent le
// `#[serde(rename_all = "camelCase")]` côté Rust.

import type {
  AiChunk,
  AiKeyedService,
  AiKeyStatus,
  AiOptions,
  AiPolicy,
  AiProvider,
  AiText,
  CopilotAuth,
  CopilotStatus,
  DeviceCode,
} from '@bestiaire/ai';

export const RAW_COLUMN = '@raw';
export const LINE_COLUMN = '@line';
/** Texte complet de l'évènement, propriétés comprises (comme la recherche plein texte). */
export const TEXT_COLUMN = '@text';
/** Horodatage normalisé (millisecondes UTC) : fenêtres de temps. */
export const TIME_COLUMN = '@time';
/** Fichier d'origine, dans une vue à plusieurs sources. */
export const SOURCE_COLUMN = '@source';
/** Format (parser) du fichier d'origine, dans une vue à plusieurs sources. */
export const PARSER_COLUMN = '@parser';

export type FormatKind =
  | 'regex'
  | 'log4jXml'
  | 'w3c'
  | 'json'
  | 'syslog5424'
  | 'logfmt'
  | 'cri'
  | 'journalExport'
  | 'cpuProfile'
  /** Trace réseau d'un navigateur (HAR) : une requête par évènement. */
  | 'har';

export interface CustomColumn {
  name: string;
  /** Colonne source, ou `@raw` pour l'évènement complet. */
  source: string;
  pattern: string;
}

export interface ParserConfig {
  format: FormatKind;
  pattern: string;
  multiline: boolean;
  customColumns: CustomColumn[];
  defaultLevel: string;
}

export type FilterOp =
  | 'contains'
  | 'notContains'
  | 'equals'
  | 'notEquals'
  | 'matches'
  | 'notMatches'
  | 'in'
  | 'notIn'
  | 'gt'
  | 'lt'
  | 'empty'
  | 'notEmpty';

export interface ColumnFilter {
  id: string;
  column: string;
  op: FilterOp;
  value: string;
  values: string[];
  caseSensitive: boolean;
  enabled: boolean;
  /** Les filtres d'un même groupe s'affichent et se retirent ensemble. */
  group?: string;
}

export interface Query {
  text: string;
  regex: boolean;
  caseSensitive: boolean;
  filters: ColumnFilter[];
  /** Ordre de la grille (`null` : ordre de la vue, du plus ancien au plus récent). */
  sort?: SortSpec | null;
}

/**
 * Tri de la grille : colonne (vide ou `timestamp` : ordre chronologique de la vue) et sens.
 * Le moteur insère les lignes reçues à leur rang, y compris en mode suivi.
 */
export interface SortSpec {
  column: string;
  descending: boolean;
}

export interface Column {
  name: string;
  kind: 'pattern' | 'custom' | 'property' | 'source';
}

/** Format d'un fichier : configuration et identité du profil choisi. */
export interface Profile {
  id: string;
  /** Nom affiché : valeur de la colonne `@parser`. */
  name: string;
  parser: ParserConfig;
}

export interface SourceSpec {
  path: string;
  profile: Profile;
  offsetMinutes: number;
}

/** Dossier suivi : ses fichiers (actuels et futurs) correspondant au motif. */
export interface FolderSpec {
  path: string;
  /** Motifs séparés par `;` : `*.log;*.txt`. */
  pattern: string;
  recursive: boolean;
  offsetMinutes: number;
  /** Format imposé ; `null` : détecté pour chaque fichier parmi `candidates`. */
  profile: Profile | null;
  candidates: Profile[];
}

export interface FolderInfo {
  path: string;
  pattern: string;
  recursive: boolean;
  offsetMinutes: number;
  profileId: string | null;
  files: number;
}

export interface SourceInfo {
  path: string;
  /** Nom unique dans la vue (dossier parent ajouté pour les fichiers homonymes). */
  name: string;
  profileId: string;
  parserName: string;
  /** Index du dossier suivi qui a ajouté ce fichier. */
  folder: number | null;
  format: FormatKind;
  size: number;
  lines: number;
  total: number;
  offsetMinutes: number;
  firstTs: number | null;
  lastTs: number | null;
}

export interface ViewStats {
  total: number;
  matched: number;
  lines: number;
  size: number;
}

export interface ViewInfo extends ViewStats {
  id: number;
  columns: Column[];
  sources: SourceInfo[];
  folders: FolderInfo[];
}

/** « Vider le dossier » : vue à jour, fichiers supprimés (ou à supprimer, essai à blanc). */
export interface EmptiedFolder {
  view: ViewInfo;
  files: string[];
  /** Fichiers impossibles à supprimer (ouverts par une autre application, protégés). */
  failed: string[];
}

export interface UpdateEvent extends ViewInfo {
  reset: boolean;
  /** Première position filtrée à recharger, si `reset` est faux. */
  firstChanged: number;
}

export type Range16 = [number, number];

export interface LogRow {
  source: number;
  index: number;
  line: number;
  lineCount: number;
  ts: number | null;
  cells: string[];
  highlights?: Range16[][];
}

/** Erreur repérée dans la vue (signets automatiques) : sa ligne et son rang affiché. */
export interface ErrorMark extends LogRow {
  position: number;
}

export interface ErrorMarks {
  /** Nombre d'erreurs de la vue filtrée, au-delà de la liste renvoyée. */
  total: number;
  marks: ErrorMark[];
}

export interface EntryDetail {
  source: number;
  index: number;
  line: number;
  lineCount: number;
  ts: number | null;
  raw: string;
  fields: string[];
  highlights: Range16[];
  position: number | null;
}

export interface ValueCount {
  value: string;
  count: number;
}

export type ExportFormat = 'text' | 'csv';

/** Avancement des lectures longues (ouverture, ajout ou relecture de fichiers), en octets. */
export interface Progress {
  active: boolean;
  done: number;
  total: number;
  /** Fichier en cours de lecture. */
  current: string;
  /** Annulation demandée (`cancelProgress`), pas encore prise en compte. */
  cancelled: boolean;
}

/** Préfixe des flux reçus par le réseau, ouverts comme des fichiers (`stream://nom`). */
export const STREAM_SCHEME = 'stream://';

export const isStreamPath = (path: string) => path.startsWith(STREAM_SCHEME);

/**
 * Authentification jointe aux requêtes vers un hôte (logs ouverts par URL) : jeton personnel
 * (`Authorization: Bearer`) ou identifiant et mot de passe (Basic). Rangée dans le trousseau
 * du système par l'application de bureau, jamais renvoyée à l'interface.
 */
export type UrlAuth =
  { kind: 'bearer'; token: string } | { kind: 'basic'; user: string; password: string };

export type UrlAuthKind = UrlAuth['kind'];

/** Processus .NET auquel le profileur peut s'attacher (compagnon `loginu-dotnet`). */
export interface DotnetProcess {
  pid: number;
  name: string;
  commandLine: string;
}

/** Session de profilage lancée par Loginu : ses piles arrivent dans le flux `source`. */
export interface ProfilerSession {
  pid: number;
  name: string;
  source: string;
  running: boolean;
  /** Dernières lignes d'erreur du compagnon. */
  message: string;
}

/** Application .NET à lancer avec Loginu (startup hook : requêtes SQL sans modifier son code). */
export interface LaunchRequest {
  /** Projet (.csproj ou son dossier), DLL ou exécutable. */
  target: string;
  args: string[];
  /** Envoie aussi la sortie console (flux `console-<nom>`). */
  console: boolean;
  /** Profile aussi le CPU (flux `profile-<nom>-<pid>`). */
  profile: boolean;
}

/** Application .NET lancée par Loginu (`loginu-dotnet run`). */
export interface LaunchSession {
  id: number;
  name: string;
  target: string;
  /** Flux des requêtes SQL. */
  source: string;
  /** Flux de la sortie console, si demandée. */
  console: string | null;
  running: boolean;
  /** Dernières lignes du compagnon (démarrage, fin, erreurs). */
  message: string;
}

/** Syntaxe des variables d'environnement (`loginu-dotnet env`). */
export type EnvShell = 'powershell' | 'cmd' | 'bash' | 'launchSettings';

/** Flux reçu par le réseau (HTTP, UDP, syslog, OpenTelemetry). */
export interface StreamInfo {
  name: string;
  path: string;
  format: FormatKind;
  protocol: 'http' | 'udp' | 'tcp' | 'otlp';
  remote: string;
  events: number;
  bytes: number;
  firstSeen: number;
  lastSeen: number;
}

/** Adresses d'écoute (`127.0.0.1:5341`), `null` : protocole désactivé. */
export interface IngestConfig {
  http: string | null;
  udp: string | null;
  /** Syslog : même adresse en UDP et en TCP. */
  syslog: string | null;
  /** OpenTelemetry (OTLP/HTTP) : traces et logs. */
  otlp: string | null;
}

export interface IngestStatus {
  http: string | null;
  udp: string | null;
  syslog: string | null;
  syslogTcp: string | null;
  otlp: string | null;
  error: string | null;
}

/** Colonne unifiée des identifiants de corrélation (voir le réglage des colonnes équivalentes). */
export const CORRELATION_COLUMN = '@correlation';

/** Évènement portant le même identifiant de corrélation que l'évènement choisi. */
export interface RelatedEvent {
  source: number;
  index: number;
  ts: number | null;
  level: string;
  message: string;
  /** Position dans la vue filtrée, si l'évènement y figure. */
  position: number | null;
}

export interface Related {
  value: string;
  /** Nombre total d'évènements portant cet identifiant (lui compris). */
  total: number;
  events: RelatedEvent[];
}

/** Span d'une trace (requête, appel HTTP, requête SQL…), pour la cascade. */
export interface TraceSpan {
  source: number;
  index: number;
  /** Position dans la vue filtrée, si le span y figure. */
  position: number | null;
  spanId: string;
  parentSpanId: string;
  /** Nom du span, requête SQL ou URL appelée. */
  name: string;
  service: string;
  kind: string;
  operation: string;
  status: string;
  level: string;
  /** Début en millisecondes UTC. */
  start: number;
  /** Durée en millisecondes. */
  duration: number;
  /** Autres propriétés non vides (attributs, exception…). */
  attributes: [string, string][];
}

/** Log d'une trace, placé à son instant dans la cascade. */
export interface TraceLog {
  source: number;
  index: number;
  position: number | null;
  /** Span en cours quand le log a été écrit (vide s'il n'est pas connu). */
  spanId: string;
  ts: number | null;
  level: string;
  message: string;
}

/** Évènements de même `traceId` : spans et logs. */
export interface Trace {
  traceId: string;
  spans: TraceSpan[];
  logs: TraceLog[];
  /** Plus d'évènements que la limite demandée. */
  truncated: boolean;
}

/** Ce que cumule le profil : spans des traces, ou piles échantillonnées d'un profil CPU. */
export type FlameMode = 'spans' | 'samples';

/** Chemin d'appel cumulé (flame graph, arbre d'appels). */
export interface FlameNode {
  name: string;
  service: string;
  operation: string;
  /** Temps total (ms) ou échantillons, enfants compris. */
  total: number;
  /** Temps propre, hors enfants. */
  selfTime: number;
  /** Appels ou échantillons. */
  count: number;
  errors: number;
  /** Durée médiane et 95e centile d'un appel (spans seulement). */
  p50: number;
  p95: number;
  children: FlameNode[];
}

/** Requête d'un endpoint, à ouvrir dans le panneau Trace. */
export interface SpanRef {
  source: number;
  index: number;
  position: number | null;
  start: number;
  duration: number;
  error: boolean;
}

export interface EndpointStats {
  name: string;
  service: string;
  operation: string;
  count: number;
  errors: number;
  mean: number;
  p50: number;
  p95: number;
  max: number;
  /** Requêtes les plus lentes, de la plus lente à la moins lente. */
  slowest: SpanRef[];
}

/** Profil de la vue filtrée. */
export interface FlameProfile {
  mode: FlameMode;
  unit: 'ms' | 'samples';
  /** Racine virtuelle : ses enfants sont les endpoints ou les piles. */
  root: FlameNode;
  /** Les endpoints les plus coûteux (500 au plus), et leur nombre total. */
  endpoints: EndpointStats[];
  endpointCount: number;
  items: number;
  traces: number;
  hasSpans: boolean;
  hasSamples: boolean;
}

/** Type de fichier enregistré : export de la vue, ou espace de travail (`.loginu.json`). */
export type SaveKind = ExportFormat | 'workspace';

/** Plage de lignes affichées `[start, end[` : de la vue filtrée, ou d'un groupe. */
export interface Span {
  group?: number;
  start: number;
  end: number;
}

/** Ordre des groupes : les plus fournis, par valeur, ou par première apparition. */
export type GroupOrder = 'count' | 'value' | 'first';

/** Regroupement des entrées de la vue filtrée selon une colonne. */
export interface GroupSpec {
  column: string;
  order: GroupOrder;
}

export interface GroupInfo {
  value: string;
  count: number;
  /** Nombre de valeurs réunies : 1, ou plus pour le groupe « autres valeurs ». */
  values: number;
  /** Position (vue filtrée) du premier évènement du groupe. */
  first: number;
}

/** Groupe et rang d'un évènement dans les groupes. */
export interface GroupPosition {
  group: number;
  index: number;
}

/** Nombre d'évènements d'un intervalle de l'histogramme, dont erreurs et avertissements. */
export interface Bucket {
  total: number;
  warnings: number;
  errors: number;
}

/** Répartition dans le temps de la vue filtrée (voir `View::histogram`). */
export interface Histogram {
  /** Début du premier intervalle (ms UTC). */
  start: number;
  /** Durée d'un intervalle (ms). */
  step: number;
  buckets: Bucket[];
  first: number | null;
  last: number | null;
  /** Totaux de la vue filtrée, horodatée ou non. */
  totals: Bucket;
  /** Évènements sans horodatage. */
  untimed: number;
}

export const emptyQuery = (): Query => ({
  text: '',
  regex: false,
  caseSensitive: false,
  filters: [],
});

/** Bases où exécuter une requête trouvée dans les logs (compagnon `loginu-dotnet sql`). */
export type SqlProvider = 'sqlserver' | 'postgres' | 'oracle';

export interface SqlParameter {
  /** Nom tel qu'écrit dans la requête : `@p0`, `:id`, `$1`. */
  name: string;
  /** Valeur (texte d'un log) ; `null` : NULL. */
  value: string | null;
}

/** Demande d'exécution (ou d'essai de connexion, `test`). */
/** Connexion enregistrée dans Datanuki (lue, jamais modifiée), sans mot de passe. */
export interface DatanukiConnection {
  id: string;
  name: string;
  /** Base selon Datanuki (`postgres`, `sql-server`, `mysql`…). */
  kind: string;
  /** Base exécutable par Loginu ; `null` : non prise en charge (MySQL, SQLite…). */
  provider: SqlProvider | null;
  /** Chaîne de connexion ADO.NET, sans le mot de passe. */
  connectionString: string;
  color: string | null;
  folder: string | null;
  /** Un mot de passe est enregistré dans le trousseau du système. */
  hasPassword: boolean;
}

export interface DatanukiConnections {
  /** Le fichier de connexions de Datanuki existe sur ce poste. */
  found: boolean;
  path: string;
  connections: DatanukiConnection[];
}

export interface SqlRequest {
  provider: SqlProvider;
  connectionString: string;
  /**
   * Connexion de Datanuki (identifiant) : l'application complète la chaîne de connexion et
   * le mot de passe (trousseau du système), qui ne passent pas par l'interface.
   */
  datanuki?: string;
  /** Mot de passe, ajouté à la chaîne de connexion par le compagnon. */
  password?: string;
  sql: string;
  parameters: SqlParameter[];
  maxRows: number;
  /** Délai d'exécution, en secondes. */
  timeout: number;
  /** Transaction annulée à la fin : la requête ne modifie rien. */
  rollback: boolean;
  test?: boolean;
  /** Plan d'exécution plutôt que les lignes : estimé (`plan`) ou réel (`analyze`, exécute). */
  explain?: 'plan' | 'analyze';
}

/** Nœud d'un plan d'exécution (coûts et temps cumulés avec les enfants). */
export interface PlanNode {
  id: number;
  parent: number | null;
  operation: string;
  object: string;
  /** Conditions (filtre, jointure, recherche, tri), une par ligne. */
  detail: string;
  estimatedRows?: number;
  actualRows?: number;
  cost?: number;
  actualMs?: number;
  loops?: number;
  warnings: string[];
  extra: Record<string, string>;
}

export interface ExecutionPlan {
  nodes: PlanNode[];
  planningMs?: number;
  executionMs?: number;
  /** Plan tel que donné par la base, à copier. */
  raw: string;
  rawFormat: 'json' | 'xml' | 'text';
  warnings: string[];
}

export interface SqlResultSet {
  columns: string[];
  rows: (string | null)[][];
  /** Plus de lignes que `maxRows` : les suivantes ne sont pas lues. */
  truncated: boolean;
}

/** Résultat d'une exécution : jeux de résultats, ou erreur du serveur (`error`). */
export interface SqlResult {
  results?: SqlResultSet[];
  /** Lignes modifiées (-1 : requête de lecture). */
  recordsAffected?: number;
  durationMs?: number;
  rolledBack?: boolean;
  /** Messages du serveur (PRINT, NOTICE). */
  messages?: string[];
  error?: string;
  /** Plan d'exécution (demande `explain`). */
  plan?: ExecutionPlan;
  /** Essai de connexion : version du serveur et base. */
  serverVersion?: string;
  database?: string;
}

/*
 * Aides IA (application de bureau : src-tauri/src/ai.rs, assist.rs) : types du contrat de
 * `bestiaire-ai` (kit du Bestiaire), sérialisés tels quels par les commandes de Loginu.
 */

/**
 * Fournisseur d'IA : Claude, OpenAI, Gemini (clé d'API), GitHub Copilot (sa CLI), modèle
 * local (serveur compatible OpenAI : LM Studio, Ollama…, sans clé) ou point d'accès
 * compatible OpenAI (Azure OpenAI, Mistral, OpenRouter…, avec sa clé).
 */
export type AiService = AiProvider;
export type { AiChunk, AiKeyedService, AiOptions, AiPolicy, AiText, CopilotAuth, CopilotStatus };

/** Clés enregistrées (les clés elles-mêmes ne quittent jamais le moteur). */
export type AiStatus = AiKeyStatus;

/** Code à saisir sur GitHub pour connecter Copilot CLI (flux « device code »). */
export type CopilotDeviceCode = DeviceCode;

/** Évènement à expliquer (secrets masqués par `redact` de `@bestiaire/ai`). */
export interface AiExplainRequest extends AiOptions {
  source: string;
  format: string;
  /** Colonnes non vides : `nom: valeur`. */
  fields: string[];
  raw: string;
  /** Évènements qui le précèdent dans la vue, du plus ancien au plus récent. */
  before: string[];
}

/** Colonne proposée au modèle pour une recherche : nom et valeurs fréquentes. */
export interface AiFilterColumn {
  name: string;
  values: string[];
}

/** Recherche décrite en langage naturel ; `rejected` / `error` : nouvel essai. */
export interface AiFilterRequest extends AiOptions {
  description: string;
  columns: AiFilterColumn[];
  /** Premier et dernier horodatage de la vue, ISO 8601 avec le décalage local. */
  first?: string;
  last?: string;
  now: string;
  rejected?: string;
  error?: string;
}

/** Évènements à analyser : lignes sélectionnées, ou erreurs de la vue filtrée. */
export interface AiSummaryRequest extends AiOptions {
  view: string;
  scope: 'selection' | 'errors';
  /** Une ligne par évènement (heure, niveau, source, message), secrets masqués. */
  events: string[];
  total: number;
  question: string;
}

/* Mises à jour automatiques de l'application de bureau (src-tauri/src/updates.rs) */

/** Règle du poste (`LOGINU_UPDATES`). */
export interface AppUpdatePolicy {
  /** Aucune mise à jour automatique, quels que soient les réglages. */
  disabled: boolean;
}

/** Ce que le moteur permet sur ce poste. */
export interface AppUpdateStatus {
  allowed: boolean;
  policy: AppUpdatePolicy;
  currentVersion: string;
}

/** Release plus récente que la version en cours. */
export interface AppUpdateInfo {
  version: string;
  currentVersion: string;
  /** Date de publication (RFC 3339), telle que `latest.json` la donne. */
  date: string | null;
  /** Texte de la release (Markdown), à défaut du changelog. */
  notes: string | null;
  /** `CHANGELOG.md` du tag de la release (anglais), s'il a pu être lu. */
  changelog: string | null;
  /** Sa traduction dans la langue de l'interface, si elle existe. */
  translation: string | null;
}

/** Avancement du téléchargement ; `total` absent : taille inconnue. */
export interface AppUpdateProgress {
  received: number;
  total: number | null;
}
