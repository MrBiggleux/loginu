#!/usr/bin/env node
// Jeu de logs fictifs volumineux pour les tests de performance (docs/PERFORMANCE.md) :
// plusieurs fichiers de formats différents (texte générique avec piles d'appels, NLog, JSON
// lignes avec traceId et durées), qui se chevauchent dans le temps et partagent des
// identifiants de corrélation, comme les journaux de plusieurs services d'une même application.
//
//   node scripts/generate-bench.mjs <dossier> [fichiers=30] [évènements par fichier=40000]
//   node scripts/generate-bench.mjs <dossier> --single 2000000   (un seul gros fichier texte)
//
// Déterministe (même graine, mêmes fichiers) ; rien n'est écrit dans le dépôt.

import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const dir = args[0];
if (!dir) {
  console.error('Usage : node scripts/generate-bench.mjs <dossier> [fichiers] [évènements]');
  process.exit(1);
}
const single = args.includes('--single');
const files = single ? 1 : Number(args[1] ?? 30);
const perFile = Number(single ? args[args.indexOf('--single') + 1] : (args[2] ?? 40000));

// Générateur pseudo-aléatoire à graine (mulberry32) : des fichiers identiques d'un essai à l'autre.
let seed = 0x5eed;
const random = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (items) => items[Math.floor(random() * items.length)];
const int = (min, max) => min + Math.floor(random() * (max - min + 1));
const pad = (n, w = 2) => String(n).padStart(w, '0');

const LEVELS = ['INFO', 'INFO', 'INFO', 'INFO', 'DEBUG', 'DEBUG', 'TRACE', 'WARN', 'ERROR'];
const SERVICES = ['commandes', 'paiements', 'stocks', 'livraisons', 'clients', 'catalogue'];
const LOGGERS = [
  'Acme.Orders.OrderService',
  'Acme.Payments.Gateway',
  'Acme.Stock.Reservation',
  'Acme.Http.RequestLogger',
  'Acme.Data.ConnectionPool',
  'Acme.Cache.Redis',
];
const USERS = ['alice', 'bob', 'chloe', 'david', 'emma', 'farid', 'gaelle', 'hugo'];
const MESSAGES = [
  () => `Commande ${int(1000, 99999)} créée pour user=${pick(USERS)} en ${int(2, 400)}ms`,
  () =>
    `GET /api/commandes/${int(1, 99999)} ${pick([200, 200, 200, 304, 404])} in ${int(1, 900)}ms`,
  () => `POST /api/paiements ${pick([201, 201, 402, 500])} in ${int(20, 2500)}ms`,
  () => `Réservation de ${int(1, 12)} articles sur l'entrepôt ${pick(['LYS', 'PAR', 'MRS'])}`,
  () => `Cache ${pick(['hit', 'miss'])} pour la clé produit:${int(1, 50000)}`,
  () => `Pool de connexions : ${int(1, 20)}/20 utilisées`,
  () =>
    `Executing command: SELECT o.Id, o.Total FROM Commandes o WHERE o.Client = @p0 -- ${int(1, 80)}ms`,
];
const ERRORS = [
  'System.InvalidOperationException: Stock insuffisant',
  'System.TimeoutException: Le serveur de paiement ne répond pas',
  'Npgsql.PostgresException: 40001: could not serialize access due to concurrent update',
];
const STACK = [
  '   at Acme.Orders.OrderService.Process(Int32 id) in OrderService.cs:line 88',
  '   at Acme.Orders.Api.OrdersController.Post(OrderRequest request) in OrdersController.cs:line 41',
  '   at Microsoft.AspNetCore.Mvc.Infrastructure.ActionMethodExecutor.Execute()',
];

const start = Date.UTC(2026, 9, 21, 6, 0, 0);
const stamp = (t, sep = ',') => {
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(
    d.getUTCHours(),
  )}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}${sep}${pad(d.getUTCMilliseconds(), 3)}`;
};
const correlation = () => `req-${int(0, 60000).toString(16).padStart(5, '0')}`;
const hex = (n) => Array.from({ length: n }, () => int(0, 15).toString(16)).join('');

const FORMATS = {
  // Texte générique (log4j, logback, console) ; les erreurs ont une pile d'appels.
  text: (t, level) => {
    let line = `${stamp(t)} [${level}] ${pick(LOGGERS)} - [${correlation()}] ${pick(MESSAGES)()}\n`;
    if (level === 'ERROR') line += `${pick(ERRORS)}\n${STACK.join('\n')}\n`;
    return line;
  },
  // NLog, layout par défaut.
  nlog: (t, level) =>
    `${stamp(t, '.')}|${level}|${pick(LOGGERS)}|${pick(MESSAGES)()} correlationId=${correlation()}\n`,
  // JSON lignes (Serilog, pino…) : traceId, spanId, durée.
  json: (t, level) =>
    `${JSON.stringify({
      timestamp: new Date(t).toISOString(),
      level,
      logger: pick(LOGGERS),
      message: level === 'ERROR' ? pick(ERRORS) : pick(MESSAGES)(),
      service: pick(SERVICES),
      correlationId: correlation(),
      traceId: hex(16),
      spanId: hex(8),
      duration: int(1, 3000),
    })}\n`,
};
const KINDS = Object.keys(FORMATS);

mkdirSync(dir, { recursive: true });
let lines = 0;
const began = Date.now();
for (let f = 0; f < files; f++) {
  const kind = single ? 'text' : KINDS[f % KINDS.length];
  const name = single
    ? `single-${perFile}.log`
    : `${pick(SERVICES)}-${pad(f + 1)}.${kind === 'json' ? 'json' : 'log'}`;
  const fd = openSync(join(dir, name), 'w');
  // Chaque fichier couvre la même journée : les évènements fusionnés s'entrelacent.
  const step = (24 * 3600 * 1000) / perFile;
  let t = start + int(0, 1000);
  let chunk = '';
  for (let i = 0; i < perFile; i++) {
    t += Math.max(1, Math.round(step * (0.5 + random())));
    const text = FORMATS[kind](t, pick(LEVELS));
    lines += text.split('\n').length - 1;
    chunk += text;
    if (chunk.length > 1 << 20) {
      writeSync(fd, chunk);
      chunk = '';
    }
  }
  writeSync(fd, chunk);
  closeSync(fd);
}
console.log(
  `${files} fichier(s), ${(files * perFile).toLocaleString('fr')} évènements, ${lines.toLocaleString('fr')} lignes en ${((Date.now() - began) / 1000).toFixed(1)} s → ${dir}`,
);
