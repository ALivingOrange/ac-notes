import { useEffect, useState, type FormEvent } from 'react';
import type { CloudAccount, CloudCampaign, LoginResult } from '../../db/cloudSync';
import { loadDataKey } from '../../db/dataKeyStore';
import type { Campaign } from '../../db/schema';
import { useOnline } from '../../hooks/useOnline';
import { MIN_PASSWORD_LENGTH } from '../../lib/accountRules';
import { backupRoom, type BackupRoom, type BackupSize } from '../../lib/backupSize';
import {
  accountNotice,
  lastBackupTime,
  loadSession,
  mayBackUp,
  syncServerUrl,
  type CloudSession,
} from '../../lib/cloudSettings';
import { compareNames } from '../../lib/compare';
import { formatDate, plural } from '../../lib/format';
import { formatBytes } from '../../lib/storage';
import { useConfirm } from '../common/ConfirmDialog';
import { Field, LoggedOutForms } from './AccountForms';
import { AccountSetupSteps } from './AccountSetupSteps';
import { LockedBackupsPanel, UnlockPanel } from './BackupLockPanels';
import { confirmImport } from './confirmImport';
import { MessageText, type Message } from './MessageText';
import { RecoveryCodeNotice } from './RecoveryCodeNotice';

// Loaded when a button is pressed, like the backup code on the Campaigns page.
const loadCloudSync = () => import('../../db/cloudSync');

interface OnlineBackupSectionProps {
  /** The open campaign, which the main button backs up. */
  campaign: Campaign;
  busy: boolean;
  /** The result of the last online backup action, if any. */
  message: Message | undefined;
  /** Runs one action at a time (see CampaignPage), showing its result in this section. */
  run: (action: () => Promise<Message | undefined>) => void;
  /** Saves edits that are still waiting, so the backup has them. */
  flushEdits: () => Promise<void>;
  onRestored: (campaign: Campaign) => void;
}

/** The id of the section's element, which ONLINE_BACKUP_HREF scrolls to. */
export const ONLINE_BACKUP_SECTION_ID = 'online-backup';

/** The account form that is open, if any. */
type AccountForm = 'password' | 'recoveryCode' | 'delete' | undefined;

/**
 * Backs up campaigns online and restores them, for the account this browser
 * is logged in to. Every request is made by a button here. Logged out, it
 * shows the forms to log in or sign up instead. Hidden in builds without a
 * backup server (VITE_SYNC_URL unset).
 */
export function OnlineBackupSection(props: OnlineBackupSectionProps) {
  const { campaign, busy, message, run, flushEdits, onRestored } = props;
  const online = useOnline();
  const confirm = useConfirm();
  const [session, setSession] = useState(loadSession);
  /** Undefined until the user asks for the list. */
  const [cloudCampaigns, setCloudCampaigns] = useState<CloudCampaign[]>();
  /** The account and its usage, fetched with the list. */
  const [account, setAccount] = useState<CloudAccount>();
  const [accountForm, setAccountForm] = useState<AccountForm>();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  /** A recovery code that was just made, until the user says they saved it. */
  const [newRecoveryCode, setNewRecoveryCode] = useState<string>();
  /** Whether this browser has the key that opens the backups. Undefined until checked. */
  const [hasDataKey, setHasDataKey] = useState<boolean>();
  /** About how much room the campaign's backup would take. Undefined until worked out. */
  const [campaignSize, setCampaignSize] = useState<BackupSize>();

  // Reads this browser's database, not the server. `campaign` is live, so a rename works it out again.
  useEffect(() => {
    let current = true;
    if (syncServerUrl()) {
      void loadCloudSync()
        .then(({ estimateBackupSize }) => estimateBackupSize(campaign.id))
        .then((size) => {
          if (current) setCampaignSize(size);
        })
        .catch(() => {
          // Only the size is missing; backing up says if anything is wrong.
        });
    }
    return () => {
      current = false;
    };
  }, [campaign]);

  // Asks this browser's database, not the server. Runs after each action, which gives a new session object.
  useEffect(() => {
    let current = true;
    if (session) {
      void loadDataKey(session.token).then((key) => {
        if (current) setHasDataKey(key !== undefined);
      });
    }
    return () => {
      current = false;
    };
  }, [session]);

  if (!syncServerUrl()) return null;

  const disabled = busy || !online;
  const locked = session?.backupState === 'locked';
  /** When the backups made with an old key will be deleted, while only the old recovery code opens them. */
  const oldLockedUntil = locked ? null : (session?.oldBackupsDeleteAt ?? null);
  /** Logged in, with backups that could be opened, but no key here to open them. */
  const needsPassword = session !== undefined && !locked && hasDataKey === false;
  const canOpenBackups = !locked && hasDataKey === true;
  const campaignName = campaign.name || 'Untitled campaign';
  const lastBackup = lastBackupTime(campaign.id);
  const notice = session && accountNotice(session);
  /** A new account, until its email is confirmed: shown as steps (AccountSetupSteps). */
  const settingUp = notice === 'confirmEmail';
  const room = account && campaignSize ? backupRoom(campaignSize, account, onlineCopyBytes()) : undefined;
  /** When this campaign's online copy is locked until, if the list says it is: it can't be replaced until then. */
  const copyLockedUntil = locked
    ? null
    : (cloudCampaigns?.find((entry) => entry.id === campaign.id)?.lockedUntil ?? null);

  /** The size of this campaign's online copy (0 if there is none), or undefined if not known. */
  function onlineCopyBytes(list = cloudCampaigns, usage = account): number | undefined {
    if (list) return list.find((entry) => entry.id === campaign.id)?.sizeBytes ?? 0;
    return usage?.campaignCount === 0 ? 0 : undefined;
  }

  /**
   * Shows the login as it is stored now. Any request can change it (a 401
   * logs this browser out), and what was fetched for another login doesn't apply.
   */
  function refreshSession() {
    const stored = loadSession();
    setSession(stored);
    if (stored?.token !== session?.token) {
      setCloudCampaigns(undefined);
      setAccount(undefined);
      closeAccountForm();
    }
  }

  /** Like run, then shows whether the browser is still logged in. */
  function runLoggedIn(action: () => Promise<Message | undefined>) {
    run(() => action().finally(refreshSession));
  }

  function closeAccountForm() {
    setAccountForm(undefined);
    setCurrentPassword('');
    setNewPassword('');
  }

  function backUp() {
    runLoggedIn(async () => {
      await flushEdits();
      const { estimateBackupSize, getAccount, pushCampaign } = await loadCloudSync();
      // Refuse up front what clearly won't fit, rather than uploading it for the server to refuse.
      const size = await estimateBackupSize(campaign.id);
      setCampaignSize(size);
      const usage = account ?? (await getAccount());
      setAccount(usage);
      const fit = usage && backupRoom(size, usage, onlineCopyBytes(cloudCampaigns, usage));
      if (fit && !fit.fits) return { kind: 'error', text: wontFitText(size, fit) };
      const saved = await pushCampaign(campaign.id);
      // Show the new copy in the list, if it is open, and the new usage.
      setCloudCampaigns((list) => list && sortByName([...list.filter((other) => other.id !== saved.id), saved]));
      setAccount(await getAccount());
      const contents = `${plural(saved.noteCount, 'note')} and ${plural(saved.mapCount, 'map')}`;
      return { kind: 'info', text: `Backed up ${contents} online (${formatBytes(saved.sizeBytes)}).` };
    });
  }

  function showList() {
    runLoggedIn(async () => {
      const { getAccount, listCloudCampaigns } = await loadCloudSync();
      const [list, usage] = await Promise.all([listCloudCampaigns(), getAccount()]);
      setCloudCampaigns(list);
      setAccount(usage);
      return undefined;
    });
  }

  function restore(entry: CloudCampaign) {
    runLoggedIn(async () => {
      const { pullCampaign } = await loadCloudSync();
      const restored = await pullCampaign(entry.id, (backup) => confirmImport(backup, confirm), entry.keyGeneration);
      if (restored) onRestored(restored);
      return undefined;
    });
  }

  async function deleteFromCloud(entry: CloudCampaign) {
    const entryName = entry.name || 'Untitled campaign';
    const confirmed = await confirm({
      title: `Delete the online backup of “${entryName}”?`,
      message: 'Only the online copy is deleted. The campaign in this browser (if it is here) isn’t affected.',
      confirmLabel: 'Delete online backup',
      danger: true,
    });
    if (!confirmed) return;
    runLoggedIn(async () => {
      const { deleteCloudCampaign, getAccount } = await loadCloudSync();
      await deleteCloudCampaign(entry.id);
      setCloudCampaigns((list) => list?.filter((other) => other.id !== entry.id));
      if (account) setAccount(await getAccount());
      return { kind: 'info', text: `Deleted the online backup of “${entryName}”.` };
    });
  }

  function resendEmail() {
    runLoggedIn(async () => {
      const { resendVerification } = await loadCloudSync();
      await resendVerification();
      return { kind: 'info', text: 'Sent the email again. It can take a few minutes, and may land in spam.' };
    });
  }

  /** After the user says they opened the link: asks the server whether the email is confirmed now. */
  function checkConfirmed() {
    runLoggedIn(async () => {
      const { getAccount } = await loadCloudSync();
      const usage = await getAccount();
      setAccount(usage);
      if (!usage?.emailVerified) {
        return { kind: 'error', text: 'Your email isn’t confirmed yet. Open the link in the email we sent.' };
      }
      return usage.storageGranted
        ? { kind: 'info', text: 'Your email is confirmed. You can back up now.' }
        : { kind: 'info', text: 'Your email is confirmed.' };
    });
  }

  /** For an account waiting for a free spot: asks the server whether it has one now. */
  function checkSpot() {
    runLoggedIn(async () => {
      const { getAccount } = await loadCloudSync();
      const usage = await getAccount();
      setAccount(usage);
      if (!usage) return undefined;
      return usage.storageGranted
        ? { kind: 'info', text: 'A spot opened up. You can back up now.' }
        : { kind: 'info', text: 'No spot yet. You’re still in line.' };
    });
  }

  function cancelDeletion(recoveryCode: string, password: string) {
    runLoggedIn(async () => {
      const { cancelBackupDeletion } = await loadCloudSync();
      const usage = await cancelBackupDeletion(recoveryCode, password);
      setAccount(usage);
      return {
        kind: 'info',
        text: 'Your online backups are safe, and won’t be deleted. Other computers will need to log in again.',
      };
    });
  }

  function unlock(password: string) {
    runLoggedIn(async () => {
      const { unlock: unlockHere } = await loadCloudSync();
      const { recoveryCode } = await unlockHere(password);
      setNewRecoveryCode(recoveryCode);
      return { kind: 'info', text: 'Your online backups are unlocked in this browser.' };
    });
  }

  function logOut() {
    runLoggedIn(async () => {
      const { logOut: logOutHere } = await loadCloudSync();
      await logOutHere();
      return { kind: 'info', text: 'Logged out. Your campaigns are still in this browser.' };
    });
  }

  function submitAccountForm(event: FormEvent) {
    event.preventDefault();
    if (accountForm === 'password') {
      runLoggedIn(async () => {
        const { changePassword } = await loadCloudSync();
        await changePassword(currentPassword, newPassword);
        closeAccountForm();
        return { kind: 'info', text: 'Changed your password. Other computers will need to log in again.' };
      });
    } else if (accountForm === 'recoveryCode') {
      runLoggedIn(async () => {
        const { makeNewRecoveryCode } = await loadCloudSync();
        setNewRecoveryCode(await makeNewRecoveryCode(currentPassword));
        closeAccountForm();
        return { kind: 'info', text: 'Made a new recovery code. The old one no longer works.' };
      });
    } else if (accountForm === 'delete') {
      void deleteAccountAfterAsking();
    }
  }

  async function deleteAccountAfterAsking() {
    const confirmed = await confirm({
      title: 'Delete your account and all of your online backups?',
      message:
        'Every campaign backed up online is deleted, and this can’t be undone. Campaigns in this browser ' +
        'aren’t affected.',
      confirmLabel: 'Delete account',
      danger: true,
    });
    if (!confirmed) return;
    runLoggedIn(async () => {
      const { deleteAccount } = await loadCloudSync();
      await deleteAccount(currentPassword);
      return { kind: 'info', text: 'Deleted your account and its online backups.' };
    });
  }

  return (
    <section id={ONLINE_BACKUP_SECTION_ID} className="settings-section" aria-labelledby="online-backup-heading">
      <h2 id="online-backup-heading">Online backup</h2>
      <p>
        Free online backups! Very limited slots at the moment. The web server won’t even look at your data unless you
        press buttons here.
      </p>
      <details className="server-sees">
        <summary>What the server can see</summary>
        <p>
          Backups are locked with your password before being sent. The server never gets your password or recovery code.
          Text and images are unreadable on the server end, but some things like the number of notes you have and their
          size can be seen.
        </p>
        <p>It can see:</p>
        <ul>
          <li>your username and email</li>
          <li>whether your account has a spot for online backups, and since when, and whether it is paid</li>
          <li>which of your keys each backup was made with (a number, not the key)</li>
          <li>when your account was last used</li>
          <li>how many notes, maps, pins, and images there are, and how big they are</li>
          <li>when each was made and last changed</li>
          <li>each note’s template and which fields it has (not what’s in them)</li>
          <li>where pins are on a map and which note or map they point to (not its name)</li>
          <li>which notes are favorites, recently opened, or the session being played</li>
          <li>what kind of file each image is (like PNG or JPEG)</li>
        </ul>
      </details>
      {!online && <p className="storage-warning">You’re offline. Connect to backup or restore.</p>}

      {newRecoveryCode && !settingUp && (
        <RecoveryCodeNotice code={newRecoveryCode} onDone={() => setNewRecoveryCode(undefined)} />
      )}

      {session ? (
        <LoggedIn session={session} disabled={disabled} onLogOut={logOut} />
      ) : (
        <LoggedOutForms
          disabled={disabled}
          run={run}
          onLoggedIn={(result: LoginResult) => {
            refreshSession();
            setAccount(result.account);
            setNewRecoveryCode(result.recoveryCode);
          }}
        />
      )}

      {settingUp && (
        <AccountSetupSteps
          recoveryCode={newRecoveryCode}
          onCodeSaved={() => setNewRecoveryCode(undefined)}
          email={account?.email}
          campaignName={campaignName}
          disabled={disabled}
          onCheckConfirmed={checkConfirmed}
          onResend={resendEmail}
        />
      )}

      {locked && (
        <LockedBackupsPanel deleteAt={session.backupsDeleteAt} disabled={disabled} onCancelDeletion={cancelDeletion} />
      )}
      {oldLockedUntil && (
        <LockedBackupsPanel old deleteAt={oldLockedUntil} disabled={disabled} onCancelDeletion={cancelDeletion} />
      )}
      {needsPassword && <UnlockPanel isNewKey={session.backupState === 'none'} disabled={disabled} onUnlock={unlock} />}

      {notice === 'waitingForSpot' && <WaitingForSpot disabled={disabled} onCheckSpot={checkSpot} />}
      {session && !settingUp && notice !== 'waitingForSpot' && (
        <>
          {campaignSize && (
            <p className="field-hint">
              This campaign: about {formatBytes(campaignSize.bytes)}
              {account &&
                ` · Your storage: ${formatBytes(account.usedBytes)} of ${formatBytes(account.quotaBytes)} used`}
            </p>
          )}
          {room && !room.fits && campaignSize && <p className="storage-warning">{wontFitText(campaignSize, room)}</p>}
          {copyLockedUntil && (
            <p className="storage-warning">
              The online backup of “{campaignName}” is locked until {formatDate(copyLockedUntil)}: Made before your
              password was reset without the recovery code. It can’t be replaced until then, unless you enter your old
              recovery code above. You can still do local backups.
            </p>
          )}
          <div className="button-row">
            <button
              type="button"
              className="primary-button"
              disabled={
                disabled || !mayBackUp(session) || !canOpenBackups || room?.fits === false || copyLockedUntil !== null
              }
              onClick={backUp}
            >
              Back up “{campaignName}” online
            </button>
          </div>
          <p className="field-hint">
            {lastBackup ? `Last backed up ${formatDate(lastBackup)}` : 'Not backed up online from this browser yet'}
          </p>
        </>
      )}
      {message && <MessageText message={message} />}

      {session && !settingUp && (
        <div className="button-row">
          <button type="button" className="small-button" disabled={disabled} onClick={showList}>
            {cloudCampaigns ? 'Refresh the list' : 'Show my online backups'}
          </button>
        </div>
      )}
      {cloudCampaigns &&
        (cloudCampaigns.length === 0 ? (
          <p className="muted">No campaigns are backed up online yet.</p>
        ) : (
          <ul className="campaign-list cloud-list">
            {cloudCampaigns.map((entry) => (
              <li key={entry.id}>
                <span>
                  {entry.name || 'Untitled campaign'}
                  {entry.id === campaign.id && (
                    <>
                      {' '}
                      <span className="template-tag">Open now</span>
                    </>
                  )}
                  <span className="field-hint cloud-details">
                    {[
                      plural(entry.noteCount, 'note'),
                      plural(entry.mapCount, 'map'),
                      formatBytes(entry.sizeBytes),
                      `backed up ${formatDate(entry.updatedAt)}`,
                      ...(entry.lockedUntil ? [`locked until ${formatDate(entry.lockedUntil)}`] : []),
                    ].join(' · ')}
                  </span>
                </span>
                <span className="button-row">
                  <button
                    type="button"
                    className="small-button"
                    disabled={disabled || !canOpenBackups || entry.lockedUntil !== null}
                    onClick={() => restore(entry)}
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    className="small-button"
                    disabled={disabled || locked || entry.lockedUntil !== null}
                    onClick={() => void deleteFromCloud(entry)}
                  >
                    Delete backup
                  </button>
                </span>
              </li>
            ))}
          </ul>
        ))}

      {session && (
        <div className="account-panel">
          <h3>Account</h3>
          {account && (
            <p>
              {account.email} · using {formatBytes(account.usedBytes)} of {formatBytes(account.quotaBytes)}
            </p>
          )}
          {account?.paid && (
            <p className="muted">Paid account{account.paidUntil ? `, until ${formatDate(account.paidUntil)}` : ''}.</p>
          )}
          {account?.accountDeleteAt && (
            <p className="muted">
              With no online backups, this free account will be removed on {formatDate(account.accountDeleteAt)}. Back
              up to keep it.
            </p>
          )}
          {accountForm ? (
            <form className="account-form" onSubmit={submitAccountForm}>
              <Field
                label={accountForm === 'password' ? 'Current password' : 'Password'}
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={setCurrentPassword}
                autoFocus
              />
              {accountForm === 'recoveryCode' && (
                <p className="field-hint">The code you have now will stop working. The new one is only shown once.</p>
              )}
              {accountForm === 'password' && (
                <Field
                  label="New password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={setNewPassword}
                  hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
                />
              )}
              <div className="button-row">
                <button
                  type="submit"
                  className={accountForm === 'delete' ? 'danger-button' : 'primary-button'}
                  disabled={disabled}
                >
                  {accountForm === 'password'
                    ? 'Change password'
                    : accountForm === 'recoveryCode'
                      ? 'Make a new recovery code'
                      : 'Delete my account and backups'}
                </button>
                <button type="button" className="small-button" onClick={closeAccountForm}>
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <p className="button-row">
              <button type="button" className="link-button" onClick={() => setAccountForm('password')}>
                Change password…
              </button>
              {!locked && (
                <>
                  <span className="muted">·</span>
                  <button type="button" className="link-button" onClick={() => setAccountForm('recoveryCode')}>
                    Make a new recovery code…
                  </button>
                  {!oldLockedUntil && (
                    <>
                      <span className="muted">·</span>
                      <button
                        type="button"
                        className="link-button danger-link"
                        onClick={() => setAccountForm('delete')}
                      >
                        Delete account…
                      </button>
                    </>
                  )}
                </>
              )}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** Who is logged in, with a way to log out. */
function LoggedIn(props: { session: CloudSession; disabled: boolean; onLogOut: () => void }) {
  return (
    <p className="button-row">
      <span>
        Logged in as <strong>{props.session.username}</strong>
      </span>
      <span className="muted">·</span>
      <button type="button" className="link-button" disabled={props.disabled} onClick={props.onLogOut}>
        Log out
      </button>
    </p>
  );
}

/** Shown in place of backing up while the account waits in line for online storage. */
function WaitingForSpot(props: { disabled: boolean; onCheckSpot: () => void }) {
  return (
    <div className="account-notice" role="status">
      <p>
        <strong>Free online backup is full right now.</strong> Your account is in line to get a spot when one opens.
        Until then, <strong>Export campaign</strong> on this page saves a local backup file.
      </p>
      <div className="button-row">
        <button type="button" className="primary-button" disabled={props.disabled} onClick={props.onCheckSpot}>
          Check again
        </button>
      </div>
    </div>
  );
}

/**
 * Why the campaign can't be backed up: it needs more room than the account has
 * left, or its text needs more than the separate room for text (as the server's
 * "too much text" refusal words it).
 */
function wontFitText(size: BackupSize, room: BackupRoom): string {
  if (room.tooMuchText && room.freeRecordBytes !== undefined) {
    return (
      `This campaign has too much text to back up: its notes are about ${formatBytes(size.recordBytes)} large, not ` +
      `counting map images, and your online storage has ${formatBytes(room.freeRecordBytes)} left for text. ` +
      'Delete other online backups or some notes to make room.'
    );
  }
  return (
    `This campaign won’t fit: it needs about ${formatBytes(size.bytes)}, and your online storage has ` +
    `${formatBytes(room.freeBytes)} left for it. Delete other online backups to make room, or make the campaign ` +
    'smaller (map images take the most).'
  );
}

function sortByName(campaigns: CloudCampaign[]): CloudCampaign[] {
  return campaigns.sort((a, b) => compareNames(a.name, b.name) || a.id.localeCompare(b.id));
}
