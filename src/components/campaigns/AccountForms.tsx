import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { LoginResult, ServerStatus } from '../../db/cloudSync';
import { MIN_PASSWORD_LENGTH } from '../../lib/accountRules';
import { formatBytes } from '../../lib/storage';
import type { Message } from './MessageText';

// Loaded when a button is pressed, like the backup code on the Campaigns page.
const loadCloudSync = () => import('../../db/cloudSync');

type Mode = 'logIn' | 'signUp' | 'forgot';

interface LoggedOutFormsProps {
  disabled: boolean;
  /** Runs one action at a time (see CampaignPage), showing its result in the Online backup section. */
  run: (action: () => Promise<Message | undefined>) => void;
  /** Called after signing up or logging in, once this browser has the session, with the recovery code if one was made. */
  onLoggedIn: (result: LoginResult) => void;
}

/** A labelled input, one per line. */
export function Field(props: {
  label: string;
  type?: 'text' | 'email' | 'password';
  autoComplete: string;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  autoFocus?: boolean;
}) {
  const id = useId();
  return (
    <div className="account-field">
      <label htmlFor={id}>{props.label}</label>
      <input
        id={id}
        type={props.type ?? 'text'}
        autoComplete={props.autoComplete}
        spellCheck={false}
        required
        autoFocus={props.autoFocus}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        aria-describedby={props.hint ? `${id}-hint` : undefined}
      />
      {props.hint && (
        <span id={`${id}-hint`} className="field-hint">
          {props.hint}
        </span>
      )}
    </div>
  );
}

/**
 * What the Online backup section shows when this browser isn't logged in:
 * log in, create an account, or ask for a password reset link.
 */
export function LoggedOutForms({ disabled, run, onLoggedIn }: LoggedOutFormsProps) {
  const [mode, setMode] = useState<Mode>('logIn');
  const [login, setLogin] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  /** Whether there are free spots, asked once when the sign-up form first opens. Undefined if unknown. */
  const [status, setStatus] = useState<ServerStatus>();
  const askedStatus = useRef(false);

  function switchTo(next: Mode) {
    setMode(next);
    setPassword('');
    if (next === 'signUp') askForStatus();
  }

  /**
   * Opening the sign-up form is the user asking to use the server, so this is
   * the one request made without its own button. It is only a hint: the form
   * never waits for it, and if it fails, nothing is shown.
   */
  function askForStatus() {
    if (askedStatus.current) return;
    askedStatus.current = true;
    void loadCloudSync()
      .then(({ getServerStatus }) => getServerStatus())
      .then(setStatus, () => undefined);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (mode === 'logIn') {
      run(async () => {
        const { logIn } = await loadCloudSync();
        const result = await logIn(login, password);
        setPassword('');
        onLoggedIn(result);
        return { kind: 'info', text: `Logged in as ${result.account.username}.` };
      });
    } else if (mode === 'signUp') {
      run(async () => {
        const { signUp } = await loadCloudSync();
        const result = await signUp({ username, email, password });
        const { account, emailSent } = result;
        setPassword('');
        onLoggedIn(result);
        return {
          kind: 'info',
          text: emailSent
            ? `Welcome, ${account.username}! Your account is ready. Follow the steps above to back up.`
            : `Welcome, ${account.username}! Your account is made, but the confirmation email couldn’t be sent right now. Press “Send the email again” in a while. This is a "24 hours" while not a "5 minutes" while.`,
        };
      });
    } else {
      run(async () => {
        const { requestPasswordReset } = await loadCloudSync();
        await requestPasswordReset(email);
        return {
          kind: 'info',
          text: `If an account uses ${email.trim()}, we emailed it a link to choose a new password. It works for an hour.`,
        };
      });
    }
  }

  return (
    <div className="account-panel">
      <p>
        {mode === 'signUp'
          ? 'Make an account to keep copies of your campaigns online and get them back on any computer.'
          : mode === 'forgot'
            ? 'Enter your account’s email, and we’ll send you a link to choose a new password. To keep your online backups, you’ll need your recovery code.'
            : 'Log in to back up your campaigns online, or to restore them on this computer.'}
      </p>
      {mode === 'signUp' && (
        <p className="field-hint">
          To make room for everyone, a free account with no online backups is removed after 30 days. If an account isn’t
          used for 6 months, we'll email you a warning, and its backups will be deleted a month after that unless you
          log in.
        </p>
      )}
      {mode === 'signUp' && status && <SpotsNotice status={status} />}
      <form className="account-form" onSubmit={submit}>
        {mode === 'logIn' && (
          <Field label="Username or email" autoComplete="username" value={login} onChange={setLogin} />
        )}
        {mode === 'signUp' && (
          <Field
            label="Username"
            autoComplete="username"
            value={username}
            onChange={setUsername}
            hint="Letters, digits, _ and -."
          />
        )}
        {mode !== 'logIn' && (
          <Field
            label="Email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={setEmail}
            hint={mode === 'signUp' && 'Only for confirming it’s you and resetting your password.'}
          />
        )}
        {mode !== 'forgot' && (
          <Field
            label="Password"
            type="password"
            autoComplete={mode === 'signUp' ? 'new-password' : 'current-password'}
            value={password}
            onChange={setPassword}
            hint={
              mode === 'signUp' &&
              `At least ${MIN_PASSWORD_LENGTH} characters. A few words make a good one. If you lose it, you'll need the recovery code to regain access to your online backups, since it's used to encrypt them. Or to encrypt the key that decrypts them if you wanna be pedantic.`
            }
          />
        )}
        <div className="button-row">
          <button type="submit" className="primary-button" disabled={disabled}>
            {mode === 'logIn' ? 'Log in' : mode === 'signUp' ? 'Create account' : 'Email me a link'}
          </button>
        </div>
      </form>
      <p className="button-row">
        {mode === 'logIn' ? (
          <>
            <button type="button" className="link-button" onClick={() => switchTo('signUp')}>
              Create an account
            </button>
            <span className="muted">·</span>
            <button type="button" className="link-button" onClick={() => switchTo('forgot')}>
              Forgot your password?
            </button>
          </>
        ) : (
          <button type="button" className="link-button" onClick={() => switchTo('logIn')}>
            {mode === 'signUp' ? 'Already have an account? Log in' : 'Back to logging in'}
          </button>
        )}
      </p>
    </div>
  );
}

/** Before signing up: how much a free account holds, or that new accounts wait for a spot. */
function SpotsNotice({ status }: { status: ServerStatus }) {
  if (status.slotsLeft > 0) {
    return <p className="field-hint">A free account holds {formatBytes(status.quotaBytes)} of online backups.</p>;
  }
  return (
    <div className="account-notice" role="status">
      <p>
        <strong>Free online backup is full right now.</strong> You can still make an account, and it gets a spot when
        one opens. Until then, <strong>Export campaign</strong> on this page saves a backup file.
      </p>
    </div>
  );
}
