import { setSessionRelevant } from '../../db/notes';
import type { LinkRef, Note } from '../../db/schema';
import { useActionError } from '../../hooks/useActionError';
import { hasLogLine, relevantLine } from '../../lib/sessionLog';
import { ActionErrorText } from './ActionErrorText';

interface SessionBookmarkButtonProps {
  campaignId: string;
  /** The note or map this button is on. */
  target: LinkRef;
  /** The active session note; with none, nothing is shown. */
  session: Note | undefined;
  /** Whether the target is in the session's list for any reason. */
  inSession: boolean;
}

/**
 * Marks a note or map as relevant to the active session by logging a line in
 * the session note; pressing it again removes that line. An item that is in
 * the session for another reason shows pressed and can't be changed here.
 */
export function SessionBookmarkButton({ campaignId, target, session, inSession }: SessionBookmarkButtonProps) {
  const action = useActionError();
  if (!session || (target.kind === 'note' && target.id === session.id)) return null;

  const bookmarked = hasLogLine(session.body, relevantLine(target));
  const pressed = bookmarked || inSession;
  const locked = !bookmarked && inSession;
  const title = bookmarked
    ? 'Remove from this session'
    : locked
      ? 'Part of this session (made during it, or linked from its log)'
      : 'Mark as relevant to this session';

  return (
    <>
      <button
        type="button"
        className="bookmark-button"
        aria-pressed={pressed}
        aria-label="Relevant to this session"
        title={title}
        disabled={locked}
        onClick={() => action.run(() => setSessionRelevant(campaignId, target, !bookmarked))}
      >
        <svg
          viewBox="0 0 24 24"
          width="1.2em"
          height="1.2em"
          fill={pressed ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 3h12v18l-6-4.5L6 21z" />
        </svg>
      </button>
      <ActionErrorText error={action.error} />
    </>
  );
}
