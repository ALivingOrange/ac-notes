import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { backupFromZip, backupToZip, BACKUP_FORMAT, BACKUP_VERSION } from '../src/backupFormat.js';
import { makeBackup, sampleCampaignZip, unpack } from './helpers.js';

// campaign.json, loosely typed so tests can break it in any way.
type Manifest = Record<string, any>;

/** The sample campaign's zip, with `change` applied to its campaign.json. */
function sampleWith(change: (manifest: Manifest) => void): Uint8Array {
  const { manifest, files } = unpack(sampleCampaignZip());
  change(manifest as Manifest);
  return zipSync({ ...files, 'campaign.json': strToU8(JSON.stringify(manifest)) });
}

describe('backup zip format', () => {
  it('reads the zip the app exports', () => {
    const backup = backupFromZip(sampleCampaignZip());
    expect(backup.campaign.name).toBe('Sample: The Emberreach');
    expect(backup.notes).toHaveLength(14);
    expect(backup.maps).toHaveLength(3);
    expect(backup.pins).toHaveLength(9);
    expect(backup.images).toHaveLength(3);
    expect(backup.images.every((image) => image.type === 'image/svg+xml')).toBe(true);
  });

  it('writes back exactly the campaign.json and image files the app wrote', () => {
    const original = unpack(sampleCampaignZip());
    const rewritten = unpack(backupToZip(backupFromZip(sampleCampaignZip())));
    expect(rewritten.manifest).toEqual(original.manifest);
    expect(rewritten.files).toEqual(original.files);
  });

  it('round-trips every optional property', () => {
    const backup = makeBackup();
    expect(backupFromZip(backupToZip(backup))).toEqual(backup);
  });

  it('keeps only the properties the server stores', () => {
    const zip = sampleWith((manifest) => {
      const [note] = manifest.notes;
      if (note) note.somethingNew = 'not stored';
    });
    expect(backupFromZip(zip).notes[0]).not.toHaveProperty('somethingNew');
  });

  it('rejects files that are not backups, with a message for the user', () => {
    expect(() => backupFromZip(strToU8('not a zip'))).toThrow('isn’t a zip file');
    expect(() => backupFromZip(zipSync({ 'notes.txt': strToU8('hi') }))).toThrow('has no campaign.json');
    expect(() => backupFromZip(sampleWith((m) => (m.format = 'other')))).toThrow('isn’t an AC Notes backup');
    expect(() => backupFromZip(sampleWith((m) => (m.version = BACKUP_VERSION + 1)))).toThrow('newer version');
    expect(unpack(sampleCampaignZip()).manifest).toMatchObject({ format: BACKUP_FORMAT });
  });

  it('reads backups from older versions', () => {
    expect(backupFromZip(sampleWith((m) => (m.version = 1))).notes).toHaveLength(14);
  });

  it('rejects damaged backups', () => {
    const damaged = (change: (manifest: Manifest) => void) => () => backupFromZip(sampleWith(change));
    expect(damaged((m) => delete m.campaign)).toThrow('the campaign is not valid');
    expect(damaged((m) => delete m.notes)).toThrow('the list of notes is missing');
    expect(damaged((m) => (m.notes[0].template = 'monster'))).toThrow('notes number 1 is not valid');
    expect(damaged((m) => (m.notes[0].campaignId = crypto.randomUUID()))).toThrow('a different campaign');
    expect(damaged((m) => (m.pins[0].x = 101))).toThrow('pins number 1 is not valid');
    expect(damaged((m) => (m.pins[0].mapId = crypto.randomUUID()))).toThrow('maps that aren’t in it');
    expect(damaged((m) => m.notes.push({ ...m.notes[0] }))).toThrow('two notes have the same id');
    expect(damaged((m) => (m.images[0].file = 'images/gone.png'))).toThrow('the image file images/gone.png is missing');
  });

  it('rejects ids that would not come back from Postgres exactly as sent', () => {
    const upperCase = sampleWith((m) => (m.notes[0].id = m.notes[0].id.toUpperCase()));
    expect(() => backupFromZip(upperCase)).toThrow('notes number 1 is not valid');

    const fractionalTime = sampleWith((m) => (m.notes[0].updatedAt = 1.5));
    expect(() => backupFromZip(fractionalTime)).toThrow('notes number 1 is not valid');
  });
});
