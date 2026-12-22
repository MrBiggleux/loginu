import { describe, expect, it } from 'vitest';
import { findSql, formatSql, sqlOf, tokenizeSql } from './sql';

const kinds = (sql: string) =>
  tokenizeSql(sql)
    .filter((t) => t.text.trim())
    .map((t) => `${t.kind}:${t.text.trim()}`);

describe('requêtes SQL', () => {
  it('reconnaît les évènements SQL et les spans de base de données', () => {
    const sql = 'SELECT * FROM Orders';
    expect(
      sqlOf([
        { name: 'type', value: 'sql' },
        { name: 'message', value: sql },
      ])?.sql,
    ).toBe(sql);
    expect(
      sqlOf([
        { name: 'operation', value: 'db' },
        { name: 'message', value: 'commandes' },
        { name: 'db.statement', value: sql },
      ]),
    ).toEqual({ sql, prefix: '', column: 'db.statement' });
    expect(
      sqlOf([
        { name: 'operation', value: 'db' },
        { name: 'message', value: 'commandes' },
      ]),
    ).toBeNull();
  });

  it('trouve une requête dans un message ordinaire, après un préfixe', () => {
    expect(sqlOf([{ name: 'message', value: 'SELECT * FROM Orders' }])?.sql).toBe(
      'SELECT * FROM Orders',
    );
    expect(
      sqlOf([{ name: 'message', value: 'Executing command: SELECT 1 AS C1 FROM MyTable' }]),
    ).toEqual({
      sql: 'SELECT 1 AS C1 FROM MyTable',
      prefix: 'Executing command:',
      column: 'message',
    });
    // EF Core : la requête suit les paramètres, sur la ligne suivante.
    expect(
      findSql(
        "Executed DbCommand (3ms) [Parameters=[@__id_0='5'], CommandType='Text', CommandTimeout='30']\nSELECT [o].[Id]\nFROM [Orders] AS [o]\nWHERE [o].[Id] = @__id_0",
      )?.sql,
    ).toBe('SELECT [o].[Id]\nFROM [Orders] AS [o]\nWHERE [o].[Id] = @__id_0');
    // Hibernate : en minuscules.
    expect(
      findSql('Hibernate: select u1_0.id,u1_0.name from users u1_0 where u1_0.id=?')?.sql,
    ).toBe('select u1_0.id,u1_0.name from users u1_0 where u1_0.id=?');
    expect(findSql('Query = UPDATE Orders SET Total = 0 WHERE Id = 3')?.prefix).toBe('Query =');
    expect(findSql('SQL: (SELECT 1) UNION (SELECT 2)')?.sql).toBe('(SELECT 1) UNION (SELECT 2)');
    expect(findSql('SELECT GETDATE()')?.sql).toBe('SELECT GETDATE()');
    expect(findSql('BEGIN TRANSACTION')?.sql).toBe('BEGIN TRANSACTION');
    expect(findSql('BEGIN\n  pkg.run(1);\nEND;')?.sql).toBe('BEGIN\n  pkg.run(1);\nEND;');
    expect(findSql('EXEC dbo.GetOrders @customer = 3')?.sql).toBe(
      'EXEC dbo.GetOrders @customer = 3',
    );
    expect(findSql('DECLARE @n INT = 1; SELECT @n')?.sql).toBe('DECLARE @n INT = 1; SELECT @n');
  });

  it('ne prend pas une phrase pour une requête', () => {
    for (const text of [
      'Begin MyClass.MyMethod',
      'BEGIN MyClass.MyMethod',
      'End MyClass.MyMethod',
      'Select a file from the list',
      'Update available: version 2.0',
      'Delete temporary files',
      'Execute task Cleanup',
      'Created order 12 from cart',
      'User selected 3 rows from the grid',
      'Cannot DELETE FROM queue while busy',
      'Set timeout to 30s',
      'Commit 4f2a pushed',
      'With great power comes great responsibility',
    ]) {
      expect(findSql(text), text).toBeNull();
    }
    // Même dans un évènement SQL connu, « Begin X.Y » n'est pas une instruction.
    expect(
      sqlOf([
        { name: 'type', value: 'sql' },
        { name: 'message', value: 'Begin MyClass.MyMethod' },
      ]),
    ).toBeNull();
  });

  it('reconnaît un SELECT sans FROM', () => {
    for (const sql of [
      'SELECT 1',
      'SELECT 1.5, 20 AS total;',
      "SELECT 'a', 'b' AS x",
      'SELECT @@VERSION',
      'SELECT @@ROWCOUNT AS n, @@SPID',
      "SELECT NOW(), 3 AS n, UPPER('x') AS y",
      'SELECT 1, 2as x',
    ]) {
      expect(findSql(sql)?.sql, sql).toBe(sql);
    }
  });

  it('reste rapide sur un texte construit pour la ralentir (ReDoS)', () => {
    for (const text of [
      `SELECT *${'9'.repeat(5000)}!`,
      `SELECT ${'9'.repeat(5000)}!`,
      `SELECT *as ${'a0as '.repeat(2000)}!`,
      `SELECT *@@${'a0@@'.repeat(2000)}!`,
      `SELECT *${'9a()'.repeat(2000)}!`,
    ]) {
      const start = performance.now();
      expect(findSql(text)).toBeNull();
      expect(performance.now() - start, text.slice(0, 20)).toBeLessThan(500);
    }
  });

  it('découpe une requête en jetons', () => {
    expect(
      kinds(`SELECT [o].[Id], N'l''été' -- note\nFROM "Orders" WHERE Total > 12.5 AND Id = @p0`),
    ).toEqual([
      'keyword:SELECT',
      'identifier:[o]',
      'text:.',
      'identifier:[Id]',
      'text:,',
      "string:N'l''été'",
      'comment:-- note',
      'keyword:FROM',
      'identifier:"Orders"',
      'keyword:WHERE',
      'text:Total >',
      'number:12.5',
      'keyword:AND',
      'text:Id =',
      'parameter:@p0',
    ]);
  });

  it('met en forme une requête sur une ligne, une clause par ligne', () => {
    const sql =
      "SELECT o.Id, o.Total FROM Orders AS o LEFT JOIN Customers AS c ON c.Id = o.CustomerId WHERE o.Total > @min AND c.Country = 'FR' ORDER BY o.Total DESC";
    expect(formatSql(sql)).toBe(
      [
        'SELECT o.Id, o.Total',
        'FROM Orders AS o',
        'LEFT JOIN Customers AS c ON c.Id = o.CustomerId',
        'WHERE o.Total > @min',
        "  AND c.Country = 'FR'",
        'ORDER BY o.Total DESC',
      ].join('\n'),
    );
    // Déjà sur plusieurs lignes, ou courte : inchangée.
    expect(formatSql('SELECT 1\nFROM t')).toBe('SELECT 1\nFROM t');
    expect(formatSql('SELECT 1')).toBe('SELECT 1');
  });

  it('met en retrait les sous-requêtes', () => {
    const sql =
      'SELECT Id FROM Orders WHERE CustomerId IN (SELECT Id FROM Customers WHERE Country = @country)';
    expect(formatSql(sql).split('\n')).toEqual([
      'SELECT Id',
      'FROM Orders',
      'WHERE CustomerId IN (',
      '  SELECT Id',
      '  FROM Customers',
      '  WHERE Country = @country)',
    ]);
  });
});
