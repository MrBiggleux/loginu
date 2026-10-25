import { useEffect, useState } from 'react';

/** Taille choisie d'une fenêtre redimensionnable (pixels). */
export interface ModalSize {
  width: number;
  height: number;
}

interface SavedSize {
  size: ModalSize | null;
  maximized: boolean;
}

/** Plus petite taille d'une fenêtre redimensionnée. */
const MIN = { width: 560, height: 420 };

const storageKey = (key: string) => `loginu-modal-${key}`;

const readSize = (key: string | undefined): SavedSize => {
  if (!key) return { size: null, maximized: false };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(key)) ?? 'null') as {
      size?: ModalSize | null;
      maximized?: boolean;
    } | null;
    return { size: saved?.size ?? null, maximized: !!saved?.maximized };
  } catch {
    return { size: null, maximized: false };
  }
};

/**
 * Taille d'une fenêtre redimensionnable (reprise de Gitsune) : poignée (glisser au pointeur),
 * agrandissement, mémorisation sous `key`. Pendant le glisser, la taille est écrite
 * directement sur l'élément (pas de rendu React à chaque mouvement) et enregistrée au
 * relâchement. Astuce React : l'état initial est lu une seule fois (`useState(() => …)`).
 */
export function useModalSize(key: string | undefined, ref: React.RefObject<HTMLDivElement | null>) {
  const [state, setState] = useState(() => readSize(key));
  // Hauteur effective (variable CSS `--modal-h` : les pages qui veulent remplir la fenêtre).
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!key || !el) return;
    const observer = new ResizeObserver(() => setHeight(Math.round(el.offsetHeight)));
    observer.observe(el);
    return () => observer.disconnect();
  }, [key, ref, state.maximized]);

  const save = (next: SavedSize) => {
    setState(next);
    if (!key) return;
    try {
      localStorage.setItem(storageKey(key), JSON.stringify(next));
    } catch {
      // Stockage indisponible : la taille vaut pour cette session.
    }
  };

  const startResize = (e: React.PointerEvent<HTMLElement>) => {
    const el = ref.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const start = { x: e.clientX, y: e.clientY, w: el.offsetWidth, h: el.offsetHeight };
    // La fenêtre est centrée : elle grandit des deux côtés, d'où le double du déplacement.
    const sizeAt = (ev: PointerEvent): ModalSize => ({
      width: Math.round(
        Math.min(window.innerWidth - 32, Math.max(MIN.width, start.w + (ev.clientX - start.x) * 2)),
      ),
      height: Math.round(
        Math.min(
          window.innerHeight - 32,
          Math.max(MIN.height, start.h + (ev.clientY - start.y) * 2),
        ),
      ),
    });
    const move = (ev: PointerEvent) => {
      const size = sizeAt(ev);
      el.style.width = `${size.width}px`;
      el.style.height = `${size.height}px`;
    };
    const up = (ev: PointerEvent) => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      save({ size: sizeAt(ev), maximized: false });
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };

  return {
    size: state.size,
    maximized: state.maximized,
    height,
    toggle: () => save({ ...state, maximized: !state.maximized }),
    reset: () => save({ size: null, maximized: false }),
    startResize,
  };
}
