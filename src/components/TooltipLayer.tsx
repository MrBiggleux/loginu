import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

const DELAY_MS = 450;
const MARGIN = 8;

interface Tip {
  text: string;
  x: number;
  y: number;
  /** Au-dessus de l'élément (pas assez de place en dessous). */
  above: boolean;
}

/**
 * Infobulles de l'application : tout élément portant `data-tip` affiche son texte au survol
 * (ou au focus clavier), après un court délai. Les infobulles natives (`title`) ne
 * s'affichent pas de façon fiable dans toutes les WebView ; celles-ci suivent aussi le
 * thème. Un `\n` dans le texte passe à la ligne.
 *
 * Astuce React : un seul écouteur sur le document (délégation d'évènements) au lieu d'un
 * composant par élément ; le rendu passe par un portail, hors des conteneurs qui
 * défilent et le couperaient.
 */
export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let target: HTMLElement | null = null;

    const show = (element: HTMLElement) => {
      const text = element.dataset.tip;
      if (!text) return;
      const rect = element.getBoundingClientRect();
      const above = rect.bottom + 80 > window.innerHeight;
      setTip({
        text,
        x: Math.min(Math.max(rect.left, MARGIN), window.innerWidth - MARGIN),
        y: above ? rect.top - MARGIN : rect.bottom + MARGIN,
        above,
      });
    };
    const enter = (element: HTMLElement | null) => {
      if (element === target) return;
      clearTimeout(timer);
      target = element;
      setTip(null);
      if (element) timer = setTimeout(() => show(element), DELAY_MS);
    };
    const find = (e: Event) =>
      e.target instanceof Element ? e.target.closest<HTMLElement>('[data-tip]') : null;
    const over = (e: MouseEvent) => enter(find(e));
    const focus = (e: FocusEvent) => enter(find(e));
    const hide = () => enter(null);

    document.addEventListener('mouseover', over);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', hide);
    document.addEventListener('mousedown', hide);
    window.addEventListener('scroll', hide, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mouseover', over);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('mousedown', hide);
      window.removeEventListener('scroll', hide, true);
    };
  }, []);

  if (!tip) return null;
  return createPortal(
    <div
      className={`tooltip${tip.above ? ' above' : ''}`}
      role="tooltip"
      style={{ left: tip.x, top: tip.y }}
    >
      {tip.text}
    </div>,
    document.body,
  );
}
