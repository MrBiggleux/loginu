/**
 * Ce que les aides IA envoient au modèle, en texte : une ligne par évènement (heure, niveau,
 * source, message) et les colonnes d'un évènement. Les secrets sont masqués ensuite
 * (`redact` de `@bestiaire/ai`) quand le réglage est actif.
 */
import { SOURCE_COLUMN, TIME_COLUMN, type Column } from './types';

/** Instant en ISO 8601 avec le décalage local (« 2026-10-25T09:41:02.120+02:00 »). */
export function isoLocal(ms: number, date = new Date(ms)): string {
  const pad = (n: number, width = 2) => String(Math.abs(n)).padStart(width, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `.${pad(date.getMilliseconds(), 3)}${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`
  );
}

/** Colonnes résumées autrement (heure, niveau, source) ou sans intérêt pour le modèle. */
const SUMMARIZED = new Set(['timestamp', 'level', 'message', SOURCE_COLUMN, TIME_COLUMN]);

/** Lignes d'un message gardées dans une ligne d'évènement (pile d'appels : son début). */
const MESSAGE_LINES = 6;

/**
 * Une ligne par évènement : heure, niveau, source (vue à plusieurs fichiers), message (ses
 * premières lignes), à défaut les autres colonnes non vides.
 */
export function eventLine(
  columns: Pick<Column, 'name'>[],
  event: { ts: number | null; cells: string[] },
  source?: string,
): string {
  const cell = (name: string) => event.cells[columns.findIndex((c) => c.name === name)] ?? '';
  const message =
    cell('message') ||
    columns
      .map((c, i) => (SUMMARIZED.has(c.name) ? '' : (event.cells[i] ?? '').trim()))
      .filter(Boolean)
      .join(' ');
  const lines = message.trim().split('\n');
  const text =
    lines.length > MESSAGE_LINES
      ? [...lines.slice(0, MESSAGE_LINES), `… (+${lines.length - MESSAGE_LINES} lines)`]
      : lines;
  return [
    event.ts !== null ? isoLocal(event.ts) : cell('timestamp'),
    cell('level'),
    source ? `[${source}]` : '',
    text.join('\n'),
  ]
    .filter(Boolean)
    .join(' ');
}

/** Colonnes non vides d'un évènement, `nom: valeur` (sans la source ni le message). */
export function eventFields(columns: Pick<Column, 'name'>[], cells: string[]): string[] {
  return columns
    .map((c, i) => ({ name: c.name, value: (cells[i] ?? '').trim() }))
    .filter((f) => f.value && f.name !== 'message' && f.name !== SOURCE_COLUMN)
    .map((f) => `${f.name}: ${f.value.split('\n')[0].slice(0, 500)}`);
}
