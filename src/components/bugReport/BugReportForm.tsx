import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { useClipboard } from '../../hooks/useClipboard';
import { appBuildId, bugReportAddress, buildReport, mailtoUrl } from '../../lib/bugReport';
import { recentErrors, subscribeToErrors } from '../../lib/errorLog';

/**
 * Writes a bug report for the user to send themselves. It shows everything in
 * the report first. Used on the crash screen too, so it needs nothing from the
 * database or the open campaign.
 */
export function BugReportForm() {
  const [description, setDescription] = useState('');
  const [time] = useState(() => new Date());
  const errors = useSyncExternalStore(subscribeToErrors, recentErrors);
  const clipboard = useClipboard();
  const reportRef = useRef<HTMLTextAreaElement>(null);
  const descriptionId = useId();
  const reportId = useId();

  const address = bugReportAddress();
  const report = buildReport({ description, errors, buildId: appBuildId(), userAgent: navigator.userAgent, time });

  // When the browser refuses to copy, the report is left selected for Ctrl+C.
  useEffect(() => {
    if (clipboard.fallback !== undefined) reportRef.current?.select();
  }, [clipboard.fallback]);

  return (
    <div className="bug-report">
      <div className="field">
        <label htmlFor={descriptionId}>What happened?</label>
        <textarea
          id={descriptionId}
          rows={4}
          placeholder="What were you doing, and what did you expect to happen?"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={reportId}>Your report</label>
        <textarea id={reportId} ref={reportRef} className="bug-report-text" rows={8} readOnly value={report} />
        <p className="field-hint">
          This is all that gets sent. Your notes aren’t in it, unless you write about them above.
        </p>
      </div>
      <div className="bug-report-actions">
        {address && (
          <a className="primary-button" href={mailtoUrl(address, report)}>
            Email report
          </a>
        )}
        <button
          type="button"
          className={address ? 'small-button' : 'primary-button'}
          onClick={() => void clipboard.copy(report, 'the report')}
        >
          Copy report
        </button>
      </div>
      {address && (
        <p className="field-hint">
          If the email button does nothing, copy the report and email it to <strong>{address}</strong>.
        </p>
      )}
      {clipboard.fallback !== undefined ? (
        <p className="field-hint" role="status">
          The browser didn’t permit copying. The report is selected above, so press Ctrl+C.
        </p>
      ) : (
        clipboard.copied && (
          <p className="field-hint" role="status">
            ✓ Copied {clipboard.copied}.
          </p>
        )
      )}
    </div>
  );
}
