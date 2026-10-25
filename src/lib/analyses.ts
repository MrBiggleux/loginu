// Historique des analyses IA (panneau « Analyses IA ») : fonctions pures, testées à part
// (`analyses.test.ts`). L'état et son enregistrement sont dans `store/ai.ts`.

/** Échange d'une analyse : la synthèse (question vide), puis chaque question. */
export interface AnalysisTurn {
  question: string;
  text: string;
}

/** Une analyse de la sélection ou des erreurs d'une vue, gardée d'une session à l'autre. */
export interface Analysis {
  id: string;
  createdAt: number;
  scope: 'selection' | 'errors';
  /** Nom de la vue et nombre d'évènements concernés. */
  view: string;
  total: number;
  /**
   * Lignes envoyées au modèle (secrets masqués), renvoyées à chaque question. Vide pour
   * les analyses anciennes (place limitée) : on peut les relire, plus les questionner.
   */
  events: string[];
  /** Nombre de lignes envoyées (gardé quand `events` est vidé). */
  sent: number;
  /** Synthèse et réponses, dans l'ordre ; la dernière arrive tant que `opId` est renseigné. */
  turns: AnalysisTurn[];
  /** Demande en cours (jamais enregistrée). */
  opId: string | null;
}

/** Analyses gardées au plus. */
export const MAX_ANALYSES = 30;
/** Analyses récentes dont les lignes sont gardées pour de nouvelles questions. */
export const KEEP_EVENTS = 5;

/** Lignes réellement envoyées (sans la mention des évènements omis au milieu). */
export const sentCount = (events: string[]) => events.filter((e) => !e.startsWith('[… ')).length;

/** Ajoute une analyse en tête ; les plus anciennes perdent leurs lignes, puis disparaissent. */
export function addAnalysis(list: Analysis[], analysis: Analysis): Analysis[] {
  return [analysis, ...list]
    .slice(0, MAX_ANALYSES)
    .map((a, i) => (i < KEEP_EVENTS || a.events.length === 0 ? a : { ...a, events: [] }));
}

/** Remplace une analyse (par son identifiant). */
export const patchAnalysis = (list: Analysis[], id: string, patch: Partial<Analysis>) =>
  list.map((a) => (a.id === id ? { ...a, ...patch } : a));

/** Analyses relues au démarrage : aucune demande en cours, pas d'échange resté vide. */
export const restoreAnalyses = (list: unknown): Analysis[] =>
  (Array.isArray(list) ? (list as Analysis[]) : [])
    .filter((a) => a && typeof a.id === 'string' && Array.isArray(a.turns))
    .map((a) => ({
      ...a,
      events: Array.isArray(a.events) ? a.events : [],
      sent: typeof a.sent === 'number' ? a.sent : sentCount(a.events ?? []),
      turns: a.turns.filter((turn) => turn.text),
      opId: null,
    }))
    .filter((a) => a.turns.length > 0);

/** Texte d'une analyse en Markdown : chaque échange, questions comprises. */
export const analysisMarkdown = (analysis: Analysis) =>
  analysis.turns
    .map((turn) => (turn.question ? `> ${turn.question}\n\n${turn.text}` : turn.text))
    .join('\n\n---\n\n');
