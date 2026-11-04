import { useState, type FormEvent } from 'react';
import type { CloudAccount, CloudCampaign } from '../../db/cloudSync';
import type { Campaign } from '../../db/schema';
import { useOnline } from '../../hooks/useOnline';
import { lastBackupTime, loadSession, syncServerUrl, type CloudSession } from '../../lib/cloudSettings';
import { compareNames } from '../../lib/compare';
import { formatDate, plural } from '../../lib/format';
import { formatBytes } from '../../lib/storage';
import { Field, LoggedOutForms } from './AccountForms';
import { confirmImport } from './confirmImport';
import { MessageText, type Message } from './MessageText';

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

/** The account form that is open, if any. */
type AccountForm = 'password' | 'delete' | undefined;

/**
 * Backs up campaigns online and restores them, for the account this browser
 * is logged in to. Every request is made by a button here. Logged out, it
 * shows the forms to log in or sign up instead. Hidden in builds without a
 * backup server (VITE_SYNC_URL unset).
 */
export function OnlineBackupSection(props: OnlineBackupSectionProps) {
  const { campaign, busy, message, run, flushEdits, onRestored } = props;
  const online = useOnline();
  const [session, setSession] = useState(loadSession);
  /** Undefined until the user asks for the list. */
  const [cloudCampaigns, setCloudCampaigns] = useState<CloudCampaign[]>();
  /** The account and its usage, fetched with the list. */
  const [account, setAccount] = useState<CloudAccount>();
  const [accountForm, setAccountForm] = useState<AccountForm>();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  if (!syncServerUrl()) return null;

  const disabled = busy || !online;
  const campaignName = campaign.name || 'Untitled campaign';
  const lastBackup = lastBackupTime(campaign.id);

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
      const { getAccount, pushCampaign } = await loadCloudSync();
      const saved = await pushCampaign(campaign.id);
      // Show the new copy in the list, and the new usage, if they are open.
      setCloudCampaigns((list) => list && sortByName([...list.filter((other) => other.id !== saved.id), saved]));
      if (account) setAccount(await getAccount());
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
      const restored = await pullCampaign(entry.id, confirmImport);
      if (restored) onRestored(restored);
      return undefined;
    });
  }

  function deleteFromCloud(entry: CloudCampaign) {
    const entryName = entry.name || 'Untitled campaign';
    const confirmed = window.confirm(
      `Delete the online backup of “${entryName}”?\n\nOnly the online copy is deleted. The campaign in this ` +
        'browser (if it is here) isn’t affected.',
    );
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
      return usage?.emailVerified
        ? { kind: 'info', text: 'Your email is confirmed. You can back up now.' }
        : { kind: 'error', text: 'Your email isn’t confirmed yet. Open the link in the email we sent.' };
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
    } else if (accountForm === 'delete') {
      const confirmed = window.confirm(
        'Delete your account and all of your online backups?\n\nEvery campaign backed up online is deleted, ' +
          'and this can’t be undone. Campaigns in this browser aren’t affected.',
      );
      if (!confirmed) return;
      runLoggedIn(async () => {
        const { deleteAccount } = await loadCloudSync();
        await deleteAccount(currentPassword);
        return { kind: 'info', text: 'Deleted your account and its online backups.' };
      });
    }
  }

  return (
    <section className="settings-section" aria-labelledby="online-backup-heading">
      <h2 id="online-backup-heading">Online backup</h2>
      <p>
        Whoa wao we have cloud sync. The web server won’t even look at your data unless you press buttons here.
      </p>
      <details className="server-sees">
        <summary>What the server can see</summary>
        <p>
          Backups are locked with your password in this browser before they’re sent. The server never gets your
          password or recovery code, and can’t read campaign names, note titles, aliases, text, or fields, map titles,
          pin labels or web links, or images.
        </p>
        <p>It can see:</p>
        <ul>
          <li>your username and email</li>
          <li>how many notes, maps, pins, and images there are, and how big they are</li>
          <li>when each was made and last changed</li>
          <li>each note’s template and which fields it has (not what’s in them)</li>
          <li>where pins are on a map and which note or map they point to (not its name)</li>
          <li>which notes are favorites, recently opened, or the session being played</li>
          <li>what kind of file each image is (like PNG or JPEG)</li>
        </ul>
      </details>
      {!online && (
        <p className="storage-warning">You’re offline. Connect to backup or restore.</p>
      )}

      {session ? (
        <LoggedIn
          session={session}
          account={account}
          disabled={disabled}
          onResend={resendEmail}
          onCheckConfirmed={checkConfirmed}
          onLogOut={logOut}
        />
      ) : (
        <LoggedOutForms disabled={disabled} run={run} onLoggedIn={refreshSession} />
      )}

      {session && (
        <>
          <div className="button-row">
            <button
              type="button"
              className="primary-button"
              disabled={disabled || !session.emailVerified || session.backupState !== 'ready'}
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

      {session && (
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
                    ].join(' · ')}
                  </span>
                </span>
                <span className="button-row">
                  <button type="button" className="small-button" disabled={disabled} onClick={() => restore(entry)}>
                    Restore
                  </button>
                  <button
                    type="button"
                    className="small-button"
                    disabled={disabled}
                    onClick={() => deleteFromCloud(entry)}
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
              {accountForm === 'password' && (
                <Field
                  label="New password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={setNewPassword}
                  hint="At least 8 characters."
                />
              )}
              <div className="button-row">
                <button
                  type="submit"
                  className={accountForm === 'delete' ? 'danger-button' : 'primary-button'}
                  disabled={disabled}
                >
                  {accountForm === 'password' ? 'Change password' : 'Delete my account and backups'}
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
              <span className="muted">·</span>
              <button type="button" className="link-button danger-link" onClick={() => setAccountForm('delete')}>
                Delete account…
              </button>
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** Who is logged in, and the reminder to confirm the email until it is. */
function LoggedIn(props: {
  session: CloudSession;
  account: CloudAccount | undefined;
  disabled: boolean;
  onResend: () => void;
  onCheckConfirmed: () => void;
  onLogOut: () => void;
}) {
  const { session, account, disabled } = props;
  return (
    <>
      <p className="button-row">
        <span>
          Logged in as <strong>{session.username}</strong>
        </span>
        <span className="muted">·</span>
        <button type="button" className="link-button" disabled={disabled} onClick={props.onLogOut}>
          Log out
        </button>
      </p>
      {!session.emailVerified && (
        <div className="account-notice" role="status">
          <p>
            <strong>Confirm your email to start backing up.</strong> Open the link we sent
            {account ? ` to ${account.email}` : ''}. Check your spam folder too.
          </p>
          <div className="button-row">
            <button type="button" className="primary-button" disabled={disabled} onClick={props.onCheckConfirmed}>
              I’ve confirmed it
            </button>
            <button type="button" className="small-button" disabled={disabled} onClick={props.onResend}>
              Send the email again
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function sortByName(campaigns: CloudCampaign[]): CloudCampaign[] {
  return campaigns.sort((a, b) => compareNames(a.name, b.name) || a.id.localeCompare(b.id));
}
