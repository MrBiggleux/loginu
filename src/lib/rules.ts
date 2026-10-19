import type { CSSProperties } from 'react';
import type { Column, LogRow } from './types';
import { RAW_COLUMN } from './types';

export type RuleOp = 'equals' | 'contains' | 'notContains' | 'startsWith' | 'matches';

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
  if (style.dim) css.opacity = 0.55;
  if (style.strike) css.textDecoration = 'line-through';
  return css;
}

export type LevelTone = 'error' | 'warn' | 'info' | 'debug' | 'trace';

/** Teinte du badge de niveau, quel que soit le format (ERROR, ERR, Error…). */
export function levelTone(value: string): LevelTone | null {
  const v = value.trim().toUpperCase();
  if (/^(ERROR|ERR|FATAL|FTL|CRITICAL|CRIT|SEVERE|EMERG|ALERT|E|F)$/.test(v)) return 'error';
  if (/^(WARN|WARNING|WRN|W)$/.test(v)) return 'warn';
  if (/^(INFO|INF|INFORMATION|NOTICE|I)$/.test(v)) return 'info';
  if (/^(DEBUG|DBG|D)$/.test(v)) return 'debug';
  if (/^(TRACE|VRB|VERBOSE|T|V)$/.test(v)) return 'trace';
  return null;
}
