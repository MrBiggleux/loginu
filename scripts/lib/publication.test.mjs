import { describe, expect, it } from 'vitest';
import {
  analyserCommit,
  comparerVersions,
  depotGitHub,
  gabarit,
  entreeHistorique,
  fusionnerHistorique,
  versionsDuChangelog,
  estInstallateur,
  notesDepuisCommits,
  porteLaVersion,
  refuseeParMsi,
  sectionDuChangelog,
} from './publication.mjs';

describe('publication locale', () => {
  it('lit les messages Conventional Commits', () => {
    expect(analyserCommit('feat(import): archives .backup')).toEqual({
      type: 'feat',
      portee: 'import',
      important: false,
      description: 'archives .backup',
    });
    expect(analyserCommit('fix!: format changé')?.important).toBe(true);
    expect(analyserCommit('refactor: x', 'texte\n\nBREAKING CHANGE: y')?.important).toBe(true);
    expect(analyserCommit('Merge branch main')).toBeNull();
  });

  it('notes par rubrique, sans types cachés, releases ni doublons', () => {
    const notes = notesDepuisCommits([
      { sujet: 'feat(oracle): connexion en SYSDBA', corps: '' },
      { sujet: 'fix(connexions): chaîne gardée', corps: '' },
      { sujet: 'chore(main): release 0.1.0', corps: '' },
      { sujet: 'ci: cache npm', corps: '' },
      { sujet: 'feat: accueil en liste', corps: '' },
      { sujet: 'feat: accueil en liste', corps: '' },
      { sujet: 'feat(api)!: nouveau format', corps: '' },
      { sujet: 'Merge pull request #3', corps: '' },
    ]);
    expect(notes).toBe(
      [
        '### ⚠️ Changements importants',
        '',
        '* **api:** nouveau format',
        '',
        '### ✨ Nouveautés',
        '',
        '* **oracle:** connexion en SYSDBA',
        '* accueil en liste',
        '* **api:** nouveau format',
        '',
        '### 🐛 Corrections',
        '',
        '* **connexions:** chaîne gardée',
      ].join('\n'),
    );
    expect(notesDepuisCommits([{ sujet: 'ci: rien', corps: '' }])).toBe('');
  });

  it('section du CHANGELOG de release-please', () => {
    const changelog = [
      '# Changelog',
      '',
      '## [0.3.0](https://github.com/x/y/compare/v0.2.0...v0.3.0) (2026-10-24)',
      '',
      '',
      '### ✨ Nouveautés',
      '',
      '* menu enrichi ([#25](https://github.com/x/y/issues/25)) ([81bdbe5](https://github.com/x/y/commit/81bdbe5db04e))',
      '',
      '## 0.2.0 (2026-10-23)',
      '',
      '* **moteur:** libgit2',
    ].join('\n');
    expect(sectionDuChangelog(changelog, '0.3.0')).toBe(
      '### ✨ Nouveautés\n\n* menu enrichi (#25)',
    );
    expect(sectionDuChangelog(changelog, '0.2.0')).toBe('* **moteur:** libgit2');
    expect(sectionDuChangelog(changelog, '0.2')).toBeNull();
    expect(sectionDuChangelog(changelog, '0.4.0')).toBeNull();
  });

  it('installateurs et version dans leur nom', () => {
    const noms = [
      'Datanuki_0.2.0-beta.1_x64-setup.exe',
      'Datanuki_0.2.0_x64_fr-FR.msi',
      'Datanuki_0.2.0_aarch64.dmg',
      'Datanuki_0.2.0_amd64.AppImage',
      'datanuki_0.2.0_amd64.deb',
      'Datanuki-0.2.0~beta.1-1.x86_64.rpm',
      'Datanuki_0.2.0_x64-setup.exe.sig',
      'Galerisu-0.4.0-portable.zip',
      'Datanuki.app.tar.gz',
      'datanuki.exe',
      'sources.zip',
    ];
    expect(noms.filter(estInstallateur)).toEqual([...noms.slice(0, 6), noms[7]]);
    expect(porteLaVersion('Datanuki-0.2.0~beta.1-1.x86_64.rpm', '0.2.0-beta.1')).toBe(true);
    expect(porteLaVersion('Datanuki_0.1.0_x64-setup.exe', '0.2.0')).toBe(false);
  });

  it('préversions refusées par le MSI', () => {
    expect(refuseeParMsi('0.2.0')).toBe(false);
    expect(refuseeParMsi('0.2.0-1')).toBe(false);
    expect(refuseeParMsi('0.2.0-beta.1')).toBe(true);
  });

  it('historique : versions du CHANGELOG, fusion et ordre', () => {
    expect(
      versionsDuChangelog(
        '# Changelog\n\n## [0.3.0](https://x/compare/v0.2.0...v0.3.0) (2026-10-24)\n\n* a\n\n## 0.2.0 (2026-10-23)\n\n## 0.1.0-beta.1\n',
      ),
    ).toEqual([
      { version: '0.3.0', date: '2026-10-24' },
      { version: '0.2.0', date: '2026-10-23' },
      { version: '0.1.0-beta.1', date: '' },
    ]);
    expect(entreeHistorique('0.2.0-beta.1', '2026-10-27', '* x')).toEqual({
      version: '0.2.0-beta.1',
      date: '2026-10-27',
      prerelease: true,
      notes: '* x',
    });
    const existant = [
      entreeHistorique('0.1.0', '2026-10-01', 'ancienne'),
      entreeHistorique('0.2.0-beta.1', '2026-10-20', 'avant'),
      { version: 'pas une version' },
    ];
    const fusion = fusionnerHistorique(existant, [
      entreeHistorique('0.2.0-beta.1', '2026-10-27', 'après'),
      entreeHistorique('0.2.0', '2026-10-28', 'finale'),
      entreeHistorique('0.10.0', '2026-11-01', 'dix'),
    ]);
    expect(fusion.map((e) => [e.version, e.notes])).toEqual([
      ['0.10.0', 'dix'],
      ['0.2.0', 'finale'],
      ['0.2.0-beta.1', 'après'],
      ['0.1.0', 'ancienne'],
    ]);
    expect(fusionnerHistorique(null, [])).toEqual([]);
    expect(comparerVersions('1.0.0', '1.0.0-rc.1')).toBeGreaterThan(0);
  });

  it('réglages : gabarits et dépôt GitHub', () => {
    expect(gabarit('v{version}', { version: '1.2.0' })).toBe('v1.2.0');
    expect(gabarit('Galerisu-{version}-portable.zip {inconnu}', { version: '0.4.0' })).toBe(
      'Galerisu-0.4.0-portable.zip {inconnu}',
    );
    expect(depotGitHub('https://github.com/MrBiggleux/datanuki.git')).toBe('MrBiggleux/datanuki');
    expect(depotGitHub('git@github.com:MrBiggleux/gitsune.git')).toBe('MrBiggleux/gitsune');
    expect(depotGitHub('http://127.0.0.1:1234/git/MrBiggleux/x')).toBeNull();
  });
});
