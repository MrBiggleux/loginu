import type { CustomColumn, FormatKind, ParserConfig, Profile } from './types';
import type { FormatRule } from './rules';
import type { MessageKey, Translate } from '../i18n';

export interface ParserProfile extends ParserConfig {
  id: string;
  /** Vide pour un profil intégré non renommé (nom traduit, voir `profileLabel`). */
  name: string;
  /** Exemple de ligne, pour tester le motif dans les réglages. */
  sample: string;
}

export const RAW_PROFILE_ID = 'raw';

export const FORMAT_KINDS: FormatKind[] = [
  'regex',
  'log4jXml',
  'w3c',
  'json',
  'syslog5424',
  'logfmt',
  'cri',
  'journalExport',
  'cpuProfile',
  'har',
];

export const formatLabel = (kind: FormatKind, t: Translate) => t(`formats.${kind}`);

const BUILTIN_PROFILE_IDS = new Set<string>([
  'log4j-xml',
  'iis',
  'json',
  'exception-management',
  'generic',
  'serilog',
  'nlog',
  'log4net',
  'aspnetcore',
  'sqlserver',
  'spring-boot',
  'nginx-error',
  'apache-error',
  'postgresql',
  'mysql',
  'python',
  'python-basic',
  'cbs',
  'access',
  'journalctl-short',
  'syslog',
  'syslog5424',
  'logfmt',
  'cri',
  'journald-export',
  'cpu-profile',
  'har',
  'raw',
]);
const BUILTIN_RULE_IDS = new Set<string>([
  'errors',
  'warnings',
  'verbose',
  'sql',
  'slow',
  'slow-spans',
  'http-errors',
]);

/**
 * Nom affiché d'un profil. Les profils et règles intégrés ont un nom vide : leur nom
 * traduit est alors utilisé, jusqu'à ce que l'utilisateur les renomme.
 */
export const profileLabel = (p: Pick<ParserProfile, 'id' | 'name'>, t: Translate) =>
  p.name || (BUILTIN_PROFILE_IDS.has(p.id) ? t(`profiles.${p.id}` as MessageKey) : p.id);

export const ruleLabel = (r: Pick<FormatRule, 'id' | 'name'>, t: Translate) =>
  r.name || (BUILTIN_RULE_IDS.has(r.id) ? t(`rules.${r.id}` as MessageKey) : r.id);

const field = (name: string, key: string): CustomColumn => ({
  name,
  source: '@raw',
  pattern: String.raw`ExceptionManager\.` + key + String.raw`: (?<value>[^\n]*)`,
});

const profile = (p: Partial<ParserProfile> & Pick<ParserProfile, 'id'>): ParserProfile => ({
  name: '',
  format: 'regex',
  pattern: '',
  multiline: false,
  customColumns: [],
  defaultLevel: '',
  sample: '',
  ...p,
});

/**
 * Profils intégrés, dans l'ordre de détection : à score égal, le premier l'emporte.
 * Le moteur choisit automatiquement le profil le plus adapté à chaque fichier.
 */
export const BUILTIN_PROFILES: ParserProfile[] = [
  profile({
    id: 'log4j-xml',
    format: 'log4jXml',
    sample: '<log4j:event logger="My.App" timestamp="1718536800000" level="INFO" thread="1">…',
  }),
  profile({
    id: 'iis',
    format: 'w3c',
    sample: '#Fields: date time s-ip cs-method cs-uri-stem sc-status time-taken',
  }),
  profile({
    id: 'json',
    format: 'json',
    sample: '{"@t":"2026-10-19T09:41:02.123Z","@mt":"Commande {OrderId} créée","OrderId":4242}',
  }),
  profile({
    id: 'exception-management',
    pattern: String.raw`^-{3,} Exception Log Entry -{3,}\s*$`,
    multiline: true,
    defaultLevel: 'ERROR',
    customColumns: [
      field('timestamp', 'TimeStamp'),
      {
        name: 'message',
        source: '@raw',
        pattern: String.raw`Entry -+[^\n]*\n(?<value>[^\n]*)`,
      },
      {
        name: 'exceptionType',
        source: '@raw',
        pattern: String.raw`Exception Type: (?<value>[^\n]*)`,
      },
      field('machine', 'MachineName'),
      field('appDomain', 'AppDomainName'),
      field('identity', 'ThreadIdentity'),
    ],
    sample: '------- Exception Log Entry ------- ',
  }),
  // Spring Boot (logback par défaut) : `--- [application] [thread] logger : message`. Avant le
  // format générique, qui reconnaîtrait aussi ces lignes (moins bien découpées).
  profile({
    id: 'spring-boot',
    pattern: String.raw`^(?<timestamp>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}[.,]\d{3}(?:Z|[+-]\d{2}:?\d{2})?)\s+(?<level>TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\s+(?<pid>\d+) --- (?:\[(?<application>[^\]]*)\] )?\[\s*(?<thread>[^\]]*)\] (?<logger>\S+)\s*: (?<message>.*)$`,
    multiline: true,
    sample:
      '2026-10-19T09:41:02.118+02:00  WARN 2211 --- [commandes] [nio-8080-exec-3] c.a.commandes.web.CommandeController     : Requête lente',
  }),
  profile({
    id: 'generic',
    pattern: String.raw`^(?<timestamp>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+\[?(?<level>TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL|CRITICAL)\]?\s+(?:\[(?<thread>[^\]]+)\]\s+)?(?:(?<logger>[\w.$:-]+)\s+-\s+)?(?<message>.*)$`,
    multiline: true,
    customColumns: [{ name: 'user', source: '@raw', pattern: String.raw`user=(?<value>\w+)` }],
    sample:
      '2026-10-19 09:41:02.123 INFO  [worker-3] com.acme.orders.OrderService - Commande 4242 créée pour user=alice en 42ms',
  }),
  profile({
    id: 'serilog',
    pattern: String.raw`^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+ [+-]\d{2}:\d{2}) \[(?<level>VRB|DBG|INF|WRN|ERR|FTL)\] (?<message>.*)$`,
    multiline: true,
    sample: '2026-10-19 09:41:02.123 +02:00 [INF] Application démarrée en 1240 ms',
  }),
  profile({
    id: 'nlog',
    pattern: String.raw`^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+)\|(?<level>\w+)\|(?<logger>[^|]*)\|(?<message>.*)$`,
    multiline: true,
    sample: '2026-10-19 09:41:02.1234|WARN|Acme.Orders.OrderService|Stock faible pour 42',
  }),
  // log4net (PatternLayout courant : `%date [%thread] %-5level %logger [%property{NDC}] -
  // %message`), et logback avec la date : le thread est avant le niveau.
  profile({
    id: 'log4net',
    pattern: String.raw`^(?<timestamp>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}[,.]\d{3}) \[(?<thread>[^\]]+)\] (?<level>[A-Z]+) +(?<logger>\S+)(?: \[[^\]]*\]| \(null\))? - (?<message>.*)$`,
    multiline: true,
    sample:
      '2026-10-19 09:41:02,123 [12] INFO  Acme.Orders.OrderService [(null)] - Commande 4242 créée',
  }),
  // Console ASP.NET Core (`AddSimpleConsole`) : `info: Catégorie[EventId]`, puis le message
  // sur les lignes suivantes, en retrait (ou sur la même ligne avec `SingleLine`). Les
  // portées (`IncludeScopes`) sont des lignes `=> …` avant le message.
  profile({
    id: 'aspnetcore',
    pattern: String.raw`^(?:(?<timestamp>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+)?(?<level>trce|dbug|info|warn|fail|crit): (?<logger>[^\s\[]+)\[(?<eventId>\d+)\]`,
    multiline: true,
    customColumns: [
      { name: 'scope', source: '@raw', pattern: String.raw`\n[ \t]+=> (?<value>[^\r\n]*)` },
      {
        name: 'message',
        source: '@raw',
        pattern: String.raw`^[^\n]*?\[\d+\](?:\r?\n[ \t]+=> [^\n]*)*(?:[ \t]+|\r?\n[ \t]+)(?<value>[\s\S]*?)\s*$`,
      },
    ],
    sample: 'info: Microsoft.Hosting.Lifetime[14]\n      Now listening on: http://localhost:5000',
  }),
  // ERRORLOG de SQL Server (UTF-16, lu grâce à son BOM) : date au centième, processus
  // (spid, Logon, Backup, Server…), message. Pas de niveau : ERROR pour les lignes
  // « Error: N, Severity: S » de gravité 11 et plus, INFO sinon.
  profile({
    id: 'sqlserver',
    pattern: String.raw`^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{2}) (?<process>\S+)\s+(?<message>.*)$`,
    multiline: true,
    defaultLevel: 'INFO',
    customColumns: [
      {
        name: 'level',
        source: 'message',
        pattern: String.raw`^(?<value>Error): \d+, Severity: (?:1[1-9]|2\d)\b`,
      },
      { name: 'errorNumber', source: 'message', pattern: String.raw`^Error: (?<value>\d+),` },
      { name: 'severity', source: 'message', pattern: String.raw`Severity: (?<value>\d+)` },
    ],
    sample: '2026-10-19 08:12:44.31 Logon       Error: 18456, Severity: 14, State: 8.',
  }),
  // Journal d'erreurs de Nginx : `date [niveau] pid#tid: *connexion message`.
  profile({
    id: 'nginx-error',
    pattern: String.raw`^(?<timestamp>\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2}) \[(?<level>\w+)\] (?<pid>\d+)#(?<tid>\d+): (?:\*(?<connection>\d+) )?(?<message>.*)$`,
    sample:
      '2026/10/19 09:41:03 [error] 2212#2212: *21 connect() failed (111: Connection refused) while connecting to upstream',
  }),
  // Journal d'erreurs d'Apache 2.2 et 2.4 : `[date ctime] [module:niveau] [pid …] [client …]`.
  profile({
    id: 'apache-error',
    pattern: String.raw`^\[(?<timestamp>\w{3} \w{3} \d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)? \d{4})\] \[(?:(?<module>[\w-]+):)?(?<level>\w+)\] (?:\[pid (?<pid>\d+)(?::tid \d+)?\] )?(?:\[client (?<client>[^\]]+)\] )?(?<message>.*)$`,
    multiline: true,
    sample:
      '[Mon Oct 19 09:41:02.118000 2026] [proxy:warn] [pid 1410:tid 140230] [client 10.0.0.15:52114] AH01144: No protocol handler',
  }),
  // PostgreSQL (`log_line_prefix = '%m [%p] '`, avec `%q%u@%d` facultatif). DETAIL, HINT,
  // STATEMENT et CONTEXT ne sont pas des niveaux : rattachés à l'évènement qu'ils précisent.
  profile({
    id: 'postgresql',
    pattern: String.raw`^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?(?: [A-Z]{2,5}| [+-]\d{2}(?::?\d{2})?)?) \[(?<pid>\d+)\](?: (?<user>[^@\s]*)@(?<database>\S*))? (?<level>DEBUG[1-5]|LOG|INFO|NOTICE|WARNING|ERROR|FATAL|PANIC):  (?<message>.*)$`,
    multiline: true,
    sample:
      '2026-10-19 09:41:03.502 CEST [1531] app@boutique ERROR:  duplicate key value violates unique constraint',
  }),
  // MySQL 8 : `horodatage thread [niveau] [MY-code] [sous-système] message`.
  profile({
    id: 'mysql',
    pattern: String.raw`^(?<timestamp>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})) (?<thread>\d+) \[(?<level>\w+)\] \[(?<code>MY-\d+)\] \[(?<subsystem>\w+)\] (?<message>.*)$`,
    multiline: true,
    sample:
      '2026-10-19T07:41:01.250000Z 0 [Warning] [MY-010068] [Server] CA certificate ca.pem is self signed.',
  }),
  // Python `logging` : `%(asctime)s - %(name)s - %(levelname)s - %(message)s` (tracebacks
  // rattachés), puis le format de `basicConfig` sans date : `NIVEAU:logger:message`.
  profile({
    id: 'python',
    pattern: String.raw`^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2},\d{3}) - (?<logger>\S+) - (?<level>DEBUG|INFO|WARNING|ERROR|CRITICAL) - (?<message>.*)$`,
    multiline: true,
    sample: '2026-10-19 09:41:02,118 - exporteur.collecte - WARNING - Cible lente : srv-db-01',
  }),
  profile({
    id: 'python-basic',
    pattern: String.raw`^(?<level>DEBUG|INFO|WARNING|ERROR|CRITICAL):(?<logger>[^:\s]+):(?<message>.*)$`,
    multiline: true,
    sample: 'WARNING:purge.fichiers:12 fichiers verrouillés ignorés',
  }),
  // CBS.log et DISM.log (maintenance et mises à jour de Windows).
  profile({
    id: 'cbs',
    pattern: String.raw`^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}), (?<level>\w+)\s+(?<component>\S+)\s+(?<message>.*)$`,
    multiline: true,
    sample:
      '2026-10-19 09:41:05, Error                 CBS    Failed to resolve package [HRESULT = 0x800f081f - CBS_E_SOURCE_MISSING]',
  }),
  profile({
    id: 'access',
    pattern: String.raw`^(?<ip>\S+) \S+ (?<user>\S+) \[(?<timestamp>[^\]]+)\] "(?<method>\S+) (?<path>\S+)[^"]*" (?<status>\d{3}) (?<bytes>\S+)(?: "(?<referer>[^"]*)" "(?<agent>[^"]*)")?`,
    sample:
      '192.168.1.20 - - [19/Oct/2026:09:41:02 +0200] "GET /api/orders HTTP/1.1" 200 5123 "-" "Mozilla/5.0"',
  }),
  // `journalctl -o short-iso` (et `short-iso-precise`), et le format de fichier de rsyslog
  // à horodatage ISO (`RSYSLOG_FileFormat`) : `date hôte programme[pid]: message`. Les lignes
  // de suite d'un message sont en retrait ; les marqueurs `-- Boot … --` sont des évènements.
  // journalctl n'écrit pas le niveau : il est lu en tête du message quand il y figure
  // (`fail: …` de la console .NET, `[ERROR] …`).
  profile({
    id: 'journalctl-short',
    pattern: String.raw`^(?:(?<timestamp>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})) (?<host>\S+) (?<process>[^:\[]+?)(?:\[(?<pid>\d+)\])?: |-- )(?<message>.*)$`,
    multiline: true,
    customColumns: [
      {
        name: 'level',
        source: 'message',
        pattern: String.raw`^\[?(?<value>TRACE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|FATAL|CRITICAL|trace|debug|info|notice|warn|warning|error|fatal|critical|trce|dbug|fail|crit)\b`,
      },
    ],
    sample: '2026-10-19T09:41:02+0200 srv-01 sshd[1234]: Accepted publickey for admin',
  }),
  profile({
    id: 'syslog',
    pattern: String.raw`^(?<timestamp>\w{3}\s+\d+ \d{2}:\d{2}:\d{2}) (?<host>\S+) (?<process>[^:\[]+)(?:\[(?<pid>\d+)\])?: (?<message>.*)$`,
    sample: 'Oct 19 09:41:02 srv-01 sshd[1234]: Accepted publickey for admin',
  }),
  // Syslog RFC 5424 : décodé par le moteur (priorité → niveau et facility, données
  // structurées → colonnes `id:param`).
  profile({
    id: 'syslog5424',
    format: 'syslog5424',
    sample:
      '<165>1 2026-10-19T09:41:02.003+02:00 srv-01 commandes 3120 HTTP [requete@32473 traceId="9a8b"] Commande lue',
  }),
  // Export du journal systemd (`journalctl -o export`) : décodé par le moteur, en octets
  // (champs binaires). Avant logfmt, dont les lignes `NOM=valeur` ressemblent aux siennes.
  profile({
    id: 'journald-export',
    format: 'journalExport',
    sample: '__REALTIME_TIMESTAMP=1792395661250021',
  }),
  // Profils CPU (speedscope, Chrome trace, `.cpuprofile`) : convertis par le moteur en
  // piles échantillonnées, pour le panneau Profil.
  profile({
    id: 'cpu-profile',
    format: 'cpuProfile',
    sample: '{"$schema":"https://www.speedscope.app/file-format-schema.json", …}',
  }),
  // Traces réseau des navigateurs (HAR, onglet Réseau des DevTools) : converties par le
  // moteur, une requête par évènement (durée, statut, en-têtes, corps).
  profile({
    id: 'har',
    format: 'har',
    sample: '{"log":{"version":"1.2","creator":{"name":"WebInspector"},"entries":[…]}}',
  }),
  // logfmt et Kubernetes CRI : décodés par le moteur. Le contenu d'une ligne CRI (comme le
  // champ `log` du Docker json-file) est lu en JSON ou en logfmt s'il l'est.
  profile({
    id: 'logfmt',
    format: 'logfmt',
    sample: 'time=2026-10-19T09:41:02.118+02:00 level=warn msg="Cible lente" target=srv-db-01',
  }),
  profile({
    id: 'cri',
    format: 'cri',
    sample: '2026-10-19T07:41:03.502000000Z stdout F level=warn msg="Nouvelle tentative" attempt=2',
  }),
  profile({
    id: RAW_PROFILE_ID,
    sample: 'Une ligne quelconque',
  }),
];

export const DEFAULT_RULES: FormatRule[] = [
  {
    id: 'errors',
    name: '',
    enabled: true,
    column: 'level',
    op: 'matches',
    value: '^(ERROR|ERR|FATAL|FTL|CRITICAL|CRIT|FAIL|SEVERE)$',
    caseSensitive: false,
    target: 'row',
    style: { accent: '#ef4444', background: '#ef4444' },
  },
  {
    id: 'warnings',
    name: '',
    enabled: true,
    column: 'level',
    op: 'matches',
    value: '^(WARN|WARNING|WRN)$',
    caseSensitive: false,
    target: 'row',
    style: { accent: '#f59e0b', background: '#f59e0b' },
  },
  {
    id: 'verbose',
    name: '',
    enabled: true,
    column: 'level',
    op: 'matches',
    value: '^(DEBUG|DBG|DBUG|TRACE|TRCE|VRB)$',
    caseSensitive: false,
    target: 'row',
    style: { dim: true },
  },
  {
    id: 'sql',
    name: '',
    enabled: true,
    column: 'message',
    op: 'matches',
    value: String.raw`^\s*(SELECT|INSERT|UPDATE|DELETE|MERGE|BEGIN)\b`,
    caseSensitive: false,
    target: 'cell',
    style: { color: '#38bdf8' },
  },
  {
    id: 'slow',
    name: '',
    enabled: true,
    column: 'message',
    op: 'matches',
    value: String.raw`\b\d{4,}\s?ms\b`,
    caseSensitive: false,
    target: 'cell',
    style: { color: '#f59e0b', bold: true },
  },
  // Spans OpenTelemetry : durée en millisecondes, statut HTTP de la réponse.
  {
    id: 'slow-spans',
    name: '',
    enabled: true,
    column: 'duration',
    op: 'greaterThan',
    value: '500',
    caseSensitive: false,
    target: 'cell',
    style: { color: '#f59e0b', bold: true },
  },
  {
    id: 'http-errors',
    name: '',
    enabled: true,
    column: 'http.response.status_code',
    op: 'matches',
    value: String.raw`^[45]\d\d$`,
    caseSensitive: false,
    target: 'cell',
    style: { color: '#ef4444', bold: true },
  },
];

/** Règles intégrées ajoutées par version des réglages (proposées une fois, à la migration). */
export const RULES_ADDED_IN: Record<number, string[]> = {
  12: ['slow-spans', 'http-errors'],
};

/**
 * Accents proposés : la sarcelle de l'icône (accent par défaut des thèmes Loginu), le violet
 * des versions ≤ 0.2, puis quelques couleurs franches.
 */
export const ACCENT_PRESETS = ['#22b3c9', '#7c5cff', '#3b82f6', '#22c55e', '#f59e0b', '#ec4899'];

/** Couleurs des sources, dans une vue fusionnée. */
/**
 * Couleurs d'identité des sources (variables `--source-N` de app.css, une valeur par
 * thème). Aucune ne reprend une couleur de niveau (rouge, orange, jaune) ; l'ordre a été
 * validé pour les daltonismes, et le nom de la source accompagne toujours sa couleur.
 */
export const SOURCE_COLORS = [1, 2, 3, 4, 5, 6].map((n) => `var(--source-${n})`);

export const sourceColor = (index: number) => SOURCE_COLORS[index % SOURCE_COLORS.length];

/** Motifs par défaut d'un dossier suivi. */
export const DEFAULT_FOLDER_PATTERN = '*.log;*.txt;*.xml';

/** Profil tel qu'envoyé au moteur : configuration, identifiant et nom affiché. */
export const toProfile = (p: ParserProfile, t: Translate): Profile => ({
  id: p.id,
  name: profileLabel(p, t),
  parser: toParserConfig(p),
});

export const toParserConfig = ({
  format,
  pattern,
  multiline,
  customColumns,
  defaultLevel,
}: ParserProfile): ParserConfig => ({ format, pattern, multiline, customColumns, defaultLevel });
