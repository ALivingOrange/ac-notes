import type { SaveStatus } from '../../hooks/useAutosave';

const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: 'Saved',
  unsaved: 'Editing…',
  saving: 'Saving…',
  failed: 'Couldn’t save. Will retry on the next edit.',
};

/** The autosave state shown next to a title: "Saved", "Editing…", and so on. */
export function SaveStatusText({ status }: { status: SaveStatus }) {
  return (
    <span className={`save-status save-status-${status}`} role="status">
      {STATUS_TEXT[status]}
    </span>
  );
}
