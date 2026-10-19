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

export const FORMAT_KINDS: FormatKind[] = ['regex', 'log4jXml', 'w3c', 'json'];

export const formatLabel = (kind: FormatKind, t: Translate) => t(`formats.${kind}`);

const BUILTIN_PROFILE_IDS = new Set<string>([
  'log4j-xml',
  'iis',
  'json',
  'exception-management',
  'generic',
  'serilog',
  'nlog',
  'access',
  'syslog',
  'raw',
]);
const BUILTIN_RULE_IDS = new Set<string>(['errors', 'warnings', 'verbose', 'sql', 'slow']);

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
  profile({
    id: 'access',
    pattern: String.raw`^(?<ip>\S+) \S+ (?<user>\S+) \[(?<timestamp>[^\]]+)\] "(?<method>\S+) (?<path>\S+)[^"]*" (?<status>\d{3}) (?<bytes>\S+)(?: "(?<referer>[^"]*)" "(?<agent>[^"]*)")?`,
    sample:
      '192.168.1.20 - - [19/Oct/2026:09:41:02 +0200] "GET /api/orders HTTP/1.1" 200 5123 "-" "Mozilla/5.0"',
  }),
  profile({
    id: 'syslog',
    pattern: String.raw`^(?<timestamp>\w{3}\s+\d+ \d{2}:\d{2}:\d{2}) (?<host>\S+) (?<process>[^:\[]+)(?:\[(?<pid>\d+)\])?: (?<message>.*)$`,
    sample: 'Oct 19 09:41:02 srv-01 sshd[1234]: Accepted publickey for admin',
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
    value: '^(ERROR|ERR|FATAL|FTL|CRITICAL|SEVERE)$',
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
    value: '^(DEBUG|DBG|TRACE|VRB)$',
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
];

export const ACCENT_PRESETS = ['#7c5cff', '#3b82f6', '#14b8a6', '#22c55e', '#f59e0b', '#ec4899'];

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
