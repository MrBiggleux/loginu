import { describe, expect, it } from 'vitest';
import {
  afterGroup,
  dropGroup,
  moveGroup,
  moveTab,
  nearestOutside,
  nextColor,
  pruneGroups,
  type TabGroup,
} from './tabGroups';

interface T {
  id: number;
  groupId?: string;
}

const ids = (tabs: T[]) => tabs.map((t) => (t.groupId ? `${t.id}${t.groupId}` : `${t.id}`));
const group = (id: string, collapsed = false): TabGroup => ({
  id,
  name: id,
  color: 'blue',
  collapsed,
});

// Onglets 1 et 4 libres, 2 et 3 dans le groupe « a ».
const tabs: T[] = [{ id: 1 }, { id: 2, groupId: 'a' }, { id: 3, groupId: 'a' }, { id: 4 }];

describe('groupes d’onglets', () => {
  it('déplace un onglet et change son groupe', () => {
    expect(ids(moveTab(tabs, 4, 1, null))).toEqual(['4', '1', '2a', '3a']);
    expect(ids(moveTab(tabs, 1, null, 'a'))).toEqual(['2a', '3a', '4', '1a']);
    expect(ids(moveTab(tabs, 2, 2, null))).toEqual(['1', '2', '3a', '4']);
  });

  it('déplace un groupe entier', () => {
    expect(ids(moveGroup(tabs, 'a', 1))).toEqual(['2a', '3a', '1', '4']);
    expect(ids(moveGroup(tabs, 'a', null))).toEqual(['1', '4', '2a', '3a']);
  });

  it('choisit le groupe d’un onglet déposé selon ses voisins', () => {
    const groups = [group('a')];
    // Entre deux onglets du groupe : il le rejoint.
    expect(dropGroup({ id: 4 }, tabs[1], tabs[2], groups)).toBe('a');
    // Juste après l’étiquette : il le rejoint aussi.
    expect(dropGroup({ id: 4 }, tabs[0], tabs[1], groups, 'a')).toBe('a');
    // Au bord de son propre groupe : il y reste ; ailleurs, il en sort.
    expect(dropGroup(tabs[2], tabs[1], tabs[3], groups)).toBe('a');
    expect(dropGroup(tabs[2], undefined, tabs[0], groups)).toBeNull();
    // Un groupe replié ne se rejoint pas.
    expect(dropGroup({ id: 4 }, tabs[1], tabs[2], [group('a', true)])).toBeNull();
  });

  it('trouve l’onglet suivant le groupe et le plus proche hors du groupe', () => {
    expect(afterGroup(tabs, 'a')).toBe(4);
    expect(afterGroup(tabs.slice(0, 3), 'a')).toBeNull();
    expect(nearestOutside(tabs, 'a', () => false)).toBe(4);
    expect(nearestOutside(tabs.slice(0, 3), 'a', () => false)).toBe(1);
  });

  it('retire les groupes vides et choisit une couleur libre', () => {
    expect(pruneGroups([group('a'), group('b')], tabs).map((g) => g.id)).toEqual(['a']);
    expect(nextColor([])).toBe('grey');
    expect(nextColor([{ ...group('a'), color: 'grey' }])).toBe('blue');
  });
});
