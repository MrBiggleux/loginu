// Coloration syntaxique du panneau Détail : JSON, piles d'appels (.NET, Java, JavaScript,
// Python), exceptions, niveaux, nombres, identifiants, chemins et URL. Une seule passe par
// ligne avec des expressions « collantes » (`y`) : linéaire, une vingtaine de millisecondes
// pour 100 000 caractères. Fonctions pures, testées à part (`syntax.test.ts`).

import type { Range16 } from './types';

export type SyntaxKind =
  | 'text'
  | 'keyword'
  | 'string'
  | 'number'
  | 'comment'
  | 'type'
  | 'method'
  | 'key'
  | 'constant'
  | 'path'
  | 'url'
  | 'punct'
  | 'error'
  | 'warn'
  | 'info'
  | 'debug'
  /** Cadre d'une bibliothèque (System., java.…) : atténué, le code de l'application ressort. */
  | 'library';

export interface SyntaxToken {
  kind: SyntaxKind;
  start: number;
  end: number;
}

/** Au-delà, le reste du texte est affiché sans couleur (évènements démesurés). */
export const SYNTAX_LIMIT = 100_000;

/** Espaces de noms des bibliothèques et des moteurs d'exécution. */
const LIBRARY =
  /^(?:System|Microsoft|Windows|Newtonsoft|Castle|NHibernate|Npgsql|MySql|Oracle|Serilog|NLog|log4net|java|javax|jdk|sun|com\.sun|kotlin|kotlinx|scala|org\.springframework|org\.apache|org\.hibernate|org\.junit|io\.netty|reactor|node:|internal\/|<anonymous>|webpack|Function|Promise|process\.|Module\.|Object\.<anonymous>)/;

/** `at Espace.Type.Méthode(args) in fichier:line 12` (.NET), `at a.b.C.m(C.java:12)` (Java), `at f (x.js:1:2)` (JS). */
const FRAME = /^(\s*)(at)(\s+)(?:(async|new)\s+)?([^\s(]+(?:\s\[as [^\]]+\])?)(\s*\(.*\))?(.*)$/;
/** `File "x.py", line 12, in fonction` (Python). */
const PY_FRAME = /^(\s*)(File)(\s+)("[^"]*")(,\s*line\s+)(\d+)(?:(,\s*in\s+)(\S+))?(.*)$/;
/** `--- End of inner exception stack trace ---`, `... 12 more`, `Traceback (most recent call last):`. */
const FRAME_NOTE =
  /^\s*(?:---.*---|\.\.\. \d+ (?:more|common frames omitted)|Traceback \(most recent call last\):)\s*$/;
/** En-tête d'exception : `System.InvalidOperationException: …`, `---> X:`, `Caused by: x.Y: …`. */
const EXCEPTION =
  /^(\s*(?:--->\s*|Caused by:\s*|Suppressed:\s*|Unhandled exception\.\s*|Exception in thread "[^"]*"\s*)?)((?:[A-Za-z_$][\w$]*\.)*[A-Z][\w$]*(?:Exception|Error|Throwable|Fault|Failure))(?=:|\s*$|\s+\()/;

/**
 * Jetons d'une ligne quelconque, par ordre de priorité : chaîne (clé JSON si suivie de `:`),
 * URL, GUID, date ISO, chemin Windows ou Unix, adresse IP, nombre, clé `nom=`, mot,
 * ponctuation JSON, reste.
 */
const TOKEN = new RegExp(
  [
    /("(?:[^"\\\n]|\\.)*")(\s*:)?/, // 1 chaîne, 2 « : » (clé)
    /(\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>()[\]{}]+)/, // 3 URL
    /(\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b)/, // 4 GUID
    /(\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?\b)/, // 5 date
    /(\b[A-Za-z]:\\[^\s"'<>|*?]+|(?<![\w.:/])\/(?:[\w.@~+-]+\/)+[\w.@~+-]+)/, // 6 chemin
    /(\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b)/, // 7 IP
    /(\b0x[0-9a-fA-F]+\b|-?\b\d+(?:[.,]\d+)?(?:e[+-]?\d+)?(?:ms|µs|ns|s|m|h|kb|mb|gb|ko|mo|go|%)?\b)/, // 8 nombre
    /([A-Za-z_][\w.-]*)(=)(?=\S)/, // 9 clé, 10 « = »
    /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)/, // 11 mot (ou nom qualifié)
    /([{}[\],:])/, // 12 ponctuation
    /(\s+|.)/, // 13 reste
  ]
    .map((r) => r.source)
    .join('|'),
  'gy',
);

const CONSTANTS = new Set([
  'true',
  'false',
  'null',
  'undefined',
  'None',
  'True',
  'False',
  'NaN',
  'nil',
]);
const LEVELS: Record<string, SyntaxKind> = {
  ERROR: 'error',
  ERR: 'error',
  FATAL: 'error',
  FTL: 'error',
  CRITICAL: 'error',
  CRIT: 'error',
  FAIL: 'error',
  SEVERE: 'error',
  WARN: 'warn',
  WARNING: 'warn',
  WRN: 'warn',
  INFO: 'info',
  INF: 'info',
  DEBUG: 'debug',
  DBG: 'debug',
  TRACE: 'debug',
  VERBOSE: 'debug',
};
const EXCEPTION_NAME = /(?:Exception|Error|Throwable|Fault)$/;

/** Découpe le texte en jetons colorés (les intervalles non colorés sont de type `text`). */
export function highlightSyntax(text: string, limit = SYNTAX_LIMIT): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  const push = (kind: SyntaxKind, start: number, end: number) => {
    if (end <= start) return;
    const last = tokens[tokens.length - 1];
    if (last && last.kind === kind && last.end === start) last.end = end;
    else tokens.push({ kind, start, end });
  };
  const head = Math.min(text.length, limit);
  let lineStart = 0;
  while (lineStart < head) {
    let lineEnd = text.indexOf('\n', lineStart);
    if (lineEnd < 0 || lineEnd > head) lineEnd = head;
    highlightLine(text.slice(lineStart, lineEnd), lineStart, push);
    if (lineEnd < head) push('text', lineEnd, lineEnd + 1);
    lineStart = lineEnd + 1;
  }
  push('text', head, text.length);
  return tokens;
}

type Push = (kind: SyntaxKind, start: number, end: number) => void;

function highlightLine(line: string, offset: number, push: Push) {
  const frame = FRAME.exec(line);
  if (frame && isFrame(frame)) return highlightFrame(frame, offset, push);
  const py = PY_FRAME.exec(line);
  if (py) {
    // Cadre Python : fichier, numéro de ligne, fonction.
    const library = /[\\/](?:site-packages|lib\/python|dist-packages)[\\/]/.test(py[4]);
    const parts: [SyntaxKind, string | undefined][] = [
      ['text', py[1]],
      ['keyword', py[2]],
      ['text', py[3]],
      [library ? 'library' : 'path', py[4]],
      ['text', py[5]],
      ['number', py[6]],
      ['text', py[7]],
      [library ? 'library' : 'method', py[8]],
      ['text', py[9]],
    ];
    let pos = offset;
    for (const [kind, part] of parts) {
      if (!part) continue;
      push(kind, pos, pos + part.length);
      pos += part.length;
    }
    return;
  }
  if (FRAME_NOTE.test(line)) return push('comment', offset, offset + line.length);
  const exception = EXCEPTION.exec(line);
  let from = 0;
  if (exception) {
    push('text', offset, offset + exception[1].length);
    from = exception[1].length + exception[2].length;
    push('type', offset + exception[1].length, offset + from);
  }
  tokenize(line, from, offset, push);
}

/** Position d'un cadre : ` in C:\src\x.cs:line 12` (.NET), `Foo.java:12`, `x.js:1:2`. */
const LOCATION =
  /(\s+in\s+)(.+?)(:line\s+)(\d+)\s*$|([^\s():]+\.\w+|\/[^\s():]+|[A-Za-z]:\\[^():]+):(\d+)(?::(\d+))?/;

/** Cadre de pile `at …` : bibliothèque atténuée, méthode de l'application en évidence. */
function highlightFrame(m: RegExpExecArray, offset: number, push: Push) {
  const [, indent, at, space, modifier, name, args = '', rest = ''] = m;
  // Cadre JavaScript sans nom de fonction : `at /app/x.js:1:2`.
  const anonymous = /[\\/]|:\d+/.test(name);
  const library = LIBRARY.test(name);
  let pos = offset;
  const emit = (kind: SyntaxKind, part: string) => {
    push(kind, pos, pos + part.length);
    pos += part.length;
  };
  emit('text', indent);
  emit(library ? 'library' : 'keyword', at);
  emit('text', space);
  if (modifier) emit(library ? 'library' : 'keyword', `${modifier} `);
  if (library) return emit('library', name + args + rest);
  if (!anonymous) {
    // `Espace.Type.Méthode` : seule la méthode est en évidence.
    const dot = name.lastIndexOf('.');
    if (dot > 0) emit('text', name.slice(0, dot + 1));
    emit('method', name.slice(dot + 1));
  }
  const tail = (anonymous ? name : '') + args + rest;
  const location = LOCATION.exec(tail);
  if (!location) return emit('text', tail);
  emit('text', tail.slice(0, location.index));
  if (location[1] !== undefined) {
    emit('text', location[1]);
    emit('path', location[2]);
    emit('text', location[3]);
    emit('number', location[4]);
  } else {
    emit('path', location[5]);
    emit('punct', ':');
    emit('number', location[6]);
    if (location[7]) {
      emit('punct', ':');
      emit('number', location[7]);
    }
  }
  emit('text', tail.slice(location.index + location[0].length));
}

/** Une ligne « at … » est-elle un cadre de pile (et non une phrase : « at least ») ? */
const isFrame = (m: RegExpExecArray) => !!m[6] || /[.:\\/]/.test(m[5]);

function tokenize(line: string, from: number, offset: number, push: Push) {
  TOKEN.lastIndex = from;
  let m: RegExpExecArray | null;
  while (TOKEN.lastIndex < line.length && (m = TOKEN.exec(line)) !== null) {
    const start = offset + m.index;
    const end = offset + TOKEN.lastIndex;
    if (m[1] !== undefined) {
      push(m[2] !== undefined ? 'key' : 'string', start, start + m[1].length);
      if (m[2] !== undefined) push('punct', start + m[1].length, end);
    } else if (m[3] !== undefined) push('url', start, end);
    else if (m[4] !== undefined || m[5] !== undefined) push('constant', start, end);
    else if (m[6] !== undefined) push('path', start, end);
    else if (m[7] !== undefined || m[8] !== undefined) push('number', start, end);
    else if (m[9] !== undefined) {
      push('key', start, start + m[9].length);
      push('punct', start + m[9].length, end);
    } else if (m[11] !== undefined) push(wordKind(m[11]), start, end);
    else if (m[12] !== undefined) push('punct', start, end);
    else push('text', start, end);
  }
}

function wordKind(word: string): SyntaxKind {
  if (CONSTANTS.has(word)) return 'constant';
  const level = LEVELS[word];
  if (level) return level;
  // Nom d'exception (`TimeoutException`, `java.io.IOException`) : on le repère d'un coup d'œil.
  if (EXCEPTION_NAME.test(word) && /^[A-Z]|\.[A-Z]/.test(word)) return 'type';
  return 'text';
}

export interface SyntaxSegment {
  kind: SyntaxKind;
  text: string;
  /** Dans un résultat de recherche. */
  hit: boolean;
}

/** Jetons découpés aux bornes des résultats de recherche (`ranges` triés, sans chevauchement). */
export function syntaxSegments(
  text: string,
  tokens: SyntaxToken[],
  ranges: Range16[] = [],
): SyntaxSegment[] {
  const segments: SyntaxSegment[] = [];
  let r = 0;
  for (const token of tokens) {
    let pos = token.start;
    while (pos < token.end) {
      while (r < ranges.length && ranges[r][1] <= pos) r++;
      const range = ranges[r];
      const hit = range !== undefined && range[0] <= pos;
      const end = Math.min(token.end, range === undefined ? token.end : hit ? range[1] : range[0]);
      segments.push({ kind: token.kind, text: text.slice(pos, end), hit });
      pos = end;
    }
  }
  return segments;
}
