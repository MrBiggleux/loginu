import { t } from '../../i18n';
import type {
  AiChunk,
  AiExplainRequest,
  AiFilterRequest,
  AiKeyedService,
  AiOptions,
  AiService,
  AiSummaryRequest,
  AiText,
} from '../types';
import type { Backend } from './index';

/**
 * Aides IA simulées (moteur : src-tauri/src/ai.rs) : rien n'est envoyé nulle part. Les clés
 * « enregistrées » restent en mémoire, Copilot est « connecté » après « Se connecter », deux
 * serveurs locaux répondent (LM Studio, Ollama), tout point d'accès compatible OpenAI aussi
 * (avec une clé), et les réponses préparées arrivent au fil de l'eau comme celles d'un vrai
 * modèle. Reprend la démo de Gitsune et Makeneko (point d'accès compatible : de Kodama).
 */

type AiCommands = Pick<
  Backend,
  | 'aiPolicy'
  | 'aiStatus'
  | 'setAiKey'
  | 'aiCheck'
  | 'aiLocalModels'
  | 'copilotStatus'
  | 'copilotLogin'
  | 'copilotLoginCancel'
  | 'aiExplain'
  | 'aiFilters'
  | 'aiSummary'
  | 'aiCancel'
  | 'onAiChunk'
>;

const keys = new Set<AiKeyedService | 'compatible'>();
let copilotLogged = false;
let copilotLoginCancelled = false;
const listeners = new Set<(chunk: AiChunk) => void>();
const cancelled = new Set<string>();

const LABELS: Record<AiService, string> = {
  anthropic: 'Claude',
  openai: 'OpenAI',
  gemini: 'Gemini',
  copilot: 'GitHub Copilot',
  local: 'modèle local',
  compatible: "point d'accès compatible OpenAI",
};

/** Serveurs locaux « démarrés » et leurs modèles téléchargés. */
const LOCAL_MODELS: Record<string, string[]> = {
  '1234': ['google/gemma-3-12b', 'mistralai/devstral-small-2', 'qwen/qwen3-coder-30b'],
  '11434': ['gpt-oss:20b', 'llama3.2:3b', 'qwen3:8b'],
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(code: string, subject = ''): never {
  throw { code, subject };
}

function localModels(endpoint: string | undefined): string[] {
  const url = endpoint?.trim() ?? '';
  const port = /^https?:\/\/(?:localhost|127\.0\.0\.1):(\d+)\/v1\/?$/.exec(url)?.[1];
  return (port && LOCAL_MODELS[port]) || fail('aiServerUnreachable', url);
}

/** Modèles proposés par un point d'accès compatible OpenAI (démo : n'importe quelle adresse). */
const COMPATIBLE_MODELS = ['gpt-oss-120b', 'llama-3.3-70b-instruct', 'mistral-small-latest'];

/** Point d'accès compatible « joint » : adresse http(s), clé saisie ou enregistrée. */
function compatibleModels(endpoint: string | undefined, key?: string | null): string[] {
  const url = endpoint?.trim() ?? '';
  if (!/^https?:\/\/\S+$/.test(url)) fail('aiServerUnreachable', url);
  const typed = key?.trim();
  if (!typed && !keys.has('compatible')) fail('aiKeyMissing', LABELS.compatible);
  // Une clé saisie trop courte est refusée, comme le ferait le service.
  if (typed && typed.length < 8) fail('aiKeyRejected', LABELS.compatible);
  return COMPATIBLE_MODELS;
}

/** Fournisseur prêt (clé enregistrée, Copilot connecté, modèle local présent), sinon l'erreur. */
function requireAi({ provider, model, endpoint }: AiOptions) {
  if (provider === 'local') {
    if (!localModels(endpoint ?? undefined).includes(model)) fail('aiModelMissing', model);
  } else if (provider === 'compatible') {
    if (!compatibleModels(endpoint ?? undefined).includes(model)) fail('aiModelMissing', model);
  } else if (provider === 'copilot') {
    if (!copilotLogged) fail('copilotLogin');
  } else if (!keys.has(provider)) fail('aiKeyMissing', LABELS[provider]);
}

/** Réponse diffusée par morceaux (quelques mots à la fois), annulable. */
async function stream(opId: string, text: string, delay = 18): Promise<AiText> {
  await sleep(350);
  const parts = text.match(/\S+\s*|\s+/g) ?? [];
  let sent = '';
  for (let i = 0; i < parts.length; i += 3) {
    if (cancelled.delete(opId)) return { text: sent, cancelled: true };
    const chunk = parts.slice(i, i + 3).join('');
    sent += chunk;
    for (const listener of listeners) listener({ opId, text: chunk });
    await sleep(delay);
  }
  return { text, cancelled: false };
}

/** Partie décisive d'un évènement : l'exception ou le message, sur une ligne. */
const decisive = (raw: string) =>
  (raw.split('\n').find((l) => /exception|error|erreur|failed|refused|timeout/i.test(l)) ?? raw)
    .trim()
    .slice(0, 160);

function demoExplain(request: AiExplainRequest): string {
  const level =
    request.fields
      .find((f) => f.startsWith('level:'))
      ?.slice(6)
      .trim() ?? '';
  const line = decisive(request.raw);
  const key = /ERROR|FATAL|WARN/i.test(level) ? 'assist.demo.explainError' : 'assist.demo.explain';
  return t(key, { line, source: request.source || '—', count: request.before.length });
}

/** Filtres de démonstration d'après quelques mots de la description. */
function demoFilters(request: AiFilterRequest): string {
  const text = request.description.toLowerCase();
  const filters: object[] = [];
  const levels: string[] = [];
  if (/erreur|error|échec|fail/.test(text)) levels.push('ERROR', 'FATAL');
  if (/avert|warn/.test(text)) levels.push('WARN');
  if (levels.length) filters.push({ column: 'level', op: 'in', values: levels });
  // Valeurs fréquentes citées (nom de service, d'hôte…) : filtre sur leur colonne.
  for (const column of request.columns) {
    if (column.name === 'level') continue;
    const value = column.values.find(
      (v) => v.length > 3 && text.includes(v.toLowerCase().replace(/service$/, '')),
    );
    if (value) filters.push({ column: column.name, op: 'equals', value });
  }
  // Texte entre guillemets, ou après « contenant » / « containing ».
  const quoted = /["«“]\s*([^"»”]+?)\s*["»”]/.exec(request.description)?.[1];
  const word = quoted ?? /(?:contenant|contient|containing|with|avec)\s+(\S+)/i.exec(text)?.[1];
  if (word) filters.push({ column: '@text', op: 'contains', value: word });
  // « depuis 30 min », « last 2 hours », « dernière heure ».
  const since = /(\d+)\s*(min|minutes?|h|heures?|hours?)/.exec(text);
  const minutes = since
    ? Number(since[1]) * (since[2].startsWith('m') ? 1 : 60)
    : /dernière heure|last hour/.test(text)
      ? 60
      : 0;
  const from = minutes ? new Date(Date.now() - minutes * 60_000).toISOString() : null;
  return JSON.stringify({
    filters,
    from,
    to: null,
    summary: filters.length || from ? t('assist.demo.filters') : t('assist.demo.noFilters'),
  });
}

function demoSummary(request: AiSummaryRequest): string {
  if (request.question.trim())
    return t('assist.demo.answer', { question: request.question.trim() });
  const first = request.events[0] ?? '';
  const last = request.events.at(-1) ?? '';
  return t('assist.demo.summary', {
    count: request.total,
    first: first.slice(0, 120),
    last: last.slice(0, 120),
  });
}

export const demoAi: AiCommands = {
  async aiPolicy() {
    return { disabled: false, localOnly: false };
  },
  async aiStatus() {
    await sleep(80);
    return {
      anthropicKey: keys.has('anthropic'),
      openaiKey: keys.has('openai'),
      geminiKey: keys.has('gemini'),
      compatibleKey: keys.has('compatible'),
    };
  },
  async setAiKey(provider, key) {
    await sleep(120);
    if (key?.trim()) keys.add(provider);
    else keys.delete(provider);
  },
  async aiCheck(provider, key) {
    await sleep(500);
    const typed = key?.trim();
    if (!typed && !keys.has(provider)) fail('aiKeyMissing', LABELS[provider]);
    // Une clé saisie trop courte est refusée, comme le ferait le service.
    if (typed && typed.length < 8) fail('aiKeyRejected', LABELS[provider]);
  },
  async aiLocalModels(endpoint, provider, key) {
    await sleep(300);
    return provider === 'compatible' ? compatibleModels(endpoint, key) : localModels(endpoint);
  },
  async copilotStatus() {
    await sleep(150);
    return {
      installed: true,
      version: '1.0.103',
      auth: copilotLogged
        ? { source: 'login' as const, login: 'MrBiggleux', detail: 'https://github.com' }
        : null,
    };
  },
  async copilotLogin(onCode) {
    copilotLoginCancelled = false;
    await sleep(600);
    onCode({ code: 'D3M0-2026', url: 'https://github.com/login/device' });
    // Saisie du code « sur GitHub » : quelques secondes, ou jusqu'à l'annulation.
    for (let i = 0; i < 40; i++) {
      await sleep(100);
      if (copilotLoginCancelled) fail('aiProvider', 'copilot login');
    }
    copilotLogged = true;
  },
  async copilotLoginCancel() {
    copilotLoginCancelled = true;
  },
  async aiExplain(request, opId) {
    requireAi(request);
    return stream(opId, demoExplain(request), 22);
  },
  async aiFilters(request, opId) {
    requireAi(request);
    return stream(opId, demoFilters(request), 6);
  },
  async aiSummary(request, opId) {
    requireAi(request);
    return stream(opId, demoSummary(request), 20);
  },
  async aiCancel(opId) {
    cancelled.add(opId);
  },
  onAiChunk(handler) {
    listeners.add(handler);
    return () => void listeners.delete(handler);
  },
};

/** Aides IA absentes (serveur Loginu) : la règle du poste les dit désactivées. */
export const noAi: AiCommands = {
  aiPolicy: async () => ({ disabled: true, localOnly: false }),
  aiStatus: async () => ({
    anthropicKey: false,
    openaiKey: false,
    geminiKey: false,
    compatibleKey: false,
  }),
  setAiKey: () => fail('aiDisabled'),
  aiCheck: () => fail('aiDisabled'),
  aiLocalModels: () => fail('aiDisabled'),
  copilotStatus: async () => ({ installed: false, version: null, auth: null }),
  copilotLogin: () => fail('aiDisabled'),
  copilotLoginCancel: async () => undefined,
  aiExplain: () => fail('aiDisabled'),
  aiFilters: () => fail('aiDisabled'),
  aiSummary: () => fail('aiDisabled'),
  aiCancel: async () => undefined,
  onAiChunk: () => () => undefined,
};
