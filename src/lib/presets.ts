import { BUILTIN_PROFILES as ENGINE_PROFILES, RAW_PROFILE_ID } from '@bestiaire/log-render';
import type { ParserConfig, Profile } from './types';
import type { FormatRule } from './rules';
import type { MessageKey, Translate } from '../i18n';
import type { FormatKind } from './types';

export interface ParserProfile extends ParserConfig {
  id: string;
  /** Vide pour un profil intégré non renommé (nom traduit, voir `profileLabel`). */
  name: string;
  /** Exemple de ligne, pour tester le motif dans les réglages. */
  sample: string;
}

/** Profil « texte brut » (`RAW_PROFILE_ID` du moteur). */
export { RAW_PROFILE_ID };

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

/**
 * Profils intégrés, dans l'ordre de détection : à score égal, le premier l'emporte.
 * Le moteur choisit automatiquement le profil le plus adapté à chaque fichier. Les motifs
 * sont écrits une seule fois, dans le moteur partagé (`builtin_profiles` de
 * `vendor/bestiaire/crates/bestiaire-logparse/src/profiles.rs`), dont `@bestiaire/log-render`
 * garde la copie.
 */
export const BUILTIN_PROFILES: ParserProfile[] = ENGINE_PROFILES.map((p) => ({ ...p, name: '' }));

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
