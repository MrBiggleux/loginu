import { redact } from '@bestiaire/ai';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { t } from '../i18n';
import { eventFields, eventLine, isoLocal } from '../lib/aiContext';
import { InvalidAnswer, parseAiFilters, replacedGroups, type AiFilters } from '../lib/aiFilters';
import { backend } from '../lib/backend';
import { spanCount, toSpans } from '../lib/groupLayout';
import { uid } from '../lib/text';
import {
  PARSER_COLUMN,
  RAW_COLUMN,
  TEXT_COLUMN,
  TIME_COLUMN,
  type EntryDetail,
  type LogRow,
  type Span,
} from '../lib/types';
import {
  addAnalysis,
  patchAnalysis,
  restoreAnalyses,
  sentCount,
  type Analysis,
} from '../lib/analyses';
import { aiOptions, aiReady, openAiSettings, streamAi } from './assist';
import { useLayout } from './layout';

export type { Analysis, AnalysisTurn } from '../lib/analyses';
import { useSettings } from './settings';
import { tabTitle, useViews, type ViewTab } from './views';

/**
 * Aides IA de Loginu : explication d'un évènement (panneau Détail), recherche décrite en
 * langage naturel (barre d'outils) et analyse d'une sélection ou des erreurs de la vue
 * (panneau « Analyses IA », historique gardé). Les textes envoyés passent par `redact` du kit du Bestiaire
 * (`@bestiaire/ai`, réglage activé par défaut).
 */

/** Texte envoyé au modèle, secrets masqués si le réglage est actif. */
const clean = (text: string) => (useSettings.getState().aiRedact ? redact(text) : text);

const toast = (error: unknown) => useViews.getState().toast(error);

/** Nom de la source d'un évènement, seulement dans une vue à plusieurs fichiers. */
const sourceOf = (tab: ViewTab, source: number) =>
  tab.sources.length > 1 ? tab.sources[source]?.name : undefined;

/* ── Explication d'un évènement ──────────────────────────────────────────── */

/** Explication : texte (en cours de flux tant que `opId` est renseigné). */
export interface Explanation {
  text: string;
  opId: string | null;
}

/**
 * Explications demandées pendant la session, par vue et évènement : revenir sur l'évènement
 * ne refait pas la demande (ni ne la refacture).
 */
export const useExplanations = create<{ items: Record<string, Explanation> }>()(() => ({
  items: {},
}));

export const explanationKey = (tabId: number, source: number, index: number) =>
  `${tabId}:${source}:${index}`;

function setExplanation(key: string, value: Explanation | null) {
  useExplanations.setState((s) => {
    const items = { ...s.items };
    if (value) items[key] = value;
    else delete items[key];
    return { items };
  });
}

/** Évènements qui précèdent celui-ci dans le temps (10 au plus), du plus ancien au plus récent. */
const BEFORE = 10;

async function eventsBefore(tab: ViewTab, detail: EntryDetail): Promise<string[]> {
  if (detail.position === null || tab.grouping) return [];
  const from = Math.max(0, detail.position - BEFORE);
  const rows = await backend.getRows(tab.id, from, BEFORE * 2 + 1).catch((): LogRow[] => []);
  const others = rows.filter((r) => r.source !== detail.source || r.index !== detail.index);
  // Grille dans l'ordre chronologique ou inversée (« plus récents en haut »), triée par
  // une autre colonne : les évènements antérieurs, d'après leur heure quand elle est connue.
  const earlier =
    detail.ts !== null
      ? others.filter((r) => r.ts !== null && r.ts <= detail.ts!).sort((a, b) => a.ts! - b.ts!)
      : rows.slice(0, detail.position - from);
  return earlier
    .slice(-BEFORE)
    .map((r) => clean(eventLine(tab.columns, r, sourceOf(tab, r.source))));
}

/** Explique l'évènement affiché dans le panneau Détail. */
export async function explainEvent(tab: ViewTab, detail: EntryDetail) {
  if (!(await aiReady())) return openAiSettings();
  const key = explanationKey(tab.id, detail.source, detail.index);
  if (useExplanations.getState().items[key]?.opId) return;
  const opId = crypto.randomUUID();
  setExplanation(key, { text: '', opId });
  try {
    const parser = tab.columns.findIndex((c) => c.name === PARSER_COLUMN);
    const request = {
      ...aiOptions(),
      source: tab.sources[detail.source]?.name ?? '',
      format: parser >= 0 ? (detail.fields[parser] ?? '') : '',
      fields: eventFields(
        tab.columns.filter((c) => c.name !== PARSER_COLUMN),
        detail.fields.filter((_, i) => i !== parser),
      ).map(clean),
      raw: clean(detail.raw),
      before: await eventsBefore(tab, detail),
    };
    const result = await streamAi(
      (op) => backend.aiExplain(request, op),
      (text) => setExplanation(key, { text, opId }),
      opId,
    );
    setExplanation(key, result.text ? { text: result.text, opId: null } : null);
  } catch (error) {
    setExplanation(key, null);
    toast(error);
  }
}

/** Arrête une explication en cours (le texte reçu est gardé). */
export function stopExplanation(key: string) {
  const opId = useExplanations.getState().items[key]?.opId;
  if (opId) void backend.aiCancel(opId);
}

/** Oublie une explication (fermée, ou à refaire). */
export const dismissExplanation = (key: string) => setExplanation(key, null);

/* ── Recherche en langage naturel ────────────────────────────────────────── */

/** Colonnes dont quelques valeurs fréquentes aident le modèle (orthographe exacte). */
const SAMPLED = 12;
const SKIPPED = new Set(['timestamp', 'message', RAW_COLUMN, TEXT_COLUMN, TIME_COLUMN]);

/**
 * Filtres d'après une recherche décrite en langage naturel. La réponse est vérifiée ; une
 * réponse invalide est renvoyée une fois au modèle avec son erreur. `onText` suit le flux.
 */
export async function aiSearch(
  tab: ViewTab,
  description: string,
  opId: string,
  onText: (text: string) => void,
): Promise<AiFilters> {
  const names = tab.columns.map((c) => c.name);
  const sampled = names.filter((n) => !SKIPPED.has(n)).slice(0, SAMPLED);
  const columns = await Promise.all(
    names.map(async (name) => ({
      name,
      values: sampled.includes(name)
        ? (await backend.distinctValues(tab.id, name, 12).catch(() => []))
            .map((v) => clean(v.value).split('\n')[0])
            .filter((v) => v.trim() && v.length <= 80)
        : [],
    })),
  );
  const histogram = await backend.histogram(tab.id, 1).catch(() => null);
  const last = histogram?.last ?? Date.now();
  const base = {
    ...aiOptions(),
    description,
    columns,
    first: histogram?.first != null ? isoLocal(histogram.first) : undefined,
    last: histogram?.last != null ? isoLocal(histogram.last) : undefined,
    now: isoLocal(Date.now()),
  };
  const end = Math.max(last, Date.now());
  const ask = (extra: { rejected?: string; error?: string }, op: string) =>
    streamAi((id) => backend.aiFilters({ ...base, ...extra }, id), onText, op);
  const first = await ask({}, opId);
  if (first.cancelled) throw new DOMException('cancelled', 'AbortError');
  try {
    return parseAiFilters(first.text, names, end);
  } catch (error) {
    if (!(error instanceof InvalidAnswer)) throw error;
    const retry = await ask({ rejected: first.text, error: error.message }, opId);
    if (retry.cancelled) throw new DOMException('cancelled', 'AbortError');
    try {
      return parseAiFilters(retry.text, names, end);
    } catch (again) {
      if (again instanceof InvalidAnswer)
        throw new Error(t('ai.search.invalid', { error: again.message }), { cause: again });
      throw again;
    }
  }
}

/** Ajoute les filtres proposés : ils remplacent les niveaux et la période déjà choisis. */
export async function applyAiFilters(tab: ViewTab, result: AiFilters) {
  const { setQuery, tabs } = useViews.getState();
  const current = tabs.find((x) => x.id === tab.id) ?? tab;
  const replaced = new Set<string>(replacedGroups(result.filters));
  const kept = current.query.filters.filter((f) => !f.group || !replaced.has(f.group));
  await setQuery(tab.id, {
    filters: [...kept, ...result.filters.map((f) => ({ ...f, id: uid() }))],
  });
}

/* ── Analyse d'une sélection ou des erreurs de la vue ────────────────────── */

/** Évènements envoyés au plus (le début et la fin d'une longue sélection). */
const MAX_EVENTS = 400;

/**
 * Analyses gardées d'une session à l'autre (panneau « Analyses IA ») et analyse affichée.
 * Astuce zustand : `persist` enregistre l'état dans le stockage local ; `partialize` écarte
 * les demandes en cours, `merge` les nettoie à la relecture.
 */
interface AnalysesState {
  analyses: Analysis[];
  /** Analyse affichée dans le panneau (`null` : la plus récente). */
  current: string | null;
  select: (id: string) => void;
  remove: (id: string) => void;
  clear: () => void;
}

export const useAnalyses = create<AnalysesState>()(
  persist(
    (set) => ({
      analyses: [],
      current: null,
      select: (id) => set({ current: id }),
      remove(id) {
        stopAnalysis(id);
        set((s) => ({
          analyses: s.analyses.filter((a) => a.id !== id),
          current: s.current === id ? null : s.current,
        }));
      },
      clear() {
        for (const a of useAnalyses.getState().analyses) stopAnalysis(a.id);
        set({ analyses: [], current: null });
      },
    }),
    {
      name: 'loginu-analyses',
      // Stockage plein (lignes longues) : l'historique n'est pas enregistré, l'application
      // continue.
      storage: createJSONStorage(() => ({
        getItem: (key) => localStorage.getItem(key),
        setItem: (key, value) => {
          try {
            localStorage.setItem(key, value);
          } catch {
            /* stockage plein ou indisponible */
          }
        },
        removeItem: (key) => localStorage.removeItem(key),
      })),
      partialize: (s) => ({
        analyses: s.analyses.map((a) => ({ ...a, opId: null })),
        current: s.current,
      }),
      merge: (saved, current) => {
        const stored = saved as Partial<AnalysesState> | undefined;
        const analyses = restoreAnalyses(stored?.analyses);
        const selected = analyses.some((a) => a.id === stored?.current) ? stored!.current! : null;
        return { ...current, analyses, current: selected };
      },
    },
  ),
);

/** Analyse affichée : celle choisie, sinon la plus récente. */
export const shownAnalysis = (s: Pick<AnalysesState, 'analyses' | 'current'>) =>
  s.analyses.find((a) => a.id === s.current) ?? s.analyses[0] ?? null;

const findAnalysis = (id: string) => useAnalyses.getState().analyses.find((a) => a.id === id);

const patch = (id: string, value: Partial<Analysis>) =>
  useAnalyses.setState((s) => ({ analyses: patchAnalysis(s.analyses, id, value) }));

/** Lignes d'un ensemble de plages : `count` à partir du début, ou de la fin (`fromEnd`). */
async function spanRows(tab: ViewTab, spans: Span[], count: number, fromEnd: boolean) {
  const rows: LogRow[] = [];
  const ordered = fromEnd ? [...spans].reverse() : spans;
  for (const span of ordered) {
    const left = count - rows.length;
    if (left <= 0) break;
    const size = Math.min(left, span.end - span.start);
    const start = fromEnd ? span.end - size : span.start;
    const part =
      span.group !== undefined && span.group !== null
        ? await backend.getGroupRows(tab.id, span.group, start, size)
        : await backend.getRows(tab.id, start, size);
    if (fromEnd) rows.unshift(...part);
    else rows.push(...part);
  }
  return rows;
}

/** Lignes de la sélection : toutes, ou le début et la fin si elle est longue. */
async function selectionLines(tab: ViewTab, spans: Span[]) {
  const total = spanCount(spans);
  const line = (r: LogRow) => clean(eventLine(tab.columns, r, sourceOf(tab, r.source)));
  if (total <= MAX_EVENTS) return (await spanRows(tab, spans, total, false)).map(line);
  const half = MAX_EVENTS / 2;
  const [head, tail] = await Promise.all([
    spanRows(tab, spans, half, false),
    spanRows(tab, spans, half, true),
  ]);
  return [
    ...head.map(line),
    `[… ${total - MAX_EVENTS} events in between not sent]`,
    ...tail.map(line),
  ];
}

/**
 * Analyse les lignes sélectionnées (`selection`) ou les erreurs de la vue filtrée (`errors`) :
 * le panneau « Analyses IA » s'affiche tout de suite, la réponse y arrive au fil de l'eau.
 */
export async function analyze(tab: ViewTab, scope: Analysis['scope']) {
  if (!(await aiReady())) return openAiSettings();
  try {
    let events: string[];
    let total: number;
    if (scope === 'selection') {
      const spans = toSpans(tab, tab.marked);
      total = spanCount(spans);
      events = await selectionLines(tab, spans);
    } else {
      const marks = await backend.errorMarks(tab.id, MAX_EVENTS);
      total = marks.total;
      events = marks.marks
        .sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0))
        .map((r) => clean(eventLine(tab.columns, r, sourceOf(tab, r.source))));
    }
    if (events.length === 0) {
      useViews.getState().toast(t(`ai.analysis.empty.${scope}`), 'info');
      return;
    }
    const analysis: Analysis = {
      id: uid(),
      createdAt: Date.now(),
      scope,
      view: tabTitle(tab, t),
      total,
      events,
      sent: sentCount(events),
      turns: [],
      opId: null,
    };
    useAnalyses.setState((s) => ({
      analyses: addAnalysis(s.analyses, analysis),
      current: analysis.id,
    }));
    const layout = useLayout.getState();
    layout.setFocus(false);
    layout.show('analysis');
    await runAnalysis(analysis.id, '');
  } catch (error) {
    toast(error);
  }
}

/** Texte du dernier échange d'une analyse (celui qui arrive). */
const setLastText = (id: string) => (text: string) =>
  useAnalyses.setState((s) => ({
    analyses: s.analyses.map((a) =>
      a.id === id
        ? {
            ...a,
            turns: a.turns.map((turn, i, all) => (i === all.length - 1 ? { ...turn, text } : turn)),
          }
        : a,
    ),
  }));

/**
 * Lance une demande sur une analyse (`question` vide : la synthèse) ; chaque demande ajoute
 * un échange. Le modèle reçoit à nouveau les évènements, pas les échanges précédents.
 */
export async function runAnalysis(id: string, question: string) {
  const analysis = findAnalysis(id);
  if (!analysis || analysis.opId || analysis.events.length === 0) return;
  if (!(await aiReady())) return openAiSettings();
  const opId = crypto.randomUUID();
  patch(id, { turns: [...analysis.turns, { question, text: '' }], opId });
  const onText = setLastText(id);
  try {
    const result = await streamAi(
      (op) =>
        backend.aiSummary(
          {
            ...aiOptions(),
            view: analysis.view,
            scope: analysis.scope,
            events: analysis.events,
            total: analysis.total,
            question: clean(question),
          },
          op,
        ),
      onText,
      opId,
    );
    onText(result.text);
    patch(id, { opId: null });
  } catch (error) {
    // Échange sans réponse : retiré (et l'analyse, si elle n'a encore rien reçu).
    const turns = findAnalysis(id)?.turns ?? [];
    const kept = turns.at(-1)?.text ? turns : turns.slice(0, -1);
    if (kept.length === 0)
      useAnalyses.setState((s) => ({ analyses: s.analyses.filter((a) => a.id !== id) }));
    else patch(id, { opId: null, turns: kept });
    toast(error);
  }
}

/** Arrête la demande en cours d'une analyse (le texte reçu est gardé). */
export function stopAnalysis(id: string) {
  const opId = findAnalysis(id)?.opId;
  if (opId) void backend.aiCancel(opId);
}
