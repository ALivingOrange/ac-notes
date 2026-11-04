import { describe, expect, it } from 'vitest';
import { createDataKey, deriveRecoverySecrets } from '../lib/encryption';
import { BackupError, readCampaignBackup, type CampaignBackup } from './backup';
import { decryptBackup, decryptCampaignName, encryptBackup } from './backupEncryption';
import { createCampaign } from './campaigns';
import { createMap } from './maps';
import { createNote, updateNote } from './notes';
import { createPin } from './pins';
import type { Note, Pin } from './schema';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><text>Secret Keep</text></svg>';

/** A campaign with every kind of text that gets encrypted. */
async function buildBackup(): Promise<CampaignBackup> {
  const campaign = await createCampaign('Curse of the Hidden Name');
  const map = await createMap({
    campaignId: campaign.id,
    title: 'Map of the Secret Keep',
    image: new Blob([SVG], { type: 'image/svg+xml' }),
  });
  const keep = await createNote({
    campaignId: campaign.id,
    title: 'The Secret Keep',
    template: 'location',
    fields: { regionMap: { kind: 'map', id: map.id } },
  });
  const villain = await createNote({
    campaignId: campaign.id,
    title: 'Lady Nightshade',
    template: 'npc',
    aliases: ['The Widow', 'Mistress of Masks'],
  });
  await updateNote(villain.id, {
    fields: { location: { kind: 'note', id: keep.id }, status: 'Plotting treason' },
    body: 'She is secretly the queen’s sister. 🐉',
  });
  await createPin({ mapId: map.id, x: 10, y: 20, target: { kind: 'note', id: villain.id }, label: 'Hidden lair' });
  await createPin({ mapId: map.id, x: 30, y: 40, target: { kind: 'url', url: 'https://example.com/secret-handout' } });
  return readCampaignBackup(campaign.id, new Date(0));
}

async function newDataKey(): Promise<CryptoKey> {
  const { wrapKey } = await deriveRecoverySecrets('7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPQ');
  return (await createDataKey(wrapKey, wrapKey)).dataKey;
}

/** The backup with images as bytes, so two backups can be compared with toEqual. */
async function comparable(backup: CampaignBackup) {
  const images = await Promise.all(
    backup.images.map(async (image) => ({
      id: image.id,
      type: image.blob.type,
      bytes: new Uint8Array(await image.blob.arrayBuffer()),
    })),
  );
  return { ...backup, images };
}

/** Everything a server would see of the backup, as text. */
async function serverView(backup: CampaignBackup): Promise<string> {
  const images = await Promise.all(backup.images.map((image) => image.blob.text()));
  return JSON.stringify({ ...backup, images });
}

function noteTitled(backup: CampaignBackup, title: string): Note {
  const note = backup.notes.find((candidate) => candidate.title === title);
  if (!note) throw new Error(`no note titled ${title}`);
  return note;
}

/** What encrypting a note leaves readable. */
function noteShape({ id, template, aliases, fields, createdAt, updatedAt }: Note) {
  return { id, template, aliasCount: aliases.length, fieldNames: Object.keys(fields), createdAt, updatedAt };
}

/** What encrypting a pin leaves readable. */
function pinShape({ id, x, y, target }: Pin) {
  return { id, x, y, kind: target.kind, targetId: target.kind === 'url' ? undefined : target.id };
}

describe('encrypted backups', () => {
  it('decrypt to exactly the original', async () => {
    const backup = await buildBackup();
    const key = await newDataKey();
    const decrypted = await decryptBackup(await encryptBackup(backup, key), key);
    expect(await comparable(decrypted)).toEqual(await comparable(backup));
  });

  it('hide everything the user wrote, including what link fields point to', async () => {
    const backup = await buildBackup();
    const encrypted = await encryptBackup(backup, await newDataKey());
    const seen = await serverView(encrypted);
    for (const secret of [
      'Hidden Name',
      'Secret Keep',
      'Nightshade',
      'Widow',
      'Masks',
      'treason',
      'sister',
      'Hidden lair',
      'secret-handout',
      '<svg',
    ]) {
      expect(seen).not.toContain(secret);
    }
    const villain = noteTitled(backup, 'Lady Nightshade');
    const keep = noteTitled(backup, 'The Secret Keep');
    const villainFields = encrypted.notes.find((note) => note.id === villain.id)?.fields;
    expect(JSON.stringify(villainFields)).not.toContain(keep.id);
  });

  it('keep the structure: ids, templates, field names, pins, and image types', async () => {
    const backup = await buildBackup();
    const encrypted = await encryptBackup(backup, await newDataKey());
    expect(encrypted.campaign.id).toBe(backup.campaign.id);
    expect(encrypted.notes.map(noteShape)).toEqual(backup.notes.map(noteShape));
    expect(encrypted.pins.map(pinShape)).toEqual(backup.pins.map(pinShape));
    expect(encrypted.images.map((image) => image.blob.type)).toEqual(['image/svg+xml']);
  });

  it('refuse the wrong key', async () => {
    const encrypted = await encryptBackup(await buildBackup(), await newDataKey());
    await expect(decryptBackup(encrypted, await newDataKey())).rejects.toThrow(BackupError);
  });

  it('refuse a value moved to another record', async () => {
    const key = await newDataKey();
    const encrypted = await encryptBackup(await buildBackup(), key);
    const [first, second] = encrypted.notes;
    if (!first || !second) throw new Error('expected two notes');
    const swapped = { ...encrypted, notes: [{ ...first, body: second.body }, second] };
    await expect(decryptBackup(swapped, key)).rejects.toThrow(BackupError);
  });

  it('refuse a backup that wasn’t encrypted', async () => {
    await expect(decryptBackup(await buildBackup(), await newDataKey())).rejects.toThrow(BackupError);
  });
});

describe('campaign names from the server', () => {
  it('decrypt for their own campaign only', async () => {
    const backup = await buildBackup();
    const key = await newDataKey();
    const { campaign } = await encryptBackup(backup, key);
    expect(await decryptCampaignName(key, campaign.id, campaign.name)).toBe('Curse of the Hidden Name');
    await expect(decryptCampaignName(key, crypto.randomUUID(), campaign.name)).rejects.toThrow(BackupError);
  });
});
