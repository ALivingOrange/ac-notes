// Cleaning up free accounts left unused (cleanup.ts), against a real Postgres
// database (TEST_DATABASE_URL). Time passes by moving the accounts' timestamps
// back with SQL.

import { describe, expect, it } from "vitest";
import { CLEANUP_PERIODS } from "../src/app.js";
import {
  backupFromZip,
  backupToZip,
  type CampaignBackup,
} from "../src/backupFormat.js";
import { createApp } from "../src/app.js";
import {
  CLEANUP_INTERVAL_MS,
  cleanUpAccounts,
  cleanupScheduler,
  type CleanupOptions,
} from "../src/cleanup.js";
import { getServerStats } from "../src/db.js";
import { createMemoryStore, type ImageStore } from "../src/imageStore.js";
import type { Mailer } from "../src/mailer.js";
import {
  encryptedSampleZip,
  loginSecretOf,
  makeBackup,
  NEW_DATA_KEY,
  ORIGIN,
  passwordSettings,
  useTestApp,
} from "./helpers.js";

const { app, pool, clock, sent, makeApp, requestWith, postJson, linkToken } =
  useTestApp();

type App = ReturnType<typeof makeApp>;

const sampleId = backupFromZip(encryptedSampleZip()).campaign.id;

/** Signs up `name`, confirming the email unless `verified` is false, and returns the session token. */
async function account(
  name: string,
  { verified = true, target = app } = {},
): Promise<string> {
  const form = {
    username: name,
    email: `${name}@example.com`,
    ...passwordSettings(),
    ...NEW_DATA_KEY,
  };
  const response = await postJson(
    "/api/accounts",
    form,
    undefined,
    "POST",
    target,
  );
  expect(response.status).toBe(201);
  const { token } = (await response.json()) as { token: string };
  if (verified) {
    const confirm = { token: linkToken(`${name}@example.com`) };
    expect(
      (
        await postJson(
          "/api/email-verifications",
          confirm,
          undefined,
          "POST",
          target,
        )
      ).status,
    ).toBe(204);
  }
  return token;
}

function put(
  token: string,
  backup: CampaignBackup | Uint8Array,
  target: App = app,
) {
  const zip = backup instanceof Uint8Array ? backup : backupToZip(backup);
  const id = backup instanceof Uint8Array ? sampleId : backup.campaign.id;
  return requestWith(
    token,
    `/api/campaigns/${id}`,
    { method: "PUT", body: zip },
    target,
  );
}

/** Runs the cleanup as the server does on start, with the test clock and the recording mailer. */
function cleanUp(options: Partial<CleanupOptions> = {}) {
  const recording: Mailer = {
    async send(email) {
      sent.push(email);
    },
  };
  return cleanUpAccounts({
    pool,
    mailer: recording,
    appUrl: ORIGIN,
    emailsPerDay: 90,
    freeSlots: 10,
    now: () => clock.now,
    ...options,
  });
}

/** Moves one of an account's timestamps back to `ago` (an SQL interval, e.g. '31 days') before now. */
async function setAgo(
  name: string,
  column: "last_used_at" | "no_backups_since" | "unused_notice_at",
  ago: string,
) {
  await pool.query(
    `UPDATE owners SET ${column} = now() - $2::interval WHERE username = $1`,
    [name, ago],
  );
}

/** As if nobody had used the account for `ago`. */
async function unusedFor(name: string, ago: string) {
  await setAgo(name, "last_used_at", ago);
}

async function owner(name: string) {
  const result = await pool.query<{
    no_backups_since: Date | null;
    unused_notice_at: Date | null;
    campaigns: number;
  }>(
    `SELECT no_backups_since, unused_notice_at, (SELECT count(*)::int FROM campaigns WHERE owner_id = o.id) AS campaigns
     FROM owners o WHERE username = $1`,
    [name],
  );
  return result.rows[0];
}

async function usernames(): Promise<string[]> {
  const result = await pool.query<{ username: string }>(
    "SELECT username FROM owners ORDER BY username",
  );
  return result.rows.map((row) => row.username);
}

/** Accounts with no backups for `days` and unused for longer, as rule 1 looks for. */
async function emptyFor(name: string, days: number) {
  await setAgo(name, "no_backups_since", `${days} days`);
  await unusedFor(name, `${days} days`);
}

const NOTICE = "Your AC Notes online backups will be deleted";

describe("free accounts with no backups", () => {
  it("are deleted 30 days after sign-up, confirmed or not, and not a day sooner", async () => {
    await account("kept");
    await account("gone");
    await account("unconfirmed", { verified: false });
    await emptyFor("kept", 29);
    await emptyFor("gone", 31);
    await emptyFor("unconfirmed", 31);
    sent.length = 0;

    expect(await cleanUp()).toEqual({
      noticesSent: 0,
      backupsCleared: 0,
      accountsDeleted: 2,
    });
    expect(await usernames()).toEqual(["kept"]);
    expect(sent).toEqual([]); // no warning for this rule
  });

  it("show the date in the account", async () => {
    const token = await account("volo");
    await setAgo("volo", "no_backups_since", "10 days");
    const me = (await (
      await requestWith(token, "/api/accounts/me")
    ).json()) as { accountDeleteAt: string };
    const days =
      (Date.parse(me.accountDeleteAt) - Date.now()) / (24 * 60 * 60 * 1000);
    expect(Math.round(days)).toBe(20);

    expect((await put(token, encryptedSampleZip())).status).toBe(200);
    expect(
      await (await requestWith(token, "/api/accounts/me")).json(),
    ).toMatchObject({ accountDeleteAt: null });
  });

  it("aren’t deleted while used in the last hour, so a visit in progress isn’t cut short", async () => {
    await account("busy");
    await setAgo("busy", "no_backups_since", "40 days");
    await unusedFor("busy", "59 minutes");
    expect((await cleanUp()).accountsDeleted).toBe(0);
    await unusedFor("busy", "61 minutes");
    expect((await cleanUp()).accountsDeleted).toBe(1);
  });

  it("start the clock again when their last backup is deleted", async () => {
    const token = await account("volo");
    await emptyFor("volo", 60);
    const second = makeBackup();
    expect((await put(token, encryptedSampleZip())).status).toBe(200);
    expect((await put(token, second)).status).toBe(200);
    expect((await owner("volo"))?.no_backups_since).toBeNull();

    // One backup left: no clock.
    expect(
      (
        await requestWith(token, `/api/campaigns/${second.campaign.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(204);
    expect((await owner("volo"))?.no_backups_since).toBeNull();

    expect(
      (
        await requestWith(token, `/api/campaigns/${sampleId}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(204);
    const since = (await owner("volo"))?.no_backups_since;
    expect(since && Date.now() - since.getTime()).toBeLessThan(60_000);

    await unusedFor("volo", "60 days");
    expect((await cleanUp()).accountsDeleted).toBe(0);
    await emptyFor("volo", 31);
    expect((await cleanUp()).accountsDeleted).toBe(1);
  });

  it("give up their slot to the account that has waited longest", async () => {
    const target = makeApp({ freeSlots: 1 });
    await account("holder", { target });
    const waiting = await account("waiting", { target });
    await account("later", { target });
    await emptyFor("holder", 31);

    expect((await cleanUp({ freeSlots: 1 })).accountsDeleted).toBe(1);
    const slots = await pool.query<{ username: string }>(
      "SELECT username FROM owners WHERE storage_granted_at IS NOT NULL",
    );
    expect(slots.rows.map((row) => row.username)).toEqual(["waiting"]);
    expect((await put(waiting, encryptedSampleZip(), target)).status).toBe(200);
  });

  it("go oldest first, a few at a time", async () => {
    for (const [name, days] of [
      ["bbb", 40],
      ["aaa", 35],
      ["ccc", 50],
    ] as const) {
      await account(name);
      await emptyFor(name, days);
    }
    expect((await cleanUp({ batchSize: 2 })).accountsDeleted).toBe(2);
    expect(await usernames()).toEqual(["aaa"]);
  });
});

describe("free accounts with backups that go unused", () => {
  /** An account with the sample campaign backed up, in `store` if given. */
  async function withBackup(name: string, store?: ImageStore) {
    const token = await account(name);
    expect(
      (await put(token, encryptedSampleZip(), makeApp({}, store))).status,
    ).toBe(200);
    return token;
  }

  it("are emailed after 6 months, not before, with the date and a link", async () => {
    await withBackup("recent");
    await withBackup("old");
    await unusedFor("recent", "6 months -1 day");
    await unusedFor("old", "6 months 1 day");
    sent.length = 0;

    expect(await cleanUp()).toEqual({
      noticesSent: 1,
      backupsCleared: 0,
      accountsDeleted: 0,
    });
    expect(sent.map((email) => [email.to, email.subject])).toEqual([
      ["old@example.com", NOTICE],
    ]);
    const clearOn = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    expect(sent[0]?.text).toContain(`will be deleted on ${clearOn}`);
    expect(sent[0]?.text).toContain(`${ORIGIN}/#/campaign/online-backup`);
    expect((await owner("old"))?.unused_notice_at).not.toBeNull();
    expect((await owner("recent"))?.unused_notice_at).toBeNull();

    // Once only.
    expect((await cleanUp()).noticesSent).toBe(0);
  });

  it("have their backups cleared 30 days after the email, with their images, and are deleted 30 days later", async () => {
    const { store, objects } = createMemoryStore();
    await withBackup("volo", store);
    expect(objects.size).toBe(3);
    await unusedFor("volo", "1 year");
    expect((await cleanUp()).noticesSent).toBe(1);

    await setAgo("volo", "unused_notice_at", "29 days");
    expect((await cleanUp({ imageStore: store })).backupsCleared).toBe(0);
    await setAgo("volo", "unused_notice_at", "31 days");
    expect(await cleanUp({ imageStore: store })).toEqual({
      noticesSent: 0,
      backupsCleared: 1,
      accountsDeleted: 0,
    });
    expect(objects.size).toBe(0);
    const after = await owner("volo");
    expect(after).toMatchObject({ campaigns: 0, unused_notice_at: null });
    expect(after?.no_backups_since).not.toBeNull();

    // Then it is an account with no backups like any other.
    await setAgo("volo", "no_backups_since", "29 days");
    expect((await cleanUp()).accountsDeleted).toBe(0);
    await setAgo("volo", "no_backups_since", "31 days");
    expect((await cleanUp()).accountsDeleted).toBe(1);
  });

  it("are kept by logging in, or any request, before the date", async () => {
    await withBackup("login");
    const viaRequest = await withBackup("request");
    for (const name of ["login", "request"]) {
      await unusedFor(name, "1 year");
    }
    expect((await cleanUp()).noticesSent).toBe(2);
    for (const name of ["login", "request"]) {
      await setAgo(name, "unused_notice_at", "20 days");
      await unusedFor(name, "1 year");
    }

    const login = await postJson("/api/sessions", {
      login: "login",
      loginSecret: loginSecretOf(),
    });
    expect(login.status).toBe(200);
    expect((await requestWith(viaRequest, "/api/campaigns")).status).toBe(200);
    for (const name of ["login", "request"]) {
      expect((await owner(name))?.unused_notice_at).toBeNull();
    }
    expect(await cleanUp()).toEqual({
      noticesSent: 0,
      backupsCleared: 0,
      accountsDeleted: 0,
    });
    expect((await owner("login"))?.campaigns).toBe(1);
    expect((await owner("request"))?.campaigns).toBe(1);
  });

  it("are kept by backing up", async () => {
    const token = await withBackup("volo");
    await unusedFor("volo", "1 year");
    await cleanUp();
    await setAgo("volo", "unused_notice_at", "29 days");
    await unusedFor("volo", "1 year");
    expect((await put(token, makeBackup())).status).toBe(200);
    expect((await owner("volo"))?.unused_notice_at).toBeNull();
  });

  it("are cleared first when someone logs in after the date", async () => {
    await withBackup("volo");
    await unusedFor("volo", "1 year");
    await cleanUp();
    await setAgo("volo", "unused_notice_at", "31 days");
    await unusedFor("volo", "1 year");

    const login = await postJson("/api/sessions", {
      login: "volo",
      loginSecret: loginSecretOf(),
    });
    expect(login.status).toBe(200);
    expect(await login.json()).toMatchObject({
      account: { campaignCount: 0, backupState: "ready" },
    });
    expect(await owner("volo")).toMatchObject({
      campaigns: 0,
      unused_notice_at: null,
    });
  });

  it("are emailed on a later run when the daily email cap is reached", async () => {
    await withBackup("volo");
    await unusedFor("volo", "1 year");
    sent.length = 0;
    // Five more emails today, past a cap of five.
    await pool.query(
      "INSERT INTO emails_sent (sent_at) SELECT $1::timestamptz FROM generate_series(1, 5)",
      [new Date(clock.now)],
    );
    expect((await cleanUp({ emailsPerDay: 5 })).noticesSent).toBe(0);
    expect(sent).toEqual([]);
    expect((await owner("volo"))?.unused_notice_at).toBeNull();

    clock.now += 24 * 60 * 60 * 1000 + 1;
    expect((await cleanUp({ emailsPerDay: 5 })).noticesSent).toBe(1);
    expect((await owner("volo"))?.unused_notice_at).not.toBeNull();
  });

  it("are emailed on a later run when the relay fails", async () => {
    await withBackup("volo");
    await unusedFor("volo", "1 year");
    const failing: Mailer = {
      async send() {
        throw new Error("relay down");
      },
    };
    expect((await cleanUp({ mailer: failing })).noticesSent).toBe(0);
    expect((await owner("volo"))?.unused_notice_at).toBeNull();
    expect((await cleanUp()).noticesSent).toBe(1);
  });

  it("aren’t touched while locked: the lock’s own wait decides", async () => {
    await withBackup("volo");
    await unusedFor("volo", "1 year");
    await cleanUp();
    await setAgo("volo", "unused_notice_at", "31 days");
    // Locked, as a password reset without the recovery code does (here without the reset counting as use).
    await pool.query(
      "UPDATE owners SET wrapped_data_key = NULL, backups_delete_at = now() + interval '20 days' WHERE username = 'volo'",
    );
    expect((await cleanUp()).backupsCleared).toBe(0);
    expect((await owner("volo"))?.campaigns).toBe(1);

    // Nor is a locked account emailed.
    await pool.query(
      "UPDATE owners SET unused_notice_at = NULL WHERE username = 'volo'",
    );
    sent.length = 0;
    expect((await cleanUp()).noticesSent).toBe(0);
    expect(sent).toEqual([]);
  });
});

describe("paid accounts", () => {
  it("are skipped by both rules while paid, and treated as free once that ends", async () => {
    const empty = await account("empty");
    const token = await account("unused");
    expect((await put(token, encryptedSampleZip())).status).toBe(200);
    await pool.query("UPDATE owners SET paid_until = now() + interval '1 day'");
    expect(
      await (await requestWith(empty, "/api/accounts/me")).json(),
    ).toMatchObject({ accountDeleteAt: null });

    await emptyFor("empty", 100);
    await unusedFor("unused", "1 year");
    expect(await cleanUp()).toEqual({
      noticesSent: 0,
      backupsCleared: 0,
      accountsDeleted: 0,
    });
    // Emailed before it was paid for: not cleared either.
    await setAgo("unused", "unused_notice_at", "31 days");
    expect(await cleanUp()).toEqual({
      noticesSent: 0,
      backupsCleared: 0,
      accountsDeleted: 0,
    });

    await pool.query("UPDATE owners SET paid_until = now() - interval '1 day'");
    expect(await cleanUp()).toEqual({
      noticesSent: 0,
      backupsCleared: 1,
      accountsDeleted: 1,
    });
    expect(await usernames()).toEqual(["unused"]);
  });
});

describe("the numbers for npm run stats", () => {
  it("count paid accounts and those each rule will handle", async () => {
    await account("paid");
    await account("empty");
    for (const name of ["unused", "noticed"]) {
      expect(
        (await put(await account(name), encryptedSampleZip(), makeApp()))
          .status,
      ).toBe(200);
    }
    await pool.query(
      "UPDATE owners SET paid_until = now() + interval '1 year' WHERE username = 'paid'",
    );
    await emptyFor("empty", 31);
    await emptyFor("paid", 31);
    await unusedFor("unused", "1 year");
    await unusedFor("noticed", "1 year");
    await setAgo("noticed", "unused_notice_at", "3 days");

    expect(
      await getServerStats(pool, CLEANUP_PERIODS, new Date(clock.now)),
    ).toMatchObject({
      paidAccounts: 1,
      noticeDueAccounts: 1,
      noticedAccounts: 1,
      deletionDueAccounts: 1,
    });
  });
});

describe("running the cleanup while the server is up", () => {
  it("starts at most once a day, and never while a run is still going", async () => {
    const time = { now: 1_000_000 };
    let runs = 0;
    let finish = () => {};
    const runIfDue = cleanupScheduler(
      () => {
        runs += 1;
        return new Promise<void>((resolve) => {
          finish = resolve;
        });
      },
      () => time.now,
    );

    runIfDue(); // on start
    expect(runs).toBe(1);
    time.now += CLEANUP_INTERVAL_MS + 1;
    runIfDue(); // the first is still going
    expect(runs).toBe(1);
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));

    runIfDue(); // a day after the first started
    expect(runs).toBe(2);
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    time.now += CLEANUP_INTERVAL_MS - 1;
    runIfDue();
    expect(runs).toBe(2);
    time.now += 1;
    runIfDue();
    expect(runs).toBe(3);
  });

  it("keeps going after a run fails", async () => {
    const time = { now: 0 };
    let runs = 0;
    const runIfDue = cleanupScheduler(
      async () => {
        runs += 1;
        throw new Error("database asleep");
      },
      () => time.now,
    );
    const quiet = console.error;
    console.error = () => {};
    try {
      runIfDue();
      await new Promise((resolve) => setTimeout(resolve, 0));
      time.now += CLEANUP_INTERVAL_MS;
      runIfDue();
      expect(runs).toBe(2);
    } finally {
      console.error = quiet;
    }
  });

  it("is offered a chance after every request, once it is answered", async () => {
    let calls = 0;
    const target = createApp({
      pool,
      clientOrigins: [ORIGIN],
      mailer: { send: async () => {} },
      appUrl: ORIGIN,
      afterRequest: () => (calls += 1),
    });
    expect((await target.request("/api/health")).status).toBe(200);
    expect((await target.request("/api/nowhere")).status).toBe(404);
    expect(calls).toBe(2);
  });

  it("really cleans up when the scheduler runs it", async () => {
    await account("gone");
    await emptyFor("gone", 31);
    const runIfDue = cleanupScheduler(
      () => cleanUp(),
      () => clock.now,
    );
    runIfDue();
    await expect.poll(usernames).toEqual([]);
  });
});
