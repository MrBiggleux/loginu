import { describe, expect, it } from 'vitest';
import { translate, type Translate } from '../i18n';
import { isModKey, shortcutKeys, shortcutLabel } from './shortcuts';

const fr: Translate = (key, params) => translate('fr', key, params);
const en: Translate = (key, params) => translate('en', key, params);

describe('raccourcis clavier', () => {
  it('utilisent ⌘ sur macOS et Ctrl sous Windows et Linux', () => {
    const cmd = { ctrlKey: false, metaKey: true };
    const ctrl = { ctrlKey: true, metaKey: false };
    expect(isModKey(cmd, true)).toBe(true);
    expect(isModKey(ctrl, true)).toBe(false);
    expect(isModKey(ctrl, false)).toBe(true);
    expect(isModKey(cmd, false)).toBe(false);
  });

  it('suivent les conventions d’affichage de chaque système', () => {
    expect(shortcutLabel('open', fr, true)).toBe('⌘O');
    expect(shortcutLabel('openInTab', fr, true)).toBe('⇧⌘O');
    expect(shortcutLabel('settings', fr, false)).toBe('Ctrl+,');
    expect(shortcutLabel('openInTab', fr, false)).toBe('Ctrl+Maj+O');
    expect(shortcutKeys('openInTab', en, false)).toEqual(['Ctrl', 'Shift', 'O']);
  });
});
