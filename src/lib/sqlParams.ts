// Paramètres d'une requête SQL trouvée dans un log : noms dans la requête, valeurs lues dans
// l'évènement, requête avec les valeurs, instructions qui modifient des données. Fonctions
// pures, testées à part (`sqlParams.test.ts`).

import { tokenizeSql } from './sql';
import type { SqlParameter, SqlProvider } from './types';

/** Préfixe d'un nom de paramètre : `@p0` (SQL Server, EF), `:id` (Oracle), `$1` (PostgreSQL). */
const PREFIXES = '@:$';

/** Nom sans préfixe, en minuscules : `@P0`, `:p0` et `p0` désignent le même paramètre. */
export const parameterKey = (name: string) => name.replace(/^[@:$?]+/, '').toLowerCase();

/**
 * Paramètres de la requête, dans l'ordre d'apparition et sans doublon. Ne sont pas des
 * paramètres : les variables système (`@@ROWCOUNT`), les conversions PostgreSQL (`x::int`),
 * les heures (`10:30`), et les variables déclarées par la requête (`DECLARE @n`).
 */
export function parameterNames(sql: string): string[] {
  const tokens = tokenizeSql(sql);
  const declared = new Set(
    [...sql.matchAll(/\bdeclare\s+(@\w+)/gi)].map((m) => parameterKey(m[1])),
  );
  const names: string[] = [];
  const seen = new Set<string>();
  tokens.forEach((token, i) => {
    if (token.kind !== 'parameter' || token.text === '?') return;
    const before = tokens[i - 1]?.text ?? '';
    if (before.endsWith('@') || before.endsWith(':')) return;
    const prefix = token.text[0];
    const rest = token.text.slice(1);
    if (!PREFIXES.includes(prefix) || !rest) return;
    if (prefix !== '$' && /^\d/.test(rest)) return;
    if (prefix === '$' && !/^\d+$/.test(rest)) return;
    const key = parameterKey(token.text);
    if (declared.has(key) || seen.has(key)) return;
    seen.add(key);
    names.push(token.text);
  });
  return names;
}

/** Valeur d'un paramètre écrite dans un log : `'abc'` (guillemets, `''`), `NULL`, `5`. */
function unquote(value: string): string | null {
  const text = value.trim();
  if (/^null$/i.test(text)) return null;
  const quoted = /^N?'((?:[^']|'')*)'$/s.exec(text);
  return quoted ? quoted[1].replace(/''/g, "'") : text;
}

/** Valeur masquée par l'intégration (paramètre sensible) : à saisir à la main. */
export const MASKED = '***';

/**
 * Valeurs des paramètres trouvées dans l'évènement, par nom (voir `parameterKey`) :
 * - colonnes `parameters:@p0` des intégrations SQL de Loginu (EF Core, EF6) ;
 * - `[Parameters=[@__id_0='5', @p1=NULL (DbType = Int32)]` d'EF Core, avant la requête ;
 * - lignes `-- p__linq__0: '5' (Type = Int32)` du journal d'EF6, après la requête.
 * Une valeur masquée (`***`) est ignorée.
 */
export function eventParameters(
  fields: { name: string; value: string }[],
  texts: string[],
): Map<string, string | null> {
  const values = new Map<string, string | null>();
  const set = (name: string, value: string | null) => {
    const key = parameterKey(name);
    if (key && value !== MASKED && !values.has(key)) values.set(key, value);
  };
  for (const field of fields) {
    const match = /^(?:parameters|db\.parameters?)[:.](.+)$/i.exec(field.name);
    if (match) set(match[1], unquote(field.value));
  }
  for (const text of texts) {
    const block = /\[?Parameters=\[(.*?)\](?:,\s*CommandType|\s*\]|$)/s.exec(text);
    if (block) {
      for (const m of block[1].matchAll(/([@:]?\w+)=('(?:[^']|'')*'|NULL|[^,\s\]]+)/g)) {
        set(m[1], unquote(m[2]));
      }
    }
    for (const m of text.matchAll(/^\s*--\s*([@:]?\w+):\s*('(?:[^']|'')*'|NULL|\S+)/gim)) {
      set(m[1], unquote(m[2]));
    }
  }
  return values;
}

/** Paramètres de la requête, préremplis avec les valeurs de l'évènement (`''` à défaut). */
export function prefillParameters(sql: string, known: Map<string, string | null>): SqlParameter[] {
  return parameterNames(sql).map((name) => {
    const key = parameterKey(name);
    return { name, value: known.has(key) ? known.get(key)! : '' };
  });
}

/** Littéral SQL d'une valeur : nombre tel quel, `NULL`, sinon chaîne entre apostrophes. */
export function sqlLiteral(value: string | null, provider?: SqlProvider): string {
  if (value === null || /^null$/i.test(value.trim())) return 'NULL';
  if (/^-?\d+(?:\.\d+)?$/.test(value.trim()) && !/^-?0\d/.test(value.trim())) return value.trim();
  const quoted = `'${value.replace(/'/g, "''")}'`;
  // SQL Server : chaîne Unicode, comme les paramètres `nvarchar` d'EF.
  return provider === 'sqlserver' && /[^\p{ASCII}]/u.test(value) ? `N${quoted}` : quoted;
}

/**
 * Requête avec les valeurs à la place des paramètres (pour la coller dans un outil SQL) ;
 * les paramètres sans valeur connue restent tels quels. Chaînes et commentaires intacts.
 */
export function inlineParameters(
  sql: string,
  parameters: SqlParameter[],
  provider?: SqlProvider,
): string {
  const values = new Map(parameters.map((p) => [parameterKey(p.name), p.value]));
  const names = new Set(parameterNames(sql).map(parameterKey));
  return tokenizeSql(sql)
    .map((token) => {
      if (token.kind !== 'parameter') return token.text;
      const key = parameterKey(token.text);
      if (!names.has(key) || !values.has(key)) return token.text;
      const value = values.get(key)!;
      return value === '' ? token.text : sqlLiteral(value, provider);
    })
    .join('');
}

/** Mots-clés des instructions qui modifient des données ou la structure. */
const WRITES = new Set([
  'insert',
  'update',
  'delete',
  'merge',
  'create',
  'alter',
  'drop',
  'truncate',
  'exec',
  'execute',
  'call',
  'grant',
  'revoke',
]);

/** La requête modifie-t-elle des données (hors chaînes et commentaires) ? */
export const modifiesData = (sql: string) =>
  tokenizeSql(sql).some((t) => t.kind === 'keyword' && WRITES.has(t.text.toLowerCase()));
