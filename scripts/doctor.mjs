#!/usr/bin/env node
// Vérifie les prérequis de l'application de bureau avant `tauri dev` / `tauri build`, avec
// un message clair à la place des erreurs de Tauri CLI (par exemple une panique sur
// `Option::unwrap()` quand rustup n'a pas de toolchain).
//
//   npm run doctor

import { spawnSync } from 'node:child_process';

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

if (problems.length > 0) {
  console.error('\nLoggy ne peut pas démarrer, il manque des prérequis :\n');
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
