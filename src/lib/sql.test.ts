import { describe, expect, it } from 'vitest';
import { formatSql, sqlOf, tokenizeSql } from './sql';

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
      ]),
    ).toBe(sql);
    expect(
      sqlOf([
        { name: 'operation', value: 'db' },
        { name: 'message', value: 'commandes' },
        { name: 'db.statement', value: sql },
      ]),
    ).toBe(sql);
    expect(sqlOf([{ name: 'message', value: sql }])).toBeNull();
    expect(
      sqlOf([
        { name: 'operation', value: 'db' },
        { name: 'message', value: 'commandes' },
      ]),
    ).toBeNull();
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
