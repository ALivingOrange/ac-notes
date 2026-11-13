// File names for exported notes, and the same rule used when importing them
// again (a note's `title` property is its title when its file name is that
// title made safe).

/** Characters that can't be in a file name, or would break a `[[link]]`, become "-". */
const UNSAFE_NAME_CHARACTERS = /[\\/:*?"<>|[\]#^\p{Cc}]/gu;

/** A title as a file name, without its extension. Never empty, and never hidden (no leading dot). */
export function safeFileName(title: string): string {
  const name = title
    .replace(UNSAFE_NAME_CHARACTERS, '-')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim();
  return name === '' ? 'Untitled' : name;
}

/**
 * File names for records, in the order given: a name that another record
 * already has (ignoring case) gets " (2)", " (3)", and so on.
 */
export function uniqueFileNames(titles: readonly string[]): string[] {
  const taken = new Set<string>();
  return titles.map((title) => {
    const base = safeFileName(title);
    let name = base;
    for (let count = 2; taken.has(name.toLowerCase()); count += 1) name = `${base} (${count})`;
    taken.add(name.toLowerCase());
    return name;
  });
}
