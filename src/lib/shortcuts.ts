import type { Translate } from '../i18n';

/**
 * Raccourcis clavier, adaptés au système : ⌘ (Commande) sur macOS, Ctrl sous Windows et
 * Linux. Les libellés suivent aussi les conventions de chaque système : « ⇧⌘O » sur
 * macOS, « Ctrl+Maj+O » ailleurs.
 */

export interface Shortcut {
  key: string;
  shift?: boolean;
}

export const SHORTCUTS = {
  open: { key: 'O' },
  openInTab: { key: 'O', shift: true },
  /** Ouvrir une URL (Maj : dans la vue courante). */
  openUrl: { key: 'L' },
  openUrlInTab: { key: 'L', shift: true },
  newTab: { key: 'T' },
  search: { key: 'F' },
  settings: { key: ',' },
  saveWorkspace: { key: 'S' },
  saveWorkspaceAs: { key: 'S', shift: true },
  focus: { key: 'F', shift: true },
  /** Menu des aides IA (recherche en langage naturel), s'il est activé. */
  aiSearch: { key: 'K' },
} satisfies Record<string, Shortcut>;

export type ShortcutId = keyof typeof SHORTCUTS;

function detectMac() {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform || nav.platform || nav.userAgent;
  return /mac|iphone|ipad/i.test(platform);
}

export const isMac = detectMac();

type Modifiers = Pick<KeyboardEvent, 'ctrlKey' | 'metaKey'>;

/** Touche de commande du système enfoncée (seule) : ⌘ sur macOS, Ctrl ailleurs. */
export const isModKey = (e: Modifiers, mac = isMac) =>
  mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;

/** L'évènement correspond-il au raccourci ? */
export const matches = (e: Modifiers & Pick<KeyboardEvent, 'key' | 'shiftKey'>, id: ShortcutId) => {
  const shortcut: Shortcut = SHORTCUTS[id];
  return isModKey(e) && !!shortcut.shift === e.shiftKey && e.key.toUpperCase() === shortcut.key;
};

/** Touches à afficher une à une (puces `.kbd`) : ['⌘', 'O'] ou ['Ctrl', 'O']. */
export function shortcutKeys(id: ShortcutId, t: Translate, mac = isMac): string[] {
  const shortcut: Shortcut = SHORTCUTS[id];
  if (mac) return [...(shortcut.shift ? ['⇧'] : []), '⌘', shortcut.key];
  return [t('keys.ctrl'), ...(shortcut.shift ? [t('keys.shift')] : []), shortcut.key];
}

/** Libellé compact, pour une infobulle : « ⌘O » ou « Ctrl+O ». */
export const shortcutLabel = (id: ShortcutId, t: Translate, mac = isMac) =>
  shortcutKeys(id, t, mac).join(mac ? '' : '+');

/** Touche de commande seule, pour un texte d'aide : « ⌘ » ou « Ctrl ». */
export const modLabel = (t: Translate, mac = isMac) => (mac ? '⌘' : t('keys.ctrl'));
