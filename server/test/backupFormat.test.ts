import { randomUUID } from 'node:crypto';
import { strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import {
  backupFromZip,
  backupToZip,
  BACKUP_FORMAT,
  BACKUP_VERSION,
  BackupTooLargeError,
  checkEncrypted,
  isCiphertext,
  MAX_IMAGES,
  MAX_MANIFEST_BYTES,
  MAX_RECORDS,
  MAX_UNZIPPED_BYTES,
} from '../src/backupFormat.js';
import { encryptedSampleZip, fakeEncrypt, makeBackup, sampleCampaignZip, unpack } from './helpers.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- campaign.json, loosely typed so tests can break it in any way
type Manifest = Record<string, any>;

/** The sample campaign's zip, with `change` applied to its campaign.json. */
function sampleWith(change: (manifest: Manifest) => void): Uint8Array {
  const { manifest, files } = unpack(sampleCampaignZip());
  change(manifest as Manifest);
  return zipSync({ ...files, 'campaign.json': strToU8(JSON.stringify(manifest)) });
}

/** The sample campaign's zip plus `files`. */
function sampleWithFiles(files: Zippable): Uint8Array {
  return zipSync({ ...unzipSync(sampleCampaignZip()), ...files });
}

/**
 * Makes a zip's directory claim its first file unzips to `claimedSize` bytes.
 * (fflate's unzipSync trusts this number to size its output.)
 */
function withClaimedSize(zip: Uint8Array, claimedSize: number): Uint8Array {
  const changed = zip.slice();
  const view = new DataView(changed.buffer);
  const directory = changed.findIndex((_, i) => view.getUint32(i, true) === 0x02014b50);
  view.setUint32(22, claimedSize, true); // local file header
  view.setUint32(directory + 24, claimedSize, true); // central directory
  return changed;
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

  it('skips files that a backup does not have, without unzipping them', () => {
    const zeros = new Uint8Array(MAX_UNZIPPED_BYTES + 1);
    const zip = sampleWithFiles({ 'notes.txt': [zeros, { level: 9 }], 'images/maps/a.png': strToU8('hi') });
    expect(backupFromZip(zip).notes).toHaveLength(14);
  });

  it('stops unzipping a backup that unpacks to more than the limit', () => {
    // Zeros compress about 1000 to 1, so this zip is small but unpacks past the limit.
    const zeros = new Uint8Array(MAX_UNZIPPED_BYTES + 1);
    const bomb = sampleWithFiles({ 'images/bomb.png': [zeros, { level: 9 }] });
    expect(bomb.length).toBeLessThan(MAX_UNZIPPED_BYTES / 100);
    expect(() => backupFromZip(bomb)).toThrow(BackupTooLargeError);
  });

  it('counts the bytes that come out, not the size the zip claims', () => {
    const zeros = new Uint8Array(MAX_UNZIPPED_BYTES + 1);
    const lying = withClaimedSize(zipSync({ 'images/bomb.png': [zeros, { level: 9 }] }), 10);
    const started = Date.now();
    expect(() => backupFromZip(lying)).toThrow(BackupTooLargeError);
    // Stopped at the limit instead of inflating everything.
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('refuses two images sharing one file, which would store it twice', () => {
    const zip = sampleWith((manifest) => {
      manifest.images[1].file = manifest.images[0].file;
    });
    expect(() => backupFromZip(zip)).toThrow('two images use the same file');
  });

  it.each(['campaign.json', '__proto__', 'constructor', 'images/a/b.png', '../images/a.png'])(
    'refuses an image whose file is %j',
    (file) => {
      const zip = sampleWith((manifest) => {
        manifest.images[0].file = file;
      });
      expect(() => backupFromZip(zip)).toThrow('images number 1 is not valid');
    },
  );

  it('refuses more images than the limit, and accepts the limit', () => {
    const withImages = (count: number) => {
      const { campaign } = backupFromZip(sampleCampaignZip());
      const files: Zippable = {};
      const images = Array.from({ length: count }, (_, index) => {
        const file = `images/${index}.png`;
        files[file] = new Uint8Array(1);
        return { id: randomUUID(), type: 'image/png', file };
      });
      const manifest = {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        campaign,
        notes: [],
        maps: [],
        pins: [],
        images,
      };
      return zipSync({ ...files, 'campaign.json': strToU8(JSON.stringify(manifest)) });
    };
    expect(backupFromZip(withImages(MAX_IMAGES)).images).toHaveLength(MAX_IMAGES);
    expect(() => backupFromZip(withImages(MAX_IMAGES + 1))).toThrow(BackupTooLargeError);
  });

  it('refuses more records than the limit, and accepts the limit', () => {
    const withRecords = (count: number) =>
      sampleWith((manifest) => {
        const mapId = manifest.maps[0].id;
        const target = { kind: 'note', id: manifest.notes[0].id };
        const spare = count - manifest.notes.length - manifest.maps.length;
        manifest.pins = Array.from({ length: spare }, () => ({ id: randomUUID(), mapId, x: 1, y: 1, target }));
      });
    expect(backupFromZip(withRecords(MAX_RECORDS)).pins.length).toBeGreaterThan(0);
    expect(() => backupFromZip(withRecords(MAX_RECORDS + 1))).toThrow(BackupTooLargeError);
  });

  it('refuses a campaign.json over the limit before parsing it, however small the zip is', () => {
    const parse = vi.spyOn(JSON, 'parse');
    const padded = (size: number) => {
      const head = `{"format":"${BACKUP_FORMAT}","version":${BACKUP_VERSION},"x":[`;
      return zipSync({
        'campaign.json': [strToU8(head + '{},'.repeat((size - head.length - 4) / 3) + '{}]}'), { level: 9 }],
      });
    };
    const zip = padded(MAX_MANIFEST_BYTES + 3);
    expect(zip.byteLength).toBeLessThan(MAX_MANIFEST_BYTES / 100);
    expect(() => backupFromZip(zip)).toThrow('its notes and other text unpack to more than 8 MB');
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
  });

  it('rejects ids that would not come back from Postgres exactly as sent', () => {
    const upperCase = sampleWith((m) => (m.notes[0].id = m.notes[0].id.toUpperCase()));
    expect(() => backupFromZip(upperCase)).toThrow('notes number 1 is not valid');

    const fractionalTime = sampleWith((m) => (m.notes[0].updatedAt = 1.5));
    expect(() => backupFromZip(fractionalTime)).toThrow('notes number 1 is not valid');
  });
});

describe('the encryption check', () => {
  it('accepts what the app uploads', () => {
    expect(() => checkEncrypted(backupFromZip(encryptedSampleZip()))).not.toThrow();
    expect(() => checkEncrypted(makeBackup())).not.toThrow();
  });

  it('refuses the plain backup the app exports to a file', () => {
    expect(() => checkEncrypted(backupFromZip(sampleCampaignZip()))).toThrow(
      'This backup isn’t encrypted, so it wasn’t saved. Reload the app to update it, then back up again.',
    );
  });

  it('knows encrypted text by its prefix and base64', () => {
    for (const text of ['', 'x', 'Plotting treason', 'x'.repeat(1000)])
      expect(isCiphertext(fakeEncrypt(text))).toBe(true);
    for (const value of [
      undefined,
      42,
      '',
      'e1:',
      'E1:AAAA',
      'e2:AAAA',
      'e1:AAA',
      'e1:AA=A',
      'e1:A===',
      'e1:AAAA ',
      'e1:AA-_',
      'Volo',
    ]) {
      expect(isCiphertext(value), String(value)).toBe(false);
    }
  });

  it('checks long texts quickly', () => {
    const long = fakeEncrypt('x'.repeat(10_000_000));
    const start = performance.now();
    expect(isCiphertext(long)).toBe(true);
    expect(isCiphertext(`${long}!`)).toBe(false);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
