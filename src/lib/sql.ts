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
  apply pivot unpivot collate escape nolock truncate call grant revoke tran procedure function`
    .split(/\s+/)
    .filter(Boolean),
);

/** Colonnes d'un évènement qui contiennent la requête, par ordre de préférence. */
const SQL_COLUMNS = ['db.query.text', 'db.statement', 'sql', 'message'];

/** Requête trouvée dans un évènement. */
export interface SqlMatch {
  /** L'instruction, du premier mot-clé à la fin du texte. */
  sql: string;
  /** Texte qui la précède dans la colonne (« Executing command: »), éventuellement vide. */
  prefix: string;
  /** Colonne d'où elle vient. */
  column: string;
}

/**
 * Requête SQL d'un évènement. Évènement d'une intégration SQL (`type` = `sql`) ou span de
 * base de données (`operation` = `db`) : la requête de ses colonnes SQL. Autre évènement :
 * une instruction complète dans le message, au début ou après un préfixe (« Executing
 * command: SELECT … FROM … »). `null` si aucune.
 */
export function sqlOf(fields: { name: string; value: string }[]): SqlMatch | null {
  const get = (name: string) => fields.find((f) => f.name === name)?.value ?? '';
  const trusted = get('type') === 'sql' || get('operation') === 'db';
  for (const column of SQL_COLUMNS) {
    const value = get(column);
    if (!value.trim()) continue;
    const found = findSql(value, trusted);
    if (found) return { ...found, column };
  }
  return null;
}

/** Premiers mots d'une instruction. */
const STATEMENT_START =
  /\b(with|select|insert|update|delete|merge|exec|execute|call|create|alter|drop|truncate|begin|declare|set|commit|rollback|pragma)\b/gi;

/**
 * Forme de chaque instruction, après son premier mot : un mot-clé seul (« Begin
 * MyClass.MyMethod », « Select a file ») n'en est pas une.
 *
 * Dans une répétition, chaque élément va jusqu'au bout de son mot ou de son nombre (`\b`,
 * `(?!\d)`) : s'il pouvait être coupé de plusieurs façons, un message bien choisi ferait
 * essayer un nombre exponentiel de découpages et figerait l'interface.
 */
const STATEMENTS: Record<string, RegExp> = {
  select:
    /^select\s+(?:top\s*\(?\d+\)?\s+|distinct\s+|all\s+)?[\s\S]+?\bfrom\s+[\w"[`@#(]|^select\s+(?:@@\w+\b|\d+(?:\.\d+)?(?!\d)|'[^']*'|\w+\s*\([^)]*\)|\*)(?:\s*(?:,|as\s+\w+\b|[a-z_]\w*\s*\([^)]*\)|\d+(?!\d)|'[^']*'|@@\w+\b))*\s*(?:\)|;|$)/i,
  insert:
    /^insert\s+(?:all\s+)?(?:into\s+)?[\w"[\]`.#@]+[\s\S]*?\b(?:values|select|default\s+values|output|returning)\b/i,
  update: /^update\s+(?:top\s*\(\d+\)\s+)?[\w"[\]`.#@]+(?:\s+(?:as\s+)?\w+)?\s+set\s+[\s\S]*?=/i,
  delete:
    /^delete\s+(?:top\s*\(\d+\)\s+)?from\s+[\w"[\]`.#@]+|^delete\s+[\w"[\]`.#@]+\s+where\s+[\s\S]*?(?:=|<|>|\bin\b|\blike\b|\bis\b)/i,
  merge: /^merge\s+(?:into\s+)?[\w"[\]`.#@]+[\s\S]*?\busing\b/i,
  with: /^with\s+(?:recursive\s+)?[\w"[\]`]+(?:\s*\([^)]*\))?\s+as\s*(?:not\s+)?(?:materialized\s*)?\(/i,
  exec: /^exec(?:ute)?\s+(?:@\w+\s*=\s*)?(?:[\w"[\]`#]+\.)*[\w"[\]`#]+(?:\s+[@:'\d-]|\s*[;(]|\s*$)/i,
  call: /^call\s+[\w."]+\s*\(/i,
  create:
    /^(?:create|alter|drop)\s+(?:or\s+(?:replace|alter)\s+)?(?:(?:unique|clustered|nonclustered|temporary|temp|global|materialized|if\s+(?:not\s+)?exists)\s+)*(?:table|view|index|procedure|proc|function|trigger|sequence|schema|database|type|package(?:\s+body)?|synonym|user|role|column|constraint)\b/i,
  truncate: /^truncate\s+table\s+[\w"[\]`.#@]+/i,
  begin:
    /^begin\s+(?:distributed\s+)?(?:tran|transaction|work)\b|^begin\s*;|^begin\s*$|^begin\b[\s\S]*\bend\s*;\s*(?:\/\s*)?$/i,
  declare: /^declare\s+@\w+|^declare\b[\s\S]*\bbegin\b/i,
  set: /^set\s+(?:nocount|ansi_\w+|transaction|xact_abort|search_path|statement_timeout|session|role|quoted_identifier|arithabort|datefirst|dateformat|language|lock_timeout|implicit_transactions|identity_insert|time\s+zone|client_encoding|@\w+\s*=)\b/i,
  commit: /^(?:commit|rollback)(?:\s+(?:tran|transaction|work))?\s*;?\s*$/i,
  pragma: /^pragma\s+\w+/i,
};
const SAME_FORM: Record<string, string> = {
  execute: 'exec',
  alter: 'create',
  drop: 'create',
  rollback: 'commit',
};

/** Avant l'instruction : début du texte, ou fin d'un préfixe (`:`, `=`, `>`, `]`, `|`, `-`, ligne). */
const BOUNDARY = /(?:^|[:=>\]|\n]|\s-)\s*$/;

/**
 * Première instruction SQL complète du texte, du premier mot-clé à la fin. `trusted` :
 * évènement SQL connu (intégration, span de base de données), l'instruction peut suivre
 * n'importe quel texte. Sinon, elle commence le texte ou suit un préfixe, et ses mots-clés
 * sont en majuscules ou en minuscules (« Select a file… » est une phrase).
 */
export function findSql(text: string, trusted = false): { sql: string; prefix: string } | null {
  STATEMENT_START.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = STATEMENT_START.exec(text)) !== null) {
    const word = match[1];
    const before = text.slice(0, match.index);
    // Une parenthèse ouvrante fait partie de la requête : `(SELECT …) UNION (SELECT …)`.
    const paren = /\(\s*$/.exec(before);
    const head = paren ? before.slice(0, paren.index) : before;
    if (!trusted) {
      if (!BOUNDARY.test(head)) continue;
      if (word !== word.toUpperCase() && word !== word.toLowerCase()) continue;
    }
    const lower = word.toLowerCase();
    const form = STATEMENTS[SAME_FORM[lower] ?? lower];
    if (form.test(text.slice(match.index).trimEnd())) {
      return { sql: text.slice(head.length).trim(), prefix: head.trim() };
    }
  }
  return null;
}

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
