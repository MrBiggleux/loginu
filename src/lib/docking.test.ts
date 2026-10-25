import { describe, expect, it } from 'vitest';
import {
  closeGroup,
  DEFAULT_DOCKING,
  fromLegacyAreas,
  frontPanel,
  hideGroup,
  hidePanel,
  locate,
  movePanel,
  normalizeDocking,
  openPanels,
  panelShown,
  resizeGroups,
  showPanel,
  togglePanel,
  visibleGroups,
  zoneOf,
  zoneVisible,
  type Docking,
  type Zone,
} from './docking';

const panelsOf = (d: Docking, zone: Zone) => d.zones[zone].map((g) => g.panels);
/** Disposition d'origine, toutes zones dépliées. */
const OPEN: Docking = { ...DEFAULT_DOCKING, collapsed: [] };

describe('ancrage des panneaux', () => {
  it('place Sources à gauche, Statistiques à droite et Détail en bas (repliés) par défaut', () => {
    expect(zoneOf(DEFAULT_DOCKING, 'sources')).toBe('left');
    expect(zoneOf(DEFAULT_DOCKING, 'stats')).toBe('right');
    expect(zoneOf(DEFAULT_DOCKING, 'detail')).toBe('bottom');
    expect(zoneOf(DEFAULT_DOCKING, 'profile')).toBe('footer');
    expect(panelShown(DEFAULT_DOCKING, 'sources')).toBe(true);
    expect(panelShown(DEFAULT_DOCKING, 'detail')).toBe(false);
    // Analyses IA : fermées jusqu'à la première analyse.
    expect(openPanels(OPEN, 'right')).toEqual(['stats', 'bookmarks']);
    expect(panelShown(showPanel(DEFAULT_DOCKING, 'analysis'), 'analysis')).toBe(true);
  });

  it('déplace un panneau dans une autre zone, au premier plan', () => {
    const d = movePanel(OPEN, 'trace', { zone: 'right' });
    expect(panelsOf(d, 'right')).toEqual([['stats', 'bookmarks', 'analysis', 'trace']]);
    expect(panelsOf(d, 'bottom')).toEqual([['detail']]);
    expect(frontPanel(d, 'trace')).toBe('trace');
    // Le groupe quitté garde un onglet affiché.
    expect(frontPanel(d, 'detail')).toBe('detail');
  });

  it('réordonne les onglets d’un groupe', () => {
    const d = movePanel(OPEN, 'stats', { group: 'right', index: 2 });
    expect(panelsOf(d, 'right')).toEqual([['bookmarks', 'stats', 'analysis']]);
    const first = movePanel(OPEN, 'analysis', { group: 'right', index: 0 });
    expect(first.zones.right[0].panels[0]).toBe('analysis');
  });

  it('vide une zone, qui disparaît, puis la recrée', () => {
    let d = movePanel(OPEN, 'sources', { group: 'right', index: 0 });
    expect(zoneVisible(d, 'left')).toBe(false);
    expect(d.zones.left).toEqual([]);
    d = movePanel(d, 'detail', { zone: 'left' });
    expect(zoneVisible(d, 'left')).toBe(true);
    expect(frontPanel(d, 'detail')).toBe('detail');
  });

  it('déplier une zone repliée en y déposant un panneau', () => {
    const d = movePanel(DEFAULT_DOCKING, 'sources', { zone: 'footer' });
    expect(panelsOf(d, 'footer')).toEqual([['profile', 'sources']]);
    expect(zoneVisible(d, 'footer')).toBe(true);
    expect(panelShown(d, 'sources')).toBe(true);
  });

  it('panneaux côte à côte en bas, superposés sur un côté', () => {
    let d = movePanel(OPEN, 'trace', { group: 'bottom', split: 'after' });
    expect(panelsOf(d, 'bottom')).toEqual([['detail'], ['trace']]);
    expect(d.zones.bottom.map((g) => g.weight)).toEqual([0.5, 0.5]);
    // Les deux sont à l'écran en même temps.
    expect(panelShown(d, 'detail') && panelShown(d, 'trace')).toBe(true);

    d = movePanel(d, 'sources', { group: 'right', split: 'before' });
    expect(panelsOf(d, 'right')).toEqual([['sources'], ['stats', 'bookmarks', 'analysis']]);
    // Un groupe vidé disparaît.
    d = movePanel(d, 'trace', { group: locate(d, 'detail').group.id, index: 0 });
    expect(panelsOf(d, 'bottom')).toEqual([['trace', 'detail']]);
    // Seul panneau de son groupe, à côté de lui-même : rien ne change.
    const same = movePanel(d, 'sources', { group: locate(d, 'sources').group.id, split: 'after' });
    expect(panelsOf(same, 'right')).toEqual(panelsOf(d, 'right'));
  });

  it('redimensionne et ferme un groupe', () => {
    let d = movePanel(OPEN, 'trace', { group: 'bottom', split: 'after' });
    const [a, b] = d.zones.bottom;
    d = resizeGroups(d, { [a.id]: 0.7, [b.id]: 0.3 });
    expect(d.zones.bottom.map((g) => g.weight)).toEqual([0.7, 0.3]);
    d = hideGroup(d, b.id);
    expect(visibleGroups(d, 'bottom')).toHaveLength(1);
    d = showPanel(d, 'trace');
    expect(panelsOf(d, 'bottom')[1]).toEqual(['trace']);
  });

  it('ferme le groupe, ou replie la zone s’il y est seul', () => {
    let d = movePanel(OPEN, 'trace', { group: 'bottom', split: 'after' });
    d = closeGroup(d, 'bottom', locate(d, 'trace').group.id);
    expect(zoneVisible(d, 'bottom')).toBe(true);
    expect(panelShown(d, 'trace')).toBe(false);
    d = closeGroup(d, 'bottom', locate(d, 'detail').group.id);
    expect(zoneVisible(d, 'bottom')).toBe(false);
    // Zone repliée : ses panneaux restent ouverts, elle se rouvre telle quelle.
    expect(openPanels(d, 'bottom')).toEqual(['detail']);
  });

  it('ferme, rouvre et bascule un panneau depuis la barre d’activité', () => {
    let d = hidePanel(OPEN, 'stats');
    expect(openPanels(d, 'right')).toEqual(['bookmarks']);
    expect(frontPanel(d, 'bookmarks')).toBe('bookmarks');
    d = showPanel(d, 'stats');
    expect(panelShown(d, 'stats')).toBe(true);
    // À l'écran : sa zone se replie, sans perdre ses onglets.
    d = togglePanel(d, 'stats');
    expect(zoneVisible(d, 'right')).toBe(false);
    expect(openPanels(d, 'right')).toEqual(['stats', 'bookmarks']);
    d = togglePanel(d, 'bookmarks');
    expect(panelShown(d, 'bookmarks')).toBe(true);
    // Ouvert mais derrière un autre onglet : passe au premier plan.
    expect(panelShown(togglePanel(d, 'stats'), 'stats')).toBe(true);
  });

  it('relit une disposition incomplète', () => {
    const d = normalizeDocking({
      zones: {
        left: [{ id: 'l', panels: ['detail', 'nope', 'detail'], active: 'nope', weight: 2 }],
        right: [],
      },
      hidden: ['sources', 'x'],
      collapsed: ['left', 'nowhere'],
    });
    expect(d.zones.left).toEqual([
      { id: 'l', panels: ['detail', 'sources'], active: 'detail', weight: 2 },
    ]);
    expect(panelsOf(d, 'right')).toEqual([['stats', 'bookmarks', 'analysis']]);
    expect(panelsOf(d, 'bottom')).toEqual([['trace']]);
    expect(d.hidden).toEqual(['sources', 'analysis']);
    expect(d.collapsed).toEqual(['left']);
    expect(normalizeDocking(undefined)).toEqual(DEFAULT_DOCKING);
    // Disposition à groupes : relue telle quelle.
    const split = movePanel(DEFAULT_DOCKING, 'trace', { group: 'bottom', split: 'after' });
    expect(normalizeDocking(JSON.parse(JSON.stringify(split)))).toEqual(split);
  });

  it('reprend les dispositions des versions 1 et 2 de Loginu', () => {
    // Version 2 : groupes ouverts ou fermés, zone du bas de la fenêtre absente.
    const v2 = fromLegacyAreas({
      left: { size: 280, groups: [{ panels: ['sources'], active: 'sources', open: true }] },
      right: {
        size: 360,
        groups: [
          { panels: ['stats', 'bookmarks'], active: 'bookmarks', open: true, weight: 2 },
          { panels: ['trace'], active: 'trace', open: false, weight: 1 },
        ],
      },
      bottom: { size: 250, groups: [{ panels: ['detail'], active: 'detail', open: false }] },
    });
    expect(v2.sizes).toEqual({ left: 280, right: 360, bottom: 250 });
    expect(panelsOf(v2.docking, 'right')).toEqual([['stats', 'bookmarks', 'analysis'], ['trace']]);
    expect(frontPanel(v2.docking, 'stats')).toBe('bookmarks');
    expect(v2.docking.zones.right[0].weight).toBe(2);
    // Groupe fermé dans une zone ouverte : ses panneaux sont fermés ; zone sans groupe
    // ouvert : repliée.
    expect(v2.docking.hidden).toEqual(['trace', 'analysis']);
    expect(v2.docking.collapsed).toEqual(['bottom']);
    expect(panelsOf(v2.docking, 'footer')).toEqual([['profile']]);

    // Version 1 : un seul groupe par zone.
    const v1 = fromLegacyAreas({
      left: { panels: ['sources', 'stats'], active: 'stats', size: 280, open: true },
      right: { panels: [], active: null, size: 340, open: false },
      bottom: { panels: ['detail'], active: 'detail', size: 250, open: false },
    });
    expect(panelsOf(v1.docking, 'left')).toEqual([['sources', 'stats']]);
    expect(frontPanel(v1.docking, 'sources')).toBe('stats');
    expect(v1.docking.collapsed).toContain('bottom');
  });
});
