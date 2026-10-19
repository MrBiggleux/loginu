#!/usr/bin/env node
// Écrit des lignes de log en continu dans un fichier, pour tester le suivi en temps réel.
//
//   npm run gen:log -- samples/live.log          (texte, 2 lignes/s)
//   npm run gen:log -- samples/live.log 20       (20 lignes/s)
//   npm run gen:log -- samples/live-iis.log 5 iis

import { appendFileSync, existsSync, writeFileSync } from 'node:fs';

const [file = 'samples/live.log', rate = '2', format = 'text'] = process.argv.slice(2);
const perSecond = Math.max(0.2, Number(rate));
const levels = ['INFO', 'INFO', 'INFO', 'DEBUG', 'WARN', 'ERROR'];
const users = ['alice', 'bob', 'chloe', 'david'];
const pick = (items) => items[Math.floor(Math.random() * items.length)];
const pad = (n, w = 2) => String(n).padStart(w, '0');

const localStamp = (d) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes(),
  )}:${pad(d.getSeconds())},${pad(d.getMilliseconds(), 3)}`;

function textLine() {
  const level = pick(levels);
  const ms = Math.floor(Math.random() * (level === 'WARN' ? 4000 : 200));
  let line = `${localStamp(new Date())} [${level}] OrderService - Commande ${Math.floor(
    Math.random() * 9000 + 1000,
  )} traitée pour user=${pick(users)} en ${ms}ms\n`;
  if (level === 'ERROR') {
    line +=
      'System.InvalidOperationException: Stock insuffisant\n' +
      '   at Acme.Orders.OrderService.Process(Int32 id) in OrderService.cs:line 88\n';
  }
  return line;
}

function iisLine() {
  const d = new Date();
  const status = pick([200, 200, 200, 304, 404, 500]);
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 19)} 10.0.0.5 ${pick([
    'GET',
    'POST',
  ])} /api/orders - 443 203.0.113.${Math.floor(Math.random() * 250)} ${status} 0 ${Math.floor(
    Math.random() * 300,
  )}\n`;
}

if (format === 'iis' && !existsSync(file)) {
  writeFileSync(
    file,
    '#Software: Microsoft Internet Information Services 10.0\n#Version: 1.0\n' +
      '#Fields: date time s-ip cs-method cs-uri-stem cs-uri-query s-port c-ip sc-status sc-substatus time-taken\n',
  );
}

console.log(
  `Écriture dans ${file} (${perSecond} lignes/s, format ${format}). Ctrl+C pour arrêter.`,
);
setInterval(
  () => appendFileSync(file, format === 'iis' ? iisLine() : textLine()),
  1000 / perSecond,
);
