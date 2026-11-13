/** "<what happened> · Undo", shown for a few seconds after a change that can be undone. */
export const UNDO_TOAST_MS = 7000;

interface UndoToastProps {
  message: string;
  onUndo: () => void;
  /** Extra class for where it sits (it is absolutely positioned by its container). */
  className?: string;
}

export function UndoToast({ message, onUndo, className }: UndoToastProps) {
  return (
    <div className={className ? `undo-toast ${className}` : 'undo-toast'} role="status">
      {message} ·{' '}
      <button type="button" className="undo-toast-button" title="Undo (Ctrl+Z)" onClick={onUndo}>
        Undo
      </button>
    </div>
  );
}
