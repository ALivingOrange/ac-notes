// Encrypting a campaign backup for the online backup server, and decrypting
// it again (primitives in src/lib/encryption.ts). Only what the user wrote is
// encrypted: the encrypted backup has the same shape, ids, and structure, so
// the server can still store it in its tables and check it.
//
// Encrypted: the campaign's name; each note's title, aliases, body, and field
// values (link fields too, so they don't show what they link to); map titles;
// pin labels and web links; image bytes.
// Not encrypted: ids, timestamps, templates, field names, pin positions and
// the notes and maps pins point to, the favorite/recent/active-session ids,
// image types, and of course sizes and counts.
//
// Each value is encrypted for its place (record kind, id, and property), so
// the server can't move a value to another record without decrypting failing.

import { decryptBytes, decryptText, DecryptionError, encryptBytes, encryptText } from '../lib/encryption';
import { BackupError, type CampaignBackup } from './backup';
import { isLinkRef, type CampaignMap, type FieldValue, type Note, type Pin, type StoredImage } from './schema';

/** The place a value is encrypted for. */
const place = {
  campaignName: (campaignId: string) => `campaign:${campaignId}:name`,
  noteTitle: (noteId: string) => `note:${noteId}:title`,
  noteAlias: (noteId: string, index: number) => `note:${noteId}:alias:${index}`,
  noteField: (noteId: string, key: string) => `note:${noteId}:field:${key}`,
  noteBody: (noteId: string) => `note:${noteId}:body`,
  mapTitle: (mapId: string) => `map:${mapId}:title`,
  pinLabel: (pinId: string) => `pin:${pinId}:label`,
  pinUrl: (pinId: string) => `pin:${pinId}:url`,
  image: (imageId: string) => `image:${imageId}`,
};

/** Applies `change` to each value of `fields`, keeping the keys. */
async function mapFields(
  fields: Record<string, FieldValue>,
  change: (key: string, value: FieldValue) => Promise<FieldValue>,
): Promise<Record<string, FieldValue>> {
  const entries = await Promise.all(
    Object.entries(fields).map(async ([key, value]) => [key, await change(key, value)] as const),
  );
  return Object.fromEntries(entries);
}

// ---------------------------------------------------------------------------
// Encrypting
// ---------------------------------------------------------------------------

async function encryptNote(key: CryptoKey, note: Note): Promise<Note> {
  return {
    ...note,
    title: await encryptText(key, note.title, place.noteTitle(note.id)),
    aliases: await Promise.all(
      note.aliases.map((alias, index) => encryptText(key, alias, place.noteAlias(note.id, index))),
    ),
    // Written as JSON first, so a link and a text field look the same once encrypted.
    fields: await mapFields(note.fields, (field, value) =>
      encryptText(key, JSON.stringify(value), place.noteField(note.id, field)),
    ),
    body: await encryptText(key, note.body, place.noteBody(note.id)),
  };
}

async function encryptMap(key: CryptoKey, map: CampaignMap): Promise<CampaignMap> {
  return { ...map, title: await encryptText(key, map.title, place.mapTitle(map.id)) };
}

async function encryptPin(key: CryptoKey, pin: Pin): Promise<Pin> {
  const encrypted: Pin = { ...pin };
  if (pin.target.kind === 'url') {
    encrypted.target = { kind: 'url', url: await encryptText(key, pin.target.url, place.pinUrl(pin.id)) };
  }
  if (pin.label !== undefined) encrypted.label = await encryptText(key, pin.label, place.pinLabel(pin.id));
  return encrypted;
}

async function encryptImage(key: CryptoKey, image: StoredImage): Promise<StoredImage> {
  const bytes = new Uint8Array(await image.blob.arrayBuffer());
  const sealed = await encryptBytes(key, bytes, place.image(image.id));
  // The type stays readable, so restoring can give the image back its type.
  return { id: image.id, blob: new Blob([sealed], { type: image.blob.type }) };
}

/** A copy of `backup` with everything the user wrote encrypted with `dataKey`. */
export async function encryptBackup(backup: CampaignBackup, dataKey: CryptoKey): Promise<CampaignBackup> {
  const { campaign } = backup;
  return {
    exportedAt: backup.exportedAt,
    campaign: { ...campaign, name: await encryptText(dataKey, campaign.name, place.campaignName(campaign.id)) },
    notes: await Promise.all(backup.notes.map((note) => encryptNote(dataKey, note))),
    maps: await Promise.all(backup.maps.map((map) => encryptMap(dataKey, map))),
    pins: await Promise.all(backup.pins.map((pin) => encryptPin(dataKey, pin))),
    images: await Promise.all(backup.images.map((image) => encryptImage(dataKey, image))),
  };
}

// ---------------------------------------------------------------------------
// Decrypting
// ---------------------------------------------------------------------------

/** Every way decrypting can fail, as one message for the user. */
const CANT_OPEN =
  'This online backup can’t be opened with your password. It may have been changed on the server. ' +
  'Nothing was restored.';

/** The text, decrypted. The encrypted backup's type says string, but anything may have come from the server. */
function openText(key: CryptoKey, value: unknown, where: string): Promise<string> {
  if (typeof value !== 'string') throw new BackupError(CANT_OPEN);
  return decryptText(key, value, where);
}

async function decryptField(key: CryptoKey, noteId: string, field: string, value: FieldValue): Promise<FieldValue> {
  let decrypted: unknown;
  try {
    decrypted = JSON.parse(await openText(key, value, place.noteField(noteId, field)));
  } catch (error) {
    if (error instanceof SyntaxError) throw new BackupError(CANT_OPEN);
    throw error;
  }
  if (typeof decrypted !== 'string' && !isLinkRef(decrypted)) throw new BackupError(CANT_OPEN);
  return decrypted;
}

async function decryptNote(key: CryptoKey, note: Note): Promise<Note> {
  return {
    ...note,
    title: await openText(key, note.title, place.noteTitle(note.id)),
    aliases: await Promise.all(
      note.aliases.map((alias, index) => openText(key, alias, place.noteAlias(note.id, index))),
    ),
    fields: await mapFields(note.fields, (field, value) => decryptField(key, note.id, field, value)),
    body: await openText(key, note.body, place.noteBody(note.id)),
  };
}

async function decryptMap(key: CryptoKey, map: CampaignMap): Promise<CampaignMap> {
  return { ...map, title: await openText(key, map.title, place.mapTitle(map.id)) };
}

async function decryptPin(key: CryptoKey, pin: Pin): Promise<Pin> {
  const decrypted: Pin = { ...pin };
  if (pin.target.kind === 'url') {
    decrypted.target = { kind: 'url', url: await openText(key, pin.target.url, place.pinUrl(pin.id)) };
  }
  if (pin.label !== undefined) decrypted.label = await openText(key, pin.label, place.pinLabel(pin.id));
  return decrypted;
}

async function decryptImage(key: CryptoKey, image: StoredImage): Promise<StoredImage> {
  const sealed = new Uint8Array(await image.blob.arrayBuffer());
  const bytes = await decryptBytes(key, sealed, place.image(image.id));
  return { id: image.id, blob: new Blob([bytes], { type: image.blob.type }) };
}

/** Runs `decrypt`, reporting any failure to decrypt as a BackupError for the user. */
async function orCantOpen<T>(decrypt: () => Promise<T>): Promise<T> {
  try {
    return await decrypt();
  } catch (error) {
    if (error instanceof DecryptionError) throw new BackupError(CANT_OPEN);
    throw error;
  }
}

/**
 * The backup that encryptBackup encrypted with `dataKey`. Throws a BackupError
 * if anything in it doesn't decrypt: the wrong key, or a value that was changed
 * or moved. Then nothing of it should be imported.
 */
export function decryptBackup(backup: CampaignBackup, dataKey: CryptoKey): Promise<CampaignBackup> {
  return orCantOpen(async () => {
    const { campaign } = backup;
    return {
      exportedAt: backup.exportedAt,
      campaign: { ...campaign, name: await openText(dataKey, campaign.name, place.campaignName(campaign.id)) },
      notes: await Promise.all(backup.notes.map((note) => decryptNote(dataKey, note))),
      maps: await Promise.all(backup.maps.map((map) => decryptMap(dataKey, map))),
      pins: await Promise.all(backup.pins.map((pin) => decryptPin(dataKey, pin))),
      images: await Promise.all(backup.images.map((image) => decryptImage(dataKey, image))),
    };
  });
}

/** A campaign's name as the server lists it, decrypted. Throws a BackupError if it doesn't decrypt. */
export function decryptCampaignName(dataKey: CryptoKey, campaignId: string, name: string): Promise<string> {
  return orCantOpen(() => openText(dataKey, name, place.campaignName(campaignId)));
}
