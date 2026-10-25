import { describe, expect, it } from 'vitest';
import { eventFields, eventLine, isoLocal } from './aiContext';

const columns = [{ name: 'timestamp' }, { name: 'level' }, { name: 'logger' }, { name: 'message' }];

describe('aiContext', () => {
  it("écrit l'heure locale avec son décalage", () => {
    expect(isoLocal(0)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000[+-]\d{2}:\d{2}$/);
    // Même instant, quel que soit le fuseau de la machine de test.
    expect(Date.parse(isoLocal(1_761_385_262_120))).toBe(1_761_385_262_120);
  });

  it('résume un évènement en une ligne', () => {
    const cells = ['2026-10-25 09:41:02', 'ERROR', 'Db', 'Connection refused'];
    expect(eventLine(columns, { ts: null, cells }, 'api.log')).toBe(
      '2026-10-25 09:41:02 ERROR [api.log] Connection refused',
    );
    const stack = ['', 'ERROR', 'Db', ['Boom', ...Array(10).fill('  at x')].join('\n')];
    const line = eventLine(columns, { ts: 0, cells: stack });
    expect(line.split('\n')).toHaveLength(7);
    expect(line).toContain('… (+5 lines)');
    // Sans message : les autres colonnes.
    expect(eventLine(columns, { ts: null, cells: ['', 'INFO', 'Db', ''] })).toBe('INFO Db');
  });

  it("liste les colonnes d'un évènement", () => {
    expect(eventFields(columns, ['t', 'ERROR', '', 'msg'])).toEqual([
      'timestamp: t',
      'level: ERROR',
    ]);
  });
});
