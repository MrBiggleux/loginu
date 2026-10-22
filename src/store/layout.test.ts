import { beforeEach, describe, expect, it } from 'vitest';
import {
  groupShares,
  isAreaOpen,
  isPanelVisible,
  locate,
  mergeLayout,
  migrateLayout,
  movePanel,
  sideOf,
  useLayout,
  type Areas,
} from './layout';

const state = () => useLayout.getState();
/** Panneaux de chaque groupe d'une zone. */
const groups = (areas: Areas, side: keyof Areas) => areas[side].groups.map((g) => g.panels);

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
    expect(isAreaOpen(state().areas.bottom)).toBe(false);
  });

  it('déplace un panneau dans une autre zone et retire le groupe qu’il laisse vide', () => {
    state().move('sources', { side: 'right', place: 'area' });
    expect(locate(state().areas, 'sources')).toEqual({ side: 'right', group: 1 });
    expect(state().areas.left.groups).toEqual([]);
    expect(isAreaOpen(state().areas.left)).toBe(false);

    state().move('detail', { side: 'right', place: 'tab', group: 0 });
    expect(groups(state().areas, 'right')).toEqual([['stats', 'bookmarks', 'detail'], ['sources']]);
    expect(state().areas.right.groups[0]).toMatchObject({ active: 'detail', open: true });
  });

  it('superpose des panneaux dans une même zone, chacun avec sa part', () => {
    state().move('detail', { side: 'right', place: 'area' });
    state().reveal('stats');
    state().move('sources', { side: 'right', place: 'before', group: 0 });
    expect(groups(state().areas, 'right')).toEqual([
      ['sources'],
      ['stats', 'bookmarks'],
      ['detail'],
    ]);
    // Le nouveau groupe partage la place du groupe à côté duquel il est déposé.
    expect(state().areas.right.groups.map((g) => g.weight)).toEqual([0.5, 0.5, 1]);
    for (const panel of ['sources', 'stats', 'detail'] as const) {
      expect(isPanelVisible(state().areas, panel)).toBe(true);
    }

    // Masquer un groupe laisse les autres affichés.
    state().toggle('stats');
    expect(isPanelVisible(state().areas, 'stats')).toBe(false);
    expect(isPanelVisible(state().areas, 'detail')).toBe(true);
    expect(isAreaOpen(state().areas.right)).toBe(true);
  });

  it('sépare un onglet de son groupe, puis l’y remet', () => {
    state().move('detail', { side: 'right', place: 'tab', group: 0 });
    state().move('detail', { side: 'right', place: 'after', group: 0 });
    expect(groups(state().areas, 'right')).toEqual([['stats', 'bookmarks'], ['detail']]);
    state().move('detail', { side: 'right', place: 'tab', group: 0 });
    expect(groups(state().areas, 'right')).toEqual([['stats', 'bookmarks', 'detail']]);
  });

  it('rend toute la place au groupe restant quand deux groupes côte à côte fusionnent', () => {
    state().move('trace', { side: 'bottom', place: 'after', group: 0 });
    expect(state().areas.bottom.groups.map((g) => g.weight)).toEqual([0.5, 0.5]);
    state().move('trace', { side: 'bottom', place: 'tab', group: 0 });
    expect(groups(state().areas, 'bottom')).toEqual([['detail', 'trace']]);
    expect(state().areas.bottom.groups[0].weight).toBe(1);
    expect(groupShares(state().areas.bottom.groups)).toEqual([1]);
  });

  it('partage la zone entre les groupes ouverts, quels que soient leurs poids', () => {
    const g = (weight: number, open = true) => ({
      panels: ['stats' as const],
      active: 'stats' as const,
      open,
      weight,
    });
    expect(groupShares([g(0.5)])).toEqual([1]);
    expect(groupShares([g(0.5), g(1.5)])).toEqual([0.25, 0.75]);
    expect(groupShares([g(0.5), g(0.5, false)])).toEqual([1]);
  });

  it('ignore un dépôt qui ne change rien', () => {
    const { areas } = state();
    expect(movePanel(areas, 'sources', { side: 'left', place: 'tab', group: 0 })).toBe(areas);
    expect(movePanel(areas, 'sources', { side: 'left', place: 'after', group: 0 })).toBe(areas);
  });

  it('borne la taille des zones et la répartition entre groupes', () => {
    state().resize('left', 10);
    expect(state().areas.left.size).toBe(200);
    // Pas de plafond fixe : seulement la place que la grille peut céder.
    state().resize('bottom', 5000);
    expect(state().areas.bottom.size).toBe(5000);
    state().resize('right', 1800, 1500);
    expect(state().areas.right.size).toBe(1500);
    state().resize('right', 1800, 50);
    expect(state().areas.right.size).toBe(200);

    state().move('detail', { side: 'right', place: 'area' });
    state().resizeGroups('right', 0, 1, 0.99);
    const [a, b] = state().areas.right.groups.map((g) => g.weight);
    expect(a / (a + b)).toBeCloseTo(0.85);
  });

  it('mémorise et borne la part des propriétés du Détail pour chaque disposition', () => {
    state().setDetailSplit('stacked', 0.25);
    state().setDetailSplit('beside', 2);
    expect(state().detailSplit).toEqual({ beside: 0.88, stacked: 0.25 });
    state().reset();
    expect(state().detailSplit).toEqual({ beside: 0.34, stacked: 0.4 });
  });

  it('ancre un panneau en bas de la fenêtre, sur toute la largeur', () => {
    state().move('trace', { side: 'footer', place: 'area' });
    // Après le groupe du Profil, ancré là par défaut (replié).
    expect(locate(state().areas, 'trace')).toEqual({ side: 'footer', group: 1 });
    expect(isPanelVisible(state().areas, 'trace')).toBe(true);
    expect(groups(state().areas, 'bottom')).toEqual([['detail']]);
    state().resize('footer', 1400);
    expect(state().areas.footer.size).toBe(1400);
  });

  it('complète une disposition enregistrée avant la zone du bas de la fenêtre', () => {
    const saved = {
      areas: {
        left: {
          groups: [{ panels: ['sources'], active: 'sources', open: true, weight: 1 }],
          size: 300,
        },
        right: { groups: [], size: 340 },
        bottom: {
          groups: [{ panels: ['detail'], active: 'detail', open: true, weight: 1 }],
          size: 250,
        },
      },
    };
    const merged = mergeLayout(saved, state());
    expect(groups(merged.areas, 'footer')).toEqual([['profile']]);
    expect(isPanelVisible(merged.areas, 'profile')).toBe(false);
    expect(groups(merged.areas, 'left')).toEqual([['sources']]);
    // Panneaux ajoutés depuis : dans leur zone par défaut, repliés.
    expect(sideOf(merged.areas, 'trace')).toBe('bottom');
    expect(sideOf(merged.areas, 'stats')).toBe('right');
    expect(sideOf(merged.areas, 'bookmarks')).toBe('right');
  });

  it('reprend une disposition enregistrée par la version 1', () => {
    const v1 = {
      areas: {
        left: { panels: ['sources', 'stats'], active: 'stats', size: 280, open: true },
        right: { panels: [], active: null, size: 340, open: false },
        bottom: { panels: ['detail'], active: 'detail', size: 250, open: false },
      },
    };
    const migrated = migrateLayout(v1, 1) as { areas: Areas };
    expect(migrated.areas.left).toEqual({
      size: 280,
      groups: [{ panels: ['sources', 'stats'], active: 'stats', open: true, weight: 1 }],
    });
    expect(migrated.areas.right.groups).toEqual([]);
    expect(migrated.areas.bottom.groups[0]).toMatchObject({ open: false });
  });
});
