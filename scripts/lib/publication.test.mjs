import { describe, expect, it } from 'vitest';
import {
  analyserCommit,
  architectureTauri,
  cleDeSignature,
  estArtefactMiseAJour,
  nomMiseAJour,
  comparerVersions,
  depotGitHub,
  gabarit,
  entreeHistorique,
  fusionnerHistorique,
  versionsDuChangelog,
  estInstallateur,
  nomSignature,
  notesDepuisCommits,
  porteLaVersion,
  refuseeParMsi,
  sectionDuChangelog,
  signatureDesMisesAJour,
  versionDeCargo,
  versionDuPaquet,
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
    expect(
      gabarit('Galerisu-{version}-portable.zip {inconnu}', {
        version: '0.4.0',
      }),
    ).toBe('Galerisu-0.4.0-portable.zip {inconnu}');
    expect(depotGitHub('https://github.com/MrBiggleux/datanuki.git')).toBe('MrBiggleux/datanuki');
    expect(depotGitHub('git@github.com:MrBiggleux/gitsune.git')).toBe('MrBiggleux/gitsune');
    expect(depotGitHub('http://127.0.0.1:1234/git/MrBiggleux/x')).toBeNull();
  });

  it('reconnaît et nomme les fichiers du programme de mise à jour', () => {
    expect(estArtefactMiseAJour('Kagiryu_0.2.0_x64-setup.exe.sig')).toBe(true);
    expect(estArtefactMiseAJour('Kagiryu.app.tar.gz')).toBe(true);
    expect(estArtefactMiseAJour('Kagiryu_0.2.0_aarch64.dmg')).toBe(false);
    expect(nomMiseAJour('Kagiryu.app.tar.gz', '0.2.0', 'aarch64')).toBe(
      'Kagiryu_0.2.0_aarch64.app.tar.gz',
    );
    expect(nomMiseAJour('Kagiryu.app.tar.gz.sig', '0.2.0-beta.1', 'universal')).toBe(
      'Kagiryu_0.2.0-beta.1_universal.app.tar.gz.sig',
    );
    expect(nomMiseAJour('Kagiryu_0.2.0_x64-setup.exe.sig', '0.2.0', 'x64')).toBe(
      'Kagiryu_0.2.0_x64-setup.exe.sig',
    );
    expect(architectureTauri('universal-apple-darwin', 'x64')).toBe('universal');
    expect(architectureTauri('x86_64-apple-darwin', 'arm64')).toBe('x64');
    expect(architectureTauri(undefined, 'arm64')).toBe('aarch64');
  });

  it('écrit la version dans package.json et Cargo.toml', () => {
    const paquet =
      '{\n  "name": "gitsune",\n  "version": "0.4.0",\n  "dependencies": {\n    "x": { "version": "1.0.0" }\n  }\n}\n';
    expect(versionDuPaquet(paquet, '0.5.0-beta.1')).toBe(paquet.replace('0.4.0', '0.5.0-beta.1'));
    expect(versionDuPaquet('{}', '1.0.0')).toBeNull();

    const espace = [
      '[workspace]',
      'members = ["a"]',
      '',
      '[workspace.package]',
      'version = "0.4.0" # x-release-please-version',
      '',
      '[workspace.dependencies]',
      'serde = { version = "1" }',
      'toml = "0.8"',
    ].join('\n');
    expect(versionDeCargo(espace, '0.5.0-beta.1')).toBe(
      espace.replace('"0.4.0"', '"0.5.0-beta.1"'),
    );
    const paquetCargo =
      '[package]\nname = "x"\nversion = "1.2.0"\n\n[dependencies]\nversion = "9"\n';
    expect(versionDeCargo(paquetCargo, '1.3.0')).toBe(paquetCargo.replace('1.2.0', '1.3.0'));
    // Version héritée de l'espace de travail : rien à changer dans ce fichier.
    expect(versionDeCargo('[package]\nname = "x"\nversion.workspace = true\n', '1.0.0')).toBeNull();
  });

  it('reconnaît la clé de signature fournie par contenu ou par chemin', () => {
    expect(cleDeSignature({})).toBe(false);
    expect(cleDeSignature({ TAURI_SIGNING_PRIVATE_KEY: '  ' })).toBe(false);
    expect(cleDeSignature({ TAURI_SIGNING_PRIVATE_KEY: 'dW50cnVzdGVk…' })).toBe(true);
    expect(
      cleDeSignature({
        TAURI_SIGNING_PRIVATE_KEY_PATH: '~/.tauri/app-updates.key',
      }),
    ).toBe(true);
    expect(nomSignature('Inkoi_0.2.0_x64-setup.exe')).toBe('Inkoi_0.2.0_x64-setup.exe.sig');
    // La signature n'est pas prise pour un installateur.
    expect(estInstallateur(nomSignature('Inkoi_0.2.0_amd64.deb'))).toBe(false);
  });

  it('signe les mises à jour selon les clés et les réglages', () => {
    const nom = 'GITSUNE_UPDATE_PUBKEY';
    // Sans clé ni exigence : publié sans signature, avec un avertissement.
    const sans = signatureDesMisesAJour({
      clePrivee: false,
      nomClePublique: nom,
    });
    expect(sans.signer).toBe(false);
    expect(sans.erreur).toBeUndefined();
    expect(sans.avertissement).toBeTruthy();
    expect(signatureDesMisesAJour({ clePrivee: true })).toEqual({
      signer: true,
    });
    expect(
      signatureDesMisesAJour({
        clePrivee: true,
        nomClePublique: nom,
        clePublique: 'p',
      }),
    ).toEqual({ signer: true });
    expect(
      signatureDesMisesAJour({ clePrivee: true, nomClePublique: nom }).avertissement,
    ).toContain(nom);
    // Clé publique compilée sans clé privée : l'application exigerait des signatures absentes.
    const refus = signatureDesMisesAJour({
      clePrivee: false,
      nomClePublique: nom,
      clePublique: 'p',
    });
    expect(refus.signer).toBe(false);
    expect(refus.erreur).toContain('TAURI_SIGNING_PRIVATE_KEY');
    // Réglage `signature` : refus sans clé.
    const exigee = signatureDesMisesAJour({ clePrivee: false, exigee: true });
    expect(exigee.signer).toBe(false);
    expect(exigee.erreur).toContain('--sans-signature');
    expect(signatureDesMisesAJour({ clePrivee: true, exigee: true })).toEqual({
      signer: true,
    });
  });
});
