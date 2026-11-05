#!/usr/bin/env node
/**
 * Publication locale d'une version, sans compilation sur GitHub Actions : compile
 * l'application sur ce poste et prépare le dossier attendu par le site du Bestiaire
 * (public/telechargements/<application>/) :
 *
 *   publication/historique.json             notes de toutes les versions publiées
 *   publication/<version>/notes.md          notes de version (Markdown simple)
 *   publication/<version>/<installateurs>   tels que Tauri les produit
 *
 *   npm run publication -- [--version 0.2.0-beta.1] [--depuis v0.1.0] [--sortie dossier]
 *                          [--sans-compilation] [--notes-seules] [--bundles nsis,msi]
 *                          [--target aarch64-apple-darwin] [--release [--sans-site]]
 *
 * - Version : celle de package.json, ou `--version` (préversion comprise), passée à Tauri par
 *   un fichier de configuration : package.json n'est pas modifié.
 * - Notes : la commande `notes` des réglages s'il y en a une, sinon la section de la version
 *   dans CHANGELOG.md (release-please), sinon les commits Conventional Commits depuis le tag
 *   précédent (`--depuis` : tag ou commit de départ), rangés par rubrique.
 * - Fichiers : installateurs de ce système (un seul système par poste : compiler aussi sur les
 *   autres et réunir les dossiers ; un dossier existant est complété, pas vidé).
 *   `--sans-compilation` : reprend ceux déjà compilés pour cette version.
 * - Historique : `historique.json` à la racine du dossier de sortie, au format du site
 *   (version, date, préversion, notes ; la plus récente d'abord) : l'existant est complété,
 *   la version publiée remplacée, et les versions de CHANGELOG.md ajoutées s'il y en a un.
 * - `--sortie` : dossier des versions, par exemple directement
 *   `../bestiaire/public/telechargements/<application>`.
 * - `--release` : publie aussi la version sur GitHub (GitHub CLI `gh` connecté, commit déjà
 *   poussé) : release créée avec ses installateurs et ses notes (préversion si la version en
 *   est une), ou installateurs ajoutés à une release existante (release-please) ; le workflow
 *   de release ne recompile pas une release qui a déjà ses installateurs. Le site du Bestiaire
 *   est ensuite prévenu (`release-publiee`) et se republie avec elle, sauf `--sans-site`.
 *
 * Réglages propres à l'application, facultatifs : section `publication` de package.json.
 *   application   identifiant sur le site (défaut : productName de tauri.conf.json en minuscules)
 *   compilation   commandes de compilation, `{version}` remplacé (défaut : `tauri build`)
 *   archives      [{ "dossier": …, "nom": … }] dossiers à livrer en .zip (version portable)
 *   notes         commande qui écrit les notes sur sa sortie (`{version}` remplacé)
 *   tag           tag des versions (défaut : `v{version}`)
 *   site          dépôt du site à prévenir (défaut : MrBiggleux/bestiaire ; vide : aucun)
 *
 * Script commun aux applications de la suite (Datanuki, Gitsune, Makeneko, Loginu,
 * Snapitachi, Galerisu) : le corriger dans toutes.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  MOTIF_VERSION,
  depotGitHub,
  entreeHistorique,
  estInstallateur,
  fusionnerHistorique,
  gabarit,
  notesDepuisCommits,
  porteLaVersion,
  refuseeParMsi,
  sectionDuChangelog,
  versionsDuChangelog,
} from './lib/publication.mjs';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const windows = process.platform === 'win32';

const { values: options } = parseArgs({
  options: {
    version: { type: 'string' },
    depuis: { type: 'string' },
    sortie: { type: 'string', default: 'publication' },
    'sans-compilation': { type: 'boolean', default: false },
    'notes-seules': { type: 'boolean', default: false },
    bundles: { type: 'string' },
    target: { type: 'string' },
    release: { type: 'boolean', default: false },
    'sans-site': { type: 'boolean', default: false },
    aide: { type: 'boolean', short: 'h', default: false },
  },
});

if (options.aide) {
  const source = await readFile(fileURLToPath(import.meta.url), 'utf8');
  console.log(/\/\*\*([\s\S]*?)\*\//.exec(source)[1].replace(/^ \* ?/gm, ''));
  process.exit(0);
}

/** Commande git dans le dépôt ; `null` si elle échoue (tag absent…). */
function git(...args) {
  try {
    return execFileSync('git', args, { cwd: racine, encoding: 'utf8', stdio: 'pipe' }).trim();
  } catch {
    return null;
  }
}

/** Commande GitHub CLI ; `muette` : `null` en cas d'échec au lieu d'une erreur. */
function gh(args, { muette = false } = {}) {
  try {
    return execFileSync('gh', args, {
      cwd: racine,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', muette ? 'pipe' : 'inherit'],
    }).trim();
  } catch (erreur) {
    if (muette) return null;
    throw new Error(
      `gh ${args.slice(0, 2).join(' ')} : échec${erreur.code === 'ENOENT' ? ' (GitHub CLI absent)' : ''}.`,
    );
  }
}

/** Commande du shell (réglages : compilation, notes) ; sortie affichée ou renvoyée. */
function shell(commande, { capture = false } = {}) {
  console.log(`> ${commande}`);
  const resultat = spawnSync(commande, {
    cwd: racine,
    shell: true,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  });
  if (resultat.status !== 0) throw new Error(`Échec : ${commande}`);
  return capture ? resultat.stdout.trim() : '';
}

/** Réglages de l'application : section `publication` de package.json, valeurs par défaut. */
async function reglagesDe(paquet) {
  let produit = paquet.name;
  try {
    const conf = JSON.parse(
      await readFile(path.join(racine, 'src-tauri', 'tauri.conf.json'), 'utf8'),
    );
    produit = conf.productName || produit;
  } catch {
    // Pas de configuration Tauri lisible : nom du paquet.
  }
  return {
    produit,
    application: produit.toLowerCase(),
    compilation: null,
    archives: [],
    notes: null,
    tag: 'v{version}',
    site: 'MrBiggleux/bestiaire',
    ...paquet.publication,
  };
}

/**
 * Notes de version : commande des réglages, sinon CHANGELOG.md, sinon commits depuis le tag
 * précédent.
 */
async function notesDe(version, reglages) {
  if (reglages.notes) {
    try {
      const notes = shell(gabarit(reglages.notes, { version }), { capture: true });
      if (notes) {
        console.log('Notes : commande des réglages.');
        return notes;
      }
      console.warn('Attention : la commande des notes n’a rien écrit.');
    } catch (erreur) {
      console.warn(`Attention : ${erreur.message} ; notes tirées des commits.`);
    }
  }
  const changelog = path.join(racine, 'CHANGELOG.md');
  if (existsSync(changelog)) {
    const section = sectionDuChangelog(await readFile(changelog, 'utf8'), version);
    if (section) {
      console.log(`Notes : section ${version} de CHANGELOG.md.`);
      return section;
    }
  }
  // Fin : le tag de la version s'il existe déjà, sinon l'état actuel.
  const tag = gabarit(reglages.tag, { version });
  const fin = git('rev-parse', '-q', '--verify', `refs/tags/${tag}`) ? tag : 'HEAD';
  const debut =
    options.depuis ??
    git(
      'describe',
      '--tags',
      '--abbrev=0',
      '--match',
      gabarit(reglages.tag, { version: '*' }),
      '--exclude',
      tag,
      fin,
    );
  const plage = debut ? `${debut}..${fin}` : fin;
  const journal = git('log', '--no-merges', '--format=%s%x1f%b%x1e', plage);
  if (journal === null) throw new Error(`Historique illisible (${plage}) : --depuis à vérifier.`);
  const commits = journal
    .split('\x1e')
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => {
      const [sujet, corps = ''] = c.split('\x1f');
      return { sujet, corps };
    });
  console.log(
    `Notes : ${commits.length} commit(s) ${debut ? `depuis ${debut}` : 'depuis le début (aucun tag)'}.`,
  );
  return notesDepuisCommits(commits) || '* Maintenance et corrections mineures.';
}

/**
 * Date d'une version (AAAA-MM-JJ) : celle de son tag s'il existe, sinon celle de CHANGELOG.md,
 * sinon aujourd'hui.
 */
function dateDe(tag, duChangelog) {
  const duTag = git('log', '-1', '--format=%cs', `refs/tags/${tag}`);
  if (duTag) return duTag;
  if (duChangelog) return duChangelog;
  const maintenant = new Date();
  const deux = (n) => String(n).padStart(2, '0');
  return `${maintenant.getFullYear()}-${deux(maintenant.getMonth() + 1)}-${deux(maintenant.getDate())}`;
}

/**
 * `historique.json` du dossier de l'application : l'existant complété des versions de
 * CHANGELOG.md, puis la version publiée (qui remplace une entrée de même version).
 */
async function ecrireHistorique(dossierApp, version, notes, reglages) {
  const chemin = path.join(dossierApp, 'historique.json');
  let existant = [];
  if (existsSync(chemin)) {
    try {
      existant = JSON.parse(await readFile(chemin, 'utf8'));
    } catch {
      console.warn(`Attention : ${chemin} illisible, réécrit.`);
    }
  }
  const changelogPath = path.join(racine, 'CHANGELOG.md');
  const changelog = existsSync(changelogPath) ? await readFile(changelogPath, 'utf8') : '';
  const versions = versionsDuChangelog(changelog);
  const duChangelog = versions
    .filter((v) => v.version !== version)
    .map((v) =>
      entreeHistorique(v.version, v.date, sectionDuChangelog(changelog, v.version) ?? ''),
    );
  const historique = fusionnerHistorique(fusionnerHistorique(duChangelog, existant), [
    entreeHistorique(
      version,
      dateDe(gabarit(reglages.tag, { version }), versions.find((v) => v.version === version)?.date),
      notes,
    ),
  ]);
  await writeFile(chemin, `${JSON.stringify(historique, null, 2)}\n`);
  return historique.length;
}

/** Fichiers sous un dossier, récursivement. */
async function fichiersSous(dossier) {
  if (!existsSync(dossier)) return [];
  const out = [];
  for (const entree of await readdir(dossier, { withFileTypes: true })) {
    const chemin = path.join(dossier, entree.name);
    if (entree.isDirectory()) out.push(...(await fichiersSous(chemin)));
    else out.push(chemin);
  }
  return out;
}

/**
 * Dossiers `bundle` de Tauri : `target/release/bundle` et `target/<cible>/release/bundle`,
 * à la racine (espace de travail Cargo) ou dans `src-tauri/`.
 */
async function dossiersBundle() {
  const dossiers = [];
  for (const target of [path.join(racine, 'target'), path.join(racine, 'src-tauri', 'target')]) {
    if (!existsSync(target)) continue;
    dossiers.push(path.join(target, 'release', 'bundle'));
    for (const entree of await readdir(target, { withFileTypes: true }))
      if (entree.isDirectory()) dossiers.push(path.join(target, entree.name, 'release', 'bundle'));
  }
  return dossiers.filter(existsSync);
}

/** Compile les installateurs de ce système : commandes des réglages, sinon `tauri build`. */
async function compiler(version, versionDuPaquet, reglages) {
  if (reglages.compilation) {
    if (version !== versionDuPaquet)
      throw new Error(
        `Version ${version} différente de package.json (${versionDuPaquet}) : la changer d'abord` +
          ' (compilation propre à l’application).',
      );
    for (const commande of reglages.compilation) shell(gabarit(commande, { version }));
    return;
  }
  const args = ['run', 'tauri', '--', 'build'];
  if (version !== versionDuPaquet) {
    // Version passée à Tauri sans toucher à package.json.
    const config = path.join(racine, 'target', 'publication', 'version.tauri.json');
    await mkdir(path.dirname(config), { recursive: true });
    await writeFile(config, JSON.stringify({ version }));
    args.push('--config', config);
  }
  let bundles = options.bundles;
  if (!bundles && windows && refuseeParMsi(version)) {
    console.log(`Préversion ${version} : pas d'installateur MSI (WiX), seulement NSIS.`);
    bundles = 'nsis';
  }
  if (bundles) args.push('--bundles', bundles);
  if (options.target) args.push('--target', options.target);
  console.log(`> npm ${args.join(' ')}`);
  const resultat = spawnSync('npm', args, { cwd: racine, stdio: 'inherit', shell: windows });
  if (resultat.status !== 0) throw new Error('Compilation échouée.');
}

/** Dossier livré en .zip (version portable) : PowerShell sous Windows, `zip` ailleurs. */
function zipper(dossier, fichier) {
  const resultat = windows
    ? spawnSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          `Compress-Archive -Path '${path.join(dossier, '*')}' -DestinationPath '${fichier}' -Force`,
        ],
        { stdio: 'inherit' },
      )
    : spawnSync('zip', ['-qr', fichier, '.'], { cwd: dossier, stdio: 'inherit' });
  if (resultat.status !== 0) throw new Error(`Archive impossible : ${fichier}`);
}

/**
 * Release GitHub de la version : créée en brouillon avec ses installateurs puis publiée (le
 * tag n'existe qu'à la publication, quand les installateurs sont déjà là), ou complétée si
 * elle existe déjà ; puis le site du Bestiaire est prévenu.
 */
function publierRelease(version, dossier, fichiers, reglages) {
  const depot = depotGitHub(git('remote', 'get-url', 'origin') ?? '');
  if (!depot) throw new Error('Dépôt GitHub introuvable (remote « origin »).');
  const tag = gabarit(reglages.tag, { version });
  const commit = git('rev-parse', 'HEAD');
  if (!gh(['api', `repos/${depot}/commits/${commit}`, '--jq', '.sha'], { muette: true }))
    throw new Error(`Le commit ${commit.slice(0, 7)} n'est pas sur GitHub : le pousser d'abord.`);
  const chemins = fichiers.map((nom) => path.join(dossier, nom));
  const existante = gh(
    ['release', 'view', tag, '-R', depot, '--json', 'isDraft', '--jq', '.isDraft'],
    {
      muette: true,
    },
  );
  if (existante !== null) {
    console.log(`Release ${tag} existante : installateurs ajoutés.`);
    if (chemins.length) gh(['release', 'upload', tag, ...chemins, '--clobber', '-R', depot]);
  } else {
    console.log(`Release ${tag} : création.`);
    gh([
      'release',
      'create',
      tag,
      ...chemins,
      '-R',
      depot,
      '--draft',
      '--target',
      commit,
      '--title',
      `${reglages.produit} ${version}`,
      '--notes-file',
      path.join(dossier, 'notes.md'),
      ...(version.includes('-') ? ['--prerelease'] : []),
    ]);
  }
  if (existante !== 'false') gh(['release', 'edit', tag, '-R', depot, '--draft=false']);
  console.log(`Release publiée : https://github.com/${depot}/releases/tag/${tag}`);
  if (reglages.site && !options['sans-site']) {
    gh(['api', `repos/${reglages.site}/dispatches`, '-f', 'event_type=release-publiee']);
    console.log(`Site prévenu : ${reglages.site} se republie.`);
  }
}

async function main() {
  const paquet = JSON.parse(await readFile(path.join(racine, 'package.json'), 'utf8'));
  const reglages = await reglagesDe(paquet);
  const version = (options.version ?? paquet.version).replace(/^v/, '');
  if (!MOTIF_VERSION.test(version))
    throw new Error(`Version invalide : ${version} (attendu : 1.2.3 ou 1.2.3-beta.1).`);

  const dossierApp = path.resolve(racine, options.sortie);
  const dossier = path.join(dossierApp, version);
  await mkdir(dossier, { recursive: true });
  const notes = await notesDe(version, reglages);
  await writeFile(path.join(dossier, 'notes.md'), `${notes}\n`);
  const versions = await ecrireHistorique(dossierApp, version, notes, reglages);

  let copies = [];
  if (!options['notes-seules']) {
    const debut = Date.now();
    const compile = !options['sans-compilation'];
    if (compile) await compiler(version, paquet.version, reglages);
    // Compilés à l'instant, ou déjà là et au nom de la version.
    for (const bundle of await dossiersBundle()) {
      for (const fichier of await fichiersSous(bundle)) {
        const nom = path.basename(fichier);
        if (!estInstallateur(nom) || !porteLaVersion(nom, version)) continue;
        if (compile && (await stat(fichier)).mtimeMs < debut - 1000) continue;
        await copyFile(fichier, path.join(dossier, nom));
        copies.push(nom);
      }
    }
    for (const archive of reglages.archives) {
      const source = path.resolve(racine, gabarit(archive.dossier, { version }));
      if (!existsSync(source)) {
        console.warn(`Attention : ${path.relative(racine, source)} absent, pas d'archive.`);
        continue;
      }
      const nom = gabarit(archive.nom, { version });
      zipper(source, path.join(dossier, nom));
      copies.push(nom);
    }
    copies = [...new Set(copies)].sort();
    if (copies.length === 0)
      console.warn(
        `Attention : aucun installateur ${version} trouvé dans target/…/release/bundle.`,
      );
  }

  const relatif = path.relative(process.cwd(), dossier) || dossier;
  console.log(
    `\nhistorique.json : ${versions} version(s) → ${path.relative(process.cwd(), dossierApp) || '.'}`,
  );
  console.log(`${reglages.application} ${version} → ${relatif}`);
  console.log('  notes.md');
  for (const nom of copies) console.log(`  ${nom}`);

  if (options.release) {
    if (copies.length === 0) throw new Error('Aucun installateur : pas de release.');
    publierRelease(version, dossier, copies, reglages);
  } else {
    console.log(
      `\nSite du Bestiaire : copier ce dossier et historique.json dans` +
        ` public/telechargements/${reglages.application}/ puis \`npm run manifeste\`` +
        ' (ou les y écrire avec --sortie), ou publier la release avec --release.',
    );
  }
}

main().catch((erreur) => {
  console.error(erreur.message ?? erreur);
  process.exit(1);
});
