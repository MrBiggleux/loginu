import type { CSSProperties } from 'react';
import type { Column, LogRow } from './types';
import { RAW_COLUMN } from './types';

export type RuleOp =
  'equals' | 'contains' | 'notContains' | 'startsWith' | 'matches' | 'greaterThan' | 'lessThan';

export interface RuleStyle {
  /** Couleur du texte. */
  color?: string;
  /** Teinte de fond (appliquée en transparence). */
  background?: string;
  /** Barre de couleur à gauche de la ligne. */
  accent?: string;
  bold?: boolean;
  italic?: boolean;
  dim?: boolean;
  strike?: boolean;
}

export interface FormatRule {
  id: string;
  name: string;
  enabled: boolean;
  /** Nom de colonne, ou `@raw` pour toute la ligne. */
  column: string;
  op: RuleOp;
  value: string;
  caseSensitive: boolean;
  /** `cell` ne colore que la cellule testée. */
  target: 'row' | 'cell';
  style: RuleStyle;
}

export interface RowFormat {
  row: RuleStyle;
  cells: Map<number, RuleStyle>;
}

type Predicate = (value: string) => boolean;

function predicate(rule: FormatRule): Predicate | null {
  const flags = rule.caseSensitive ? '' : 'i';
  const norm = (v: string) => (rule.caseSensitive ? v : v.toLowerCase());
  const needle = norm(rule.value);
  switch (rule.op) {
    case 'equals':
      return (v) => norm(v) === needle;
    case 'contains':
      return needle ? (v) => norm(v).includes(needle) : null;
    case 'notContains':
      return needle ? (v) => !norm(v).includes(needle) : null;
    case 'startsWith':
      return needle ? (v) => norm(v).startsWith(needle) : null;
    case 'greaterThan':
    case 'lessThan': {
      // Comparaison numérique (durée en ms, statut HTTP…) ; une valeur non numérique ne
      // correspond jamais.
      const bound = Number(rule.value);
      if (!rule.value.trim() || !Number.isFinite(bound)) return null;
      const number = (v: string) => (v.trim() ? Number(v) : NaN);
      return rule.op === 'greaterThan' ? (v) => number(v) > bound : (v) => number(v) < bound;
    }
    case 'matches':
      try {
        const re = new RegExp(rule.value, flags);
        return rule.value ? (v) => re.test(v) : null;
      } catch {
        return null; // Regex invalide : la règle est ignorée (signalée dans l'éditeur).
      }
  }
}

/**
 * Pré-compile les règles pour un jeu de colonnes. Le résultat est appelé pour
 * chaque ligne visible ; les règles s'appliquent dans l'ordre, la dernière l'emporte.
 */
export function compileRules(rules: FormatRule[], columns: Column[]) {
  const compiled = rules.flatMap((rule) => {
    if (!rule.enabled) return [];
    const index =
      rule.column === RAW_COLUMN ? -1 : columns.findIndex((c) => c.name === rule.column);
    if (index < 0 && rule.column !== RAW_COLUMN) return [];
    const test = predicate(rule);
    if (!test) return [];
    return [{ rule, index, test }];
  });

  return (row: LogRow): RowFormat | null => {
    let format: RowFormat | null = null;
    for (const { rule, index, test } of compiled) {
      const value = index < 0 ? row.cells.join(' ') : (row.cells[index] ?? '');
      if (!test(value)) continue;
      format ??= { row: {}, cells: new Map() };
      if (rule.target === 'cell' && index >= 0) {
        format.cells.set(index, { ...format.cells.get(index), ...rule.style });
      } else {
        Object.assign(format.row, rule.style);
      }
    }
    return format;
  };
}

/** Traduit un style de règle en CSS. Les fonds sont teintés pour rester lisibles. */
export function styleToCss(style: RuleStyle | undefined): CSSProperties | undefined {
  if (!style) return undefined;
  const css: CSSProperties & Record<string, string | number> = {};
  if (style.color) css.color = style.color;
  if (style.background) css.background = `color-mix(in srgb, ${style.background} 14%, transparent)`;
  if (style.accent) css['--row-accent'] = style.accent;
  if (style.bold) css.fontWeight = 600;
  if (style.italic) css.fontStyle = 'italic';
  // Atténué : moins en contraste élevé (`--dim-opacity`, styles/themes.css).
  if (style.dim) css.opacity = 'var(--dim-opacity, 0.55)';
  if (style.strike) css.textDecoration = 'line-through';
  return css;
}

export type LevelTone = 'error' | 'warn' | 'info' | 'debug' | 'trace';

/** Groupe des filtres de niveau (puces de la barre d'outils, panneau Statistiques, IA). */
export const LEVELS_GROUP = 'levels';

/** Niveaux communs, du plus détaillé au plus grave. */
export type Level = 'TRACE' | 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL';

/**
 * Noms de niveau de chaque format → niveau commun. Même table que le moteur
 * (`crates/loginu-core/src/level.rs`), qui harmonise les niveaux à la lecture.
 * TRCE, DBUG, FAIL, CRIT : console .NET ; VRB, DBG, INF, WRN, ERR, FTL : Serilog ;
 * FINE, FINER, FINEST, SEVERE : java.util.logging ; LOG, DEBUG1 à 5 : PostgreSQL ;
 * NOTE, SYSTEM : MySQL ; TRACE1 à 8 : Apache ; une lettre : Android, glog…
 */
const LEVEL_NAMES: Record<Level, string[]> = {
  TRACE: [
    'TRACE',
    'TRCE',
    'VRB',
    'VERBOSE',
    'FINER',
    'FINEST',
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `TRACE${n}`),
    'T',
    'V',
  ],
  DEBUG: ['DEBUG', 'DBG', 'DBUG', 'FINE', ...[1, 2, 3, 4, 5].map((n) => `DEBUG${n}`), 'D'],
  INFO: ['INFO', 'INF', 'INFORMATION', 'NOTICE', 'LOG', 'NOTE', 'SYSTEM', 'I'],
  WARN: ['WARN', 'WARNING', 'WRN', 'W'],
  ERROR: ['ERROR', 'ERR', 'FAIL', 'SEVERE', 'E'],
  FATAL: ['FATAL', 'FTL', 'CRITICAL', 'CRIT', 'EMERG', 'EMERGENCY', 'ALERT', 'PANIC', 'F'],
};

const LEVEL_INDEX = new Map(
  Object.entries(LEVEL_NAMES).flatMap(([level, names]) => names.map((n) => [n, level as Level])),
);

/** Niveau commun d'un nom de niveau (sans tenir compte de la casse), ou `null` s'il est inconnu. */
export const normalizeLevel = (value: string): Level | null =>
  LEVEL_INDEX.get(value.trim().toUpperCase()) ?? null;

const LEVEL_TONES: Record<Level, LevelTone> = {
  TRACE: 'trace',
  DEBUG: 'debug',
  INFO: 'info',
  WARN: 'warn',
  ERROR: 'error',
  FATAL: 'error',
};

/** Teinte du badge de niveau, quel que soit le format (ERROR, ERR, Error, fail…). */
export function levelTone(value: string): LevelTone | null {
  const level = normalizeLevel(value);
  return level && LEVEL_TONES[level];
}
