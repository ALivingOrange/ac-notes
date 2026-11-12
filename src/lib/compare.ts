// Sorting by name, the same way everywhere: alphabetically without regard to
// case, then by id, so records with the same name always come out in the same
// order (invariant 5: same inputs, same result).

// One collator for every comparison: `localeCompare` with options builds a new
// one each call, which made sorting a few thousand notes take ~50 ms.
const nameCollator = new Intl.Collator(undefined, { sensitivity: 'base' });

/** Orders two names alphabetically, ignoring case. Same order as `a.localeCompare(b, undefined, { sensitivity: 'base' })`. */
export function compareNames(a: string, b: string): number {
  return nameCollator.compare(a, b);
}

/** Orders notes, maps, and the like by title (ignoring case), then by id. */
export function compareByTitle(a: { title: string; id: string }, b: { title: string; id: string }): number {
  return compareNames(a.title, b.title) || a.id.localeCompare(b.id);
}
