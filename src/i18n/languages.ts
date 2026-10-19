import { FR, GB } from 'country-flag-icons/react/3x2';
import type { Messages } from './index';
import { en } from './locales/en';
import { fr } from './locales/fr';

export interface LanguageInfo {
  code: string;
  /** Nom de la langue dans cette langue. */
  name: string;
  /** Locale pour les nombres et les dates. */
  locale: string;
  /** Drapeau en SVG : identique sous Windows, macOS et Linux (contrairement aux emoji). */
  flag: typeof FR;
  messages: Messages;
}

export const LANGUAGES = [
  { code: 'fr', name: 'Français', locale: 'fr-FR', flag: FR, messages: fr },
  { code: 'en', name: 'English', locale: 'en-GB', flag: GB, messages: en },
] as const satisfies readonly LanguageInfo[];

export type Language = (typeof LANGUAGES)[number]['code'];

export const languageInfo = (code: string): LanguageInfo =>
  LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];

/** Langue du système si elle est disponible, sinon l'anglais. */
export function systemLanguage(): Language {
  const preferred =
    typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language]);
  for (const tag of preferred) {
    const match = LANGUAGES.find((l) => tag.toLowerCase().startsWith(l.code));
    if (match) return match.code;
  }
  return 'en';
}
