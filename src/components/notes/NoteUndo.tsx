import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { restoreNote, type DeletedNote } from '../../db/notes';
import { useActionError } from '../../hooks/useActionError';
import { isTyping } from '../../lib/isTyping';
import { openNote } from '../../lib/routes';
import { popUndo, pushUndo } from '../../lib/undoStack';
import { ActionErrorText } from '../common/ActionErrorText';
import { UNDO_TOAST_MS, UndoToast } from '../common/UndoToast';

const NoteUndoContext = createContext<(deleted: DeletedNote) => void>(() => undefined);

/** Call with what `deleteNote` returned, to offer "Note deleted · Undo" (a toast and Ctrl+Z). */
export function useRecordNoteDelete(): (deleted: DeletedNote) => void {
  return useContext(NoteUndoContext);
}

/**
 * Keeps the last few deleted notes in memory (gone on reload) and shows the
 * toast over the page, which stays when the delete leaves the note's page.
 * Undo puts the note back and opens it. Ctrl+Z (Cmd+Z) does the same, unless
 * the key was already used (a map's pin undo goes first) or the user is typing
 * or in a dialog.
 */
export function NoteUndoProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<DeletedNote[]>([]);
  const [toast, setToast] = useState<DeletedNote>();
  const timerRef = useRef<number | undefined>(undefined);
  const action = useActionError();

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  // Stable, so the context's value doesn't change on every render.
  const record = useCallback((deleted: DeletedNote) => {
    setStack((current) => pushUndo(current, deleted));
    window.clearTimeout(timerRef.current);
    setToast(deleted);
    timerRef.current = window.setTimeout(() => setToast(undefined), UNDO_TOAST_MS);
  }, []);

  function undoLast() {
    const { entry, rest } = popUndo(stack);
    if (!entry) return;
    setStack(rest);
    window.clearTimeout(timerRef.current);
    setToast(undefined);
    action.run(async () => {
      await restoreNote(entry);
      openNote(entry.note.id);
    });
  }

  // Re-attached on every render so it sees the latest stack.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || isTyping(event.target)) return;
      const isUndoKey = event.code === 'KeyZ' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
      if (!isUndoKey || stack.length === 0) return;
      if (event.target instanceof Element && event.target.closest('dialog')) return;
      event.preventDefault();
      undoLast();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  return (
    <NoteUndoContext.Provider value={record}>
      {children}
      <ActionErrorText error={action.error} className="page-error" />
      {toast && <UndoToast className="note-undo-toast" message="Note deleted" onUndo={undoLast} />}
    </NoteUndoContext.Provider>
  );
}
