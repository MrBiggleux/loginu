/**
 * Lignes sélectionnées (Maj / Ctrl + clic) : plages triées et disjointes de positions
 * affichées, bornes incluses.
 */
export type Marks = [number, number][];

export const isMarked = (marks: Marks, position: number) =>
  marks.some(([a, b]) => position >= a && position <= b);

export const markedLength = (marks: Marks) => marks.reduce((n, [a, b]) => n + b - a + 1, 0);

/** Plages triées, celles qui se touchent ou se chevauchent étant fusionnées. */
export function normalize(marks: Marks): Marks {
  const sorted = [...marks].sort((x, y) => x[0] - y[0]);
  const out: Marks = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Ajoute ou retire une position (Ctrl + clic). */
export function toggleMark(marks: Marks, position: number): Marks {
  if (!isMarked(marks, position)) return normalize([...marks, [position, position]]);
  return marks.flatMap(([a, b]): Marks => {
    if (position < a || position > b) return [[a, b]];
    const parts: Marks = [];
    if (a < position) parts.push([a, position - 1]);
    if (position < b) parts.push([position + 1, b]);
    return parts;
  });
}
