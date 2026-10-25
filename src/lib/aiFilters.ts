/**
 * Recherche décrite en langage naturel : lecture et vérification de la réponse du modèle
 * (src-tauri/src/ai.rs, `filter_prompt`) avant de proposer les filtres. Une réponse invalide
 * (JSON illisible, colonne inconnue, regex fausse) est renvoyée une fois au modèle avec son
 * erreur.
 */
import { withoutFence } from './assist';
import { LEVELS_GROUP, normalizeLevel } from './rules';
import { timeRange, TIME_GROUP } from './timeWindow';
import {
  LINE_COLUMN,
  PARSER_COLUMN,
  RAW_COLUMN,
  SOURCE_COLUMN,
  TEXT_COLUMN,
  TIME_COLUMN,
  type ColumnFilter,
  type FilterOp,
} from './types';

const OPS: FilterOp[] = [
  'contains',
  'notContains',
  'equals',
  'notEquals',
  'matches',
  'notMatches',
  'in',
  'notIn',
  'gt',
  'lt',
  'empty',
  'notEmpty',
];

/** Colonnes spéciales toujours filtrables. */
export const SPECIAL_FILTER_COLUMNS = [
  TEXT_COLUMN,
  RAW_COLUMN,
  TIME_COLUMN,
  LINE_COLUMN,
  SOURCE_COLUMN,
  PARSER_COLUMN,
];

export type NewFilter = Omit<ColumnFilter, 'id'>;

/** Filtres proposés : ceux des colonnes, la période (groupe `time-window`) et leur résumé. */
export interface AiFilters {
  filters: NewFilter[];
  summary: string;
}

/** Réponse invalide : le message part au modèle pour un second essai. */
export class InvalidAnswer extends Error {}

/** Objet JSON de la réponse : sans bloc de code ni texte autour. */
function jsonOf(text: string): unknown {
  const body = withoutFence(text);
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end < start) throw new InvalidAnswer('no JSON object in the answer');
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch (error) {
    throw new InvalidAnswer(`invalid JSON: ${(error as Error).message}`);
  }
}

/** Regex d'un filtre `matches` : la syntaxe de Rust, approchée par celle de JavaScript. */
function checkRegex(pattern: string) {
  try {
    new RegExp(pattern.replace(/^\(\?[imsx]+\)/, ''));
  } catch (error) {
    throw new InvalidAnswer(`invalid regular expression ${pattern}: ${(error as Error).message}`);
  }
}

const text = (value: unknown) =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';

/** Instant ISO 8601 (ou en millisecondes) de la réponse, `null` s'il est absent. */
function instant(value: unknown, name: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  const ms = typeof value === 'number' ? value : Date.parse(String(value));
  if (Number.isNaN(ms)) throw new InvalidAnswer(`invalid date for ${name}: ${String(value)}`);
  return ms;
}

/**
 * Filtres d'après la réponse du modèle. `columns` : colonnes de la vue ; `end` : borne de
 * fin d'une période ouverte (« depuis 9 h »), après le dernier évènement de la vue.
 */
export function parseAiFilters(answer: string, columns: string[], end: number): AiFilters {
  const value = jsonOf(answer) as Record<string, unknown> | null;
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new InvalidAnswer('the answer must be a JSON object');
  const raw = value.filters ?? [];
  if (!Array.isArray(raw)) throw new InvalidAnswer('"filters" must be an array');
  const known = new Set([...columns, ...SPECIAL_FILTER_COLUMNS]);
  const filters: NewFilter[] = [];
  for (const item of raw as Record<string, unknown>[]) {
    const column = text(item?.column).trim();
    const op = text(item?.op) as FilterOp;
    if (!known.has(column)) throw new InvalidAnswer(`unknown column ${column || '(empty)'}`);
    if (!OPS.includes(op)) throw new InvalidAnswer(`unknown op ${op || '(empty)'}`);
    const values = Array.isArray(item.values) ? item.values.map(text).filter(Boolean) : [];
    const filterValue = text(item.value);
    if ((op === 'in' || op === 'notIn') && values.length === 0)
      throw new InvalidAnswer(`"${op}" on ${column} needs "values"`);
    if (!['in', 'notIn', 'empty', 'notEmpty'].includes(op) && !filterValue.trim())
      throw new InvalidAnswer(`"${op}" on ${column} needs a "value"`);
    if (op === 'matches' || op === 'notMatches') checkRegex(filterValue);
    if (column === 'level' && (op === 'in' || op === 'notIn')) {
      // Niveaux : ceux des puces de la barre d'outils (noms harmonisés, en majuscules).
      const levels = [
        ...new Set(values.map(normalizeLevel).filter((v): v is NonNullable<typeof v> => !!v)),
      ];
      if (levels.length === 0) throw new InvalidAnswer(`unknown levels ${values.join(', ')}`);
      filters.push({
        column,
        op,
        value: '',
        values: levels,
        caseSensitive: true,
        enabled: true,
        ...(op === 'in' && { group: LEVELS_GROUP }),
      });
      continue;
    }
    filters.push({
      column,
      op,
      value: op === 'in' || op === 'notIn' ? '' : filterValue,
      values: op === 'in' || op === 'notIn' ? values : [],
      // Comparaison sans casse, sauf valeur exacte demandée (`equals`, `in`).
      caseSensitive: false,
      enabled: true,
    });
  }
  // Un seul filtre de niveaux (`in`) : celui des puces.
  if (filters.filter((f) => f.group === LEVELS_GROUP).length > 1)
    throw new InvalidAnswer('use a single "level in" filter');
  const from = instant(value.from, 'from');
  const to = instant(value.to, 'to');
  if (from !== null || to !== null) {
    const start = from ?? 0;
    const stop = to ?? Math.max(end, start) + 1;
    if (stop <= start) throw new InvalidAnswer('"to" must be after "from"');
    filters.push(...timeRange(start, stop));
  }
  return { filters, summary: text(value.summary).trim() };
}

/** Filtres proposés qui remplacent ceux du même groupe (niveaux, période). */
export const replacedGroups = (filters: NewFilter[]) =>
  [...new Set(filters.map((f) => f.group).filter((g): g is string => !!g))].filter(
    (g) => g === LEVELS_GROUP || g === TIME_GROUP,
  );
