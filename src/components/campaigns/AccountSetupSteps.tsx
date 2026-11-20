import type { ReactNode } from 'react';
import { RecoveryCodeStep } from './RecoveryCodeNotice';

type StepState = 'done' | 'active' | 'later';

interface AccountSetupStepsProps {
  /** The recovery code made at sign-up, until the user says they saved it. */
  recoveryCode: string | undefined;
  onCodeSaved: () => void;
  /** Where the confirmation link went, once the account is known. */
  email: string | undefined;
  campaignName: string;
  disabled: boolean;
  onCheckConfirmed: () => void;
  onResend: () => void;
}

/**
 * What a new account needs before its first backup, as numbered steps, one at
 * a time: 1 save the recovery code, 2 confirm the email, 3 back up. Shown
 * while the email isn't confirmed; after that the Online backup section looks
 * as it always does, which is step 3.
 */
export function AccountSetupSteps(props: AccountSetupStepsProps) {
  const codeSaved = props.recoveryCode === undefined;
  return (
    <ol className="setup-steps">
      <Step number={1} state={codeSaved ? 'done' : 'active'} title="Save your recovery code">
        {props.recoveryCode && <RecoveryCodeStep code={props.recoveryCode} onDone={props.onCodeSaved} />}
      </Step>
      <Step number={2} state={codeSaved ? 'active' : 'later'} title="Confirm your email">
        <p>
          Open the link we sent{props.email ? ` to ${props.email}` : ''}. Check your spam folder too (when I tested this
          it went to *my* spam folder every time, so...). It can take a few minutes to arrive.
        </p>
        <div className="button-row">
          <button type="button" className="primary-button" disabled={props.disabled} onClick={props.onCheckConfirmed}>
            I’ve confirmed it
          </button>
          <button type="button" className="small-button" disabled={props.disabled} onClick={props.onResend}>
            Send the email again
          </button>
        </div>
      </Step>
      <Step number={3} state="later" title={`Back up “${props.campaignName}”`} />
    </ol>
  );
}

/** One step: expanded while active, one line otherwise (with a checkmark once done). */
function Step(props: { number: number; state: StepState; title: string; children?: ReactNode }) {
  return (
    <li className={`setup-step setup-step-${props.state}`} aria-current={props.state === 'active' ? 'step' : undefined}>
      <h3>
        {props.state === 'done' ? (
          <span className="setup-step-marker" role="img" aria-label="Done:">
            ✓
          </span>
        ) : (
          <span className="setup-step-marker">{props.number}</span>
        )}
        {props.title}
      </h3>
      {props.state === 'active' && <div className="setup-step-body">{props.children}</div>}
    </li>
  );
}
