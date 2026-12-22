// Moteur de démonstration en TypeScript : permet de développer l'interface avec
// `npm run dev` dans un navigateur, sans Tauri. Il imite crates/loginu-core sur des
// logs générés (format texte uniquement), avec ajout de lignes en continu.
// Le vrai moteur, utilisé par l'application, est en Rust.

import type { Backend } from './index';
import { demoUpdates } from './demoUpdates';
import { demoAi } from './demoAi';
import type {
  UrlAuthKind,
  Bucket,
  ExecutionPlan,
  PlanNode,
  Column,
  FolderSpec,
  GroupInfo,
  GroupSpec,
  Span,
  Histogram,
  Profile,
  EntryDetail,
  ErrorMarks,
  LogRow,
  ParserConfig,
  Progress,
  Query,
  Range16,
  IngestStatus,
  Related,
  Trace,
  FlameProfile,
  StreamInfo,
  ProfilerSession,
  LaunchSession,
  SourceInfo,
  SourceSpec,
  UpdateEvent,
  ViewInfo,
} from '../types';
import {
  CORRELATION_COLUMN,
  isStreamPath,
  LINE_COLUMN,
  PARSER_COLUMN,
  RAW_COLUMN,
  SOURCE_COLUMN,
  TEXT_COLUMN,
  TIME_COLUMN,
} from '../types';
import { levelTone, normalizeLevel } from '../rules';
import { flameFromSamples, flameFromSpans, splitStack, type SpanInput } from '../flame';
import { isUrlPath, urlName } from '../url';

interface Entry {
  line: number;
  lineCount: number;
  raw: string;
  fields: Map<string, string>;
  ts: number | null;
}

interface Source {
  spec: SourceSpec;
  folder: number | null;
  name: string;
  lines: string[];
  columns: Column[];
  entries: Entry[];
  seed: number;
}

interface Ref {
  src: number;
  idx: number;
}

interface Folder {
  spec: FolderSpec;
  /** Numéro du prochain fichier « tourné » simulé. */
  next: number;
}

interface View {
  id: number;
  sources: Source[];
  folders: Folder[];
  columns: Column[];
  order: Ref[];
  filtered: number[];
  query: Query;
  search: RegExp | null;
  live: boolean;
  grouping: GroupSpec | null;
  /** Colonnes de corrélation de chaque source, par ordre de préférence. */
  alts: string[][];
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const groupNames = (pattern: string) =>
  [...pattern.matchAll(/\(\?P?<([A-Za-z_]\w*)>/g)].map((m) => m[1]);
const jsRegex = (pattern: string, flags = '') =>
  new RegExp(pattern.replace(/\(\?P</g, '(?<'), flags);

function parseTs(text: string | undefined): number | null {
  if (!text) return null;
  const ms = Date.parse(text.trim().replace(' ', 'T').replace(',', '.'));
  return Number.isNaN(ms) ? null : ms;
}

function formatLocal(ms: number) {
  const d = new Date(ms);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(
    d.getMinutes(),
  )}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

/** Découpe les lignes d'une source selon son profil (format texte uniquement). */
function parse(source: Source) {
  const config: ParserConfig = source.spec.profile.parser;
  if (config.format === 'json' || config.format === 'cpuProfile' || config.format === 'har')
    return parseJson(source);
  const usable = config.format === 'regex' && config.pattern.trim();
  const names = usable ? groupNames(config.pattern) : ['message'];
  const main = usable ? jsRegex(config.pattern) : null;
  const columns: Column[] = names.map((name) => ({ name, kind: 'pattern' }));
  const customLevel = config.customColumns.some((c) => c.name.trim() === 'level');
  if (config.defaultLevel && !names.includes('level') && !customLevel)
    columns.push({ name: 'level', kind: 'pattern' });
  const custom = config.customColumns.map((c) => {
    columns.push({ name: c.name, kind: 'custom' });
    return { ...c, regex: jsRegex(c.pattern) };
  });

  const entries: Entry[] = [];
  source.lines.forEach((text, i) => {
    const match = main?.exec(text);
    if (main && !match && config.multiline && entries.length > 0) {
      const last = entries[entries.length - 1];
      last.raw += `\n${text}`;
      last.lineCount++;
      return;
    }
    const fields = new Map<string, string>();
    if (!main) fields.set('message', text);
    else if (match) names.forEach((n) => fields.set(n, match.groups?.[n] ?? ''));
    else fields.set('message', text);
    entries.push({ line: i + 1, lineCount: 1, raw: text, fields, ts: null });
  });

  // Propriétés de corrélation simulées (comme log4net) : les évènements proches dans le
  // temps partagent un identifiant, d'une source à l'autre.
  const property = kindOf(source.spec.path) === 'gateway' ? GATEWAY_PROPERTY : APP_PROPERTY;
  columns.push({ name: property, kind: 'property' });

  let previous: number | null = null;
  for (const e of entries) {
    for (const c of custom) {
      const text = c.source === RAW_COLUMN ? e.raw : (e.fields.get(c.source) ?? '');
      const m = c.regex.exec(text);
      e.fields.set(c.name, m ? (m.groups?.value ?? m[1] ?? m[0]) : '');
    }
    if (config.defaultLevel && !e.fields.get('level')) e.fields.set('level', config.defaultLevel);
    // Niveau harmonisé, comme le moteur (le texte garde le nom d'origine).
    const level = normalizeLevel(e.fields.get('level') ?? '');
    if (level) e.fields.set('level', level);
    e.ts = parseTs(e.fields.get('timestamp')) ?? previous;
    previous = e.ts;
    e.fields.set(property, e.ts === null ? '' : correlationId(e.ts, e.raw));
  }
  source.columns = columns;
  source.entries = entries;
}

const APP_PROPERTY = 'service:logs:correlationId';
const GATEWAY_PROPERTY = 'request:headers:X-Correlation-Id';

function correlationId(ts: number, raw: string) {
  const variant = [...raw].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 3;
  return `req-${(Math.floor(ts / 4000) % 0xffff).toString(16).padStart(4, '0')}${'abc'[variant]}`;
}

/** Colonnes de corrélation équivalentes (en minuscules), communes à toutes les vues. */
let correlationNames: string[] = [];

/** Même règle que le moteur : égalité, ou propriété qui se termine par `:nom` ou `.nom`. */
function isCorrelation(name: string, wanted: string) {
  const lower = name.toLowerCase();
  if (lower === wanted) return true;
  const rest = lower.endsWith(wanted) ? lower.slice(0, -wanted.length) : null;
  return !!rest && (rest.endsWith(':') || rest.endsWith('.'));
}

/** Lignes JSON (format compact de Serilog) : version simplifiée du décodeur du moteur. */
function parseJson(source: Source) {
  const columns = new Map<string, Column>(
    ['timestamp', 'level', 'logger', 'message'].map((name) => [name, { name, kind: 'pattern' }]),
  );
  source.entries = source.lines.flatMap((line, i): Entry[] => {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return [];
    }
    const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));
    const props = Object.entries(data).filter(([k]) => !k.startsWith('@'));
    const template = str(data['@mt']);
    const message =
      str(data['@m']) || template.replace(/\{(\w+)\}/g, (m, k: string) => str(data[k]) || m);
    const ts = Date.parse(str(data['@t'])) || null;
    const fields = new Map<string, string>([
      ['timestamp', ts === null ? '' : formatLocal(ts)],
      ['level', normalizeLevel(str(data['@l']) || 'Information') ?? str(data['@l'])],
      ['logger', str(data.SourceContext)],
      ['message', message],
    ]);
    // Objets imbriqués aplatis comme par le moteur : `parameters:@p0`.
    const flat = props.flatMap(([k, v]): [string, unknown][] =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.entries(v).map(([sub, x]): [string, unknown] => [`${k}:${sub}`, x])
        : [[k, v]],
    );
    for (const [k, v] of flat) {
      if (k === 'SourceContext') continue;
      fields.set(k, str(v));
      if (!columns.has(k)) columns.set(k, { name: k, kind: 'property' });
    }
    if (data['@x']) fields.set('exception', str(data['@x']));
    const raw = data['@x'] ? `${message}\n${str(data['@x'])}` : message;
    return [{ line: i + 1, lineCount: 1, raw, fields, ts }];
  });
  if (source.entries.some((e) => e.fields.has('exception'))) {
    columns.set('exception', { name: 'exception', kind: 'property' });
  }
  source.columns = [...columns.values()];
}

function compileQuery(query: Query, view: View) {
  const flags = query.caseSensitive ? 'g' : 'gi';
  const search = query.text
    ? new RegExp(query.regex ? query.text : escapeRegex(query.text), flags)
    : null;
  const searchTest = search ? new RegExp(search.source, search.flags.replace('g', '')) : null;
  const known = new Set(view.columns.map((c) => c.name));

  const tests: ((r: Ref) => boolean)[] = [];
  for (const f of query.filters.filter((x) => x.enabled)) {
    const special = [RAW_COLUMN, TEXT_COLUMN, LINE_COLUMN, TIME_COLUMN].includes(f.column);
    if (!special && !known.has(f.column)) continue;
    const get = (r: Ref) => {
      const e = view.sources[r.src].entries[r.idx];
      if (f.column === RAW_COLUMN) return e.raw;
      if (f.column === TEXT_COLUMN) return [e.raw, ...e.fields.values()].join('\n');
      if (f.column === LINE_COLUMN) return String(e.line);
      if (f.column === TIME_COLUMN) return String(entryTs(view, r) ?? '');
      return cell(view, f.column, r);
    };
    const re = (p: string) => new RegExp(p, f.caseSensitive ? '' : 'i');
    const bound =
      f.column === TIME_COLUMN ? Number(f.value) || (parseTs(f.value) ?? 0) : Number(f.value);
    const cmp = (v: string) =>
      Number.isNaN(Number(v)) || Number.isNaN(bound) ? v.localeCompare(f.value) : Number(v) - bound;
    switch (f.op) {
      case 'contains':
      case 'notContains': {
        if (!f.value) continue;
        const r = re(escapeRegex(f.value));
        tests.push((x) => r.test(get(x)) === (f.op === 'contains'));
        break;
      }
      case 'equals':
      case 'notEquals': {
        const r = re(`^${escapeRegex(f.value)}$`);
        tests.push((x) => r.test(get(x)) === (f.op === 'equals'));
        break;
      }
      case 'matches':
      case 'notMatches': {
        if (!f.value) continue;
        const r = re(f.value);
        tests.push((x) => r.test(get(x)) === (f.op === 'matches'));
        break;
      }
      case 'in':
      case 'notIn': {
        if (f.values.length === 0) continue;
        const set = new Set(f.values);
        tests.push((x) => set.has(get(x)) === (f.op === 'in'));
        break;
      }
      case 'gt':
        tests.push((x) => get(x) !== '' && cmp(get(x)) > 0);
        break;
      case 'lt':
        tests.push((x) => get(x) !== '' && cmp(get(x)) < 0);
        break;
      case 'empty':
        tests.push((x) => !get(x).trim());
        break;
      case 'notEmpty':
        tests.push((x) => !!get(x).trim());
        break;
    }
  }
  return {
    search,
    test: (r: Ref) => {
      const e = view.sources[r.src].entries[r.idx];
      return (!searchTest || searchTest.test(e.raw)) && tests.every((t) => t(r));
    },
  };
}

const entryTs = (view: View, r: Ref) => {
  const ts = view.sources[r.src].entries[r.idx].ts;
  return ts === null ? null : ts + view.sources[r.src].spec.offsetMinutes * 60_000;
};

function cell(view: View, column: string, r: Ref) {
  const source = view.sources[r.src];
  if (column === SOURCE_COLUMN) return source.name;
  if (column === PARSER_COLUMN) return source.spec.profile.name;
  if (column === CORRELATION_COLUMN) {
    const fields = source.entries[r.idx].fields;
    for (const name of view.alts[r.src] ?? []) {
      const value = fields.get(name);
      if (value) return value;
    }
    return '';
  }
  if (column === 'timestamp' && view.sources.length > 1) {
    const ts = entryTs(view, r);
    return ts === null ? '' : formatLocal(ts);
  }
  return source.entries[r.idx].fields.get(column) ?? '';
}

function rebuild(view: View) {
  // Noms uniques, comme le moteur Rust (suffixe numérique pour les homonymes).
  view.sources.forEach((s, i) => {
    const base = baseName(s.spec.path);
    const before = view.sources.slice(0, i).filter((x) => baseName(x.spec.path) === base).length;
    s.name = before > 0 ? `${base} (${before + 1})` : base;
  });
  const merged = view.sources.length > 1;
  const names = new Map<string, Column>();
  const all = view.sources.flatMap((s) => s.columns);
  for (const n of ['timestamp', 'level']) {
    const c = all.find((x) => x.name === n);
    if (c) names.set(n, c);
  }
  for (const c of all) if (c.name !== 'message' && !names.has(c.name)) names.set(c.name, c);
  const message = all.find((x) => x.name === 'message');
  if (message) names.set('message', message);
  view.alts = view.sources.map((s) => [
    ...new Set(
      correlationNames.flatMap((wanted) =>
        s.columns.filter((c) => isCorrelation(c.name, wanted)).map((c) => c.name),
      ),
    ),
  ]);
  view.columns = [
    ...(merged
      ? [
          { name: SOURCE_COLUMN, kind: 'source' as const },
          { name: PARSER_COLUMN, kind: 'source' as const },
        ]
      : []),
    ...(view.alts.some((a) => a.length > 0)
      ? [{ name: CORRELATION_COLUMN, kind: 'source' as const }]
      : []),
    ...names.values(),
  ];

  view.order = view.sources.flatMap((s, src) => s.entries.map((_, idx) => ({ src, idx })));
  if (merged) {
    view.order.sort(
      (a, b) => (entryTs(view, a) ?? 0) - (entryTs(view, b) ?? 0) || a.src - b.src || a.idx - b.idx,
    );
  }
  const { search, test } = compileQuery(view.query, view);
  view.search = search;
  view.filtered = sortPositions(
    view,
    view.order.flatMap((r, pos) => (test(r) ? [pos] : [])),
  );
}

/**
 * Ordre d'affichage (même règles que `sort.rs`) : la démonstration garde directement la vue
 * filtrée dans cet ordre. Nombres avant textes, niveaux par gravité, valeurs vides à la fin.
 */
function sortPositions(view: View, positions: number[]): number[] {
  const sort = view.query.sort;
  if (!sort) return positions;
  const natural = !sort.column || sort.column === 'timestamp';
  if (natural || !view.columns.some((c) => c.name === sort.column)) {
    return sort.descending ? positions.reverse() : positions;
  }
  const levels = sort.column === 'level';
  const key = (pos: number): number | string | null => {
    const value = cell(view, sort.column, view.order[pos]).trim();
    if (!value) return null;
    if (levels) {
      const rank = LEVEL_RANK.indexOf(normalizeLevel(value) ?? '');
      if (rank >= 0) return rank;
    }
    const n = Number(value);
    return Number.isFinite(n) ? n : value.slice(0, 200).toLowerCase();
  };
  const keyed = positions.map((pos) => ({ pos, key: key(pos) }));
  const sign = sort.descending ? -1 : 1;
  keyed.sort((a, b) => {
    if (a.key === null || b.key === null) {
      if (a.key !== b.key) return a.key === null ? 1 : -1;
      return sign * (a.pos - b.pos);
    }
    const byValue =
      typeof a.key === 'number' && typeof b.key === 'number'
        ? a.key - b.key
        : typeof a.key === 'number'
          ? -1
          : typeof b.key === 'number'
            ? 1
            : a.key < b.key
              ? -1
              : a.key > b.key
                ? 1
                : 0;
    return sign * (byValue || a.pos - b.pos);
  });
  return keyed.map((k) => k.pos);
}

const LEVEL_RANK = ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'];

const DEMO_FILES = 'loggy-demo-workspaces';
function demoFiles(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(DEMO_FILES) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

const ranges = (text: string, re: RegExp | null): Range16[] =>
  re ? [...text.matchAll(re)].filter((m) => m[0]).map((m) => [m.index, m.index + m[0].length]) : [];

// --- Génération de logs ---------------------------------------------------------

const APPS: Record<string, { loggers: string[]; messages: string[] }> = {
  application: {
    loggers: [
      'com.acme.orders.OrderService',
      'com.acme.db.ConnectionPool',
      'com.acme.auth.TokenValidator',
    ],
    messages: [
      'Order {n} created for user={u} in {ms}ms',
      'Login succeeded user={u}',
      'Token validated for user={u} ({ms}ms)',
    ],
  },
  gateway: {
    loggers: ['gateway.http.RequestLogger', 'gateway.routing.Router'],
    messages: [
      'GET /api/orders/{n} 200 in {ms}ms',
      'POST /api/payments 201 in {ms}ms',
      'Route resolved to orders-v2',
    ],
  },
};
const LEVELS = ['INFO', 'INFO', 'INFO', 'INFO', 'DEBUG', 'DEBUG', 'WARN', 'ERROR', 'TRACE'];
const INCIDENT_LEVELS = ['ERROR', 'ERROR', 'WARN', 'WARN', 'INFO'];
const USERS = ['alice', 'bob', 'chloe', 'david', 'emma'];
const pick = <T>(items: T[], seed = Math.random()) =>
  items[Math.floor(seed * items.length) % items.length];

function stamp(ms: number) {
  return formatLocal(ms);
}

function generate(kind: string, count: number, from: number) {
  if (kind === 'stream') return generateClef(count, from);
  if (kind === 'otel') return generateSpans(count, from);
  if (kind === 'cpu') return generateCpuSamples(count, from);
  if (kind === 'sql') return generateSql(count, from);
  const app = APPS[kind] ?? APPS.application;
  const lines: string[] = [];
  let time = from;
  for (let i = 0; i < count; i++) {
    // Un incident vers les deux tiers du fichier : plus d'évènements, surtout des erreurs.
    const incident = count > 100 && i > count * 0.6 && i < count * 0.68;
    time += Math.floor(Math.random() * (incident ? 250 : 900));
    const level = pick(incident ? INCIDENT_LEVELS : LEVELS);
    const ms = Math.floor(Math.random() * (level === 'WARN' ? 3000 : 120));
    let message = pick(app.messages)
      .replace('{n}', String(1000 + Math.floor(Math.random() * 9000)))
      .replace('{u}', pick(USERS))
      .replace('{ms}', String(ms));
    if (level === 'ERROR')
      message = `Failed to process order ${1000 + Math.floor(Math.random() * 9000)}`;
    if (level === 'WARN') message = `Slow request GET /api/orders user=${pick(USERS)} in ${ms}ms`;
    // Deux formats différents, pour illustrer la fusion et le filtre par format.
    lines.push(
      kind === 'gateway'
        ? `${stamp(time)}|${level}|${pick(app.loggers)}|${message}`
        : `${stamp(time)} ${level.padEnd(5)} [worker-${1 + Math.floor(Math.random() * 8)}] ${pick(app.loggers)} - ${message}`,
    );
    if (level === 'ERROR' && Math.random() < 0.6) {
      lines.push(
        'System.InvalidOperationException: Order could not be processed',
        ' ---> System.NullReferenceException: Object reference not set to an instance of an object.',
        '   at Acme.Orders.PricingService.Compute(Order order) in C:\\src\\Acme.Orders\\PricingService.cs:line 42',
        '   at Acme.Orders.OrderService.Process(Int32 id) in C:\\src\\Acme.Orders\\OrderService.cs:line 88',
        '   --- End of inner exception stack trace ---',
        '   at Acme.Orders.OrderService.Process(Int32 id) in C:\\src\\Acme.Orders\\OrderService.cs:line 95',
        '   at Microsoft.AspNetCore.Mvc.Infrastructure.ActionMethodExecutor.Execute(ActionContext context)',
        '   at System.Threading.Tasks.Task.ExecuteWithThreadLocal(Task& currentTask)',
      );
    }
  }
  return { lines, time };
}

/** Évènements Serilog (CLEF) d'une API, comme reçus par `POST /api/events/raw`. */
function generateClef(count: number, from: number) {
  const lines: string[] = [];
  let time = from;
  const levels = ['Information', 'Information', 'Information', 'Debug', 'Warning', 'Error'];
  for (let i = 0; i < count; i++) {
    time += Math.floor(Math.random() * 900);
    const level = pick(levels);
    const event: Record<string, unknown> = {
      '@t': new Date(time).toISOString(),
      '@mt':
        level === 'Error'
          ? 'Paiement {PaymentId} refusé pour {User}'
          : 'HTTP {Method} {Path} répondu {StatusCode} en {Elapsed} ms',
      ...(level === 'Information' ? {} : { '@l': level }),
      Method: pick(['GET', 'POST']),
      Path: pick(['/api/orders', '/api/payments', '/api/cart']),
      StatusCode: level === 'Error' ? 500 : 200,
      Elapsed: Math.floor(Math.random() * (level === 'Warning' ? 3000 : 150)),
      PaymentId: 1000 + Math.floor(Math.random() * 9000),
      User: pick(USERS),
      SourceContext: 'Shop.Api.RequestLogging',
      RequestId: `req-${(Math.floor(time / 4000) % 0xffff).toString(16).padStart(4, '0')}a`,
    };
    if (level === 'Error')
      event['@x'] = 'System.TimeoutException: délai dépassé\n   at Shop.Payments.Gateway.Charge()';
    lines.push(JSON.stringify(event));
  }
  return { lines, time };
}

const hexId = (bytes: number) =>
  Array.from({ length: bytes }, () =>
    Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, '0'),
  ).join('');

/**
 * Spans OpenTelemetry fictifs, comme les écrit la réception OTLP du moteur (`otlp.rs`) : une
 * requête ASP.NET Core, puis ses requêtes SQL et appels HTTP, rangés par début.
 */
/**
 * Profil CPU simulé (compagnon .NET ou fichier speedscope converti) : une ligne par pile et
 * fenêtre de 100 ms, avec son nombre d'échantillons (1 ms chacun).
 */
function generateCpuSamples(count: number, from: number) {
  const request = 'Program.Main;Host.Run;Kestrel.ProcessRequest';
  const stacks: [string, number][] = [
    [`${request};OrdersController.Get;OrderService.Load;SqlCommand.ExecuteReader`, 30],
    [`${request};OrdersController.Get;OrderService.Load;OrderMapper.Map`, 8],
    [`${request};OrdersController.Get;JsonSerializer.Serialize`, 10],
    [`${request};CartController.Post;PricingService.Compute;TaxCalculator.Apply`, 14],
    [`${request};CartController.Post;PricingService.Compute`, 6],
    [`${request};PaymentsController.Post;HttpClient.SendAsync`, 9],
    ['Program.Main;ThreadPool.Worker;GC.Collect', 5],
    ['Program.Main;ThreadPool.Worker;Timer.Fire;CacheRefresher.Refresh', 4],
  ];
  const lines: string[] = [];
  let time = from;
  while (lines.length < count) {
    time += 100;
    for (const [stack, weight] of stacks) {
      if (Math.random() > 0.55) continue;
      const samples = Math.max(1, Math.round(weight * (0.4 + Math.random())));
      const frames = stack.split(';');
      lines.push(
        JSON.stringify({
          timestamp: new Date(time).toISOString(),
          message: frames[frames.length - 1],
          thread: String(1 + Math.floor(Math.random() * 6)),
          frames: stack,
          samples,
          weight: samples,
        }),
      );
    }
  }
  return { lines: lines.slice(0, count), time };
}

/** Requêtes SQL d'EF Core, comme les envoie le startup hook de `loginu-dotnet run`. */
function generateSql(count: number, from: number) {
  const lines: string[] = [];
  let time = from;
  const queries: [string, string, Record<string, string>][] = [
    [
      'SELECT "o"."Id", "o"."Customer", "o"."Total" FROM "Orders" AS "o" WHERE "o"."Customer" = @__name_0 ORDER BY "o"."Id"',
      'LinqQuery',
      { '@__name_0': 'alice' },
    ],
    [
      'SELECT COUNT(*) FROM "Orders" AS "o" WHERE "o"."Status" = @__status_0',
      'LinqQuery',
      { '@__status_0': 'Pending' },
    ],
    [
      'INSERT INTO "Orders" ("Customer", "Total") VALUES (@p0, @p1) RETURNING "Id";',
      'SaveChanges',
      { '@p0': 'bob', '@p1': '40.0' },
    ],
    [
      'UPDATE "Users" SET "PasswordHash" = @p0 WHERE "Id" = @p1;',
      'SaveChanges',
      { '@p0': '***', '@p1': '12' },
    ],
  ];
  for (let i = 0; i < count; i++) {
    time += Math.floor(Math.random() * 1200);
    const [sql, commandSource, parameters] = pick(queries);
    const slow = Math.random() < 0.08;
    const duration = slow ? 500 + Math.random() * 900 : 0.4 + Math.random() * 25;
    lines.push(
      JSON.stringify({
        timestamp: new Date(time).toISOString(),
        level: slow ? 'WARN' : 'INFO',
        logger: 'ShopContext',
        message: sql,
        type: 'sql',
        operation: 'db',
        duration: Number(duration.toFixed(3)),
        rows: sql.startsWith('SELECT COUNT') ? 0 : 1 + Math.floor(Math.random() * 20),
        kind: 'Reader',
        context: 'ShopContext',
        database: 'shop',
        commandSource,
        parameters,
      }),
    );
  }
  return { lines, time };
}

function generateSpans(count: number, from: number) {
  const lines: string[] = [];
  let time = from;
  const routes = ['api/orders/{id}', 'api/orders', 'api/cart', 'api/payments'];
  while (lines.length < count) {
    time += Math.floor(Math.random() * 1500);
    const traceId = hexId(16);
    const server = hexId(8);
    const slow = Math.random() < 0.12;
    const failed = Math.random() < 0.06;
    const status = failed ? 500 : Math.random() < 0.08 ? 404 : 200;
    const route = pick(routes);
    const method = route === 'api/payments' ? 'POST' : 'GET';
    const children: Record<string, unknown>[] = [];
    let offset = 2 + Math.random() * 5;
    for (let i = 0; i < 1 + Math.floor(Math.random() * 3); i++) {
      const sql = i === 0 || Math.random() < 0.6;
      const duration = (slow && i === 0 ? 400 : 2) + Math.random() * (sql ? 40 : 120);
      children.push({
        '@t': new Date(time + offset).toISOString(),
        '@m': sql
          ? pick([
              'SELECT Id, Total, Status FROM Orders WHERE Id = @id',
              'SELECT * FROM CartItems WHERE CartId = @cart',
              'UPDATE Stock SET Quantity = Quantity - @qty WHERE ProductId = @product',
            ])
          : 'GET https://stock.acme.local/api/items',
        SourceContext: sql ? 'OpenTelemetry.Instrumentation.SqlClient' : 'System.Net.Http',
        type: 'span',
        service: 'api-commandes',
        name: sql ? 'commandes' : 'GET',
        kind: 'client',
        operation: sql ? 'db' : 'http',
        duration: Number(duration.toFixed(3)),
        traceId,
        spanId: hexId(8),
        parentSpanId: server,
      });
      offset += duration + Math.random() * 4;
    }
    // Requête en échec : la dernière requête SQL échoue, et l'application le journalise.
    if (failed) {
      const last = children[children.length - 1];
      Object.assign(last, { '@l': 'Error', status: 'error' });
      last['@x'] = 'Microsoft.Data.SqlClient.SqlException: Timeout expired';
    }
    const logs = [
      {
        '@t': new Date(time + offset * 0.6).toISOString(),
        ...(failed ? { '@l': 'Error' } : slow ? { '@l': 'Warning' } : {}),
        '@m': failed
          ? 'Échec du traitement de la requête'
          : slow
            ? 'Requête lente : stock indisponible en cache'
            : 'Commande chargée',
        SourceContext: 'Acme.Orders.OrderService',
        type: 'log',
        service: 'api-commandes',
        traceId,
        spanId: server,
      },
    ];
    const total = offset + Math.random() * 6;
    lines.push(
      JSON.stringify({
        '@t': new Date(time).toISOString(),
        ...(status >= 500 ? { '@l': 'Error' } : status >= 400 ? { '@l': 'Warning' } : {}),
        '@m': `${method} ${route}`,
        SourceContext: 'Microsoft.AspNetCore',
        type: 'span',
        service: 'api-commandes',
        name: `${method} ${route}`,
        kind: 'server',
        operation: 'http',
        duration: Number(total.toFixed(3)),
        status: failed ? 'error' : '',
        traceId,
        spanId: server,
        'http.route': route,
        'http.request.method': method,
        'http.response.status_code': status,
      }),
      ...[...children, ...logs]
        .sort((a, b) => String(a['@t']).localeCompare(String(b['@t'])))
        .map((c) => JSON.stringify(c)),
    );
    time += Math.ceil(total);
  }
  return { lines, time };
}

// Mêmes intervalles « ronds » que le moteur Rust (crates/loginu-core/src/stats.rs).
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const STEPS = [
  1_000,
  2_000,
  5_000,
  10_000,
  15_000,
  30_000,
  60_000,
  120_000,
  300_000,
  600_000,
  900_000,
  1_800_000,
  HOUR,
  2 * HOUR,
  3 * HOUR,
  6 * HOUR,
  12 * HOUR,
  DAY,
  2 * DAY,
  7 * DAY,
  14 * DAY,
  30 * DAY,
];

function niceStep(span: number, buckets: number) {
  const wanted = Math.max(1, Math.ceil(span / Math.max(1, buckets)));
  return STEPS.find((s) => s >= wanted) ?? Math.ceil(wanted / (30 * DAY)) * 30 * DAY;
}

/** Aligne sur un multiple de `step` en heure locale. */
function align(ts: number, step: number) {
  const offset = -new Date(ts).getTimezoneOffset() * 60_000;
  return Math.floor((ts + offset) / step) * step - offset;
}

/** Rangs affichés des erreurs de la vue filtrée (`filtered` est déjà dans l'ordre affiché). */
const errorRanks = (view: View) =>
  view.filtered.flatMap((pos, rank) =>
    levelTone(cell(view, 'level', view.order[pos])) === 'error' ? [rank] : [],
  );

function toRow(view: View, pos: number): LogRow {
  const r = view.order[pos];
  const e = view.sources[r.src].entries[r.idx];
  const cells = view.columns.map((c) => cell(view, c.name, r));
  const highlights = cells.map((c) => ranges(c, view.search));
  return {
    source: r.src,
    index: r.idx,
    line: e.line,
    lineCount: e.lineCount,
    ts: entryTs(view, r),
    cells,
    highlights: highlights.some((h) => h.length) ? highlights : undefined,
  };
}

/** Évènements désignés par des plages de lignes affichées (toute la vue si `null`). */
function spanRefs(view: View, spans: Span[] | null): Ref[] {
  if (!spans) return view.filtered.map((pos) => view.order[pos]);
  const groups = spans.some((s) => s.group !== undefined) ? computeGroups(view).members : [];
  return spans.flatMap((s) => {
    const indices =
      s.group === undefined
        ? view.filtered.slice(s.start, s.end)
        : (groups[s.group] ?? []).slice(s.start, s.end).map((i) => view.filtered[i]);
    return indices.map((pos) => view.order[pos]);
  });
}

/** Groupes de la vue filtrée (même ordre que le moteur Rust, sans limite de nombre). */
function computeGroups(view: View): { infos: GroupInfo[]; members: number[][] } {
  if (!view.grouping || !view.columns.some((c) => c.name === view.grouping!.column)) {
    return { infos: [], members: [] };
  }
  const { column, order } = view.grouping;
  const byValue = new Map<string, number[]>();
  view.filtered.forEach((pos, i) => {
    const value = cell(view, column, view.order[pos]);
    const list = byValue.get(value);
    if (list) list.push(i);
    else byValue.set(value, [i]);
  });
  const groups = [...byValue];
  const numeric = (v: string) => (v.trim() === '' ? NaN : Number(v));
  groups.sort(([a, x], [b, y]) => {
    if (order === 'first') return x[0] - y[0];
    if (order === 'value') {
      const [na, nb] = [numeric(a), numeric(b)];
      if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
      return a.toLowerCase().localeCompare(b.toLowerCase());
    }
    return y.length - x.length || (a < b ? -1 : a > b ? 1 : 0);
  });
  return {
    infos: groups.map(([value, list]) => ({
      value,
      count: list.length,
      values: 1,
      first: list[0],
    })),
    members: groups.map(([, list]) => list),
  };
}

// --- Implémentation ---------------------------------------------------------------

const views = new Map<number, View>();
const handlers = new Set<(e: UpdateEvent) => void>();
const clocks = new Map<Source, number>();
let nextId = 0;
let pollMs = 1000;
let timer: ReturnType<typeof setInterval> | undefined;

const kindOf = (path: string) =>
  isStreamPath(path)
    ? path.includes('otel-')
      ? 'otel'
      : path.includes('profile-')
        ? 'cpu'
        : path.includes('sql-')
          ? 'sql'
          : 'stream'
    : /\.cpuprofile$|speedscope|\.trace\.json$/.test(path)
      ? 'cpu'
      : path.includes('gateway')
        ? 'gateway'
        : 'application';

/** Réception simulée : deux flux apparaissent quand l'écoute démarre. */
let ingest: IngestStatus | null = null;
const demoStreams = new Map<string, StreamInfo>();
const demoUrlAuth = new Map<string, UrlAuthKind>();
const demoProfilers = new Map<number, ProfilerSession>();
const demoLaunches = new Map<number, LaunchSession>();

const demoStream = (
  name: string,
  protocol: StreamInfo['protocol'],
  remote: string,
): StreamInfo => ({
  name,
  path: `stream://${name}`,
  format: 'json',
  protocol,
  remote,
  events: 0,
  bytes: 0,
  firstSeen: Date.now(),
  lastSeen: Date.now(),
});

function makeSource(spec: SourceSpec, folder: number | null = null, count = 2500): Source {
  const name = isUrlPath(spec.path) ? urlName(spec.path) : baseName(spec.path);
  const kind = kindOf(spec.path);
  const { lines, time } = generate(kind, count, Date.now() - (count > 100 ? count * 420 : 60_000));
  const source: Source = {
    spec,
    folder,
    name,
    lines,
    columns: [],
    entries: [],
    seed: Math.random(),
  };
  clocks.set(source, time);
  parse(source);
  return source;
}

const sourceInfo = (s: Source): SourceInfo => ({
  path: s.spec.path,
  name: s.name,
  profileId: s.spec.profile.id,
  parserName: s.spec.profile.name,
  folder: s.folder,
  format: s.spec.profile.parser.format,
  size: s.lines.reduce((n, l) => n + l.length + 1, 0),
  lines: s.lines.length,
  total: s.entries.length,
  offsetMinutes: s.spec.offsetMinutes,
  firstTs: s.entries[0]?.ts ?? null,
  lastTs: s.entries[s.entries.length - 1]?.ts ?? null,
});

const info = (v: View): ViewInfo => {
  const sources = v.sources.map(sourceInfo);
  return {
    id: v.id,
    columns: v.columns,
    sources,
    folders: v.folders.map((f, index) => ({
      path: f.spec.path,
      pattern: f.spec.pattern,
      recursive: f.spec.recursive,
      offsetMinutes: f.spec.offsetMinutes,
      profileId: f.spec.profile?.id ?? null,
      files: v.sources.filter((s) => s.folder === index).length,
    })),
    total: v.order.length,
    matched: v.filtered.length,
    lines: sources.reduce((n, s) => n + s.lines, 0),
    size: sources.reduce((n, s) => n + s.size, 0),
  };
};

function tick() {
  for (const view of views.values()) {
    if (!view.live) continue;
    let changed = false;
    for (const source of view.sources) {
      if (Math.random() < 0.4) continue;
      const { lines, time } = generate(
        kindOf(source.spec.path),
        1 + Math.floor(Math.random() * 2),
        Math.max(clocks.get(source) ?? 0, Date.now() - 500),
      );
      clocks.set(source, time);
      source.lines.push(...lines);
      parse(source);
      changed = true;
    }
    // Dossiers suivis : de temps en temps, un nouveau fichier « tourné » apparaît.
    let discovered = false;
    view.folders.forEach((folder, index) => {
      if (Math.random() > 0.03 || folder.next > 6) return;
      addFolderFile(view, index, folder.next++, 30);
      discovered = true;
    });
    if (!changed && !discovered) continue;
    const before = view.filtered.length;
    rebuild(view);
    const event: UpdateEvent = {
      ...info(view),
      reset: discovered,
      // Trié (plus récents en haut, colonne) : les lignes ajoutées décalent les autres.
      firstChanged: view.query.sort ? 0 : Math.max(0, before - 1),
    };
    handlers.forEach((h) => h(event));
  }
}

/** Profil d'un fichier de démonstration : celui du dossier, ou détecté parmi les candidats. */
function detectProfile(path: string, candidates: Profile[]): Profile {
  const sample = generate(kindOf(path), 20, Date.now()).lines;
  let best: { profile: Profile; score: number } | null = null;
  for (const profile of candidates) {
    const { format, pattern } = profile.parser;
    if (format !== 'regex' || !pattern.trim()) continue;
    const re = jsRegex(pattern);
    const score = sample.filter((l) => re.test(l)).length / sample.length;
    if (score > 0.3 && (!best || score > best.score)) best = { profile, score };
  }
  return (
    (best as { profile: Profile } | null)?.profile ??
    candidates.find((c) => c.parser.format === 'regex' && !c.parser.pattern.trim()) ??
    candidates[0]
  );
}

/** Ajoute un fichier simulé au dossier suivi `index` (alternance application / passerelle). */
function addFolderFile(view: View, index: number, number: number, count = 2500) {
  const folder = view.folders[index].spec;
  const kind = number % 2 === 0 ? 'gateway' : 'application';
  const path = `${folder.path}/${kind}-${number}.log`;
  const profile = folder.profile ?? detectProfile(path, folder.candidates);
  view.sources.push(
    makeSource({ path, profile, offsetMinutes: folder.offsetMinutes }, index, count),
  );
}

const get = (id: number) => {
  const v = views.get(id);
  if (!v) throw { code: 'viewNotFound', subject: String(id) };
  return v;
};

/** Lecture simulée, pour voir la barre de progression : quelques étapes par fichier. */
const idleProgress: Progress = { active: false, done: 0, total: 0, current: '', cancelled: false };
let demoProgress = { ...idleProgress };
async function simulateRead(paths: string[]) {
  const size = 2_400_000;
  demoProgress = { ...idleProgress, active: true, total: size * paths.length };
  try {
    for (const path of paths) {
      demoProgress.current = baseName(path);
      for (let step = 0; step < 4; step++) {
        await new Promise((r) => setTimeout(r, 60));
        if (demoProgress.cancelled) throw { code: 'cancelled' };
        demoProgress.done += size / 4;
      }
    }
  } finally {
    demoProgress = { ...idleProgress };
  }
}

const later = <T>(value: T) => new Promise<T>((r) => setTimeout(() => r(value), 15));

export const demoBackend: Backend = {
  kind: 'demo',

  pickFiles: async () => [
    `demo://application-${nextId + 1}.log`,
    `demo://gateway-${nextId + 1}.log`,
  ],

  pickFolder: async () => `demo://logs-${nextId + 1}`,

  // Dans le navigateur, l'export est un téléchargement : le nom suffit.
  pickSavePath: async (defaultName, kind) =>
    kind === 'workspace' ? `demo://${defaultName}` : defaultName,

  // Espaces de travail de démonstration : gardés dans le stockage du navigateur.
  pickWorkspace: async () => Object.keys(demoFiles()).pop() ?? null,

  async readWorkspace(path) {
    const content = demoFiles()[path];
    if (content === undefined) throw { code: 'fileNotFound', subject: path };
    return content;
  },

  async writeWorkspace(path, content) {
    localStorage.setItem(DEMO_FILES, JSON.stringify({ ...demoFiles(), [path]: content }));
  },

  async exportView(id, path, format, columns, headers, spans) {
    const view = get(id);
    const refs = spanRefs(view, spans);
    const csv = (v: string) => (/[,";\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const text =
      format === 'text'
        ? refs.map((r) => view.sources[r.src].entries[r.idx].raw + '\n').join('')
        : '\ufeff' +
          [
            headers.map(csv).join(','),
            ...refs.map((r) => columns.map((c) => csv(cell(view, c, r))).join(',')),
          ]
            .map((line) => line + '\r\n')
            .join('');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob([text], { type: format === 'csv' ? 'text/csv' : 'text/plain' }),
    );
    link.download = path;
    link.click();
    URL.revokeObjectURL(link.href);
    return refs.length;
  },

  async selectionText(id, spans) {
    const view = get(id);
    return spanRefs(view, spans)
      .map((r) => view.sources[r.src].entries[r.idx].raw)
      .join('\n');
  },

  async setCorrelation(names) {
    correlationNames = names.map((n) => n.trim().toLowerCase()).filter(Boolean);
    return [...views.values()].map((view) => {
      rebuild(view);
      return info(view);
    });
  },

  async related(id, source, index, limit): Promise<Related | null> {
    const view = get(id);
    if (!view.columns.some((c) => c.name === CORRELATION_COLUMN)) return null;
    const position = view.sources[source]?.entries[index] ? { src: source, idx: index } : null;
    const value = position ? cell(view, CORRELATION_COLUMN, position) : '';
    if (!value) return null;
    const filtered = new Map(view.filtered.map((pos, i) => [pos, i]));
    const matching = view.order.flatMap((r, pos) =>
      cell(view, CORRELATION_COLUMN, r) === value ? [pos] : [],
    );
    return {
      value,
      total: matching.length,
      events: matching.slice(0, limit).map((pos) => {
        const r = view.order[pos];
        const e = view.sources[r.src].entries[r.idx];
        return {
          source: r.src,
          index: r.idx,
          ts: entryTs(view, r),
          level: cell(view, 'level', r),
          message: (cell(view, 'message', r) || e.raw.split('\n')[0]).slice(0, 300),
          position: filtered.get(pos) ?? null,
        };
      }),
    };
  },

  async flame(id, mode): Promise<FlameProfile> {
    const view = get(id);
    const names = new Set(view.columns.map((c) => c.name));
    const idColumns = view.columns
      .map((c) => c.name)
      .filter((name) => name === CORRELATION_COLUMN || name.toLowerCase() === 'traceid');
    const hasSpans = names.has('spanId') && names.has('duration') && idColumns.length > 0;
    const hasSamples = names.has('frames');
    const chosen = mode ?? (!hasSpans && hasSamples ? 'samples' : 'spans');
    const profile: FlameProfile = {
      mode: chosen,
      unit: 'ms',
      root: flameFromSamples([]),
      endpoints: [],
      endpointCount: 0,
      items: 0,
      traces: 0,
      hasSpans,
      hasSamples,
    };
    const rows = view.filtered.map((pos, position) => ({ r: view.order[pos], position }));
    if (chosen === 'spans' && hasSpans) {
      const spans = rows.flatMap(({ r, position }): SpanInput[] => {
        const text = (name: string) => cell(view, name, r);
        const traceId = idColumns.map((c) => text(c)).find(Boolean);
        const duration = Number(text('duration'));
        if (!traceId || !text('spanId') || !text('duration') || !Number.isFinite(duration))
          return [];
        const level = text('level');
        return [
          {
            traceId,
            spanId: text('spanId'),
            parentSpanId: text('parentSpanId'),
            name: (text('message') || view.sources[r.src].entries[r.idx].raw.split('\n')[0]).slice(
              0,
              300,
            ),
            service: text('service'),
            operation: text('operation'),
            error: text('status') === 'error' || level === 'ERROR' || level === 'FATAL',
            start: entryTs(view, r) ?? 0,
            duration,
            source: r.src,
            index: r.idx,
            position,
          },
        ];
      });
      const built = flameFromSpans(spans);
      Object.assign(profile, built, { items: spans.length });
    } else if (chosen === 'samples' && hasSamples) {
      const samples = rows.flatMap(({ r }) => {
        const frames = splitStack(cell(view, 'frames', r));
        const count = Number(cell(view, 'samples', r) || 1) || 1;
        const weight = Number(cell(view, 'weight', r) || count) || count;
        return frames.length ? [{ frames, weight, count }] : [];
      });
      profile.unit = names.has('weight') ? 'ms' : 'samples';
      profile.items = samples.length;
      profile.root = flameFromSamples(samples);
    }
    return later(profile);
  },

  async trace(id, source, index, limit): Promise<Trace | null> {
    const view = get(id);
    // Colonnes d'identifiant de trace : `traceId` (sans casse) ou la corrélation.
    const idColumns = view.columns
      .map((c) => c.name)
      .filter((name) => name === CORRELATION_COLUMN || name.toLowerCase() === 'traceid');
    const idOf = (r: Ref) => idColumns.map((c) => cell(view, c, r)).find(Boolean) ?? '';
    if (!view.sources[source]?.entries[index]) return null;
    const traceId = idOf({ src: source, idx: index });
    if (!traceId) return null;
    const filtered = new Map(view.filtered.map((pos, i) => [pos, i]));
    const matching = view.order.flatMap((r, pos) => (idOf(r) === traceId ? [pos] : []));
    const known = new Set([
      'timestamp',
      'level',
      'message',
      'type',
      'service',
      'name',
      'kind',
      'operation',
      'duration',
      'status',
      'traceId',
      'spanId',
      'parentSpanId',
      CORRELATION_COLUMN,
      SOURCE_COLUMN,
      PARSER_COLUMN,
    ]);
    const trace: Trace = { traceId, spans: [], logs: [], truncated: matching.length > limit };
    for (const pos of matching.slice(0, limit)) {
      const r = view.order[pos];
      const text = (name: string) => cell(view, name, r);
      const ts = entryTs(view, r);
      const spanId = text('spanId');
      const duration = Number(text('duration'));
      const base = { source: r.src, index: r.idx, position: filtered.get(pos) ?? null };
      if (spanId && text('duration') && Number.isFinite(duration) && ts !== null) {
        trace.spans.push({
          ...base,
          spanId,
          parentSpanId: text('parentSpanId'),
          name: text('message'),
          service: text('service'),
          kind: text('kind'),
          operation: text('operation'),
          status: text('status'),
          level: text('level'),
          start: ts,
          duration,
          attributes: view.columns
            .filter((c) => !known.has(c.name) && text(c.name))
            .map((c): [string, string] => [c.name, text(c.name)]),
        });
      } else {
        trace.logs.push({
          ...base,
          spanId,
          ts,
          level: text('level'),
          message: text('message') || view.sources[r.src].entries[r.idx].raw.split('\n')[0],
        });
      }
    }
    return trace;
  },

  async startIngest(config) {
    ingest = {
      http: config.http,
      udp: config.udp,
      syslog: config.syslog,
      syslogTcp: config.syslog,
      otlp: config.otlp,
      error: null,
    };
    const stream = demoStream;
    if (config.http) demoStreams.set('shop-api', stream('shop-api', 'http', '10.0.4.21:51234'));
    if (config.udp)
      demoStreams.set('Billing.Worker', stream('Billing.Worker', 'udp', '10.0.4.35:61000'));
    if (config.otlp)
      demoStreams.set(
        'otel-api-commandes',
        stream('otel-api-commandes', 'otlp', '10.0.4.21:53110'),
      );
    return ingest;
  },

  async stopIngest() {
    ingest = null;
  },

  // Profileur .NET simulé : deux processus fictifs ; une session ajoute un flux de piles.
  profilerProcesses: async () =>
    later([
      { pid: 4242, name: 'Acme.Orders.Api', commandLine: 'dotnet Acme.Orders.Api.dll' },
      { pid: 5150, name: 'Billing.Worker', commandLine: '/opt/billing/Billing.Worker' },
    ]),

  async profilerStart(_path, pid, name) {
    if (!ingest?.http) throw { code: 'ingestDisabled' };
    const source = `profile-${name}-${pid}`;
    const session: ProfilerSession = { pid, name, source, running: true, message: '' };
    demoProfilers.set(pid, session);
    demoStreams.set(source, demoStream(source, 'http', '127.0.0.1:53220'));
    return later(session);
  },

  async profilerStop(pid) {
    demoProfilers.delete(pid);
  },

  profilerSessions: async () => later([...demoProfilers.values()]),

  // Applications .NET lancées (simulées) : un flux SQL, et la console si demandée.
  async dotnetLaunch(_path, request) {
    if (!ingest?.http) throw { code: 'ingestDisabled' };
    const name = baseName(request.target).replace(/\.(csproj|dll|exe)$/i, '');
    const session: LaunchSession = {
      id: demoLaunches.size + 1,
      name,
      target: request.target,
      source: `sql-${name}`,
      console: request.console ? `console-${name}` : null,
      running: true,
      message: `[loginu] dotnet run --project ${request.target} : requêtes SQL → sql-${name}`,
    };
    demoLaunches.set(session.id, session);
    demoStreams.set(session.source, demoStream(session.source, 'http', '127.0.0.1:53300'));
    if (session.console)
      demoStreams.set(session.console, demoStream(session.console, 'http', '127.0.0.1:53301'));
    return later(session);
  },

  async dotnetLaunchStop(id) {
    demoLaunches.delete(id);
  },

  dotnetLaunches: async () => later([...demoLaunches.values()]),

  async dotnetEnv(_path, shell) {
    if (!ingest?.http) throw { code: 'ingestDisabled' };
    const hook = 'C:\\Program Files\\Loginu\\dotnet\\hook\\Loginu.StartupHook.dll';
    const vars: [string, string][] = [
      ['DOTNET_STARTUP_HOOKS', hook],
      ['LOGINU_URL', 'http://127.0.0.1:5341/'],
    ];
    const text = {
      powershell: vars.map(([k, v]) => `$env:${k} = "${v}"`).join('\n'),
      cmd: vars.map(([k, v]) => `set ${k}=${v}`).join('\n'),
      bash: vars.map(([k, v]) => `export ${k}='${v}'`).join('\n'),
      launchSettings: `"environmentVariables": ${JSON.stringify(Object.fromEntries(vars), null, 2)}`,
    }[shell];
    return later(text);
  },

  async dotnetEf6(_path, action, target, dryRun) {
    if (!ingest?.http) throw { code: 'ingestDisabled' };
    const bin = target.endsWith('.config') ? target.replace(/[^\\/]+$/, '') : `${target}\\bin`;
    return later(
      action === 'uninstall'
        ? `Intercepteur retiré de ${target}\\web.config.\nLoginu.EntityFramework6.dll et Loginu.Sql.dll retirés de ${bin}.`
        : [
            `Intercepteur déclaré dans ${target}\\web.config → http://127.0.0.1:5341/.`,
            dryRun
              ? `Simulation : rien n'est modifié (Loginu.EntityFramework6.dll, Loginu.Sql.dll seraient copiés dans ${bin}).`
              : `Loginu.EntityFramework6.dll et Loginu.Sql.dll copiés dans ${bin}.\nSauvegarde : ${target}\\web.config.loginu.bak.\nLe site redémarre de lui-même (web.config modifié).`,
          ].join('\n'),
    );
  },

  // Requêtes SQL : une base imaginaire, pour essayer l'exécution dans le navigateur.
  async datanukiConnections() {
    // Connexions fictives, comme Datanuki les enregistrerait.
    return later({
      found: true,
      path: '~/.config/io.github.mrbiggleux.datanuki/connections.json',
      connections: [
        {
          id: 'demo-prod',
          name: 'Boutique (production)',
          kind: 'postgres',
          provider: 'postgres',
          connectionString:
            'Host=db-prod.acme.local;Port=5432;Database=shop;Username=lecture;SSL Mode=Require;Application Name=Loginu',
          color: 'red',
          folder: 'Boutique',
          hasPassword: true,
        },
        {
          id: 'demo-recette',
          name: 'Boutique (recette)',
          kind: 'postgres',
          provider: 'postgres',
          connectionString:
            'Host=db-recette.acme.local;Port=5432;Database=shop;Username=app;SSL Mode=Prefer;Application Name=Loginu',
          color: 'green',
          folder: 'Boutique',
          hasPassword: false,
        },
        {
          id: 'demo-compta',
          name: 'Comptabilité',
          kind: 'sql-server',
          provider: 'sqlserver',
          connectionString:
            'Server=srv-sql\\COMPTA;Database=compta;Integrated Security=True;Encrypt=True;TrustServerCertificate=True;Application Name=Loginu',
          color: 'blue',
          folder: null,
          hasPassword: false,
        },
        {
          id: 'demo-blog',
          name: 'Blog',
          kind: 'mysql',
          provider: null,
          connectionString: '',
          color: null,
          folder: null,
          hasPassword: true,
        },
      ],
    });
  },

  async sqlExecute(_path, request) {
    await new Promise((resolve) => setTimeout(resolve, 250 + Math.random() * 300));
    if (request.test) return { serverVersion: `${request.provider} (démo)`, database: 'shop' };
    const sql = request.sql.trim();
    if (!/^\s*\(?\s*(select|with|insert|update|delete|merge|exec)/i.test(sql)) {
      return { error: `Syntaxe incorrecte près de « ${sql.split(/\s+/)[0] ?? ''} ».` };
    }
    const duration = Number((2 + Math.random() * 40).toFixed(2));
    if (request.explain)
      return { plan: demoPlan(request.explain === 'analyze'), durationMs: duration };
    if (!/^\s*\(?\s*(select|with)/i.test(sql)) {
      return {
        results: [],
        recordsAffected: 1 + Math.floor(Math.random() * 3),
        durationMs: duration,
        rolledBack: request.rollback,
      };
    }
    // Colonnes de la liste SELECT (alias ou dernier nom), sinon des colonnes génériques.
    const list = /select\s+(?:top\s*\(?\d+\)?\s+|distinct\s+)?([\s\S]*?)\s+from\s/i.exec(sql)?.[1];
    const columns = (
      list && !list.includes('*') ? list.split(',') : ['Id', 'Name', 'Total', 'CreatedAt']
    )
      .map((c) =>
        c
          .trim()
          .split(/\s+as\s+|\s+/i)
          .pop()!
          .replace(/^.*\./, '')
          .replace(/[[\]"`]/g, ''),
      )
      .slice(0, 12);
    const count = Math.min(request.maxRows, 3 + Math.floor(Math.random() * 25));
    const value = (column: string, i: number): string | null => {
      if (/id$/i.test(column)) return String(1000 + i);
      if (/date|time|at$/i.test(column))
        return new Date(Date.now() - i * 3_600_000).toISOString().slice(0, 19).replace('T', ' ');
      if (/total|amount|price|count|c\d/i.test(column)) return (Math.random() * 500).toFixed(2);
      return i % 7 === 3 ? null : ['Ada', 'Linus', 'Grace', 'Ken', 'Barbara'][i % 5];
    };
    return {
      results: [
        {
          columns,
          rows: Array.from({ length: count }, (_, i) => columns.map((c) => value(c, i))),
          truncated: false,
        },
      ],
      recordsAffected: -1,
      durationMs: duration,
      rolledBack: request.rollback,
      messages: request.parameters.length
        ? [`${request.parameters.length} paramètre(s) lié(s).`]
        : [],
    };
  },

  pickDotnetTarget: async (kind) =>
    kind === 'app' ? 'C:\\src\\Acme.Shop\\Acme.Shop.csproj' : 'C:\\inetpub\\Acme.Legacy',

  async listStreams() {
    const now = Date.now();
    for (const s of demoStreams.values()) {
      if (ingest) {
        s.events += 1 + Math.floor(Math.random() * 6);
        s.bytes = s.events * 310;
        s.lastSeen = now;
      }
    }
    return [...demoStreams.values()];
  },

  async removeStream(name) {
    return demoStreams.delete(name);
  },

  // Démonstration : les fichiers générés existent, les espaces de travail s'ils ont été
  // enregistrés, et aucun autre chemin.
  progress: async () => ({ ...demoProgress }),

  async cancelProgress() {
    if (demoProgress.active) demoProgress.cancelled = true;
  },

  pathsExist: async (paths) =>
    paths.map((p) =>
      p.endsWith('.json') ? p in demoFiles() : p.startsWith('demo://') || isStreamPath(p),
    ),

  classifyPaths: async (paths) => paths.map((p) => !isStreamPath(p) && !/\.\w+$/.test(p)),

  async detect(path, candidates) {
    // Comme le moteur : le profil dont le motif reconnaît le plus de lignes d'exemple.
    const sample = generate(kindOf(path), 20, Date.now()).lines;
    if (kindOf(path) === 'cpu' && !isStreamPath(path)) {
      const profile = candidates.findIndex((c) => c.format === 'cpuProfile');
      return profile >= 0 ? profile : null;
    }
    if (isStreamPath(path)) {
      const json = candidates.findIndex((c) => c.format === 'json');
      return json >= 0 ? json : null;
    }
    let best: { index: number; score: number } | null = null;
    candidates.forEach((c, index) => {
      if (c.format !== 'regex' || !c.pattern.trim()) return;
      const re = jsRegex(c.pattern);
      const score = sample.filter((l) => re.test(l)).length / sample.length;
      if (score > 0.3 && (!best || score > best.score)) best = { index, score };
    });
    return (best as { index: number } | null)?.index ?? null;
  },

  async openView(specs) {
    await simulateRead(specs.map((s) => s.path));
    specs.forEach(
      ({ profile: { parser } }) =>
        parser.format === 'regex' && parser.pattern && jsRegex(parser.pattern),
    );
    const view: View = {
      id: ++nextId,
      sources: specs.map((spec) => makeSource(spec)),
      folders: [],
      columns: [],
      order: [],
      filtered: [],
      query: { text: '', regex: false, caseSensitive: false, filters: [] },
      search: null,
      live: true,
      grouping: null,
      alts: [],
    };
    rebuild(view);
    views.set(view.id, view);
    timer ??= setInterval(tick, pollMs);
    return later(info(view));
  },

  async closeView(id) {
    views.delete(id);
  },

  async reloadView(id) {
    return info(get(id));
  },

  async addSource(id, spec) {
    await simulateRead([spec.path]);
    const view = get(id);
    view.sources.push(makeSource(spec));
    rebuild(view);
    return info(view);
  },

  async removeSource(id, index) {
    const view = get(id);
    view.sources.splice(index, 1);
    rebuild(view);
    return info(view);
  },

  async setSourceParser(id, index, profile) {
    const view = get(id);
    const { parser } = profile;
    if (parser.format === 'regex' && parser.pattern) jsRegex(parser.pattern);
    view.sources[index].spec = { ...view.sources[index].spec, profile };
    parse(view.sources[index]);
    rebuild(view);
    return info(view);
  },

  async addFolder(id, spec) {
    const view = get(id);
    view.folders.push({ spec, next: 3 });
    addFolderFile(view, view.folders.length - 1, 1);
    addFolderFile(view, view.folders.length - 1, 2);
    rebuild(view);
    return info(view);
  },

  async updateFolder(id, index, spec) {
    const view = get(id);
    view.sources = view.sources.filter((s) => s.folder !== index);
    view.folders[index] = { spec, next: 3 };
    addFolderFile(view, index, 1);
    addFolderFile(view, index, 2);
    rebuild(view);
    return info(view);
  },

  async removeFolder(id, index) {
    const view = get(id);
    view.folders.splice(index, 1);
    view.sources = view.sources.filter((s) => s.folder !== index);
    for (const s of view.sources) if (s.folder !== null && s.folder > index) s.folder--;
    rebuild(view);
    return info(view);
  },

  // Fichiers fictifs : retirés de la vue, le dossier reste suivi (de nouveaux arrivent).
  async emptyFolder(id, index, dryRun) {
    const view = get(id);
    const files = view.sources.filter((s) => s.folder === index).map((s) => s.spec.path);
    if (!dryRun) {
      view.sources = view.sources.filter((s) => s.folder !== index);
      rebuild(view);
    }
    return { view: info(view), files, failed: [] };
  },

  async setSourceOffset(id, index, minutes) {
    const view = get(id);
    view.sources[index].spec = { ...view.sources[index].spec, offsetMinutes: minutes };
    rebuild(view);
    return info(view);
  },

  async setQuery(id, query) {
    const view = get(id);
    compileQuery(query, view); // Lève une erreur si une regex est invalide.
    view.query = query;
    rebuild(view);
    const { total, matched, lines, size } = info(view);
    return { total, matched, lines, size };
  },

  async getRows(id, start, count): Promise<LogRow[]> {
    const view = get(id);
    return later(view.filtered.slice(start, start + count).map((pos) => toRow(view, pos)));
  },

  async setGrouping(id, grouping) {
    const view = get(id);
    view.grouping = grouping;
    return later(computeGroups(view).infos);
  },

  async getGroups(id) {
    return later(computeGroups(get(id)).infos);
  },

  async getGroupRows(id, group, start, count) {
    const view = get(id);
    const members = computeGroups(view).members[group] ?? [];
    return later(members.slice(start, start + count).map((i) => toRow(view, view.filtered[i])));
  },

  async locate(id, position) {
    const { members } = computeGroups(get(id));
    for (const [group, list] of members.entries()) {
      const index = list.indexOf(position);
      if (index >= 0) return { group, index };
    }
    return null;
  },

  async getEntry(id, source, index): Promise<EntryDetail> {
    const view = get(id);
    const e = view.sources[source].entries[index];
    const pos = view.order.findIndex((r) => r.src === source && r.idx === index);
    const position = view.filtered.indexOf(pos);
    const r = { src: source, idx: index };
    return {
      source,
      index,
      line: e.line,
      lineCount: e.lineCount,
      ts: entryTs(view, r),
      raw: e.raw,
      fields: view.columns.map((c) => cell(view, c.name, r)),
      highlights: ranges(e.raw, view.search),
      position: position < 0 ? null : position,
    };
  },

  async distinctValues(id, column, limit, filtered = false, search) {
    const view = get(id);
    const counts = new Map<string, number>();
    const refs = filtered ? view.filtered.map((pos) => view.order[pos]) : view.order;
    const needle = search?.trim().toLowerCase();
    for (const r of refs) {
      const v = cell(view, column, r);
      if (needle && !v.toLowerCase().includes(needle)) continue;
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    return [...counts]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
      .slice(0, limit);
  },

  async histogram(id, buckets) {
    const view = get(id);
    const refs = view.filtered.map((pos) => view.order[pos]);
    const stamps = refs.map((r) => entryTs(view, r));
    const timed = stamps.filter((ts): ts is number => ts !== null);
    const empty = (): Bucket => ({ total: 0, warnings: 0, errors: 0 });
    const add = (b: Bucket, level: string) => {
      const tone = levelTone(level);
      b.total++;
      if (tone === 'error') b.errors++;
      if (tone === 'warn') b.warnings++;
    };
    const first = timed.length ? timed.reduce((a, b) => Math.min(a, b)) : null;
    const last = timed.length ? timed.reduce((a, b) => Math.max(a, b)) : null;
    const step = first !== null && last !== null ? niceStep(last - first + 1, buckets) : 0;
    const start = first !== null ? align(first, step) : 0;
    const result: Histogram = {
      start,
      step,
      buckets:
        last !== null ? Array.from({ length: Math.floor((last - start) / step) + 1 }, empty) : [],
      first,
      last,
      totals: empty(),
      untimed: stamps.length - timed.length,
    };
    refs.forEach((r, i) => {
      const level = cell(view, 'level', r);
      add(result.totals, level);
      const ts = stamps[i];
      if (ts !== null) add(result.buckets[Math.floor((ts - start) / step)], level);
    });
    return later(result);
  },

  async positionAt(id, ts) {
    const view = get(id);
    // Premier évènement (dans le temps) à partir de `ts`, quel que soit l'ordre affiché.
    let best = -1;
    view.filtered.forEach((pos, i) => {
      const t = entryTs(view, view.order[pos]) ?? 0;
      if (t >= ts && (best < 0 || pos < view.filtered[best])) best = i;
    });
    return best < 0 ? Math.max(0, view.filtered.length - 1) : best;
  },

  async errorMarks(id, limit): Promise<ErrorMarks> {
    const view = get(id);
    const ranks = errorRanks(view);
    return later({
      total: ranks.length,
      marks: ranks.slice(0, limit).map((rank) => ({
        ...toRow(view, view.filtered[rank]),
        position: rank,
      })),
    });
  },

  async nextError(id, from, forward) {
    const ranks = errorRanks(get(id));
    const found = forward
      ? ranks.find((rank) => from === null || rank > from)
      : ranks.findLast((rank) => from === null || rank < from);
    return found ?? null;
  },

  async setLive(id, live) {
    get(id).live = live;
  },

  async setPollInterval(ms) {
    pollMs = Math.max(250, ms);
    if (timer) {
      clearInterval(timer);
      timer = setInterval(tick, pollMs);
    }
  },

  async onUpdate(handler) {
    handlers.add(handler);
    return () => handlers.delete(handler);
  },

  async onFileDrop() {
    return () => {};
  },

  openUrl: async (url) => void window.open(url, '_blank', 'noopener'),
  // Authentification des URL : gardée en mémoire le temps de la session.
  async setUrlAuth(host, auth) {
    if (auth) demoUrlAuth.set(host.toLowerCase(), auth.kind);
    else demoUrlAuth.delete(host.toLowerCase());
  },
  urlAuthKinds: async (hosts) => hosts.map((h) => demoUrlAuth.get(h.toLowerCase()) ?? null),
  ...demoAi,
  ...demoUpdates,
};

/** Plan d'exécution fictif (Explain) : une jointure dont un parcours complet coûte cher. */
function demoPlan(actual: boolean): ExecutionPlan {
  const node = (
    id: number,
    parent: number | null,
    operation: string,
    object: string,
    detail: string,
    estimatedRows: number,
    cost: number,
    actualRows: number,
    actualMs: number,
  ): PlanNode => ({
    id,
    parent,
    operation,
    object,
    detail,
    estimatedRows,
    cost,
    ...(actual && { actualRows, actualMs, loops: 1 }),
    warnings: [],
    extra: actual ? { 'Shared Hit Blocks': String(id * 37 + 12) } : {},
  });
  const nodes = [
    node(0, null, 'Sort', '', 'Sort Key: (count(*)) DESC', 52, 1477.4, 51, 86.8),
    node(1, 0, 'HashAggregate', '', 'Group Key: o.customer', 52, 1475.8, 51, 86.1),
    node(2, 1, 'Hash Join', '', 'Hash Cond: (o.customer_id = c.id)', 120, 1420.3, 9477, 79.5),
    node(3, 2, 'Seq Scan', 'public.orders AS o', 'Filter: (total > 50)', 9476, 1280.9, 9477, 71.2),
    node(4, 2, 'Hash', '', '', 50, 12.5, 50, 0.4),
    node(
      5,
      4,
      'Index Scan',
      'public.customers (customers_pkey) AS c',
      "Index Cond: (country = 'FR')",
      50,
      12.1,
      50,
      0.3,
    ),
  ];
  return {
    nodes,
    ...(actual && { planningMs: 0.45, executionMs: 87.1 }),
    raw: JSON.stringify([{ Plan: { 'Node Type': 'Sort' } }]),
    rawFormat: 'json',
    warnings: [],
  };
}
