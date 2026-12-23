#!/usr/bin/env node
// Publie le compagnon .NET (`loginu-dotnet`, avec son startup hook et l'intercepteur EF6)
// dans les ressources de l'application, pour qu'il soit livré avec elle. Sans SDK .NET,
// prévient et continue : l'application fonctionne, sans les fonctions .NET intégrées.
//
//   npm run dotnet:bundle                 (toujours)
//   node scripts/dotnet-bundle.mjs --if-missing   (seulement s'il n'est pas déjà publié)

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const output = 'src-tauri/resources/dotnet';
if (process.argv.includes('--if-missing') && existsSync(`${output}/loginu-dotnet.dll`))
  process.exit(0);

const sdk = spawnSync('dotnet', ['--list-sdks'], { encoding: 'utf8' });
if (sdk.error || sdk.status !== 0 || !sdk.stdout.trim()) {
  console.warn(
    '⚠ SDK .NET introuvable : le compagnon .NET (profileur, requêtes SQL d’EF) ne sera pas livré.\n' +
      '  Installez le SDK .NET 10 ou plus (https://dot.net), puis : npm run dotnet:bundle',
  );
  process.exit(0);
}
const publish = spawnSync(
  'dotnet',
  [
    'publish',
    'dotnet/src/Loginu.Profiler',
    '-c',
    'Release',
    '-p:UseAppHost=false',
    '-o',
    output,
    '--nologo',
  ],
  { stdio: 'inherit' },
);
process.exit(publish.status ?? 1);
