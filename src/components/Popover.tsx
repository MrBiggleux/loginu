import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  /** Élément auquel le popover est accroché, ou point (menu contextuel). */
  anchor: HTMLElement | { x: number; y: number } | null;
  onClose: () => void;
  children: ReactNode;
  width?: number;
}

/**
 * Fenêtre flottante accrochée à un élément, fermée par Échap ou un clic à l'extérieur.
 * Astuce React : `createPortal` rend le contenu dans `document.body`, hors des
 * conteneurs qui le couperaient (overflow: hidden).
 */
export function Popover({ anchor, onClose, children, width }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });

  // useLayoutEffect : la position est calculée avant l'affichage, sans saut visuel.
  useLayoutEffect(() => {
    if (!anchor || !ref.current) return;
    const a =
      anchor instanceof HTMLElement
        ? anchor.getBoundingClientRect()
        : { left: anchor.x, top: anchor.y, bottom: anchor.y };
    const p = ref.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(a.left, window.innerWidth - p.width - 8));
    const below = a.bottom + 6;
    const top =
      below + p.height > window.innerHeight - 8 ? Math.max(8, a.top - p.height - 6) : below;
    setPosition({ top, left });
  }, [anchor]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Échap déjà traité (une liste `Select` ouverte dans ce popover se ferme seule).
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element;
      const inAnchor = anchor instanceof HTMLElement && anchor.contains(target);
      // Clic dans la liste ouverte d'un `Select` de ce popover (rendue hors de lui) : dedans.
      if (target.closest?.('.select-popover')) return;
      if (!ref.current?.contains(target) && !inAnchor) onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div ref={ref} className="popover" style={{ ...position, width }}>
      {children}
    </div>,
    document.body,
  );
}
