import type { ParserProfile } from './presets';
import { RAW_COLUMN } from './types';

// Test d'un format sur son exemple, dans l'interface (réglages) et dans les tests. Les regex
// JavaScript ont une syntaxe très proche de celle du moteur Rust, à quelques détails près :
// pas d'options en ligne `(?s)` notamment (utiliser `[\s\S]`).

export const groupNames = (pattern: string) =>
  [...pattern.matchAll(/\(\?P?<([A-Za-z_]\w*)>/g)].map((m) => m[1]);

const jsRegex = (pattern: string) => new RegExp(pattern.replace(/\(\?P</g, '(?<'));

/** Message d'erreur du motif, ou `null` s'il est valide. */
export function checkRegex(pattern: string) {
  try {
    jsRegex(pattern);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** Résultat du test : [colonne, valeur, colonne regex ?]. */
export type TestField = [string, string, boolean];

/**
 * Applique le motif à la première ligne de l'exemple, puis les colonnes regex (sur
 * l'exemple complet ou sur une colonne). `null` : pas un format regex, ou motif invalide.
 */
export function testProfile(profile: ParserProfile): { ok: boolean; fields: TestField[] } | null {
  if (profile.format !== 'regex' || !profile.sample) return null;
  try {
    const firstLine = profile.sample.split('\n')[0];
    const fields: TestField[] = [];
    let ok = true;
    if (profile.pattern.trim()) {
      const m = jsRegex(profile.pattern).exec(firstLine);
      ok = !!m;
      for (const name of groupNames(profile.pattern)) {
        fields.push([name, m?.groups?.[name] ?? '', false]);
      }
    }
    for (const c of profile.customColumns.filter((c) => c.name && c.pattern)) {
      const source =
        c.source === RAW_COLUMN
          ? profile.sample
          : (fields.find(([k]) => k === c.source)?.[1] ?? '');
      const m = jsRegex(c.pattern).exec(source);
      fields.push([c.name, m ? (m.groups?.value ?? m[1] ?? m[0]) : '', true]);
    }
    return { ok, fields };
  } catch {
    return null;
  }
}
