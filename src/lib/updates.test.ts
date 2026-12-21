import { describe, expect, it } from 'vitest';
import {
  CHECK_EVERY_MS,
  checkDue,
  isBusy,
  progressRatio,
  releaseDate,
  releaseUrl,
  updateNotice,
  updateReleases,
} from './updates';
import type { AppUpdateInfo } from './types';

const info = (patch: Partial<AppUpdateInfo> = {}): AppUpdateInfo => ({
  version: '0.6.0',
  currentVersion: '0.4.0',
  date: '2026-12-22T10:00:00Z',
  notes: null,
  changelog: null,
  translation: null,
  ...patch,
});

const CHANGELOG = `# Changelog

## [0.6.0](https://github.com/MrBiggleux/loginu/compare/v0.5.0...v0.6.0) (2026-12-22)


### ✨ New features

* **timeline:** zoom ([abc1234](https://github.com/MrBiggleux/loginu/commit/abc1234))

## [0.5.0](https://github.com/MrBiggleux/loginu/compare/v0.4.0...v0.5.0) (2026-12-21)


### ✨ New features

* automatic updates ([#30](https://github.com/MrBiggleux/loginu/issues/30))


### 🐛 Fixes

* **url:** resume ([def5678](https://github.com/MrBiggleux/loginu/commit/def5678))

## [0.4.0](https://github.com/MrBiggleux/loginu/compare/v0.3.0...v0.4.0) (2026-11-25)


### ✨ New features

* older
`;

const FRENCH = `# Changelog (français)

## 0.7.0

### ✨ Nouveautés

* d'avance

## [0.5.0](https://github.com/MrBiggleux/loginu/compare/v0.4.0...v0.5.0) (2026-12-21)

### ✨ Nouveautés

* mises à jour automatiques

### 🐛 Corrections

* **url:** reprise
`;

describe('mises à jour automatiques', () => {
  it('vérification due au lancement, puis toutes les six heures', () => {
    expect(checkDue(null, 1000)).toBe(true);
    expect(checkDue(1000, 1000 + CHECK_EVERY_MS - 1)).toBe(false);
    expect(checkDue(1000, 1000 + CHECK_EVERY_MS)).toBe(true);
  });

  it('étapes pendant lesquelles rien d’autre ne part', () => {
    expect(isBusy('checking')).toBe(true);
    expect(isBusy('downloading')).toBe(true);
    expect(isBusy('installing')).toBe(true);
    expect(isBusy('ready')).toBe(false);
    expect(isBusy('failed')).toBe(false);
  });

  it('avancement borné, inconnu sans taille annoncée', () => {
    expect(progressRatio(null)).toBeNull();
    expect(progressRatio({ received: 10, total: null })).toBeNull();
    expect(progressRatio({ received: 0, total: 0 })).toBeNull();
    expect(progressRatio({ received: 50, total: 200 })).toBe(0.25);
    expect(progressRatio({ received: 300, total: 200 })).toBe(1);
  });

  it('pastille : version ignorée muette, sauf une fois le téléchargement lancé', () => {
    expect(updateNotice('available', null, null)).toBe('none');
    expect(updateNotice('available', info(), null)).toBe('available');
    expect(updateNotice('available', info(), '0.6.0')).toBe('none');
    expect(updateNotice('available', info(), '0.5.0')).toBe('available');
    expect(updateNotice('downloading', info(), '0.6.0')).toBe('downloading');
    expect(updateNotice('ready', info(), null)).toBe('ready');
    expect(updateNotice('installing', info(), null)).toBe('ready');
    expect(updateNotice('upToDate', info(), null)).toBe('none');
  });

  it('date de publication lisible, vide si absente ou illisible', () => {
    expect(releaseDate('fr', null)).toBe('');
    expect(releaseDate('fr', 'pas une date')).toBe('');
    expect(releaseDate('en', '2026-12-22T10:00:00Z')).toContain('2026');
    expect(releaseUrl('0.6.0')).toBe('https://github.com/MrBiggleux/loginu/releases/tag/v0.6.0');
  });

  it('notes des versions sautées, traduites quand elles le sont', () => {
    const fr = updateReleases(info({ changelog: CHANGELOG, translation: FRENCH }), 'fr');
    expect(fr.map((r) => r.version)).toEqual(['0.6.0', '0.5.0']);
    // 0.6.0 pas encore traduite : en anglais, signalée ; 0.5.0 traduite, date de l'original.
    expect(fr[0]).toMatchObject({ untranslated: true, date: '2026-12-22' });
    expect(fr[0].sections[0].items).toEqual(['timeline: zoom']);
    expect(fr[1].untranslated).toBeUndefined();
    expect(fr[1].date).toBe('2026-12-21');
    expect(fr[1].sections.map((s) => s.items)).toEqual([
      ['mises à jour automatiques'],
      ['url : reprise'],
    ]);

    const en = updateReleases(info({ changelog: CHANGELOG, currentVersion: '0.5.0' }), 'en');
    expect(en.map((r) => r.version)).toEqual(['0.6.0']);
    expect(en[0].untranslated).toBeUndefined();
  });

  it('texte de la release à défaut de changelog', () => {
    const notes = '### ✨ New features\n\n* **timeline:** zoom';
    expect(updateReleases(info({ notes }), 'en')).toEqual([
      {
        version: '0.6.0',
        date: null,
        sections: [{ title: '✨ New features', items: ['timeline: zoom'] }],
        untranslated: false,
      },
    ]);
    // Changelog sans la version annoncée (release publiée à la main) : le texte de la release.
    const fallback = updateReleases(info({ notes, changelog: '# Changelog\n' }), 'fr');
    expect(fallback.map((r) => [r.version, r.untranslated])).toEqual([['0.6.0', true]]);
    expect(updateReleases(info(), 'fr')).toEqual([]);
  });
});
