// `tauri build` refuse de compiler quand un paquet npm de Tauri et sa crate n'ont pas les mêmes
// versions majeure et mineure. La CI ne construit pas les installateurs : l'écart (une mise à
// jour Dependabot d'un seul côté) se voit ici, avant la publication d'une version.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const packages = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages;
const crates = new Map(
  [
    ...readFileSync('Cargo.lock', 'utf8').matchAll(
      /^name = "(tauri(?:-plugin-[\w-]+)?)"\r?\nversion = "([^"]+)"/gm,
    ),
  ].map((m) => [m[1], m[2]]),
);
const minor = (version) => version?.split('.').slice(0, 2).join('.');

/** `@tauri-apps/api` ↔ `tauri`, `@tauri-apps/plugin-x` ↔ `tauri-plugin-x`. */
const pairs = Object.entries(packages).flatMap(([path, { version }]) => {
  const name = /^node_modules\/@tauri-apps\/(api|plugin-[\w-]+)$/.exec(path)?.[1];
  return name ? [[name, version, name === 'api' ? 'tauri' : `tauri-${name}`]] : [];
});

describe('versions de Tauri', () => {
  it('trouve les paquets npm de Tauri', () => {
    expect(pairs.map(([name]) => name)).toContain('api');
  });

  it.each(pairs)('@tauri-apps/%s %s : même version mineure que la crate %s', (_, npm, crate) => {
    expect(minor(crates.get(crate)), `${crate} (Cargo.lock)`).toBe(minor(npm));
  });
});
