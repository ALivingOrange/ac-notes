import { useState, type FormEvent } from 'react';
import { BACKUP_DELETE_DELAY_DAYS, MIN_PASSWORD_LENGTH } from '../../lib/accountRules';
import { loadSession, syncServerUrl } from '../../lib/cloudSettings';
import { formatDate } from '../../lib/format';
import { CAMPAIGN_HREF } from '../../lib/routes';
import { Field } from './AccountForms';
import { CONNECTING, MessageText, type Message } from './MessageText';
import { RecoveryCodeNotice } from './RecoveryCodeNotice';

// The pages the links in the server's emails open: #/verify-email/<token> and
// #/reset-password/<token>. Like everything online, nothing is sent until the
// user presses the button.

const loadCloudSync = () => import('../../db/cloudSync');

/** Errors whose messages are written for the user. (Checked by name, since the class is loaded lazily.) */
function describeError(error: unknown): string {
  if (error instanceof Error && error.name === 'CloudSyncError') return error.message;
  console.error(error);
  return 'Something went wrong. Nothing was changed.';
}

/**
 * Leaves the page without leaving it in the browser history, so the token in
 * its URL doesn't stay there either.
 */
function leaveTo(hash: string) {
  window.location.replace(hash);
}

/** Runs `action` once at a time, showing "Connecting…" and then its result or error. */
function useRequest() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>();
  async function send(action: () => Promise<Message>) {
    if (busy) return;
    setBusy(true);
    setMessage(CONNECTING);
    try {
      setMessage(await action());
    } catch (error) {
      setMessage({ kind: 'error', text: describeError(error) });
    } finally {
      setBusy(false);
    }
  }
  return { busy, message, send };
}

function Unavailable({ title }: { title: string }) {
  return (
    <div className="campaign-page">
      <h1>{title}</h1>
      <p>Online backup isn’t available in this copy of the app.</p>
      <BackButton />
    </div>
  );
}

function BackButton({ primary = false }: { primary?: boolean }) {
  return (
    <button
      type="button"
      className={primary ? 'primary-button' : 'small-button'}
      onClick={() => leaveTo(CAMPAIGN_HREF)}
    >
      Go to Campaigns &amp; backups
    </button>
  );
}

/** Confirms an account's email with the token from the emailed link. */
export function VerifyEmailPage({ token }: { token: string }) {
  const { busy, message, send } = useRequest();
  const [done, setDone] = useState(false);
  if (!syncServerUrl()) return <Unavailable title="Confirm your email" />;

  function confirm() {
    void send(async () => {
      const { getAccount, verifyEmail } = await loadCloudSync();
      await verifyEmail(token);
      // If this browser is logged in, it learns the email is confirmed (whichever account the link was for).
      const account = loadSession() ? await getAccount() : undefined;
      setDone(true);
      // Only the logged-in account's answer says whether backing up can start now; the link may be for another.
      if (account?.emailVerified && account.storageGranted) {
        return { kind: 'info', text: 'Your email is confirmed. You can back up your campaigns online now.' };
      }
      if (account?.emailVerified) {
        return {
          kind: 'info',
          text: 'Your email is confirmed. Free online backup is full right now, so your account is in line for a spot.',
        };
      }
      return { kind: 'info', text: 'Your email is confirmed.' };
    });
  }

  return (
    <div className="campaign-page">
      <h1>Confirm your email</h1>
      {!done && <p>Confirm this email address for your AC Notes account, to turn on online backup.</p>}
      <div className="button-row">
        {!done && (
          <button type="button" className="primary-button" disabled={busy} onClick={confirm}>
            Confirm my email
          </button>
        )}
        <BackButton primary={done} />
      </div>
      {message && <MessageText message={message} />}
    </div>
  );
}

/**
 * Chooses a new password with the token from the emailed link, which also logs
 * this browser in. The link alone can't open backups: that takes the recovery
 * code. Someone who lost it can still get back into the account, after being
 * told what that means for their backups.
 */
export function ResetPasswordPage({ token }: { token: string }) {
  const { busy, message, send } = useRequest();
  const [password, setPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [lostCode, setLostCode] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [newCode, setNewCode] = useState<string>();
  const [done, setDone] = useState(false);
  if (!syncServerUrl()) return <Unavailable title="Choose a new password" />;

  function submit(event: FormEvent) {
    event.preventDefault();
    void send(async () => {
      const { resetPasswordWithCode, resetPasswordWithoutCode } = await loadCloudSync();
      const { account, recoveryCode: made } = lostCode
        ? await resetPasswordWithoutCode(token, password)
        : await resetPasswordWithCode(token, recoveryCode, password);
      setPassword('');
      setRecoveryCode('');
      setNewCode(made);
      setDone(true);
      const loggedIn = `Your password is changed, and you’re logged in as ${account.username}. Other computers will need to log in again.`;
      if (account.backupState === 'locked' && account.backupsDeleteAt) {
        return {
          kind: 'info',
          text: `${loggedIn} Your online backups are locked, and will be deleted on ${formatDate(account.backupsDeleteAt)} unless you enter your recovery code on the Campaigns & backups page.`,
        };
      }
      if (account.oldBackupsDeleteAt) {
        return {
          kind: 'info',
          text: `${loggedIn} Your older online backups are locked, and will be deleted on ${formatDate(account.oldBackupsDeleteAt)} unless you enter your old recovery code on the Campaigns & backups page. As a paid account, you can back up again right away.`,
        };
      }
      return { kind: 'info', text: loggedIn };
    });
  }

  const passwordField = (
    <Field
      label="New password"
      type="password"
      autoComplete="new-password"
      value={password}
      onChange={setPassword}
      hint={`At least ${MIN_PASSWORD_LENGTH} characters. A few words make a good one.`}
    />
  );

  return (
    <div className="campaign-page">
      <h1>Choose a new password</h1>
      {newCode && <RecoveryCodeNotice code={newCode} onDone={() => setNewCode(undefined)} />}
      {!done &&
        (lostCode ? (
          <form className="account-form" onSubmit={submit}>
            <div className="account-notice">
              <p>
                <strong>Without the code, nobody can open your online backups</strong>, including whoever runs the
                server. If you go on:
              </p>
              <ul>
                <li>Your password changes, and you can log in again.</li>
                <li>
                  Your online backups are locked. They’re deleted after {BACKUP_DELETE_DELAY_DAYS} days, unless you find
                  your code and enter it before then.
                </li>
                <li>
                  You can’t back up online until then. If you have no online backups, or a paid account, you can start
                  again right away, with a new recovery code.
                </li>
                <li>Campaigns in this browser aren’t affected, and you can still export them to a file.</li>
              </ul>
            </div>
            {passwordField}
            <label>
              <input
                type="checkbox"
                required
                checked={understood}
                onChange={(event) => setUnderstood(event.target.checked)}
              />{' '}
              I understand my online backups will be deleted if I don’t find my code
            </label>
            <div className="button-row">
              <button type="submit" className="danger-button" disabled={busy || !understood}>
                Set new password without the code
              </button>
              <button type="button" className="small-button" onClick={() => setLostCode(false)}>
                I have my code after all
              </button>
            </div>
          </form>
        ) : (
          <form className="account-form" onSubmit={submit}>
            <Field
              label="Recovery code"
              autoComplete="off"
              value={recoveryCode}
              onChange={setRecoveryCode}
              hint="You saved it when you made your account. It keeps your online backups."
              autoFocus
            />
            {passwordField}
            <div className="button-row">
              <button type="submit" className="primary-button" disabled={busy}>
                Set new password
              </button>
              <button type="button" className="link-button" onClick={() => setLostCode(true)}>
                I’ve lost my recovery code
              </button>
            </div>
          </form>
        ))}
      <div className="button-row">
        <BackButton primary={done} />
      </div>
      {message && <MessageText message={message} />}
    </div>
  );
}
