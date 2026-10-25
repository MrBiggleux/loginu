import { useEffect } from 'react';
import { create } from 'zustand';
import { DEFAULT_MODELS, promptLanguage, withoutThinking } from '../lib/assist';
import { backend } from '../lib/backend';
import type {
  AiKeyedService,
  AiOptions,
  AiPolicy,
  AiService,
  AiStatus,
  AiText,
  CopilotStatus,
} from '../lib/types';
import { useSettings, type SettingsState } from './settings';
import { useSettingsDialog } from './settingsDialog';

/**
 * État des aides IA (repris de Gitsune et Makeneko) : règle du poste, clés enregistrées et
 * GitHub Copilot CLI, lus au premier besoin.
 */
interface AssistState {
  policy: AiPolicy;
  status: AiStatus | null;
  copilot: CopilotStatus | null;
  loadPolicy: () => Promise<void>;
  load: () => Promise<void>;
  loadCopilot: () => Promise<void>;
}

const NO_KEYS: AiStatus = { anthropicKey: false, openaiKey: false, geminiKey: false };

export const useAssist = create<AssistState>()((set) => ({
  policy: { disabled: false, localOnly: false },
  status: null,
  copilot: null,
  async loadPolicy() {
    const policy = await backend.aiPolicy().catch(() => ({ disabled: false, localOnly: false }));
    set({ policy });
  },
  async load() {
    const status = await backend.aiStatus().catch(() => NO_KEYS);
    set({ status });
  },
  async loadCopilot() {
    const copilot = await backend
      .copilotStatus()
      .catch((): CopilotStatus => ({ installed: false, version: null }));
    set({ copilot });
  },
}));

// Règle du poste lue une fois au démarrage (variable d'environnement : elle ne change pas).
void useAssist.getState().loadPolicy();

/** Clé enregistrée pour un fournisseur à clé. */
export const hasKey = (status: AiStatus | null, provider: AiKeyedService) =>
  !!status?.[`${provider}Key`];

/** Fournisseur permis par la règle du poste (`LOGINU_AI=local` : modèle local seulement). */
export const allowedProvider = (policy: AiPolicy, provider: AiService) =>
  !policy.disabled && (!policy.localOnly || provider === 'local');

/**
 * Fournisseur prêt : sa clé enregistrée, Copilot CLI installée (la connexion se vérifie à
 * l'usage), ou un modèle local configuré (le serveur peut être arrêté : l'erreur le dira).
 */
function ready(
  provider: AiService,
  state: Pick<AssistState, 'status' | 'copilot' | 'policy'>,
  local: boolean,
) {
  if (!allowedProvider(state.policy, provider)) return false;
  if (provider === 'local') return local;
  if (provider === 'copilot') return !!state.copilot?.installed;
  return hasKey(state.status, provider);
}

/** Modèle local configuré (adresse et modèle). */
const localReady = (s: Pick<SettingsState, 'aiLocalUrl' | 'aiModels'>) =>
  !!s.aiLocalUrl.trim() && !!s.aiModels.local?.trim();

/** Rien à lire du moteur pour savoir si le fournisseur est prêt. */
const loadedFor = (provider: AiService, state: Pick<AssistState, 'status' | 'copilot'>) =>
  provider === 'local' || (provider === 'copilot' ? state.copilot : state.status) !== null;

/**
 * Fonctions IA affichées : interrupteur de Réglages › IA, et pas de désactivation par la
 * règle du poste. Désactivées, aucun bouton ni menu lié à l'IA n'apparaît.
 */
export function useAiEnabled(): boolean {
  const enabled = useSettings((s) => s.aiEnabled);
  const disabled = useAssist((s) => s.policy.disabled);
  return enabled && !disabled;
}

/** Aides IA utilisables : fonctions IA affichées et fournisseur prêt. */
export function useAiReady(): boolean {
  const enabled = useAiEnabled();
  const provider = useSettings((s) => s.aiProvider);
  const local = useSettings(localReady);
  const isReady = useAssist((s) => enabled && ready(provider, s, local));
  const loaded = useAssist((s) => loadedFor(provider, s));
  // État lu au premier besoin (un seul appel : il reste ensuite renseigné).
  useEffect(() => {
    if (!enabled || loaded) return;
    const state = useAssist.getState();
    void (provider === 'copilot' ? state.loadCopilot() : state.load());
  }, [enabled, provider, loaded]);
  return isReady;
}

/** Même test hors d'un composant (actions lancées d'un menu). */
export async function aiReady() {
  const { aiEnabled, aiProvider: provider } = useSettings.getState();
  if (!aiEnabled || useAssist.getState().policy.disabled) return false;
  const state = useAssist.getState();
  if (!loadedFor(provider, state))
    await (provider === 'copilot' ? state.loadCopilot() : state.load());
  return ready(provider, useAssist.getState(), localReady(useSettings.getState()));
}

/** Ouvre Réglages › IA (aides à configurer). */
export const openAiSettings = () => useSettingsDialog.getState().show('ai');

/** Fournisseur, modèle, adresse (modèle local) et langue de la réponse, d'après les réglages. */
export function aiOptions(): AiOptions {
  const { aiProvider, aiModels, aiLocalUrl, language } = useSettings.getState();
  return {
    provider: aiProvider,
    model: aiModels[aiProvider] ?? DEFAULT_MODELS[aiProvider],
    endpoint: aiProvider === 'local' ? aiLocalUrl.trim() : undefined,
    language: promptLanguage(language),
  };
}

/**
 * Lance une demande IA : `onText` reçoit le texte cumulé à chaque morceau du flux (sans la
 * réflexion `<think>` des modèles locaux). `opId` est fourni par l'appelant quand il doit
 * pouvoir l'interrompre (`backend.aiCancel`).
 */
export async function streamAi<T extends AiText>(
  start: (opId: string) => Promise<T>,
  onText: (text: string) => void,
  opId: string = crypto.randomUUID(),
): Promise<T> {
  let text = '';
  const stop = backend.onAiChunk((chunk) => {
    if (chunk.opId !== opId) return;
    text += chunk.text;
    onText(withoutThinking(text));
  });
  try {
    const result = await start(opId);
    return { ...result, text: withoutThinking(result.text) };
  } finally {
    stop();
  }
}
