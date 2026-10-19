import { describe, expect, it } from 'vitest';
import { compileRules, levelTone, styleToCss, type FormatRule } from './rules';
import { splitHighlights, formatBytes } from './text';
import type { Column, LogRow } from './types';
import { useSettings } from '../store/settings';

const columns: Column[] = [
  { name: 'level', kind: 'pattern' },
  { name: 'message', kind: 'pattern' },
];

const row = (level: string, message: string): LogRow => ({
  source: 0,
  ts: null,
  index: 0,
  line: 1,
  lineCount: 1,
  cells: [level, message],
});

const rule = (patch: Partial<FormatRule>): FormatRule => ({
  id: 'r',
  name: 'r',
  enabled: true,
  column: 'level',
  op: 'equals',
  value: 'error',
  caseSensitive: false,
  target: 'row',
  style: { color: 'red' },
  ...patch,
});

describe('compileRules', () => {
  it('applique une règle de ligne insensible à la casse', () => {
    const format = compileRules([rule({})], columns)(row('ERROR', 'boom'));
    expect(format?.row.color).toBe('red');
  });

  it('ignore les règles désactivées, invalides ou sur une colonne absente', () => {
    const apply = compileRules(
      [rule({ enabled: false }), rule({ op: 'matches', value: '(' }), rule({ column: 'status' })],
      columns,
    );
    expect(apply(row('ERROR', 'boom'))).toBeNull();
  });

  it('cumule les styles, la dernière règle l’emporte', () => {
    const apply = compileRules(
      [
        rule({ style: { color: 'red', bold: true } }),
        rule({ column: '@raw', op: 'contains', value: 'boom', style: { color: 'blue' } }),
        rule({
          column: 'message',
          op: 'startsWith',
          value: 'bo',
          target: 'cell',
          style: { italic: true },
        }),
      ],
      columns,
    );
    const format = apply(row('error', 'boom'));
    expect(format?.row).toEqual({ color: 'blue', bold: true });
    expect(format?.cells.get(1)).toEqual({ italic: true });
  });
});

describe('utilitaires', () => {
  it('reconnaît les niveaux usuels', () => {
    expect(levelTone('ERR')).toBe('error');
    expect(levelTone(' warning ')).toBe('warn');
    expect(levelTone('INF')).toBe('info');
    expect(levelTone('hello')).toBeNull();
  });

  it('teinte les fonds', () => {
    expect(styleToCss({ background: '#ff0000' })?.background).toContain('14%');
  });

  it('découpe les surlignages', () => {
    expect(splitHighlights('abcdef', [[1, 3]])).toEqual([
      { text: 'a', hit: false },
      { text: 'bc', hit: true },
      { text: 'def', hit: false },
    ]);
    expect(splitHighlights('abc', undefined)).toEqual([{ text: 'abc', hit: false }]);
  });

  it('formate les tailles selon la langue', () => {
    useSettings.getState().set({ language: 'fr' });
    expect(formatBytes(512)).toBe('512 o');
    expect(formatBytes(1536)).toBe('1,5 Ko');
    useSettings.getState().set({ language: 'en' });
    expect(formatBytes(1536)).toBe('1.5 KB');
  });
});
