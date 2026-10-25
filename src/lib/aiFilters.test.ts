import { describe, expect, it } from 'vitest';
import { InvalidAnswer, parseAiFilters, replacedGroups } from './aiFilters';
import { LEVELS_GROUP } from './rules';
import { TIME_GROUP } from './timeWindow';

const columns = ['timestamp', 'level', 'logger', 'message'];

describe('parseAiFilters', () => {
  it('lit les filtres, les niveaux et la période', () => {
    const answer =
      '```json\n{"filters":[{"column":"level","op":"in","values":["error","Fatal"]},' +
      '{"column":"@text","op":"contains","value":"timeout"}],' +
      '"from":"2026-10-25T09:00:00+02:00","to":null,"summary":"Erreurs avec timeout"}\n```';
    const end = Date.parse('2026-10-25T12:00:00Z');
    const { filters, summary } = parseAiFilters(answer, columns, end);
    expect(summary).toBe('Erreurs avec timeout');
    expect(filters[0]).toMatchObject({
      column: 'level',
      op: 'in',
      values: ['ERROR', 'FATAL'],
      group: LEVELS_GROUP,
      caseSensitive: true,
    });
    expect(filters[1]).toMatchObject({ column: '@text', op: 'contains', value: 'timeout' });
    const time = filters.filter((f) => f.group === TIME_GROUP);
    expect(time.map((f) => f.op)).toEqual(['gt', 'lt']);
    expect(Number(time[0].value)).toBe(Date.parse('2026-10-25T07:00:00Z') - 1);
    expect(Number(time[1].value)).toBe(end + 1);
    expect(replacedGroups(filters)).toEqual([LEVELS_GROUP, TIME_GROUP]);
  });

  it('accepte une réponse sans filtre', () => {
    expect(parseAiFilters('{"filters":[],"summary":"Rien"}', columns, 0)).toEqual({
      filters: [],
      summary: 'Rien',
    });
  });

  it('refuse une réponse invalide', () => {
    const bad = [
      'pas de JSON',
      '{"filters":[{"column":"nope","op":"contains","value":"x"}]}',
      '{"filters":[{"column":"logger","op":"like","value":"x"}]}',
      '{"filters":[{"column":"logger","op":"in","values":[]}]}',
      '{"filters":[{"column":"logger","op":"matches","value":"(unclosed"}]}',
      '{"filters":[],"from":"hier"}',
      '{"filters":[],"from":"2026-10-25T10:00:00Z","to":"2026-10-25T09:00:00Z"}',
    ];
    for (const answer of bad)
      expect(() => parseAiFilters(answer, columns, 0), answer).toThrow(InvalidAnswer);
  });

  it('accepte les regex de Rust sans casse', () => {
    const { filters } = parseAiFilters(
      '{"filters":[{"column":"message","op":"matches","value":"(?i)refused|reset"}]}',
      columns,
      0,
    );
    expect(filters[0].value).toBe('(?i)refused|reset');
  });
});
