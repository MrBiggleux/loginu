import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import type { PanelId } from '../lib/docking';

/**
 * Glisser-déposer des onglets de panneaux, à base d'évènements pointeur (repris de
 * Makeneko). Le glisser-déposer HTML5 ne convient pas : la fenêtre Tauri intercepte les
 * glissers pour recevoir les fichiers déposés, ce qui le bloque sous Windows et macOS.
 *
 * Les zones de dépôt (« surfaces ») portent `data-drop-surface="id"` et s'enregistrent avec
 * `useDropSurface` ; pendant le glisser, la surface sous le pointeur calcule la cible
 * (`over`), affichée en surbrillance, puis reçoit le dépôt (`drop`).
 */

/** Ce qui est glissé : l'onglet d'un panneau à ancrer ailleurs. */
export interface DragData {
  kind: 'panel';
  panel: PanelId;
}

export interface DropSurface<T = unknown> {
  /** Cible sous le pointeur (coordonnées de la fenêtre) ; `null` : rien à déposer ici. */
  over: (x: number, y: number, data: DragData) => T | null;
  drop: (data: DragData, target: T) => void;
}

interface DragState {
  data: DragData | null;
  x: number;
  y: number;
  /** Surface survolée et cible calculée par elle. */
  surface: string | null;
  target: unknown;
}

export const useDrag = create<DragState>(() => ({
  data: null,
  x: 0,
  y: 0,
  surface: null,
  target: null,
}));

const surfaces = new Map<string, { current: DropSurface<never> }>();

/**
 * Enregistre une zone de dépôt. Astuce React : la référence reçoit les fonctions à chaque
 * rendu, l'enregistrement ne se fait qu'une fois (pas de réinscription à chaque rendu).
 */
export function useDropSurface<T>(id: string, surface: DropSurface<T>) {
  const ref = useRef(surface);
  useEffect(() => {
    ref.current = surface;
  });
  useEffect(() => {
    const entry = ref as unknown as { current: DropSurface<never> };
    surfaces.set(id, entry);
    return () => {
      if (surfaces.get(id) === entry) surfaces.delete(id);
    };
  }, [id]);
}

/** Cible de la surface d'id `id` pendant un glisser (surbrillance), sinon `null`. */
export function useDropTarget<T>(id: string): T | null {
  return useDrag((s) => (s.surface === id ? (s.target as T | null) : null));
}

/** Distance (px) à parcourir avant qu'un clic devienne un glisser. */
const THRESHOLD = 5;

/**
 * À appeler dans `onPointerDown` d'un onglet : le glisser ne commence qu'après quelques
 * pixels, un simple clic reste un clic. Échap l'annule.
 */
export function beginDrag(e: React.PointerEvent, data: DragData) {
  if (e.button !== 0) return;
  const startX = e.clientX;
  const startY = e.clientY;
  let started = false;

  const hitTest = (x: number, y: number) => {
    const element = document.elementFromPoint(x, y);
    const id = element?.closest<HTMLElement>('[data-drop-surface]')?.dataset.dropSurface ?? null;
    const surface = id ? surfaces.get(id)?.current : undefined;
    const target = surface ? surface.over(x, y, data) : null;
    useDrag.setState({ x, y, surface: surface ? id : null, target });
  };

  const finish = (dropIt: boolean) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('keydown', key, true);
    if (!started) return;
    document.body.classList.remove('dnd-active');
    const { surface, target } = useDrag.getState();
    useDrag.setState({ data: null, surface: null, target: null });
    // Le relâchement produit un clic sur l'élément d'origine : on l'ignore.
    const swallow = (event: MouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
    };
    window.addEventListener('click', swallow, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    if (dropIt && surface && target !== null)
      surfaces.get(surface)?.current.drop(data, target as never);
  };

  const move = (event: PointerEvent) => {
    if (!started) {
      if (Math.hypot(event.clientX - startX, event.clientY - startY) < THRESHOLD) return;
      started = true;
      window.getSelection()?.removeAllRanges();
      document.body.classList.add('dnd-active');
      useDrag.setState({ data });
    }
    hitTest(event.clientX, event.clientY);
  };
  const up = () => finish(true);
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && started) {
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    }
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('keydown', key, true);
}
