import { beforeEach, describe, expect, it } from 'vitest';
import { isPanelVisible, sideOf, useLayout } from './layout';

const state = () => useLayout.getState();

describe('disposition des panneaux', () => {
  beforeEach(() => state().reset());

  it('place Sources à gauche, Statistiques à droite et Détail en bas (repliés) par défaut', () => {
    expect(sideOf(state().areas, 'sources')).toBe('left');
    expect(sideOf(state().areas, 'stats')).toBe('right');
    expect(sideOf(state().areas, 'detail')).toBe('bottom');
    expect(isPanelVisible(state().areas, 'stats')).toBe(false);
    expect(isPanelVisible(state().areas, 'sources')).toBe(true);
    expect(isPanelVisible(state().areas, 'detail')).toBe(false);
  });

  it('affiche puis replie un panneau depuis la barre d’activité', () => {
    state().toggle('detail');
    expect(isPanelVisible(state().areas, 'detail')).toBe(true);
    state().toggle('detail');
    expect(state().areas.bottom.open).toBe(false);
  });

  it('déplace un panneau et ferme la zone qu’il laisse vide', () => {
    state().move('sources', 'right');
    expect(sideOf(state().areas, 'sources')).toBe('right');
    expect(state().areas.left).toMatchObject({ panels: [], active: null, open: false });
    expect(state().areas.right).toMatchObject({ active: 'sources', open: true });

    state().move('detail', 'right');
    expect(state().areas.right.panels).toEqual(['stats', 'sources', 'detail']);
    expect(state().areas.right.active).toBe('detail');
  });

  it('borne la taille des zones', () => {
    state().resize('left', 10);
    expect(state().areas.left.size).toBe(200);
    state().resize('bottom', 5000);
    expect(state().areas.bottom.size).toBe(900);
  });
});
