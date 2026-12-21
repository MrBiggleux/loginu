import { describe, expect, it } from 'vitest';
import changelog from '../../CHANGELOG.md?raw';
import changelogFr from '../help/changelog/fr.md?raw';
import { RELEASES, TRANSLATED_RELEASES } from '../help';
import {
  cleanItem,
  compareVersions,
  parseChangelog,
  releasesIn,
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
    const releases = parseChangelog(sample, ' : ');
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
    expect(cleanItem('**url:** per-host authentication')).toBe('url: per-host authentication');
  });

  it('lit le CHANGELOG.md du dépôt', () => {
    const releases = parseChangelog(changelog);
    expect(releases.length).toBeGreaterThan(0);
    expect(releases[0].sections[0].items[0]).not.toMatch(/\]\(|https?:/);
  });

  it('traductions fidèles au changelog : mêmes sections, autant d’éléments', () => {
    const emoji = (title: string) => [...title][0];
    const latest = RELEASES[0]?.version ?? '0.0.0';
    const shape = (r: (typeof RELEASES)[number]) =>
      r.sections.map((s) => [emoji(s.title), s.items.length]);
    for (const [language, list = []] of Object.entries(TRANSLATED_RELEASES)) {
      expect(list.length, language).toBeGreaterThan(0);
      for (const release of list) {
        const original = RELEASES.find((r) => r.version === release.version);
        if (!original) {
          // Traduite d'avance : seulement une version à venir.
          expect(
            compareVersions(release.version, latest),
            `${language} ${release.version}`,
          ).toBeGreaterThan(0);
          continue;
        }
        expect(shape(release), `${language} ${release.version}`).toEqual(shape(original));
      }
    }
  });

  it('liens des versions jusqu’à la 0.4.0 vers loginu-archive (historique réécrit)', () => {
    const links = (markdown: string) =>
      [
        ...markdown.matchAll(
          /https:\/\/github\.com\/MrBiggleux\/[\w.-]+\/(?:issues|pull|commit)\/\w+/g,
        ),
      ].map((m) => m[0]);
    const old = (markdown: string) => {
      // Sections des versions jusqu'à la 0.4.0 : de leur titre à la fin du fichier.
      const start = markdown.search(/^## \[?0\.4\.0\b/m);
      return start < 0 ? '' : markdown.slice(start);
    };
    for (const markdown of [changelog, changelogFr]) {
      const found = links(old(markdown));
      expect(found.length).toBeGreaterThan(0);
      for (const link of found) expect(link).toMatch(/\/MrBiggleux\/loginu-archive\//);
    }
  });

  it('montre la traduction, sinon l’original', () => {
    const original = parseChangelog(sample);
    const fr = parseChangelog(
      '## 0.3.0\n\n### ✨ Nouveautés\n\n* tri des colonnes\n* **sql:** exécution',
      ' : ',
    );
    const shown = releasesIn('fr', original, { fr });
    expect(shown[0]).toMatchObject({ version: '0.3.0', date: '2026-11-02' });
    expect(shown[0].sections[0].items).toEqual(['tri des colonnes', 'sql : exécution']);
    expect(shown[1]).toMatchObject({ version: '0.1.0', untranslated: true });
    expect(releasesIn('en', original, { fr })).toBe(original);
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
