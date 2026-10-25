/**
 * Logique pure des listes déroulantes (`Select`, `Combobox` dans components/Select.tsx) :
 * déplacement de l'élément actif au clavier, recherche par frappe et filtrage des
 * suggestions. Sans React, testée seule (listbox.test.ts).
 */

/** Minuscules sans accents : « Développement » et « developpement » se comparent égaux. */
export const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/**
 * Index de l'entrée activable suivante (`step` = 1) ou précédente (`step` = -1) à partir
 * de `from`, en bouclant. `from` = -1 avec `step` = 1 donne la première, `from` = longueur
 * avec `step` = -1 la dernière. -1 si aucune entrée n'est activable.
 */
export function nextEnabled(enabled: readonly boolean[], from: number, step: 1 | -1): number {
  const n = enabled.length;
  for (let k = 1; k <= n; k++) {
    const i = (((from + step * k) % n) + n) % n;
    if (enabled[i]) return i;
  }
  return -1;
}

/** Première (`edge` = 'first') ou dernière entrée activable ; -1 s'il n'y en a pas. */
export const edgeEnabled = (enabled: readonly boolean[], edge: 'first' | 'last') =>
  edge === 'first' ? nextEnabled(enabled, -1, 1) : nextEnabled(enabled, enabled.length, -1);

/**
 * Recherche par frappe (comme une liste native) : prochaine entrée activable dont le
 * libellé commence par `query`, en partant de `from`. Une même lettre répétée (« bbb »)
 * passe d'une entrée en « b » à la suivante. -1 si rien ne correspond.
 */
export function typeAhead(
  labels: readonly string[],
  enabled: readonly boolean[],
  from: number,
  query: string,
): number {
  const q = fold(query);
  if (!q) return -1;
  const repeated = q.length > 1 && [...q].every((c) => c === q[0]);
  const needle = repeated ? q[0] : q;
  // Nouvelle lettre ou même lettre répétée : on cherche après l'actuelle ; sinon (le
  // mot s'allonge) l'actuelle peut encore convenir.
  const start = repeated || q.length === 1 ? from + 1 : from;
  const n = labels.length;
  for (let k = 0; k < n; k++) {
    const i = (((start + k) % n) + n) % n;
    if (enabled[i] && fold(labels[i]).startsWith(needle)) return i;
  }
  return -1;
}

/**
 * Suggestions d'un champ libre : celles qui commencent par le texte saisi d'abord, puis
 * celles qui le contiennent, dans leur ordre d'origine, sans doublon ; au plus `limit`.
 * Texte vide : toutes.
 */
export function filterSuggestions(items: readonly string[], query: string, limit = 100): string[] {
  const q = fold(query.trim());
  const unique = [...new Set(items)];
  if (!q) return unique.slice(0, limit);
  const starts: string[] = [];
  const contains: string[] = [];
  for (const item of unique) {
    const f = fold(item);
    if (f.startsWith(q)) starts.push(item);
    else if (f.includes(q)) contains.push(item);
  }
  return [...starts, ...contains].slice(0, limit);
}
