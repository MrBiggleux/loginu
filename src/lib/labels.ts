import type { MessageKey, Translate } from '../i18n';
import { describeTimeWindow, TIME_GROUP } from './timeWindow';
import {
  CORRELATION_COLUMN,
  LINE_COLUMN,
  TEXT_COLUMN,
  PARSER_COLUMN,
  RAW_COLUMN,
  SOURCE_COLUMN,
  TIME_COLUMN,
  type ColumnFilter,
  type FilterOp,
} from './types';

/** Libellé d'une condition de filtre. */
export const opLabel = (op: FilterOp, t: Translate) => t(`filters.ops.${op}`);

const SPECIAL_COLUMNS: Record<string, MessageKey> = {
  [RAW_COLUMN]: 'columns.raw',
  [LINE_COLUMN]: 'columns.line',
  [TEXT_COLUMN]: 'columns.text',
  [SOURCE_COLUMN]: 'columns.source',
  [TIME_COLUMN]: 'columns.time',
  [PARSER_COLUMN]: 'columns.parser',
  [CORRELATION_COLUMN]: 'columns.correlation',
};

/** Libellé d'une colonne : traduit pour les colonnes spéciales, sinon son nom. */
export const columnLabel = (name: string, t: Translate) =>
  SPECIAL_COLUMNS[name] ? t(SPECIAL_COLUMNS[name]) : name;

/** Valeurs listées en entier dans un chip ; au-delà, « a, b, c +12 » (liste complète au survol). */
const SHOWN_VALUES = 3;

/**
 * Libellé d'un filtre, calculé à l'affichage (il suit la langue choisie). Les filtres
 * créés par l'interface (fenêtre de temps, sources ou formats masqués) ont un libellé
 * dédié, déduit de leur groupe. Le libellé reste court : la liste complète des valeurs
 * est dans l'info-bulle du chip.
 */
export function describeFilter(
  filter: Pick<ColumnFilter, 'column' | 'op' | 'value' | 'values' | 'group'>,
  all: Pick<ColumnFilter, 'op' | 'value' | 'group'>[],
  t: Translate,
  locale: string,
) {
  const count = filter.values.length;
  const values =
    count > SHOWN_VALUES
      ? t('filters.moreValues', {
          values: filter.values.slice(0, SHOWN_VALUES).join(', '),
          count: count - SHOWN_VALUES,
        })
      : filter.values.join(', ');
  switch (filter.group) {
    case TIME_GROUP:
      return describeTimeWindow(
        all.filter((f) => f.group === TIME_GROUP),
        t,
        locale,
      );
    case 'levels':
      return t('filters.levels', { values });
    // Les noms de fichiers sont longs : au-delà d'un, seul leur nombre est affiché.
    case 'sources':
      return t('filters.hiddenSources', { values, count });
    case 'parsers':
      return t('filters.hiddenParsers', { values, count });
    case 'correlation':
      return t('filters.correlation', { value: filter.value });
  }
  const value = ['in', 'notIn'].includes(filter.op)
    ? values
    : ['empty', 'notEmpty'].includes(filter.op)
      ? ''
      : `« ${filter.value} »`;
  return `${columnLabel(filter.column, t)} ${opLabel(filter.op, t)} ${value}`.trim();
}
