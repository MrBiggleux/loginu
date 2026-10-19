import { useCallback } from 'react';
import { useSettings } from '../store/settings';
import { languageInfo } from './languages';
import { fr } from './locales/fr';

/**
 * Traductions de l'interface.
 *
 * - `locales/fr.ts` est la référence : son type définit les clés (`Messages`). Une autre
 *   langue doit les fournir toutes, sinon TypeScript refuse de compiler.
 * - Une valeur est un texte avec des variables `{nom}`, ou un objet `{ one, other }` pour
 *   les pluriels (choisi selon `count`, avec les règles de la langue).
 *
 * Ajouter une langue : créer `locales/xx.ts` typé `Messages`, puis l'ajouter à `LANGUAGES`
 * (languages.ts).
 */

type Plural = { one: string; other: string };
type Leaf = string | Plural;

/** Même forme que le français, avec des textes quelconques. */
export type Messages = Widen<typeof fr>;
type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };

/** Toutes les clés possibles : 'toolbar.search', 'sources.count'… (autocomplétées). */
export type MessageKey = Paths<typeof fr>;
type Paths<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends Leaf ? `${P}${K}` : Paths<T[K], `${P}${K}.`>;
}[keyof T & string];

export type Params = Record<string, string | number>;

export { LANGUAGES, languageInfo, systemLanguage, type Language } from './languages';

const pluralRules = new Map<string, Intl.PluralRules>();

function lookup(messages: Messages, key: string): Leaf | undefined {
  let node: unknown = messages;
  for (const part of key.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  return node as Leaf | undefined;
}

export function translate(language: string, key: MessageKey, params?: Params): string {
  const info = languageInfo(language);
  let value = lookup(info.messages, key) ?? lookup(fr, key);
  if (value === undefined) return key;
  if (typeof value !== 'string') {
    let rules = pluralRules.get(info.locale);
    if (!rules) pluralRules.set(info.locale, (rules = new Intl.PluralRules(info.locale)));
    value = rules.select(Number(params?.count ?? 0)) === 'one' ? value.one : value.other;
  }
  if (!params) return value;
  return value.replace(/\{(\w+)\}/g, (match, name: string) => {
    const param = params[name];
    if (param === undefined) return match;
    return typeof param === 'number' ? param.toLocaleString(info.locale) : param;
  });
}

export type Translate = (key: MessageKey, params?: Params) => string;

/** Traduction hors composant (stores, utilitaires) : langue courante, sans abonnement. */
export const t: Translate = (key, params) =>
  translate(useSettings.getState().language, key, params);

/** Locale courante, pour `toLocaleString` et `Intl`. */
export const currentLocale = () => languageInfo(useSettings.getState().language).locale;

/**
 * Astuce React : un hook qui s'abonne à la langue ; le composant est redessiné quand elle
 * change. `useCallback` garde la même fonction tant que la langue ne change pas.
 */
export function useT(): Translate {
  const language = useSettings((s) => s.language);
  return useCallback((key, params) => translate(language, key, params), [language]);
}

export function useLocale() {
  return languageInfo(useSettings((s) => s.language)).locale;
}
