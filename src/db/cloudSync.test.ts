import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accountNotice,
  lastBackupTime,
  loadSession,
  mayBackUp,
  saveBackupTime,
  saveSession,
  type CloudSession,
} from '../lib/cloudSettings';
import { unwrapDataKey, deriveRecoverySecrets, encryptText, decryptText } from '../lib/encryption';
import { savePreference } from '../lib/preferences';
import { normalizeRecoveryCode } from '../lib/recoveryCode';
import { backupFromZip, BackupError, backupToZip, readCampaignBackup } from './backup';
import { decryptBackup, encryptBackup } from './backupEncryption';
import { createCampaign, deleteCampaign, getCampaign, renameCampaign } from './campaigns';
import {
  cancelBackupDeletion,
  changePassword,
  CloudSyncError,
  deleteAccount,
  deleteCloudCampaign,
  getAccount,
  getServerStatus,
  isUnlocked,
  listCloudCampaigns,
  logIn,
  logOut,
  makeNewRecoveryCode,
  pullCampaign,
  pushCampaign,
  requestPasswordReset,
  resendVerification,
  resetPasswordWithCode,
  resetPasswordWithoutCode,
  signUp,
  UNREADABLE_NAME,
  unlock,
  verifyEmail,
} from './cloudSync';
import { db } from './database';
import { forgetDataKey, loadDataKey, saveDataKey } from './dataKeyStore';
import { getAllLinks } from './linkIndex';
import { createMap } from './maps';
import { createNote } from './notes';
import { createPin } from './pins';

const SERVER = 'https://sync.example';
const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'a brand new password';
const USERNAME = 'Elminster';
const EMAIL = 'elminster@example.com';
const RESET_TOKEN = 'kQ2m9XdA1b2C3d4E5f6G7h8J9k0MnPqRsTuVwXyZ_-0';

interface FakeAccount {
  loginSecret: string;
  kdfSalt: string;
  kdfIterations: number;
  wrappedDataKey: string | null;
  recoveryProof: string | null;
  recoveryWrappedDataKey: string | null;
  backupsDeleteAt: string | null;
  emailVerified: boolean;
  /** Undefined: left out of answers, like an older server. */
  storageGranted: boolean | undefined;
  /** The newest data key's number. */
  keyGeneration: number;
  paid: boolean;
  /** The old key (keyGeneration - 1) while it waits for its old code: its proof, its copy, and its date. */
  oldRecoveryProof: string | null;
  oldRecoveryWrappedDataKey: string | null;
  oldBackupsDeleteAt: string | null;
  /** The old key, wrapped by the newest, once its old code turned up. */
  oldWrappedDataKey: string | null;
}

/** When the fake server's locks run out. */
const DELETE_AT = '2026-12-04T00:00:00.000Z';

/** What the app can send in a form. Each request has only some of these. */
interface FakeForm {
  loginSecret: string;
  currentLoginSecret: string;
  kdfSalt: string;
  kdfIterations: number;
  wrappedDataKey: string;
  recoveryProof: string;
  recoveryWrappedDataKey: string;
  oldWrappedDataKey: string;
  giveUpBackups: boolean;
}

interface SeenRequest {
  url: string;
  method: string;
  authorization: string | null;
  /** The body as text: JSON as sent, and a zip as the backup it holds. */
  body: string;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const empty = () => new Response(null, { status: 204 });

/**
 * A stand-in for server/ that keeps one account, enough to run the app's real
 * key handling from end to end. The server's own rules are tested against the
 * real thing in server/test/.
 */
class FakeServer {
  account: FakeAccount | undefined;
  sessions = new Set<string>();
  campaigns = new Map<string, { zip: Uint8Array<ArrayBuffer>; name: string; keyGeneration: number }>();
  requests: SeenRequest[] = [];
  /** Set to make the next salt answer these instead. */
  saltOverride: { kdfSalt: string; kdfIterations: number } | undefined;
  /** Whether a new account gets storage. Undefined: an older server, which doesn't say. */
  grantStorage: boolean | undefined = true;
  /** Whether signing up sends the email. Undefined: an older server, which doesn't say. */
  emailSent: boolean | undefined = true;
  /** The answer to GET /api/status. Undefined: an older server, which has no such route. */
  status: { slotsLeft: number; quotaBytes: number } | undefined = { slotsLeft: 3, quotaBytes: 40 * 1024 * 1024 };
  /** The records quota fields of the account. Undefined: an older server, which doesn't send them. */
  records: Record<string, unknown> | undefined = { usedRecordBytes: 0, recordsQuotaBytes: 10 * 1024 * 1024 };

  private newSession(): string {
    const token = `session-${crypto.randomUUID()}`;
    this.sessions.add(token);
    return token;
  }

  private view() {
    const account = this.account;
    if (!account) throw new Error('no account');
    const backupState = account.backupsDeleteAt ? 'locked' : account.wrappedDataKey === null ? 'none' : 'ready';
    return {
      username: USERNAME,
      email: EMAIL,
      emailVerified: account.emailVerified,
      createdAt: '2026-10-13T18:00:00.000Z',
      usedBytes: 0,
      quotaBytes: 100 * 1024 * 1024,
      campaignCount: this.campaigns.size,
      wrappedDataKey: account.wrappedDataKey,
      backupState,
      backupsDeleteAt: account.backupsDeleteAt,
      ...(account.storageGranted === undefined ? {} : { storageGranted: account.storageGranted }),
      ...this.records,
      keyGeneration: account.keyGeneration,
      oldWrappedDataKey: account.oldWrappedDataKey,
      oldBackupsDeleteAt: account.oldBackupsDeleteAt,
      paid: account.paid,
      paidUntil: account.paid ? '2027-11-11T00:00:00.000Z' : null,
    };
  }

  /** When the campaign is locked until, as the real server works it out, or null. */
  private lockedUntil(keyGeneration: number): string | null {
    const account = this.account;
    if (!account) return null;
    if (account.oldBackupsDeleteAt && keyGeneration < account.keyGeneration) return account.oldBackupsDeleteAt;
    return account.backupsDeleteAt;
  }

  /** Whether the newest key opens any backup: its own, or an open old key's. */
  private newestKeyHasBackups(): boolean {
    const account = this.account;
    return [...this.campaigns.values()].some(
      (campaign) => !(account?.oldBackupsDeleteAt && campaign.keyGeneration < account.keyGeneration),
    );
  }

  /** What the list and an upload say about a campaign. */
  private summary(id: string, name: string, keyGeneration: number) {
    return {
      id,
      name,
      exportedAt: null,
      updatedAt: '2026-10-14T09:30:00.000Z',
      sizeBytes: 1234,
      noteCount: 2,
      mapCount: 1,
      keyGeneration,
      lockedUntil: this.lockedUntil(keyGeneration),
    };
  }

  answer = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const [path = '', query = ''] = url.slice(SERVER.length).split('?');
    const method = init.method ?? 'GET';
    const authorization = new Headers(init.headers).get('Authorization');
    const isZip = init.body instanceof Uint8Array;
    const text = isZip ? JSON.stringify(backupFromZip(init.body as Uint8Array)) : String(init.body ?? '');
    this.requests.push({ url, method, authorization, body: text });
    const form = (isZip || !init.body ? {} : JSON.parse(text)) as FakeForm;

    if (path === '/api/accounts' && method === 'POST') {
      this.account = {
        loginSecret: form.loginSecret,
        kdfSalt: form.kdfSalt,
        kdfIterations: form.kdfIterations,
        wrappedDataKey: form.wrappedDataKey,
        recoveryProof: form.recoveryProof,
        recoveryWrappedDataKey: form.recoveryWrappedDataKey,
        backupsDeleteAt: null,
        emailVerified: false,
        storageGranted: this.grantStorage,
        keyGeneration: 1,
        paid: false,
        oldRecoveryProof: null,
        oldRecoveryWrappedDataKey: null,
        oldBackupsDeleteAt: null,
        oldWrappedDataKey: null,
      };
      const emailSent = this.emailSent === undefined ? {} : { emailSent: this.emailSent };
      return json({ token: this.newSession(), account: this.view(), ...emailSent }, 201);
    }
    if (path === '/api/status' && method === 'GET') {
      return this.status ? json(this.status) : json({ error: 'Not found.' }, 404);
    }
    if (path === '/api/sessions/salt') {
      const stored = this.account ?? { kdfSalt: 'AAECAwQFBgcICQoLDA0ODw==', kdfIterations: 600_000 };
      const { kdfSalt, kdfIterations } = this.saltOverride ?? stored;
      return json({ kdfSalt, kdfIterations });
    }
    if (path === '/api/sessions' && method === 'POST') {
      if (this.account?.loginSecret !== form.loginSecret) return json({ error: 'Wrong username or password.' }, 401);
      return json({ token: this.newSession(), account: this.view() });
    }
    if (path === '/api/email-verifications') {
      if (this.account) this.account.emailVerified = true;
      return empty();
    }
    if (path === '/api/password-resets') return new Response(null, { status: 202 });
    if (path === '/api/password-resets/recovery-key') return this.recoveryKey(form.recoveryProof);
    if (path === '/api/password-resets/complete') return this.completeReset(form);

    const token = authorization?.replace('Bearer ', '') ?? '';
    if (!this.sessions.has(token) || !this.account)
      return json({ error: 'You’ve been logged out. Log in again.' }, 401);

    if (path === '/api/sessions/current') {
      this.sessions.delete(token);
      return empty();
    }
    if (path === '/api/accounts/me' && method === 'GET') return json(this.view());
    if (path === '/api/accounts/me' && method === 'DELETE') {
      if (form.loginSecret !== this.account.loginSecret) return json({ error: 'That password isn’t right.' }, 403);
      this.account = undefined;
      this.sessions.clear();
      this.campaigns.clear();
      return empty();
    }
    if (path === '/api/accounts/me/password') {
      if (form.currentLoginSecret !== this.account.loginSecret)
        return json({ error: 'That password isn’t right.' }, 403);
      this.setPassword(form);
      this.account.wrappedDataKey = form.wrappedDataKey ?? null;
      this.sessions = new Set([token]);
      return empty();
    }
    if (path === '/api/accounts/me/data-key') {
      if (form.loginSecret !== this.account.loginSecret) return json({ error: 'That password isn’t right.' }, 403);
      if (this.account.wrappedDataKey !== null) return json({ error: 'Your encryption key has changed.' }, 409);
      if (this.account.backupsDeleteAt) {
        // A paid account with one key keeps the locked one as its old key.
        if (!this.account.paid || this.account.oldBackupsDeleteAt || this.account.oldWrappedDataKey) {
          return json({ error: 'Your encryption key has changed.' }, 409);
        }
        this.account.oldRecoveryProof = this.account.recoveryProof;
        this.account.oldRecoveryWrappedDataKey = this.account.recoveryWrappedDataKey;
        this.account.oldBackupsDeleteAt = this.account.backupsDeleteAt;
        this.account.backupsDeleteAt = null;
        this.account.keyGeneration += 1;
      }
      this.account.wrappedDataKey = form.wrappedDataKey;
      this.account.recoveryProof = form.recoveryProof;
      this.account.recoveryWrappedDataKey = form.recoveryWrappedDataKey;
      return empty();
    }
    if (path === '/api/accounts/me/recovery-key') return this.recoveryKey(form.recoveryProof);
    if (path === '/api/accounts/me/recover') {
      if (form.loginSecret !== this.account.loginSecret) return json({ error: 'That password isn’t right.' }, 403);
      if (form.recoveryProof === this.account.oldRecoveryProof && form.oldWrappedDataKey) {
        this.account.oldWrappedDataKey = form.oldWrappedDataKey;
        this.account.oldRecoveryProof = null;
        this.account.oldRecoveryWrappedDataKey = null;
        this.account.oldBackupsDeleteAt = null;
      } else if (
        form.recoveryProof === this.account.recoveryProof &&
        this.account.backupsDeleteAt &&
        form.wrappedDataKey
      ) {
        this.account.wrappedDataKey = form.wrappedDataKey;
        this.account.backupsDeleteAt = null;
      } else {
        return json({ error: 'That recovery code isn’t right.' }, 403);
      }
      this.sessions = new Set([token]);
      return empty();
    }
    if (path === '/api/accounts/me/recovery-code') {
      if (form.loginSecret !== this.account.loginSecret) return json({ error: 'That password isn’t right.' }, 403);
      this.account.recoveryProof = form.recoveryProof;
      this.account.recoveryWrappedDataKey = form.recoveryWrappedDataKey;
      return empty();
    }
    if (path === '/api/accounts/me/verification') return empty();
    if (path === '/api/campaigns') {
      return json([...this.campaigns].map(([id, { name, keyGeneration }]) => this.summary(id, name, keyGeneration)));
    }
    const campaignId = path.replace('/api/campaigns/', '');
    const stored = this.campaigns.get(campaignId);
    const locked = stored ? this.lockedUntil(stored.keyGeneration) : this.account.backupsDeleteAt;
    if ((method === 'PUT' || method === 'DELETE') && locked) {
      return json(
        { error: `This campaign’s online backup is locked until ${locked.slice(0, 10)}, then deleted.` },
        423,
      );
    }
    if (method === 'PUT') {
      const sent = new URLSearchParams(query).get('keyGeneration');
      const { keyGeneration } = this.account;
      if (sent !== null && Number(sent) !== keyGeneration)
        return json({ error: 'Your encryption key has changed.' }, 409);
      const zip = init.body as Uint8Array<ArrayBuffer>;
      const name = backupFromZip(zip).campaign.name;
      this.campaigns.set(campaignId, { zip, name, keyGeneration });
      if (![...this.campaigns.values()].some((campaign) => campaign.keyGeneration < keyGeneration)) {
        this.account.oldWrappedDataKey = null;
      }
      return json(this.summary(campaignId, name, keyGeneration));
    }
    if (method === 'DELETE') {
      this.campaigns.delete(campaignId);
      return empty();
    }
    return stored ? new Response(stored.zip) : json({ error: 'There is no online backup of this campaign.' }, 404);
  };

  private recoveryKey(recoveryProof: string): Response {
    const account = this.account;
    if (account && account.recoveryProof === recoveryProof) {
      return json({
        recoveryWrappedDataKey: account.recoveryWrappedDataKey,
        keyGeneration: account.keyGeneration,
        oldKey: false,
      });
    }
    if (account?.oldRecoveryProof && account.oldRecoveryProof === recoveryProof) {
      return json({
        recoveryWrappedDataKey: account.oldRecoveryWrappedDataKey,
        keyGeneration: account.keyGeneration - 1,
        oldKey: true,
      });
    }
    return json({ error: 'That recovery code isn’t right.' }, 403);
  }

  private setPassword(form: FakeForm): void {
    if (!this.account) return;
    this.account.loginSecret = form.loginSecret;
    this.account.kdfSalt = form.kdfSalt;
    this.account.kdfIterations = form.kdfIterations;
  }

  private completeReset(form: FakeForm): Response {
    if (!this.account) return json({ error: 'This link has expired.' }, 400);
    if (form.giveUpBackups === true) {
      this.account.wrappedDataKey = null;
      if (this.newestKeyHasBackups()) {
        this.account.backupsDeleteAt ??= DELETE_AT;
      } else {
        this.account.recoveryProof = null;
        this.account.recoveryWrappedDataKey = null;
        this.account.oldWrappedDataKey = null;
      }
    } else {
      if (this.account.recoveryProof !== form.recoveryProof)
        return json({ error: 'That recovery code isn’t right.' }, 403);
      this.account.wrappedDataKey = form.wrappedDataKey;
      this.account.backupsDeleteAt = null;
    }
    this.setPassword(form);
    this.account.emailVerified = true;
    this.sessions.clear();
    return json({ token: this.newSession(), account: this.view() });
  }

  /** Everything sent so far, as one text to search. */
  allSent(): string {
    return this.requests.map((request) => `${request.url} ${request.authorization} ${request.body}`).join('\n');
  }
}

let server: FakeServer;

/** localStorage for the session (Node has none). */
function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

/** Starts over as a browser that has never seen the account. Campaigns stay, to keep tests short. */
async function anotherBrowser() {
  vi.stubGlobal('localStorage', memoryStorage());
  await forgetDataKey();
}

async function buildCampaign() {
  const campaign = await createCampaign('Waterdeep');
  const map = await createMap({
    campaignId: campaign.id,
    title: 'City',
    image: new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
  });
  const volo = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
  await createNote({
    campaignId: campaign.id,
    title: 'Session 1',
    template: 'session',
    body: `Met [[id:${volo.id}]].`,
  });
  await createPin({ mapId: map.id, x: 25, y: 75, target: { kind: 'note', id: volo.id } });
  return campaign;
}

/** Signs up in this browser, and returns the recovery code. */
async function signUpVolo(): Promise<string> {
  const { recoveryCode } = await signUp({ username: USERNAME, email: EMAIL, password: PASSWORD });
  return recoveryCode;
}

const accept = () => Promise.resolve(true);

beforeEach(() => {
  server = new FakeServer();
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubEnv('VITE_SYNC_URL', `${SERVER}/`);
  vi.stubGlobal('fetch', vi.fn(server.answer));
});

afterEach(async () => {
  await forgetDataKey();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('what leaves the browser', () => {
  /** Runs nearly everything the app can send. */
  async function everyFlow() {
    const campaign = await buildCampaign();
    const code = await signUpVolo();
    await verifyEmail(RESET_TOKEN);
    await pushCampaign(campaign.id);
    await listCloudCampaigns();
    await logOut();
    await logIn(USERNAME, PASSWORD);
    await pullCampaign(campaign.id, accept);
    await changePassword(PASSWORD, NEW_PASSWORD);
    const secondCode = await makeNewRecoveryCode(NEW_PASSWORD);
    await resetPasswordWithoutCode(RESET_TOKEN, PASSWORD);
    await cancelBackupDeletion(secondCode, PASSWORD);
    await resetPasswordWithCode(RESET_TOKEN, secondCode, NEW_PASSWORD);
    return { codes: [code, secondCode], kdfSalt: server.account?.kdfSalt ?? '' };
  }

  it('never includes the password, the recovery code, or what the user wrote', async () => {
    const { codes } = await everyFlow();
    const sent = server.allSent();
    expect(server.requests.length).toBeGreaterThan(15);
    for (const secret of [PASSWORD, NEW_PASSWORD]) expect(sent).not.toContain(secret);
    for (const code of codes) {
      expect(sent).not.toContain(code);
      expect(sent).not.toContain(normalizeRecoveryCode(code));
      expect(sent).not.toContain(code.slice(0, 9)); // not even a part of it
    }
    for (const written of ['Waterdeep', 'Volo', 'Session 1', 'City', 'Met [[']) {
      expect(sent).not.toContain(written);
    }
  });

  it('never includes a wrap key', async () => {
    const { codes, kdfSalt } = await everyFlow();
    // Works out both wrap keys the way the app does, apart from the app's code.
    const encoder = new TextEncoder();
    /** The wrap key's bytes, from `secret` by HKDF, as text in each form it might be sent. */
    async function wrapKeyTexts(secret: BufferSource, hkdfSalt: string): Promise<string[]> {
      const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits(
        { name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(hkdfSalt), info: encoder.encode('key wrap') },
        base,
        256,
      );
      const bytes = new Uint8Array(bits);
      return [
        Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(''),
        btoa(String.fromCharCode(...bytes)),
      ];
    }

    const recoveryCode = encoder.encode(normalizeRecoveryCode(codes[1] ?? '') ?? '');
    const salt = Uint8Array.from(atob(kdfSalt), (char) => char.charCodeAt(0));
    const passwordKey = await crypto.subtle.importKey('raw', encoder.encode(NEW_PASSWORD), 'PBKDF2', false, [
      'deriveBits',
    ]);
    const stretched = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000 },
      passwordKey,
      256,
    );

    const sent = server.allSent();
    const wrapKeys = [
      ...(await wrapKeyTexts(recoveryCode, 'ac-notes recovery code v1')),
      ...(await wrapKeyTexts(stretched, 'ac-notes account v1')),
    ];
    for (const text of wrapKeys) expect(sent).not.toContain(text);
    // These really are the secrets the flows used: the login secret comes from the same stretched password.
    const base = await crypto.subtle.importKey('raw', stretched, 'HKDF', false, ['deriveBits']);
    const loginBits = await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: encoder.encode('ac-notes account v1'), info: encoder.encode('proof') },
      base,
      256,
    );
    const loginSecret = Array.from(new Uint8Array(loginBits), (byte) => byte.toString(16).padStart(2, '0')).join('');
    expect(sent).toContain(loginSecret);
  });

  it('gives the server a login secret that isn’t the wrap key', async () => {
    await signUpVolo();
    const { loginSecret, wrappedDataKey } = server.account ?? {};
    const bytes = Uint8Array.from(loginSecret?.match(/../g) ?? [], (hex) => Number.parseInt(hex, 16));
    const fromServer = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['decrypt']);
    await expect(unwrapDataKey(fromServer, wrappedDataKey ?? '', 'password')).rejects.toThrow();
  });

  it('refuses a server that asks to weaken the password, and sends nothing derived from it', async () => {
    await signUpVolo();
    await logOut();
    server.saltOverride = { kdfSalt: 'AAECAwQFBgcICQoLDA0ODw==', kdfIterations: 1 };
    server.requests = [];
    await expect(logIn(USERNAME, PASSWORD)).rejects.toThrow('unsafe password settings');
    expect(server.requests.map((request) => request.url)).toEqual([`${SERVER}/api/sessions/salt`]);
    expect(loadSession()).toBeUndefined();
  });
});

describe('signing up', () => {
  it('logs in, keeps the data key, and gives a recovery code once', async () => {
    const code = await signUpVolo();
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(loadSession()).toMatchObject({ username: USERNAME, emailVerified: false, backupState: 'ready' });
    expect(await isUnlocked()).toBe(true);
    // Nothing in this browser's storage holds the code or the password.
    const stored = JSON.stringify(loadSession());
    expect(stored).not.toContain(code);
    expect(stored).not.toContain(PASSWORD);
  });

  it('wraps the same data key for the password and for the recovery code', async () => {
    const campaign = await buildCampaign();
    const code = await signUpVolo();
    await pushCampaign(campaign.id);
    const { wrapKey } = await deriveRecoverySecrets(code);
    const dataKey = await unwrapDataKey(wrapKey, server.account?.recoveryWrappedDataKey ?? '', 'recovery');
    const stored = server.campaigns.get(campaign.id);
    const backup = await decryptBackup(backupFromZip(stored?.zip ?? new Uint8Array()), dataKey);
    expect(backup.campaign.name).toBe('Waterdeep');
  });

  it('refuses a bad password without a request', async () => {
    for (const [password, message] of [
      ['short', 'Use at least 8 characters'],
      ['VOLOVOLO', 'can’t be your username'],
    ] as const) {
      const username = password === 'VOLOVOLO' ? 'volovolo' : USERNAME;
      await expect(signUp({ username, email: EMAIL, password })).rejects.toThrow(message);
    }
    expect(server.requests).toEqual([]);
    expect(loadSession()).toBeUndefined();
  });

  it('keeps nothing if the server refuses', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(json({ error: 'That username is taken. Try another one.' }, 409)));
    await expect(signUpVolo()).rejects.toThrow(new CloudSyncError('That username is taken. Try another one.'));
    expect(loadSession()).toBeUndefined();
    expect(await isUnlocked()).toBe(false);
  });
});

describe('logging in', () => {
  it('on another computer brings the backups there', async () => {
    const campaign = await buildCampaign();
    await signUpVolo();
    await pushCampaign(campaign.id);
    const before = await readCampaignBackup(campaign.id, new Date(0));
    const linksBefore = await getAllLinks();
    await deleteCampaign(campaign.id);

    await anotherBrowser();
    await logIn(USERNAME, PASSWORD);

    expect(await listCloudCampaigns()).toMatchObject([{ id: campaign.id, name: 'Waterdeep' }]);
    const confirmReplace = vi.fn(accept);
    expect(await pullCampaign(campaign.id, confirmReplace)).toEqual(campaign);
    expect(confirmReplace).toHaveBeenCalledWith(expect.objectContaining({ campaign }));
    expect(await readCampaignBackup(campaign.id, new Date(0))).toEqual(before);
    expect(await getAllLinks()).toEqual(linksBefore);
  });

  it('with a wrong password keeps nothing', async () => {
    await signUpVolo();
    await anotherBrowser();
    await expect(logIn(USERNAME, 'not the password')).rejects.toThrow('Wrong username or password.');
    expect(loadSession()).toBeUndefined();
    expect(await isUnlocked()).toBe(false);
  });

  it('keeps nothing if the password logs in but the server’s key doesn’t open with it', async () => {
    await signUpVolo();
    await anotherBrowser();
    const account = server.account;
    if (account) account.wrappedDataKey = account.recoveryWrappedDataKey; // swapped on the server
    await expect(logIn(USERNAME, PASSWORD)).rejects.toThrow('can’t be opened with this password');
    expect(loadSession()).toBeUndefined();
  });

  it('survives a reload: the key stays, and needs no password', async () => {
    const campaign = await buildCampaign();
    await signUpVolo();
    // A reload starts with nothing in memory: only what IndexedDB has.
    const session = loadSession();
    const row = await db.dataKeys.get('current');
    expect(row?.sessionToken).toBe(session?.token);
    expect(row?.key.extractable).toBe(false);
    await pushCampaign(campaign.id);
  });

  it('ends with logging out, which forgets the key too', async () => {
    await signUpVolo();
    await logOut();
    expect(loadSession()).toBeUndefined();
    expect(await db.dataKeys.count()).toBe(0);
    expect(await isUnlocked()).toBe(false);
    expect(await listCloudCampaigns()).toEqual([]);
    expect(await getAccount()).toBeUndefined();
  });

  it('logs out here even if the server can’t be reached', async () => {
    await signUpVolo();
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    await logOut();
    expect(loadSession()).toBeUndefined();
    expect(await db.dataKeys.count()).toBe(0);
  });

  it('ends when the server no longer knows the session, which forgets the key', async () => {
    await signUpVolo();
    server.sessions.clear();
    await expect(listCloudCampaigns()).rejects.toThrow('You’ve been logged out. Log in again.');
    expect(loadSession()).toBeUndefined();
    expect(await db.dataKeys.count()).toBe(0);
  });
});

describe('the kept key', () => {
  it('belongs to one session, and isn’t used for another', async () => {
    await signUpVolo();
    const token = loadSession()?.token ?? '';
    const key = await loadDataKey(token);
    expect(key).toBeDefined();
    expect(await loadDataKey('another session')).toBeUndefined();

    await saveDataKey('another session', key as CryptoKey);
    expect(await loadDataKey(token)).toBeUndefined();
  });

  it('can be got back with the password if this browser lost it', async () => {
    const campaign = await buildCampaign();
    await signUpVolo();
    await forgetDataKey();
    expect(await isUnlocked()).toBe(false);
    await expect(pushCampaign(campaign.id)).rejects.toThrow('Enter your password first');
    expect(await listCloudCampaigns()).toEqual([]);

    await expect(unlock('not the password')).rejects.toThrow('That password isn’t right.');
    expect(await isUnlocked()).toBe(false);

    await unlock(PASSWORD);
    expect(await isUnlocked()).toBe(true);
    await pushCampaign(campaign.id);
  });

  it('shows names as unreadable while it is missing', async () => {
    const campaign = await buildCampaign();
    await signUpVolo();
    await pushCampaign(campaign.id);
    await forgetDataKey();
    expect(await listCloudCampaigns()).toMatchObject([{ id: campaign.id, name: UNREADABLE_NAME }]);
    await expect(pullCampaign(campaign.id, accept)).rejects.toThrow('Enter your password first');
  });
});

describe('changing the password', () => {
  it('keeps the same data key, so backups open on another computer with the new password', async () => {
    const campaign = await buildCampaign();
    await signUpVolo();
    await pushCampaign(campaign.id);
    const uploads = server.campaigns.get(campaign.id)?.zip;
    const saltBefore = server.account?.kdfSalt;

    await changePassword(PASSWORD, NEW_PASSWORD);

    expect(server.campaigns.get(campaign.id)?.zip).toBe(uploads); // not uploaded again
    expect(server.account?.kdfSalt).not.toBe(saltBefore); // a new salt for a new password
    expect(await isUnlocked()).toBe(true);
    await pushCampaign(campaign.id);

    await anotherBrowser();
    await expect(logIn(USERNAME, PASSWORD)).rejects.toThrow('Wrong username or password.');
    await logIn(USERNAME, NEW_PASSWORD);
    expect(await pullCampaign(campaign.id, accept)).toMatchObject({ id: campaign.id });
  });

  it('needs the current password, and a good new one', async () => {
    await signUpVolo();
    const before = server.account?.wrappedDataKey;
    await expect(changePassword('not the password', NEW_PASSWORD)).rejects.toThrow('That password isn’t right.');
    await expect(changePassword(PASSWORD, 'short')).rejects.toThrow('Use at least 8 characters');
    expect(server.account?.wrappedDataKey).toBe(before);
  });
});

describe('forgetting the password', () => {
  it('with the recovery code, keeps the backups, on a browser that has never seen them', async () => {
    const campaign = await buildCampaign();
    const code = await signUpVolo();
    await pushCampaign(campaign.id);
    await deleteCampaign(campaign.id);
    await anotherBrowser();

    const { account } = await resetPasswordWithCode(RESET_TOKEN, code, NEW_PASSWORD);

    expect(account.backupState).toBe('ready');
    expect(await isUnlocked()).toBe(true);
    expect(await pullCampaign(campaign.id, accept)).toMatchObject({ name: 'Waterdeep' });
    await anotherBrowser();
    await logIn(USERNAME, NEW_PASSWORD);
    expect(await listCloudCampaigns()).toMatchObject([{ name: 'Waterdeep' }]);
  });

  it('accepts the code however it is typed, and refuses a wrong one, changing nothing', async () => {
    const code = await signUpVolo();
    await anotherBrowser();
    const before = server.account?.loginSecret;

    await expect(resetPasswordWithCode(RESET_TOKEN, 'hello', NEW_PASSWORD)).rejects.toThrow(
      'doesn’t look like a recovery code',
    );
    await expect(
      resetPasswordWithCode(RESET_TOKEN, 'ZZZZ-YYYY-XXXX-WWWW-VVVV-TTTT-SSSS-RRRR', NEW_PASSWORD),
    ).rejects.toThrow('That recovery code isn’t right.');
    expect(server.account?.loginSecret).toBe(before);
    expect(loadSession()).toBeUndefined();

    const typed = ` ${code.toLowerCase().replaceAll('-', ' ')} `;
    expect((await resetPasswordWithCode(RESET_TOKEN, typed, NEW_PASSWORD)).account.backupState).toBe('ready');
  });

  it('without the code and with backups, locks them, and can’t open or back up', async () => {
    const campaign = await buildCampaign();
    await signUpVolo();
    await pushCampaign(campaign.id);
    await anotherBrowser();

    const { account, recoveryCode } = await resetPasswordWithoutCode(RESET_TOKEN, NEW_PASSWORD);

    expect(account).toMatchObject({ backupState: 'locked', backupsDeleteAt: '2026-12-04T00:00:00.000Z' });
    expect(recoveryCode).toBeUndefined();
    expect(loadSession()).toMatchObject({ backupState: 'locked', backupsDeleteAt: '2026-12-04T00:00:00.000Z' });
    expect(await isUnlocked()).toBe(false);
    await expect(pushCampaign(campaign.id)).rejects.toThrow('Enter your password first');
    await expect(pullCampaign(campaign.id, accept)).rejects.toThrow('Enter your password first');
    expect(await listCloudCampaigns()).toMatchObject([{ name: UNREADABLE_NAME }]);
  });

  it('without the code and without backups, starts over with a new code and a new data key', async () => {
    const campaign = await buildCampaign();
    const oldCode = await signUpVolo();
    await anotherBrowser();

    const { account, recoveryCode } = await resetPasswordWithoutCode(RESET_TOKEN, NEW_PASSWORD);

    expect(account.backupState).toBe('ready');
    expect(recoveryCode).toBeDefined();
    expect(recoveryCode).not.toBe(oldCode);
    expect(await isUnlocked()).toBe(true);
    expect(loadSession()?.backupState).toBe('ready');
    await pushCampaign(campaign.id);
    expect((await deriveRecoverySecrets(recoveryCode ?? '')).recoveryProof).toBe(server.account?.recoveryProof);
  });

  it('then, the code cancels the deletion and brings the backups back', async () => {
    const campaign = await buildCampaign();
    const code = await signUpVolo();
    await pushCampaign(campaign.id);
    await deleteCampaign(campaign.id);
    await anotherBrowser();
    await resetPasswordWithoutCode(RESET_TOKEN, NEW_PASSWORD);

    const account = await cancelBackupDeletion(code, NEW_PASSWORD);

    expect(account).toMatchObject({ backupState: 'ready', backupsDeleteAt: null });
    expect(loadSession()).toMatchObject({ backupState: 'ready', backupsDeleteAt: null });
    expect(await isUnlocked()).toBe(true);
    expect(await pullCampaign(campaign.id, accept)).toMatchObject({ name: 'Waterdeep' });

    // And the new password opens them from now on.
    await anotherBrowser();
    await logIn(USERNAME, NEW_PASSWORD);
    expect(await listCloudCampaigns()).toMatchObject([{ name: 'Waterdeep' }]);
  });

  it('then, a wrong code changes nothing', async () => {
    const campaign = await buildCampaign();
    await signUpVolo();
    await pushCampaign(campaign.id);
    await resetPasswordWithoutCode(RESET_TOKEN, NEW_PASSWORD);
    await expect(cancelBackupDeletion('ZZZZ-YYYY-XXXX-WWWW-VVVV-TTTT-SSSS-RRRR', NEW_PASSWORD)).rejects.toThrow(
      'That recovery code isn’t right.',
    );
    expect(loadSession()?.backupState).toBe('locked');
    expect(server.account?.backupsDeleteAt).not.toBeNull();
  });

  it('then, a login sees the lock, and the next one after the date starts over', async () => {
    const campaign = await buildCampaign();
    await signUpVolo();
    await pushCampaign(campaign.id);
    await anotherBrowser();
    await resetPasswordWithoutCode(RESET_TOKEN, NEW_PASSWORD);

    await anotherBrowser();
    const locked = await logIn(USERNAME, NEW_PASSWORD);
    expect(locked.account.backupState).toBe('locked');
    expect(locked.recoveryCode).toBeUndefined();

    // The date comes: the server deleted the backups and what opened them.
    const account = server.account;
    if (account) {
      account.backupsDeleteAt = null;
      account.recoveryProof = null;
      account.recoveryWrappedDataKey = null;
    }
    server.campaigns.clear();

    await anotherBrowser();
    const fresh = await logIn(USERNAME, NEW_PASSWORD);
    expect(fresh.account.backupState).toBe('ready');
    expect(fresh.recoveryCode).toBeDefined();
    expect(await isUnlocked()).toBe(true);
    await pushCampaign(campaign.id);
  });

  it('after the date, for a browser already logged in, forgets the old key and asks for the password', async () => {
    const campaign = await buildCampaign();
    await signUpVolo();
    await pushCampaign(campaign.id);
    await resetPasswordWithoutCode(RESET_TOKEN, NEW_PASSWORD);
    const account = server.account;
    if (account) {
      account.backupsDeleteAt = null;
      account.recoveryProof = null;
      account.recoveryWrappedDataKey = null;
    }
    server.campaigns.clear();

    expect((await getAccount())?.backupState).toBe('none');
    expect(await isUnlocked()).toBe(false);
    await expect(unlock('a mistyped password')).rejects.toThrow('That password isn’t right.');
    expect(server.account?.wrappedDataKey).toBeNull();

    const { recoveryCode } = await unlock(NEW_PASSWORD);
    expect(recoveryCode).toBeDefined();
    expect(await isUnlocked()).toBe(true);
    await pushCampaign(campaign.id);
  });

  it('asks the server for a link without saying whether the account exists', async () => {
    await requestPasswordReset(EMAIL);
    expect(server.requests.at(-1)?.body).toBe(JSON.stringify({ email: EMAIL }));
  });
});

describe('a new recovery code', () => {
  it('opens the backups, and the old one stops working', async () => {
    const campaign = await buildCampaign();
    const oldCode = await signUpVolo();
    await pushCampaign(campaign.id);

    const newCode = await makeNewRecoveryCode(PASSWORD);

    expect(newCode).not.toBe(oldCode);
    await anotherBrowser();
    await expect(resetPasswordWithCode(RESET_TOKEN, oldCode, NEW_PASSWORD)).rejects.toThrow(
      'That recovery code isn’t right.',
    );
    await resetPasswordWithCode(RESET_TOKEN, newCode, NEW_PASSWORD);
    expect(await listCloudCampaigns()).toMatchObject([{ name: 'Waterdeep' }]);
  });

  it('needs the password', async () => {
    const code = await signUpVolo();
    const proof = server.account?.recoveryProof;
    await expect(makeNewRecoveryCode('not the password')).rejects.toThrow('That password isn’t right.');
    expect(server.account?.recoveryProof).toBe(proof);
    expect((await deriveRecoverySecrets(code)).recoveryProof).toBe(proof);
  });
});

describe('deleting the account', () => {
  it('needs the password, then logs out and forgets the key', async () => {
    await signUpVolo();
    await expect(deleteAccount('not the password')).rejects.toThrow('That password isn’t right.');
    expect(loadSession()).toBeDefined();

    await deleteAccount(PASSWORD);
    expect(server.account).toBeUndefined();
    expect(loadSession()).toBeUndefined();
    expect(await db.dataKeys.count()).toBe(0);
  });
});

describe('the account', () => {
  it('learns when the email is confirmed, without giving the wrapped key to the page', async () => {
    await signUpVolo();
    await resendVerification();
    expect(loadSession()?.emailVerified).toBe(false);
    await verifyEmail(RESET_TOKEN);

    const account = await getAccount();
    expect(account?.emailVerified).toBe(true);
    expect(account).not.toHaveProperty('wrappedDataKey');
    expect(loadSession()?.emailVerified).toBe(true);
  });
});

describe('free spots', () => {
  it('are read from the server’s status, without logging in', async () => {
    expect(await getServerStatus()).toEqual({ slotsLeft: 3, quotaBytes: 40 * 1024 * 1024 });
    expect(server.requests).toMatchObject([{ url: `${SERVER}/api/status`, method: 'GET', authorization: null }]);
  });

  it('are unknown from an older server, a strange answer, or no connection, without throwing', async () => {
    server.status = undefined;
    expect(await getServerStatus()).toBeUndefined();

    vi.stubGlobal('fetch', () => Promise.resolve(json({ slotsLeft: 'many' })));
    expect(await getServerStatus()).toBeUndefined();
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('<html>Bad gateway</html>')));
    expect(await getServerStatus()).toBeUndefined();

    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    expect(await getServerStatus()).toBeUndefined();
  });

  it('are unknown, with no request, in a copy of the app without a server', async () => {
    const fetchMock = vi.fn(server.answer);
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('VITE_SYNC_URL', '');
    expect(await getServerStatus()).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('when taken, leave a new account waiting, which the session remembers until it gets one', async () => {
    server.grantStorage = false;
    const { account } = await signUp({ username: USERNAME, email: EMAIL, password: PASSWORD });
    expect(account.storageGranted).toBe(false);
    expect(loadSession()?.storageGranted).toBe(false);

    if (server.account) server.account.storageGranted = true; // a spot opened
    expect((await getAccount())?.storageGranted).toBe(true);
    expect(loadSession()?.storageGranted).toBe(true);
  });

  it('are taken to be granted when an older server doesn’t say', async () => {
    server.grantStorage = undefined;
    const { account } = await signUp({ username: USERNAME, email: EMAIL, password: PASSWORD });
    expect(account.storageGranted).toBe(true);
    expect(loadSession()?.storageGranted).toBe(true);
    expect((await getAccount())?.storageGranted).toBe(true);

    await anotherBrowser();
    expect((await logIn(USERNAME, PASSWORD)).account.storageGranted).toBe(true);
  });
});

describe('the records quota in the account', () => {
  it('is read when the server sends it', async () => {
    server.records = { usedRecordBytes: 1234, recordsQuotaBytes: 5678 };
    await signUp({ username: USERNAME, email: EMAIL, password: PASSWORD });
    expect(await getAccount()).toMatchObject({ usedRecordBytes: 1234, recordsQuotaBytes: 5678 });
  });

  it('is left out when an older server doesn’t send it, or sends something unreadable', async () => {
    server.records = undefined;
    await signUp({ username: USERNAME, email: EMAIL, password: PASSWORD });
    let account = await getAccount();
    expect(account).toBeDefined();
    expect(account && 'usedRecordBytes' in account).toBe(false);
    expect(account && 'recordsQuotaBytes' in account).toBe(false);

    server.records = { usedRecordBytes: 'lots', recordsQuotaBytes: 5678 };
    account = await getAccount();
    expect(account && 'usedRecordBytes' in account).toBe(false);
    expect(account && 'recordsQuotaBytes' in account).toBe(false);
  });
});

describe('the confirmation email at sign-up', () => {
  it('is said to be sent when the server sent it', async () => {
    expect((await signUp({ username: USERNAME, email: EMAIL, password: PASSWORD })).emailSent).toBe(true);
  });

  it('is said not to be sent when the server couldn’t send it, and the account is made all the same', async () => {
    server.emailSent = false;
    const result = await signUp({ username: USERNAME, email: EMAIL, password: PASSWORD });
    expect(result.emailSent).toBe(false);
    expect(loadSession()).toMatchObject({ username: USERNAME, emailVerified: false });
  });

  it('is taken to be sent when an older server doesn’t say', async () => {
    server.emailSent = undefined;
    expect((await signUp({ username: USERNAME, email: EMAIL, password: PASSWORD })).emailSent).toBe(true);
  });
});

describe('the stored session', () => {
  const stored = {
    token: 'session-1',
    username: USERNAME,
    emailVerified: true,
    backupState: 'ready' as const,
    backupsDeleteAt: null,
    oldBackupsDeleteAt: null,
  };

  it('keeps whether the account has storage', () => {
    saveSession({ ...stored, storageGranted: false });
    expect(loadSession()).toEqual({ ...stored, storageGranted: false });
    saveSession({ ...stored, storageGranted: true });
    expect(loadSession()).toEqual({ ...stored, storageGranted: true });
  });

  it('kept by an older app, without it, has storage', () => {
    savePreference('backupSession', JSON.stringify(stored));
    expect(loadSession()).toEqual({ ...stored, storageGranted: true });
  });
});

describe('the notice about the account', () => {
  const session: CloudSession = {
    token: 'session-1',
    username: USERNAME,
    emailVerified: true,
    backupState: 'ready',
    backupsDeleteAt: null,
    oldBackupsDeleteAt: null,
    storageGranted: true,
  };

  it('is none, and backing up is allowed, for a confirmed account with storage', () => {
    expect(accountNotice(session)).toBeUndefined();
    expect(mayBackUp(session)).toBe(true);
  });

  it('asks to confirm the email first, even while waiting for a spot', () => {
    for (const storageGranted of [true, false]) {
      const unconfirmed = { ...session, emailVerified: false, storageGranted };
      expect(accountNotice(unconfirmed)).toBe('confirmEmail');
      expect(mayBackUp(unconfirmed)).toBe(false);
    }
  });

  it('says a confirmed account without storage is waiting for a spot', () => {
    const waiting = { ...session, storageGranted: false };
    expect(accountNotice(waiting)).toBe('waitingForSpot');
    expect(mayBackUp(waiting)).toBe(false);
  });

  it('leaves locked backups to their own panel', () => {
    const locked = { ...session, backupState: 'locked' as const, storageGranted: false };
    expect(accountNotice(locked)).toBeUndefined();
    expect(mayBackUp(locked)).toBe(false);
  });
});

describe('backup times', () => {
  it('are recorded when a campaign is backed up, and forgotten when its backup is deleted', async () => {
    const campaign = await buildCampaign();
    await signUpVolo();
    expect(lastBackupTime(campaign.id)).toBeUndefined();

    await pushCampaign(campaign.id);
    expect(lastBackupTime(campaign.id)).toBe('2026-10-14T09:30:00.000Z');

    await deleteCloudCampaign(campaign.id);
    expect(lastBackupTime(campaign.id)).toBeUndefined();
  });

  it('are cleared when logging out', async () => {
    await signUpVolo();
    saveBackupTime('some-campaign', '2026-10-14T09:30:00.000Z');
    await logOut();
    expect(lastBackupTime('some-campaign')).toBeUndefined();
  });
});

describe('online backup requests', () => {
  it('send the session, and decrypt names, marking those that don’t open', async () => {
    const campaign = await buildCampaign();
    await signUpVolo();
    const token = loadSession()?.token;
    await pushCampaign(campaign.id);
    const key = await loadDataKey(token ?? '');
    const id = crypto.randomUUID();
    server.campaigns.set(id, {
      zip: new Uint8Array(),
      name: await encryptText(key as CryptoKey, 'Moved from elsewhere', `campaign:${campaign.id}:name`),
      keyGeneration: 1,
    });

    expect(await listCloudCampaigns()).toMatchObject([
      { id: campaign.id, name: 'Waterdeep' },
      { id, name: UNREADABLE_NAME },
    ]);
    expect(server.requests.at(-1)).toMatchObject({ url: `${SERVER}/api/campaigns`, authorization: `Bearer ${token}` });
  });

  it('back up a campaign encrypted, which opens with the data key', async () => {
    const campaign = await buildCampaign();
    await signUpVolo();

    const saved = await pushCampaign(campaign.id);

    expect(saved.name).toBe('Waterdeep'); // the server's answer has the encrypted name
    const uploaded = backupFromZip(server.campaigns.get(campaign.id)?.zip ?? new Uint8Array());
    expect(JSON.stringify(uploaded)).not.toMatch(/Waterdeep|Volo|Session 1/);
    const key = (await loadDataKey(loadSession()?.token ?? '')) as CryptoKey;
    const stored = await readCampaignBackup(campaign.id);
    expect({ ...(await decryptBackup(uploaded, key)), exportedAt: '' }).toEqual({ ...stored, exportedAt: '' });
    expect(await decryptText(key, uploaded.campaign.name, `campaign:${campaign.id}:name`)).toBe('Waterdeep');
  });

  it('change nothing if the user says no to replacing a campaign', async () => {
    const campaign = await buildCampaign();
    await signUpVolo();
    await pushCampaign(campaign.id);
    await renameCampaign(campaign.id, 'Changed since the backup');

    expect(await pullCampaign(campaign.id, () => Promise.resolve(false))).toBeUndefined();
    expect((await getCampaign(campaign.id))?.name).toBe('Changed since the backup');
  });

  it('delete the online copy only', async () => {
    const campaign = await buildCampaign();
    await signUpVolo();
    await pushCampaign(campaign.id);
    await deleteCloudCampaign(campaign.id);
    expect(server.campaigns.size).toBe(0);
    expect(await db.notes.where('campaignId').equals(campaign.id).count()).toBe(2);
  });
});

describe('online backup errors', () => {
  beforeEach(async () => {
    await signUpVolo();
  });

  it('make no request without a server', async () => {
    const fetchMock = vi.fn(server.answer);
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('VITE_SYNC_URL', '');
    await expect(listCloudCampaigns()).rejects.toThrow('isn’t available in this copy of the app');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('show the server’s reason when it refuses', async () => {
    const reason = 'Your online backups are full (100 MB). Delete some backups to make room.';
    vi.stubGlobal('fetch', () => Promise.resolve(json({ error: reason }, 413)));
    await expect(listCloudCampaigns()).rejects.toThrow(new CloudSyncError(reason));
  });

  it('are explained when they come without a reason', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('<html>Bad gateway</html>', { status: 502 })));
    await expect(listCloudCampaigns()).rejects.toThrow('error 502');
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('Unauthorized', { status: 401 })));
    await expect(listCloudCampaigns()).rejects.toThrow('You’ve been logged out. Log in again.');
  });

  it('are explained when the server can’t be reached or takes too long', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(listCloudCampaigns()).rejects.toThrow(
      'Couldn’t connect. Check your internet connection and try again.',
    );

    vi.stubGlobal('fetch', () => Promise.reject(new DOMException('Timed out', 'TimeoutError')));
    await expect(listCloudCampaigns()).rejects.toThrow('didn’t answer in time');
  });

  async function serveOnce(zip: Uint8Array<ArrayBuffer> | string) {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(zip)));
  }

  it('reject a download that doesn’t decrypt, and change nothing', async () => {
    const campaign = await buildCampaign();
    await pushCampaign(campaign.id);
    const otherKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const zip = await backupToZip(await encryptBackup(await readCampaignBackup(campaign.id), otherKey));
    await renameCampaign(campaign.id, 'Changed since the backup');
    await serveOnce(zip);
    const confirmReplace = vi.fn(accept);

    await expect(pullCampaign(campaign.id, confirmReplace)).rejects.toThrow(BackupError);
    expect(confirmReplace).not.toHaveBeenCalled();
    expect((await getCampaign(campaign.id))?.name).toBe('Changed since the backup');
  });

  it('reject a download that isn’t encrypted, and change nothing', async () => {
    const campaign = await buildCampaign();
    const zip = await backupToZip(await readCampaignBackup(campaign.id));
    await renameCampaign(campaign.id, 'Changed since the backup');
    await serveOnce(zip);

    await expect(pullCampaign(campaign.id, accept)).rejects.toThrow('can’t be opened with your password.');
    expect((await getCampaign(campaign.id))?.name).toBe('Changed since the backup');
  });

  it('reject a download that isn’t a backup, and change nothing', async () => {
    const campaign = await buildCampaign();
    await serveOnce('not a zip');
    await expect(pullCampaign(campaign.id, accept)).rejects.toThrow('isn’t a zip file');
    expect(await getCampaign(campaign.id)).toEqual(campaign);
  });
});

describe('a paid account’s two keys', () => {
  /**
   * A paid account with Waterdeep backed up, reset without the code in another browser (which makes the new key).
   * Returns the old code, the new one, and both campaigns: the old backup, and one not backed up yet.
   */
  async function resetPaidAccount() {
    const waterdeep = await buildCampaign();
    const oldCode = await signUpVolo();
    await pushCampaign(waterdeep.id);
    const neverwinter = await createCampaign('Neverwinter');
    if (server.account) server.account.paid = true;
    await anotherBrowser();
    const { account, recoveryCode } = await resetPasswordWithoutCode(RESET_TOKEN, NEW_PASSWORD);
    return { account, oldCode, newCode: recoveryCode ?? '', waterdeep, neverwinter };
  }

  const puts = () => server.requests.filter((request) => request.method === 'PUT').map((request) => request.url);

  it('after a reset without the code, back up right away with a new key and code, the old backup locked', async () => {
    const { account, oldCode, newCode, waterdeep, neverwinter } = await resetPaidAccount();

    expect(account).toMatchObject({
      backupState: 'ready',
      keyGeneration: 2,
      oldBackupsDeleteAt: DELETE_AT,
      paid: true,
    });
    expect(newCode).not.toBe('');
    expect(newCode).not.toBe(oldCode);
    expect((await deriveRecoverySecrets(newCode)).recoveryProof).toBe(server.account?.recoveryProof);
    expect((await deriveRecoverySecrets(oldCode)).recoveryProof).toBe(server.account?.oldRecoveryProof);
    expect(loadSession()).toMatchObject({ backupState: 'ready', oldBackupsDeleteAt: DELETE_AT });
    expect(await isUnlocked()).toBe(true);

    await pushCampaign(neverwinter.id);
    expect(puts().at(-1)).toBe(`${SERVER}/api/campaigns/${neverwinter.id}?keyGeneration=2`);
    await expect(pushCampaign(waterdeep.id)).rejects.toThrow('locked until 2026-12-04');

    const list = await listCloudCampaigns();
    expect(list).toContainEqual(
      expect.objectContaining({ id: waterdeep.id, name: UNREADABLE_NAME, keyGeneration: 1, lockedUntil: DELETE_AT }),
    );
    expect(list).toContainEqual(
      expect.objectContaining({ id: neverwinter.id, name: 'Neverwinter', keyGeneration: 2, lockedUntil: null }),
    );
    await expect(pullCampaign(waterdeep.id, accept, 1)).rejects.toThrow('Enter your old recovery code first');
    expect(await pullCampaign(neverwinter.id, accept, 2)).toMatchObject({ name: 'Neverwinter' });
  });

  it('keep both after the old code cancels the deletion: each backup opens with its own, uploads use the newest', async () => {
    const { oldCode, waterdeep, neverwinter } = await resetPaidAccount();
    await pushCampaign(neverwinter.id);

    const account = await cancelBackupDeletion(oldCode, NEW_PASSWORD);

    expect(account).toMatchObject({ backupState: 'ready', keyGeneration: 2, oldBackupsDeleteAt: null });
    expect(server.account?.oldWrappedDataKey).toMatch(/^e1:/);
    expect(server.account?.oldRecoveryProof).toBeNull();
    expect(loadSession()?.oldBackupsDeleteAt).toBeNull();
    const names = async () => (await listCloudCampaigns()).map((entry) => entry.name).sort();
    expect(await names()).toEqual(['Neverwinter', 'Waterdeep']);

    // On a browser that has never seen either key, the password opens both.
    await anotherBrowser();
    await logIn(USERNAME, NEW_PASSWORD);
    expect(await names()).toEqual(['Neverwinter', 'Waterdeep']);
    await deleteCampaign(waterdeep.id);
    expect(await pullCampaign(waterdeep.id, accept, 1)).toMatchObject({ name: 'Waterdeep' });

    // Backing the old one up again moves it to the newest key, and then the old key isn't needed.
    await pushCampaign(waterdeep.id);
    expect(puts().at(-1)).toBe(`${SERVER}/api/campaigns/${waterdeep.id}?keyGeneration=2`);
    expect(server.campaigns.get(waterdeep.id)?.keyGeneration).toBe(2);
    expect(server.account?.oldWrappedDataKey).toBeNull();
    expect(await pullCampaign(waterdeep.id, accept, 2)).toMatchObject({ name: 'Waterdeep' });
  });

  it('don’t take the newest code for the old backups, nor a wrong password, and change nothing', async () => {
    const { oldCode, newCode } = await resetPaidAccount();
    await expect(cancelBackupDeletion(newCode, NEW_PASSWORD)).rejects.toThrow('That’s your current recovery code.');
    await expect(cancelBackupDeletion(oldCode, 'not the password at all')).rejects.toThrow(
      'That password isn’t right.',
    );
    expect(server.account?.oldBackupsDeleteAt).toBe(DELETE_AT);
    expect(server.requests.some((request) => request.url.endsWith('/api/accounts/me/recover'))).toBe(false);
  });

  it('refuse the old code on a reset link, which would lose the newest key', async () => {
    const { oldCode } = await resetPaidAccount();
    await anotherBrowser();
    await expect(resetPasswordWithCode(RESET_TOKEN, oldCode, 'yet another password')).rejects.toThrow(
      'That’s your old recovery code',
    );
    expect(loadSession()).toBeUndefined();
    expect(server.account?.oldBackupsDeleteAt).toBe(DELETE_AT);
  });

  it('aren’t made for a free account: its reset locks the backups as before', async () => {
    const campaign = await buildCampaign();
    await signUpVolo();
    await pushCampaign(campaign.id);
    await anotherBrowser();
    const { account, recoveryCode } = await resetPasswordWithoutCode(RESET_TOKEN, NEW_PASSWORD);
    expect(account).toMatchObject({ backupState: 'locked', keyGeneration: 1, oldBackupsDeleteAt: null, paid: false });
    expect(recoveryCode).toBeUndefined();
    expect(server.requests.some((request) => request.url.endsWith('/api/accounts/me/data-key'))).toBe(false);
  });
});
