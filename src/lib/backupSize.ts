// How much room an online backup will take, worked out before uploading it.
//
// The server counts a backup's bytes as it stores them (storedBytes in
// server/src/backupFormat.ts): each image's bytes, plus the records (campaign,
// notes, maps, pins) written as JSON. Those are the encrypted bytes
// (src/db/backupEncryption.ts), so this works out what encrypting adds without
// doing it: each text becomes "e1:" + base64(IV ‖ ciphertext ‖ tag), and each
// image gets an IV and a tag. The result is an estimate, shown as "about".

import type { CampaignBackup } from '../db/backup';
import type { FieldValue } from '../db/schema';
import { CIPHERTEXT_PREFIX } from './encryption';

/** AES-GCM adds a 12-byte IV and a 16-byte tag to everything it encrypts. */
const ENCRYPTION_OVERHEAD_BYTES = 12 + 16;

/**
 * How far over the quota the estimate must be before the app refuses up
 * front, as a share of the campaign's size. Closer than that, the server decides.
 */
const ESTIMATE_MARGIN = 0.02;

const encoder = new TextEncoder();

function utf8Length(text: string): number {
  return encoder.encode(text).byteLength;
}

/** The length of encryptText(text): the prefix and the base64 of IV, ciphertext, and tag. */
export function encryptedTextLength(text: string): number {
  return CIPHERTEXT_PREFIX.length + 4 * Math.ceil((utf8Length(text) + ENCRYPTION_OVERHEAD_BYTES) / 3);
}

/** A stand-in as long as the encrypted text. Base64 is plain ASCII, so JSON adds no escapes to it. */
function sealed(text: string): string {
  return 'x'.repeat(encryptedTextLength(text));
}

function sealFields(fields: Record<string, FieldValue>): Record<string, string> {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, sealed(JSON.stringify(value))]));
}

/** About how many bytes the server will count for a backup, in all and for its records alone. */
export interface BackupSize {
  /** Everything: images and records. */
  bytes: number;
  /** The records alone (campaign, notes, maps, pins), which have their own quota on the server ("too much text"). */
  recordBytes: number;
}

/** About how many bytes the server will count for this backup once it is encrypted. */
export function estimateStoredBytes(backup: CampaignBackup): number {
  return estimateBackupSize(backup).bytes;
}

/** About how many bytes the server will count for this backup once it is encrypted, in all and for its records. */
export function estimateBackupSize({ images, ...backup }: CampaignBackup): BackupSize {
  const records = {
    ...backup,
    campaign: { ...backup.campaign, name: sealed(backup.campaign.name) },
    notes: backup.notes.map((note) => ({
      ...note,
      title: sealed(note.title),
      aliases: note.aliases.map(sealed),
      fields: sealFields(note.fields),
      body: sealed(note.body),
    })),
    maps: backup.maps.map((map) => ({ ...map, title: sealed(map.title) })),
    pins: backup.pins.map((pin) => ({
      ...pin,
      ...(pin.target.kind === 'url' && { target: { kind: 'url', url: sealed(pin.target.url) } }),
      ...(pin.label !== undefined && { label: sealed(pin.label) }),
    })),
  };
  const imageBytes = images.reduce((total, image) => total + image.blob.size + ENCRYPTION_OVERHEAD_BYTES, 0);
  const recordBytes = utf8Length(JSON.stringify(records));
  return { bytes: imageBytes + recordBytes, recordBytes };
}

/** What the account's storage would look like with this campaign backed up. */
export interface BackupRoom {
  /** Bytes the account would use afterwards (at least; see backupRoom). */
  usedAfter: number;
  /** Bytes the campaign may take: the quota, less what the account's other backups use (at most; see backupRoom). */
  freeBytes: number;
  /** False when the backup clearly won't fit, so the app refuses before uploading. */
  fits: boolean;
  /**
   * True when it is the records that clearly won't fit in their own quota
   * (only checked when the server says what that quota is).
   */
  tooMuchText: boolean;
  /** Record bytes the campaign may take (at most), if the server says. */
  freeRecordBytes?: number;
}

/** What the server says about the account's storage. Servers before the records quota was reported leave it out. */
export interface AccountUsage {
  usedBytes: number;
  quotaBytes: number;
  usedRecordBytes?: number;
  recordsQuotaBytes?: number;
}

/** Whether `needed` is clearly more than `free`: over it by more than the estimate's margin. */
function clearlyOver(needed: number, free: number): boolean {
  return needed > free + needed * ESTIMATE_MARGIN;
}

/**
 * Whether a backup of `size` fits in the account: in its quota, and its
 * records in the records quota. A backup replaces the campaign's online copy,
 * so that copy's `existingCopyBytes` are freed. If they aren't known (the list
 * of backups wasn't fetched), the best case is assumed: every byte in use is
 * that copy. How much of the copy is records isn't known either, so the best
 * case is assumed there too: as much as the copy's size allows. So `fits` is
 * false only when the backup is sure not to fit.
 */
export function backupRoom(size: BackupSize, account: AccountUsage, existingCopyBytes?: number): BackupRoom {
  const freed = Math.min(existingCopyBytes ?? account.usedBytes, account.usedBytes);
  const freeBytes = Math.max(0, account.quotaBytes - (account.usedBytes - freed));
  const room: BackupRoom = {
    usedAfter: account.usedBytes - freed + size.bytes,
    freeBytes,
    fits: !clearlyOver(size.bytes, freeBytes),
    tooMuchText: false,
  };
  const { usedRecordBytes, recordsQuotaBytes } = account;
  if (usedRecordBytes === undefined || recordsQuotaBytes === undefined) return room;
  const freedRecords = Math.min(freed, usedRecordBytes);
  const freeRecordBytes = Math.max(0, recordsQuotaBytes - (usedRecordBytes - freedRecords));
  const tooMuchText = clearlyOver(size.recordBytes, freeRecordBytes);
  return { ...room, freeRecordBytes, tooMuchText, fits: room.fits && !tooMuchText };
}
