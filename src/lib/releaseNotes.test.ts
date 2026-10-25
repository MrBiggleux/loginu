import { describe, expect, it } from 'vitest';
import changelog from '../../CHANGELOG.md?raw';
import {
  cleanItem,
  compareVersions,
  parseChangelog,
  releasesSince,
  startupNotice,
} from './releaseNotes';

const sample = `# Changelog

## [0.3.0](https://github.com/MrBiggleux/loginu/compare/v0.2.0...v0.3.0) (2026-11-02)


### ✨ Nouveautés

* tri des colonnes de la grille ([#60](https://github.com/MrBiggleux/loginu/issues/60)) ([abc1234](https://github.com/MrBiggleux/loginu/commit/abc1234))
* **sql:** exécution d'une requête ([def5678](https://github.com/MrBiggleux/loginu/commit/def5678))

### 🐛 Corrections

* détection SQL ([0123abc](https://github.com/MrBiggleux/loginu/commit/0123abc))

## 0.1.0 (2026-09-01)

### ✨ Nouveautés

* première version
`;

describe('notes de version', () => {
  it('découpe le changelog par version et par section, sans les liens', () => {
    const releases = parseChangelog(sample);
    expect(releases.map((r) => [r.version, r.date])).toEqual([
      ['0.3.0', '2026-11-02'],
      ['0.1.0', '2026-09-01'],
    ]);
    expect(releases[0].sections).toEqual([
      {
        title: '✨ Nouveautés',
        items: ['tri des colonnes de la grille', "sql : exécution d'une requête"],
      },
      { title: '🐛 Corrections', items: ['détection SQL'] },
    ]);
    expect(cleanItem('voir [la doc](https://x) ([#1](https://y))')).toBe('voir la doc');
  });

  it('lit le CHANGELOG.md du dépôt', () => {
    const releases = parseChangelog(changelog);
    expect(releases.length).toBeGreaterThan(0);
    expect(releases[0].sections[0].items[0]).not.toMatch(/\]\(|https?:/);
  });

  it('compare les versions et choisit quoi montrer au démarrage', () => {
    expect(compareVersions('0.10.0', '0.9.1')).toBeGreaterThan(0);
    expect(compareVersions('1.2.3', '1.2.3-beta.1')).toBe(0);
    const releases = parseChangelog(sample);
    expect(releasesSince(releases, '0.1.0', '0.3.0').map((r) => r.version)).toEqual(['0.3.0']);
    expect(releasesSince(releases, null, '0.3.0')).toHaveLength(2);
    expect(startupNotice(null, '0.3.0', false)).toBe('tour');
    expect(startupNotice(null, '0.3.0', true)).toBe('releases');
    expect(startupNotice('0.2.0', '0.3.0', true)).toBe('releases');
    expect(startupNotice('0.3.0', '0.3.0', true)).toBeNull();
    // Retour à une version plus ancienne : rien.
    expect(startupNotice('0.4.0', '0.3.0', true)).toBeNull();
  });
});
