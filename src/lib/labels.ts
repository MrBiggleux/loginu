import type { MessageKey, Translate } from '../i18n';
import {
  CORRELATION_COLUMN,
  LINE_COLUMN,
  TEXT_COLUMN,
  PARSER_COLUMN,
  RAW_COLUMN,
  SOURCE_COLUMN,
  TIME_COLUMN,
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
