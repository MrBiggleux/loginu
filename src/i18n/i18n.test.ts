import { AI_ERROR_CODES } from '@bestiaire/ai';
import { describe, expect, it } from 'vitest';
import { describeError } from './errors';
import { LANGUAGES, translate, type Translate } from './index';
import { fr } from './locales/fr';

/** Liste des clés d'un dictionnaire : 'common.add', 'common.events'… */
function keys(node: object, prefix = ''): string[] {
  return Object.entries(node).flatMap(([key, value]) =>
    typeof value === 'string' || 'one' in value
      ? [`${prefix}${key}`]
      : keys(value as object, `${prefix}${key}.`),
  );
}

describe('traductions', () => {
  it('chaque langue fournit toutes les clés, non vides', () => {
    const reference = keys(fr).sort();
    for (const language of LANGUAGES) {
      expect(keys(language.messages).sort(), language.code).toEqual(reference);
      for (const key of reference) {
        expect(translate(language.code, key as never), `${language.code} ${key}`).not.toBe('');
      }
    }
  });

  it('remplace les variables et accorde les pluriels', () => {
    expect(translate('fr', 'common.events', { count: 1 })).toBe('1 évènement');
    expect(translate('fr', 'common.events', { count: 1200 })).toBe('1 200 évènements');
    expect(translate('en', 'common.events', { count: 0 })).toBe('0 events');
    expect(translate('en', 'common.events', { count: 1 })).toBe('1 event');
    expect(translate('en', 'status.live', { ms: 500 })).toBe('Live (500 ms)');
  });

  it('se rabat sur le français puis sur la clé', () => {
    expect(translate('xx', 'common.add')).toBe('Ajouter');
    expect(translate('en', 'missing.key' as never)).toBe('missing.key');
  });

  it('traduit les erreurs structurées du moteur', () => {
    const en: Translate = (key, params) => translate('en', key, params);
    expect(describeError({ code: 'fileNotFound', subject: '/var/log/app.log' }, en)).toBe(
      'File not found: /var/log/app.log',
    );
    expect(describeError({ code: 'invalidRegex', detail: 'unclosed group' }, en)).toBe(
      'Invalid regular expression: unclosed group',
    );
    expect(describeError({ code: 'somethingNew' }, en)).toBe('Unexpected error');
    expect(describeError(new Error('boom'), en)).toBe('boom');
  });

  it('traduit chaque code d’erreur de la couche IA du kit', () => {
    for (const language of LANGUAGES)
      for (const code of AI_ERROR_CODES)
        expect(
          translate(language.code, `errors.${code}` as never),
          `${language.code} ${code}`,
        ).not.toBe(`errors.${code}`);
  });
});
