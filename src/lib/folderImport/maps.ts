// Maps: which of the vault's images become maps, and the tree of which map
// zooms out to which. Rules, in order, no guessing (invariant 5):
//   - Every image outside hidden and template folders is listed. It is
//     imported if it is in a folder named "Maps" (or "World Maps", ...), or a
//     location note links to it, embeds it, or names it in a field.
//   - A location note's region map is the map its map field names, else the
//     first map its text links to (see convertNote).
//   - A map zooms out to the region map of the nearest location up its
//     Parent location chain that has one; other maps are at the top level.
//   - Each map gets a pin on its parent: in the middle, or spread around a
//     circle (by title) when the parent has several.
// The import dialog can untick or tick images and move maps in the tree.

import { isLinkRef, type CampaignMap, type FieldValue, type Note, type Pin, type StoredImage } from '../../db/schema';
import type { PreparedNote } from './convertNote';
import { linkTargets } from './links';
import { IMAGE_KEYS } from './names';
import type { ImportedMapReport, MapChoices, VaultImage } from './types';
import { imageType, skipReason, trimSlashes } from './vaultFiles';
import { joinPath, type VaultNote } from './vaultNotes';

export interface ImageLookup {
  byPath: Map<string, VaultImage>;
  byName: Map<string, VaultImage>;
}

/** Images a map can be made from, outside hidden and template folders, in path order. */
export function listImages(images: readonly VaultImage[], templateFolders: readonly string[]): VaultImage[] {
  return images
    .map((image) => ({ ...image, path: trimSlashes(image.path.replace(/\\/g, '/')) }))
    .filter((image) => imageType(image.path) !== undefined && skipReason(image.path, templateFolders) === undefined)
    .sort((a, b) => a.path.localeCompare(b.path));
}

function fileName(path: string): string {
  return path.split('/').at(-1) ?? path;
}

/** "Maps/Sword Coast.png" → "Sword Coast". */
function mapTitle(path: string): string {
  return fileName(path).replace(/\.\w+$/, '');
}

/** Like notes, a bare file name matches the image nearest the vault root (then the first by path). */
export function buildImageLookup(images: readonly VaultImage[]): ImageLookup {
  const depth = (image: VaultImage) => image.path.split('/').length;
  const ordered = [...images].sort((a, b) => depth(a) - depth(b) || a.path.localeCompare(b.path));
  const byPath = new Map(ordered.map((image) => [image.path.toLowerCase(), image]));
  const byName = new Map<string, VaultImage>();
  for (const image of ordered) {
    const key = fileName(image.path).toLowerCase();
    if (!byName.has(key)) byName.set(key, image);
  }
  return { byPath, byName };
}

/** Finds the image a link target (a file name or a path) points at. */
export function resolveImage(lookup: ImageLookup, target: string, from: VaultNote): VaultImage | undefined {
  const name = target.trim().replace(/\\/g, '/');
  if (name === '') return undefined;
  if (!name.includes('/')) return lookup.byName.get(name.toLowerCase());
  return (
    lookup.byPath.get(joinPath(from.folders, name).toLowerCase()) ??
    lookup.byPath.get(joinPath([], name).toLowerCase()) ??
    lookup.byName.get(fileName(name).toLowerCase())
  );
}

/** "World Maps", "maps", "Map" are map folders; "Mapping" isn't. */
const MAP_FOLDER = /(?:^|[^\p{L}\p{N}])maps?$/iu;

/** The folder the Markdown export puts note pictures in. They are pictures, never maps, even when a location shows one. */
export const NOTE_IMAGE_FOLDER = 'Note images';

/** Whether the rules import each image, and why. */
export function pickImages(
  images: readonly VaultImage[],
  notes: readonly PreparedNote[],
  lookup: ImageLookup,
  choices: MapChoices | undefined,
): Map<string, { imported: boolean; reason: string }> {
  // The location notes that link to each image, first by title.
  const linkedFrom = new Map<string, string>();
  const locations = notes
    .filter((prepared) => prepared.detection.template === 'location')
    .sort((a, b) => a.note.title.localeCompare(b.note.title) || a.note.path.localeCompare(b.note.path));
  for (const { note, candidates } of locations) {
    // Field values may be links or plain file names ("Map: waterdeep.png").
    // An image/portrait field is a picture of the place, not its map.
    const fieldTargets = candidates
      .filter((candidate) => !IMAGE_KEYS.includes(candidate.key))
      .flatMap((candidate) =>
        candidate.values.flatMap((value) => {
          const targets = linkTargets(value);
          return targets.length > 0 ? targets : [value];
        }),
      );
    for (const target of [...fieldTargets, ...linkTargets(note.body)]) {
      const image = resolveImage(lookup, target, note);
      if (image && !linkedFrom.has(image.path)) linkedFrom.set(image.path, note.title);
    }
  }

  const picks = new Map<string, { imported: boolean; reason: string }>();
  for (const image of images) {
    const folder = image.path
      .split('/')
      .slice(0, -1)
      .reverse()
      .find((name) => MAP_FOLDER.test(name));
    const location = linkedFrom.get(image.path);
    const inNoteImages = image.path.split('/').slice(0, -1).includes(NOTE_IMAGE_FOLDER);
    const pick =
      folder !== undefined
        ? { imported: true, reason: `folder "${folder}"` }
        : inNoteImages
          ? { imported: false, reason: `in a "${NOTE_IMAGE_FOLDER}" folder` }
          : location !== undefined
            ? { imported: true, reason: `linked from "${location}"` }
            : { imported: false, reason: 'not in a Maps folder or a location note' };
    const chosen = choices?.included?.[image.path];
    picks.set(image.path, chosen === undefined ? pick : { ...pick, imported: chosen });
  }
  return picks;
}

/** The image's bytes, typed by its file extension (a folder read in the browser may not say). */
export function typedBlob(image: VaultImage): Blob {
  const type = imageType(image.path) ?? image.blob.type;
  return image.blob.type === type ? image.blob : image.blob.slice(0, image.blob.size, type);
}

/** Where the pins to `count` child maps go on their parent: the middle, or around a circle starting at the top. */
export function childPinPositions(count: number): { x: number; y: number }[] {
  if (count === 1) return [{ x: 50, y: 50 }];
  const round = (value: number) => Math.round(value * 100) / 100;
  return Array.from({ length: count }, (_unused, index) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
    return { x: round(50 + 25 * Math.cos(angle)), y: round(50 + 25 * Math.sin(angle)) };
  });
}

function mapRef(value: FieldValue | undefined): string | undefined {
  return isLinkRef(value) && value.kind === 'map' ? value.id : undefined;
}

interface MapTreeInput {
  /** From listImages. */
  images: readonly VaultImage[];
  picks: ReadonlyMap<string, { imported: boolean; reason: string }>;
  /** Ids of the imported images' maps, by image path. */
  mapIds: ReadonlyMap<string, string>;
  /** The converted notes, whose region map fields are set. */
  notes: readonly Note[];
  choices: MapChoices | undefined;
  campaignId: string;
  now: number;
  newId: () => string;
}

/** Makes the maps, their images, and the pins from each map to the maps under it. */
export function buildMapTree(input: MapTreeInput): {
  maps: CampaignMap[];
  pins: Pin[];
  images: StoredImage[];
  reports: ImportedMapReport[];
} {
  const { images, picks, mapIds, notes, choices } = input;
  const pathById = new Map([...mapIds].map(([path, id]) => [id, path]));
  const notesById = new Map(notes.map((note) => [note.id, note]));
  const imported = (path: string) => mapIds.has(path);

  // Location notes by the map that is their region map, first by title.
  const locationsByMap = new Map<string, Note[]>();
  const byTitle = [...notes].sort((a, b) => a.title.localeCompare(b.title));
  for (const note of byTitle) {
    const mapId = note.template === 'location' ? mapRef(note.fields.regionMap) : undefined;
    if (mapId !== undefined) locationsByMap.set(mapId, [...(locationsByMap.get(mapId) ?? []), note]);
  }

  /** The region map of the nearest location up the Parent location chain that has another one. */
  function detectedParent(path: string): string | undefined {
    const id = mapIds.get(path);
    let location = id === undefined ? undefined : locationsByMap.get(id)?.[0];
    const visited = new Set<string>();
    while (location && !visited.has(location.id)) {
      visited.add(location.id);
      const parent = location.fields.parentLocation;
      location = isLinkRef(parent) && parent.kind === 'note' ? notesById.get(parent.id) : undefined;
      if (location?.template !== 'location') return undefined;
      const parentMap = mapRef(location.fields.regionMap);
      if (parentMap !== undefined && parentMap !== id && pathById.has(parentMap)) return pathById.get(parentMap);
    }
    return undefined;
  }

  function chosenOrDetected(path: string): string | undefined {
    const chosen = choices?.parents?.[path];
    return chosen === undefined ? detectedParent(path) : chosen || undefined;
  }

  /** The parent, skipping images that aren't imported (their maps' children move up to the next one). */
  function importedParent(path: string): string | undefined {
    const visited = new Set([path]);
    let parent = chosenOrDetected(path);
    while (parent !== undefined && !imported(parent) && !visited.has(parent)) {
      visited.add(parent);
      parent = chosenOrDetected(parent);
    }
    return parent !== undefined && imported(parent) ? parent : undefined;
  }

  // A map whose parents lead back to it is put at the top level, so the tree has no loops.
  const parents = new Map<string, string | undefined>();
  for (const image of images) {
    if (!imported(image.path)) continue;
    let parent = importedParent(image.path);
    const visited = new Set<string>();
    for (let up = parent; up !== undefined && !visited.has(up);) {
      if (up === image.path) {
        parent = undefined;
        break;
      }
      visited.add(up);
      up = parents.has(up) ? parents.get(up) : importedParent(up);
    }
    parents.set(image.path, parent);
  }

  const maps: CampaignMap[] = [];
  const stored: StoredImage[] = [];
  for (const image of images) {
    const id = mapIds.get(image.path);
    if (id === undefined) continue;
    const imageId = input.newId();
    stored.push({ id: imageId, blob: typedBlob(image) });
    const parent = parents.get(image.path);
    const time = Math.floor(image.modifiedAt ?? input.now);
    maps.push({
      id,
      campaignId: input.campaignId,
      title: mapTitle(image.path),
      imageBlobId: imageId,
      ...(parent === undefined ? {} : { primaryParentMapId: mapIds.get(parent) }),
      createdAt: time,
      updatedAt: time,
    });
  }

  const pins: Pin[] = [];
  for (const parent of maps) {
    const children = maps
      .filter((map) => map.primaryParentMapId === parent.id)
      .sort(
        (a, b) => a.title.localeCompare(b.title) || (pathById.get(a.id) ?? '').localeCompare(pathById.get(b.id) ?? ''),
      );
    childPinPositions(children.length).forEach((position, index) => {
      const child = children[index];
      if (child) pins.push({ id: input.newId(), mapId: parent.id, ...position, target: { kind: 'map', id: child.id } });
    });
  }

  const reports = images.map((image): ImportedMapReport => {
    const pick = picks.get(image.path) ?? { imported: false, reason: '' };
    const id = mapIds.get(image.path);
    const parentPath = parents.get(image.path);
    return {
      path: image.path,
      title: mapTitle(image.path),
      imported: pick.imported,
      reason: pick.reason,
      ...(parentPath === undefined ? {} : { parentPath }),
      locations: id === undefined ? [] : (locationsByMap.get(id) ?? []).map((note) => note.title),
    };
  });

  return { maps, pins, images: stored, reports };
}
