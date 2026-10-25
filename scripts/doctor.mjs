#!/usr/bin/env node
// Vérifie les prérequis de l'application de bureau avant `tauri dev` / `tauri build`, avec
// un message clair à la place des erreurs de Tauri CLI (par exemple une panique sur
// `Option::unwrap()` quand rustup n'a pas de toolchain).
//
//   npm run doctor

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const problems = [];

const run = (command, args) => {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  const missing = result.error?.code === 'ENOENT';
  return { ok: result.status === 0, missing, out: result.stdout ?? '', err: result.stderr ?? '' };
};

const [major] = process.versions.node.split('.').map(Number);
if (major < 22) {
  problems.push(
    `Node.js ${process.versions.node} : la version 22 ou plus est requise (https://nodejs.org).`,
  );
}

const rustc = run('rustc', ['-vV']);
const host = rustc.out.match(/^host:\s*(\S+)/m)?.[1];
if (!host) {
  if (/no default is configured|could not choose a version/i.test(rustc.err)) {
    problems.push(
      'rustup est installé, mais sans toolchain Rust. Lancez :\n' +
        '      rustup default stable\n' +
        '    puis relancez la commande.',
    );
  } else if (rustc.missing) {
    problems.push(
      'Rust est introuvable : installez-le depuis https://rustup.rs, puis rouvrez le terminal.',
    );
  } else {
    problems.push(`« rustc -vV » a échoué :\n${indent(rustc.err || rustc.out)}`);
  }
} else if (!run('cargo', ['--version']).ok) {
  problems.push('cargo est introuvable : réinstallez Rust depuis https://rustup.rs.');
}

// Les dépendances npm : sans elles, le shell répond seulement « 'tauri' n'est pas reconnu »
// (Windows) ou « tauri: not found », sans dire qu'il manque un `npm install`.
const root = fileURLToPath(new URL('..', import.meta.url));
const shim = join(
  root,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'tauri.cmd' : 'tauri',
);
if (!existsSync(shim)) {
  const omitDev =
    process.env.NODE_ENV === 'production' || /\bdev\b/.test(process.env.npm_config_omit ?? '');
  problems.push(
    omitDev
      ? 'Les dépendances de développement (dont Tauri CLI) ne sont pas installées : npm les omet\n' +
          '    (NODE_ENV=production ou « omit=dev » dans la configuration npm). Lancez :\n' +
          '      npm install --include=dev'
      : existsSync(join(root, 'node_modules'))
        ? 'Tauri CLI est introuvable dans node_modules (dossier installé depuis un autre système,\n' +
          '    WSL par exemple, ou installation interrompue). Supprimez node_modules, puis lancez :\n' +
          '      npm install'
        : 'Les dépendances npm ne sont pas installées. Lancez :\n      npm install',
  );
} else {
  // Le paquet natif propre au système (@tauri-apps/cli-win32-x64-msvc…) peut manquer même
  // quand le raccourci existe.
  const cli = run(process.execPath, [
    join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js'),
    '--version',
  ]);
  if (!cli.ok) {
    problems.push(
      'Tauri CLI ne démarre pas (paquet natif du système absent ?). Supprimez node_modules,\n' +
        `    puis lancez « npm install » :\n${indent(cli.err || cli.out)}`,
    );
  }
}

if (problems.length > 0) {
  console.error('\nLoginu ne peut pas démarrer, il manque des prérequis :\n');
  for (const problem of problems) console.error(`  • ${problem}\n`);
  console.error(
    'Voir aussi les dépendances système de Tauri : https://tauri.app/start/prerequisites/\n' +
      '(sous Windows : « Build Tools for Visual Studio », charge de travail « Développement Desktop en C++ », et WebView2).\n',
  );
  process.exit(1);
}

function indent(text) {
  return text
    .trim()
    .split('\n')
    .slice(0, 6)
    .map((line) => `      ${line}`)
    .join('\n');
}
