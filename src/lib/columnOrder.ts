// Ordre des colonnes de la grille, choisi en glissant les en-têtes. Fonctions pures,
// testées à part (`columnOrder.test.ts`).

/**
 * Applique l'ordre enregistré (`saved`, noms de colonnes) à l'ordre naturel (`natural`) :
 * les colonnes connues suivent l'ordre enregistré ; une colonne absente de l'enregistrement
 * (propriété découverte, colonne réaffichée) garde sa place naturelle, juste après la
 * colonne qui la précède dans l'ordre naturel.
 */
export function orderColumns(natural: string[], saved: string[]): string[] {
  if (saved.length === 0) return natural;
  const present = new Set(natural);
  const result = saved.filter((name, i) => present.has(name) && saved.indexOf(name) === i);
  const placed = new Set(result);
  natural.forEach((name, i) => {
    if (placed.has(name)) return;
    // Après la colonne naturelle précédente déjà placée, sinon en tête.
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = result.indexOf(natural[j]);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    result.splice(at, 0, name);
    placed.add(name);
  });
  return result;
}

/** Déplace `name` au rang `to` (rang compté sans la colonne déplacée). */
export function moveColumn(order: string[], name: string, to: number): string[] {
  const rest = order.filter((n) => n !== name);
  if (rest.length === order.length) return order;
  const at = Math.max(0, Math.min(rest.length, to));
  return [...rest.slice(0, at), name, ...rest.slice(at)];
}

/**
 * Ordre à enregistrer après un déplacement : l'ordre affiché, complété des colonnes
 * enregistrées qui ne sont pas affichées (masquées, d'une autre vue), à leur place relative.
 */
export function mergeOrder(saved: string[], displayed: string[]): string[] {
  const shown = new Set(displayed);
  const others = saved.filter((n) => !shown.has(n));
  if (others.length === 0) return displayed;
  // Les autres colonnes gardent leur voisine de gauche dans l'ancien ordre.
  return others.reduce((result, name) => {
    const before = saved.slice(0, saved.indexOf(name)).reverse();
    const anchor = before.find((n) => result.includes(n));
    const at = anchor === undefined ? 0 : result.indexOf(anchor) + 1;
    return [...result.slice(0, at), name, ...result.slice(at)];
  }, displayed);
}

/**
 * Rang d'insertion d'une colonne glissée, d'après la position du pointeur et les bords
 * (gauche, largeur) des autres en-têtes : avant le premier dont le milieu est à droite.
 */
export function dropIndex(x: number, others: { left: number; width: number }[]): number {
  const index = others.findIndex((r) => x < r.left + r.width / 2);
  return index < 0 ? others.length : index;
}
