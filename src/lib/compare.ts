// Sorting by name, the same way everywhere: alphabetically without regard to
// case, then by id, so records with the same name always come out in the same
// order (invariant 5: same inputs, same result).

/** Orders two names alphabetically, ignoring case. */
export function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base' });
}

/** Orders notes, maps, and the like by title (ignoring case), then by id. */
export function compareByTitle(a: { title: string; id: string }, b: { title: string; id: string }): number {
  return compareNames(a.title, b.title) || a.id.localeCompare(b.id);
}
