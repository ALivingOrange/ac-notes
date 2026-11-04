import { useState, type FormEvent } from 'react';
import { formatDate } from '../../lib/format';
import { Field } from './AccountForms';

/**
 * Backups waiting to be deleted, after a password reset without the recovery
 * code, and the form that keeps them.
 */
export function LockedBackupsPanel(props: {
  deleteAt: string | null;
  disabled: boolean;
  onCancelDeletion: (recoveryCode: string, password: string) => void;
}) {
  const [recoveryCode, setRecoveryCode] = useState('');
  const [password, setPassword] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    props.onCancelDeletion(recoveryCode, password);
  }

  return (
    <div className="account-notice" role="status">
      <p>
        <strong>
          Your online backups are locked, and will be deleted{props.deleteAt ? ` on ${formatDate(props.deleteAt)}` : ''}.
        </strong>{' '}
        Your password was reset without the recovery code, so they can’t be opened. Until then, they can’t be restored,
        replaced, or deleted, and you can’t back up online. Campaigns in this browser aren’t affected, and you can still
        export them to a file.
      </p>
      <p>Found your recovery code? Enter it to keep them.</p>
      <form className="account-form" onSubmit={submit}>
        <Field label="Recovery code" autoComplete="off" value={recoveryCode} onChange={setRecoveryCode} />
        <Field
          label="Your current password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
        />
        <div className="button-row">
          <button type="submit" className="primary-button" disabled={props.disabled}>
            Keep my backups
          </button>
        </div>
      </form>
    </div>
  );
}

/** Asks for the password when this browser doesn't have the key, or the account needs a new one. */
export function UnlockPanel(props: {
  isNewKey: boolean;
  disabled: boolean;
  onUnlock: (password: string) => void;
}) {
  const [password, setPassword] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    props.onUnlock(password);
  }

  return (
    <div className="account-notice" role="status">
      <p>
        {props.isNewKey
          ? 'Enter your password to start backing up again. Your old online backups are gone, so this makes a new recovery code.'
          : 'Enter your password to unlock your online backups in this browser.'}
      </p>
      <form className="account-form" onSubmit={submit}>
        <Field
          label="Password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
        />
        <div className="button-row">
          <button type="submit" className="primary-button" disabled={props.disabled}>
            {props.isNewKey ? 'Start again' : 'Unlock'}
          </button>
        </div>
      </form>
    </div>
  );
}
