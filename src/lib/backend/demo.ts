// Moteur de démonstration en TypeScript : permet de développer l'interface avec
// `npm run dev` dans un navigateur, sans Tauri. Il imite crates/loggy-core sur des
// logs générés (format texte uniquement), avec ajout de lignes en continu.
// Le vrai moteur, utilisé par l'application, est en Rust.

import type { Backend } from './index';
import type {
  Bucket,
  Column,
  FolderSpec,
  GroupInfo,
  GroupSpec,
  Histogram,
  Profile,
  EntryDetail,
  LogRow,
  ParserConfig,
  Query,
  Range16,
  SourceInfo,
  SourceSpec,
  UpdateEvent,
  ViewInfo,
} from '../types';
import { LINE_COLUMN, PARSER_COLUMN, RAW_COLUMN, SOURCE_COLUMN, TIME_COLUMN } from '../types';
import { levelTone } from '../rules';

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
  const usable = config.format === 'regex' && config.pattern.trim();
  const names = usable ? groupNames(config.pattern) : ['message'];
  const main = usable ? jsRegex(config.pattern) : null;
  const columns: Column[] = names.map((name) => ({ name, kind: 'pattern' }));
  if (config.defaultLevel && !names.includes('level'))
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

  let previous: number | null = null;
  for (const e of entries) {
    for (const c of custom) {
      const text = c.source === RAW_COLUMN ? e.raw : (e.fields.get(c.source) ?? '');
      const m = c.regex.exec(text);
      e.fields.set(c.name, m ? (m.groups?.value ?? m[1] ?? m[0]) : '');
    }
    if (config.defaultLevel && !e.fields.get('level')) e.fields.set('level', config.defaultLevel);
    e.ts = parseTs(e.fields.get('timestamp')) ?? previous;
    previous = e.ts;
  }
  source.columns = columns;
  source.entries = entries;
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
    const special = [RAW_COLUMN, LINE_COLUMN, TIME_COLUMN].includes(f.column);
    if (!special && !known.has(f.column)) continue;
    const get = (r: Ref) => {
      const e = view.sources[r.src].entries[r.idx];
      if (f.column === RAW_COLUMN) return e.raw;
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
  view.columns = [
    ...(merged
      ? [
          { name: SOURCE_COLUMN, kind: 'source' as const },
          { name: PARSER_COLUMN, kind: 'source' as const },
        ]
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
  view.filtered = view.order.flatMap((r, pos) => (test(r) ? [pos] : []));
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
        'System.NullReferenceException: Object reference not set to an instance of an object.',
        '   at Acme.Orders.OrderService.Process(Int32 id) in OrderService.cs:line 88',
      );
    }
  }
  return { lines, time };
}

// Mêmes intervalles « ronds » que le moteur Rust (crates/loggy-core/src/stats.rs).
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

const kindOf = (path: string) => (path.includes('gateway') ? 'gateway' : 'application');

function makeSource(spec: SourceSpec, folder: number | null = null, count = 2500): Source {
  const name = baseName(spec.path);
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
      firstChanged: Math.max(0, before - 1),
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

const later = <T>(value: T) => new Promise<T>((r) => setTimeout(() => r(value), 15));

export const demoBackend: Backend = {
  kind: 'demo',

  pickFiles: async () => [
    `demo://application-${nextId + 1}.log`,
    `demo://gateway-${nextId + 1}.log`,
  ],

  pickFolder: async () => `demo://logs-${nextId + 1}`,

  classifyPaths: async (paths) => paths.map((p) => !/\.\w+$/.test(p)),

  async detect(path, candidates) {
    // Comme le moteur : le profil dont le motif reconnaît le plus de lignes d'exemple.
    const sample = generate(kindOf(path), 20, Date.now()).lines;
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

  async distinctValues(id, column, limit, filtered = false) {
    const view = get(id);
    const counts = new Map<string, number>();
    const refs = filtered ? view.filtered.map((pos) => view.order[pos]) : view.order;
    for (const r of refs) {
      const v = cell(view, column, r);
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
    const index = view.filtered.findIndex((pos) => (entryTs(view, view.order[pos]) ?? 0) >= ts);
    return index < 0 ? view.filtered.length : index;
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
};
