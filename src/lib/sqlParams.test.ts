import { describe, expect, it } from 'vitest';
import {
  eventParameters,
  inlineParameters,
  modifiesData,
  parameterNames,
  prefillParameters,
  sqlLiteral,
} from './sqlParams';

describe('paramètres des requêtes SQL', () => {
  it('trouve les paramètres de la requête, sans les faux amis', () => {
    expect(
      parameterNames(
        "SELECT @@ROWCOUNT, x::int, '10:30 @nope' FROM t WHERE a = @p0 AND b = :Id AND c = $1 AND d = @P0 -- @comment",
      ),
    ).toEqual(['@p0', ':Id', '$1']);
    expect(parameterNames('DECLARE @n INT = @limit; SELECT TOP (@n) * FROM t')).toEqual(['@limit']);
  });

  it('lit les valeurs dans les colonnes et les textes des intégrations', () => {
    const values = eventParameters(
      [
        { name: 'parameters:@p0', value: '12' },
        { name: 'parameters:@secret', value: '***' },
        { name: 'message', value: 'x' },
      ],
      [
        "Executed DbCommand (3ms) [Parameters=[@__name_0='O''Brien' (Size = 4000), @__age_1=NULL (DbType = Int32)], CommandType='Text', CommandTimeout='30']",
        "SELECT 1 WHERE Id = @p__linq__0\n-- p__linq__0: '5' (Type = Int32, IsNullable = false)\n-- Executing at 21/10/2026",
      ],
    );
    expect(Object.fromEntries(values)).toEqual({
      p0: '12',
      __name_0: "O'Brien",
      __age_1: null,
      p__linq__0: '5',
    });
    expect(
      prefillParameters('SELECT * FROM t WHERE a = @p0 AND b = @__age_1 AND c = @other', values),
    ).toEqual([
      { name: '@p0', value: '12' },
      { name: '@__age_1', value: null },
      { name: '@other', value: '' },
    ]);
  });

  it('remplace les paramètres par leurs valeurs', () => {
    const sql = "SELECT * FROM t WHERE a = @p0 AND b = @p1 AND c = @p2 AND d = '@p0' AND e = @x";
    expect(
      inlineParameters(
        sql,
        [
          { name: '@p0', value: '12' },
          { name: '@p1', value: "l'été" },
          { name: '@p2', value: null },
          { name: '@x', value: '' },
        ],
        'sqlserver',
      ),
    ).toBe("SELECT * FROM t WHERE a = 12 AND b = N'l''été' AND c = NULL AND d = '@p0' AND e = @x");
    expect(sqlLiteral('007')).toBe("'007'");
    expect(sqlLiteral('-3.5')).toBe('-3.5');
  });

  it('repère les requêtes qui modifient des données', () => {
    expect(modifiesData('SELECT * FROM t')).toBe(false);
    expect(modifiesData("SELECT 'delete' -- update")).toBe(false);
    expect(modifiesData('UPDATE t SET a = 1')).toBe(true);
    expect(modifiesData('WITH x AS (SELECT 1) DELETE FROM t')).toBe(true);
  });
});
