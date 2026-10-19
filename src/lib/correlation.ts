// Colonnes de corrélation : même règle que le moteur (`is_correlation`, view.rs).

/**
 * Nom de la liste qui fait de `column` une colonne de corrélation, ou `null`. Égalité sans
 * tenir compte de la casse, ou propriété hiérarchique qui se termine par `:nom` ou `.nom`.
 */
export function correlationMatch(column: string, names: string[]): string | null {
  const lower = column.toLowerCase();
  return (
    names.find((name) => {
      const wanted = name.toLowerCase();
      return lower === wanted || lower.endsWith(`:${wanted}`) || lower.endsWith(`.${wanted}`);
    }) ?? null
  );
}

/**
 * Ajoute la colonne à la liste, ou retire le nom qui la désigne. Retirer un nom générique
 * (`traceId`) retire aussi les autres colonnes qu'il désignait (`Properties:traceId`).
 */
export function toggleCorrelation(column: string, names: string[]): string[] {
  const match = correlationMatch(column, names);
  return match ? names.filter((n) => n !== match) : [...names, column];
}

/** Colonnes calculées par la vue (`@source`, `@correlation`…) : pas de corrélation. */
export const canCorrelate = (column: string) => !column.startsWith('@');
