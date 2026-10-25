import { beforeEach, describe, expect, it } from 'vitest';
import { panelShown, zoneOf } from '../lib/docking';
import { migrateLayout, useLayout } from './layout';

const state = () => useLayout.getState();

describe('disposition des panneaux', () => {
  beforeEach(() => state().resetLayout());

  it('borne la taille des zones', () => {
    state().resize('left', 10);
    expect(state().sizes.left).toBe(200);
    // Pas de plafond fixe : seulement la place que la grille peut céder.
    state().resize('bottom', 5000);
    expect(state().sizes.bottom).toBe(5000);
    state().resize('right', 1800, 1500);
    expect(state().sizes.right).toBe(1500);
    state().resize('right', 1800, 50);
    expect(state().sizes.right).toBe(200);
  });

  it('mémorise et borne la part des propriétés du Détail pour chaque disposition', () => {
    state().setDetailSplit('stacked', 0.25);
    state().setDetailSplit('beside', 2);
    expect(state().detailSplit).toEqual({ beside: 0.88, stacked: 0.25 });
    state().resetLayout();
    expect(state().detailSplit).toEqual({ beside: 0.34, stacked: 0.4 });
  });

  it('affiche puis replie un panneau depuis la barre d’activité', () => {
    state().toggle('detail');
    expect(panelShown(state().docking, 'detail')).toBe(true);
    state().toggle('detail');
    expect(panelShown(state().docking, 'detail')).toBe(false);
  });

  it('reprend une disposition enregistrée par la version 2', () => {
    const migrated = migrateLayout(
      {
        areas: {
          left: { size: 320, groups: [{ panels: ['sources', 'trace'], open: true, weight: 1 }] },
          right: { size: 340, groups: [] },
          bottom: { size: 250, groups: [{ panels: ['detail'], open: false, weight: 1 }] },
        },
        detailSplit: { beside: 0.5, stacked: 0.4 },
      },
      2,
    ) as ReturnType<typeof state>;
    expect(migrated.sizes.left).toBe(320);
    expect(migrated.sizes.footer).toBe(280);
    expect(zoneOf(migrated.docking, 'trace')).toBe('left');
    expect(migrated.detailSplit.beside).toBe(0.5);
    expect('areas' in migrated).toBe(false);
  });
});
