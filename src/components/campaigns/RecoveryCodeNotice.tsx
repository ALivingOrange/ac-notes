import { useClipboard } from '../../hooks/useClipboard';
import { CopyResult } from './CopyResult';

/**
 * Shows a new recovery code. This is the only time it can be seen: nothing
 * keeps it, here or on the server. A lost one can be replaced while logged in.
 */
export function RecoveryCodeNotice({ code, onDone }: { code: string; onDone: () => void }) {
  const clipboard = useClipboard();
  return (
    <div className="account-notice" role="status">
      <p>
        <strong>Save your recovery code.</strong> If you forget your password, this is the only way to keep your online
        backups. Nobody else can open them, including whoever runs the server. It’s shown only this once.
      </p>
      <p>
        <code className="recovery-code">{code}</code>
      </p>
      <div className="button-row">
        <button type="button" className="small-button" onClick={() => void clipboard.copy(code, 'the code')}>
          Copy code
        </button>
        <button type="button" className="primary-button" onClick={onDone}>
          I’ve saved it
        </button>
      </div>
      <CopyResult copied={clipboard.copied} fallback={clipboard.fallback} />
    </div>
  );
}
