// Requêtes SQL dans le panneau Détail : reconnaissance, mise en forme et coloration.
// Fonctions pures, testées à part (`sql.test.ts`).

export type SqlTokenKind =
  'keyword' | 'string' | 'number' | 'comment' | 'parameter' | 'identifier' | 'text';

export interface SqlToken {
  kind: SqlTokenKind;
  text: string;
}

const KEYWORDS = new Set(
  `select from where and or not in is null like between exists join inner left right full outer
  cross on as group by order having limit offset fetch next rows only top distinct union all
  except intersect insert into values update set delete merge using when matched then else end
  case returning output inserted deleted with recursive over partition asc desc nulls first last
  create table alter drop index view primary key foreign references default constraint begin
  commit rollback transaction exec execute declare cast coalesce count sum avg min max true false
  apply pivot unpivot collate escape nolock`
    .split(/\s+/)
    .filter(Boolean),
);

/** Colonnes d'un évènement qui contiennent la requête, par ordre de préférence. */
const SQL_COLUMNS = ['db.query.text', 'db.statement', 'sql', 'message'];

/**
 * Requête SQL d'un évènement : évènement d'une intégration SQL (`type` = `sql`) ou span de
 * base de données (`operation` = `db`), sinon `null`.
 */
export function sqlOf(fields: { name: string; value: string }[]): string | null {
  const get = (name: string) => fields.find((f) => f.name === name)?.value ?? '';
  const isSql = get('type') === 'sql' || get('operation') === 'db';
  if (!isSql) return null;
  for (const name of SQL_COLUMNS) {
    const value = get(name).trim();
    if (value && looksLikeSql(value)) return value;
  }
  return null;
}

const looksLikeSql = (text: string) =>
  /^\s*(?:\(|with|select|insert|update|delete|merge|exec|execute|create|alter|drop|begin|call|set|declare|pragma)\b/i.test(
    text,
  );

/** Découpe une requête en jetons : mots-clés, chaînes, nombres, commentaires, paramètres… */
export function tokenizeSql(sql: string): SqlToken[] {
  const tokens: SqlToken[] = [];
  const push = (kind: SqlTokenKind, text: string) => {
    const last = tokens[tokens.length - 1];
    if (kind === 'text' && last?.kind === 'text') last.text += text;
    else tokens.push({ kind, text });
  };
  const pattern =
    /(--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:[^']|'')*'?|N'(?:[^']|'')*'?)|("(?:[^"]|"")*"?|\[[^\]]*\]?|`[^`]*`?)|([@:$][\w.]+|\?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][\w$]*)|(\s+|.)/gy;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(sql)) !== null) {
    const [, comment, string, quoted, parameter, number, word, other] = match;
    if (comment) push('comment', comment);
    else if (string) push('string', string);
    else if (quoted) push('identifier', quoted);
    else if (parameter) push('parameter', parameter);
    else if (number) push('number', number);
    else if (word) push(KEYWORDS.has(word.toLowerCase()) ? 'keyword' : 'text', word);
    else push('text', other);
  }
  return tokens;
}

/** Clauses qui commencent une ligne quand la requête est mise en forme. */
const CLAUSES = [
  'select',
  'from',
  'where',
  'group by',
  'order by',
  'having',
  'limit',
  'offset',
  'values',
  'set',
  'returning',
  'output',
  'union all',
  'union',
  'except',
  'intersect',
  'insert into',
  'update',
  'delete from',
  'inner join',
  'left outer join',
  'left join',
  'right join',
  'full outer join',
  'cross join',
  'cross apply',
  'outer apply',
  'join',
];

/**
 * Requête sur une seule ligne (ORM, spans) : une clause par ligne, `AND` / `OR` en retrait
 * sous `WHERE`. Une requête déjà sur plusieurs lignes est gardée telle quelle. Les chaînes
 * et les commentaires ne sont jamais modifiés.
 */
export function formatSql(sql: string): string {
  const text = sql.trim();
  if (text.includes('\n') || text.length < 60) return text;
  const tokens = tokenizeSql(text);
  let out = '';
  let depth = 0;
  // Fin d'une clause de plusieurs mots : ses mots suivants (`JOIN` de `LEFT JOIN`) restent
  // sur sa ligne.
  let clauseEnd = -1;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind === 'text') {
      depth += (token.text.match(/\(/g)?.length ?? 0) - (token.text.match(/\)/g)?.length ?? 0);
      out += token.text;
      continue;
    }
    if (token.kind === 'keyword' && i > 0 && i > clauseEnd) {
      // Clause de plusieurs mots (`ORDER BY`, `LEFT JOIN`) : les mots-clés qui suivent.
      const words = [token.text];
      for (let j = i + 2; j < tokens.length && words.length < 3; j += 2) {
        if (tokens[j - 1].text.trim() !== '' || tokens[j].kind !== 'keyword') break;
        words.push(tokens[j].text);
      }
      const clause = CLAUSES.find((c) => {
        const parts = c.split(' ');
        return parts.every((p, k) => words[k]?.toLowerCase() === p);
      });
      const lower = token.text.toLowerCase();
      const indent = '  '.repeat(Math.max(0, depth));
      if (clause) {
        clauseEnd = i + 2 * (clause.split(' ').length - 1);
        out = out.trimEnd() + '\n' + indent;
      } else if (lower === 'and' || lower === 'or') {
        out = out.trimEnd() + '\n' + indent + '  ';
      }
    }
    out += token.text;
  }
  return out.trim();
}
