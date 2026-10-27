import { Cpu, Plug } from 'lucide-react';
import claudeLogo from '../assets/ai/claude.svg';
import geminiLogo from '../assets/ai/gemini.svg';
import type { AiService } from '../lib/types';
import { COPILOT_PATH, OPENAI_PATH } from './aiLogos';

/**
 * Logo officiel d'un fournisseur d'IA (marques déposées, pour identifier le service) :
 * Claude et Gemini en couleurs, OpenAI et Copilot (noirs à l'origine) suivent le thème ;
 * un processeur pour un modèle local (pas de marque : LM Studio, Ollama…), une prise pour un
 * point d'accès compatible OpenAI (repris de Kodama). Repris de Gitsune et Makeneko.
 */
export function AiProviderMark({ provider, size = 14 }: { provider: AiService; size?: number }) {
  return (
    <span className="provider-mark" style={{ width: size, height: size }}>
      {provider === 'local' ? (
        <Cpu size={size} aria-hidden />
      ) : provider === 'compatible' ? (
        <Plug size={size} aria-hidden />
      ) : provider === 'anthropic' || provider === 'gemini' ? (
        <img src={provider === 'anthropic' ? claudeLogo : geminiLogo} alt="" draggable={false} />
      ) : (
        <svg viewBox={provider === 'openai' ? '0 0 256 260' : '0 0 24 24'} aria-hidden>
          <path fill="currentColor" d={provider === 'openai' ? OPENAI_PATH : COPILOT_PATH} />
        </svg>
      )}
    </span>
  );
}
