import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

/** A question for the user, answered with the confirm button or Cancel. */
export interface ConfirmRequest {
  /** The question, as the dialog's heading. */
  title: string;
  /** More about what will happen. Blank lines split it into paragraphs. */
  message?: string;
  /** What the confirm button does, like "Delete note". */
  confirmLabel: string;
  /** Whether the confirm button deletes or throws something away (drawn in red). */
  danger?: boolean;
}

/** Asks the question; true if the user confirmed, false for Cancel, Escape, or a click beside the dialog. */
export type Confirm = (request: ConfirmRequest) => Promise<boolean>;

const ConfirmContext = createContext<Confirm | null>(null);

/** The confirm function from the nearest `ConfirmProvider`. */
export function useConfirm(): Confirm {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error('useConfirm needs a ConfirmProvider above it');
  return confirm;
}

interface Pending {
  request: ConfirmRequest;
  resolve: (confirmed: boolean) => void;
}

/**
 * Gives everything below it `useConfirm()`, and renders the one confirmation
 * dialog after them. It opens with `showModal()`, so it stacks above another
 * open dialog (like New map); being last in the page also makes it the dialog
 * the tutorial looks in.
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);

  const confirm = useCallback<Confirm>(
    (request) =>
      new Promise<boolean>((resolve) => {
        // A second question replaces an unanswered one, which counts as Cancel.
        pendingRef.current?.resolve(false);
        const next = { request, resolve };
        pendingRef.current = next;
        setPending(next);
      }),
    [],
  );

  const answer = useCallback((confirmed: boolean) => {
    const current = pendingRef.current;
    if (!current) return;
    pendingRef.current = null;
    setPending(null);
    current.resolve(confirmed);
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <ConfirmDialog request={pending?.request ?? null} onAnswer={answer} />
    </ConfirmContext.Provider>
  );
}

interface ConfirmDialogProps {
  /** Opens the dialog when set; null keeps it closed. */
  request: ConfirmRequest | null;
  onAnswer: (confirmed: boolean) => void;
}

function ConfirmDialog({ request, onAnswer }: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (request) {
      if (!dialog.open) dialog.showModal();
      // Enter on a delete question cancels; on any other it confirms.
      (request.danger ? cancelRef : confirmRef).current?.focus();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [request]);

  const paragraphs = (request?.message ?? '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== '');

  return (
    // Escape is handled by the browser's <dialog>, which then fires `onClose`.
    <dialog
      ref={dialogRef}
      className="modal confirm-dialog"
      aria-labelledby="confirm-dialog-title"
      aria-describedby={paragraphs.length > 0 ? 'confirm-dialog-message' : undefined}
      onClose={() => onAnswer(false)}
      onClick={(event) => event.target === event.currentTarget && onAnswer(false)}
    >
      <div className="dialog-content">
        <h2 id="confirm-dialog-title">{request?.title}</h2>
        <div id="confirm-dialog-message">
          {paragraphs.map((paragraph, index) => (
            <p key={index}>{paragraph}</p>
          ))}
        </div>
        <div className="dialog-buttons">
          <button ref={cancelRef} type="button" className="small-button" onClick={() => onAnswer(false)}>
            Cancel
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={request?.danger ? 'primary-button danger-primary-button' : 'primary-button'}
            onClick={() => onAnswer(true)}
          >
            {request?.confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
