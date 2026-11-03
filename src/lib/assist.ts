/**
 * Aides IA côté interface : le catalogue (fournisseurs, modèles, prix, serveurs locaux,
 * exemples d'adresses), la langue de la consigne et la lecture de la réponse viennent du kit
 * du Bestiaire (`@bestiaire/ai`, copie du catalogue du crate `bestiaire-ai`, qui envoie la
 * demande) : un défaut se corrige dans le dépôt `bestiaire`. Ce module ne dépend que de types
 * et de fonctions pures.
 */
import type { AiKeyedService, AiService } from './types';

export {
  AI_PROVIDERS,
  COMPATIBLE_EXAMPLES,
  COPILOT_AUTO,
  COPILOT_INSTALL_URL,
  DEFAULT_LOCAL_URL,
  DEFAULT_MODELS,
  formatPrice,
  inputBudget,
  knownModels,
  LOCAL_SERVERS,
  localServerOf,
  promptLanguage,
  providerInfo,
  withoutFence,
  withoutThinking,
  type KnownModel,
  type ModelTier,
} from '@bestiaire/ai';

/** Fournisseur des aides IA (rien n'est envoyé tant que sa clé ou sa connexion manque). */
export type AiProvider = AiService;
export type { AiKeyedService, AiService };
