import { useState, type FormEvent } from 'react';
import { MIN_PASSWORD_LENGTH } from '../../lib/accountRules';
import { loadSession, syncServerUrl } from '../../lib/cloudSettings';
import { CAMPAIGN_HREF } from '../../lib/routes';
import { Field } from './AccountForms';
import { CONNECTING, MessageText, type Message } from './MessageText';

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
      if (loadSession()) await getAccount();
      setDone(true);
      return { kind: 'info', text: 'Your email is confirmed. You can back up your campaigns online now.' };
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

/** Chooses a new password with the token from the emailed link, which also logs this browser in. */
export function ResetPasswordPage({ token }: { token: string }) {
  const { busy, message, send } = useRequest();
  const [password, setPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [done, setDone] = useState(false);
  if (!syncServerUrl()) return <Unavailable title="Choose a new password" />;

  function submit(event: FormEvent) {
    event.preventDefault();
    void send(async () => {
      const { resetPasswordWithCode } = await loadCloudSync();
      const { account } = await resetPasswordWithCode(token, recoveryCode, password);
      setPassword('');
      setRecoveryCode('');
      setDone(true);
      return {
        kind: 'info',
        text: `Your password is changed, and you’re logged in as ${account.username}. Other computers will need to log in again.`,
      };
    });
  }

  return (
    <div className="campaign-page">
      <h1>Choose a new password</h1>
      {!done && (
        <form className="account-form" onSubmit={submit}>
          <Field
            label="Recovery code"
            autoComplete="off"
            value={recoveryCode}
            onChange={setRecoveryCode}
            hint="You saved it when you made your account. It keeps your online backups."
            autoFocus
          />
          <Field
            label="New password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={setPassword}
            hint={`At least ${MIN_PASSWORD_LENGTH} characters. A few words make a good one.`}
          />
          <div className="button-row">
            <button type="submit" className="primary-button" disabled={busy}>
              Set new password
            </button>
          </div>
        </form>
      )}
      <div className="button-row">
        <BackButton primary={done} />
      </div>
      {message && <MessageText message={message} />}
    </div>
  );
}
