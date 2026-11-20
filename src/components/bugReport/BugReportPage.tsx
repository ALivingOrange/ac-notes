import { BugReportForm } from './BugReportForm';

/** "Report a bug", from the sidebar. */
export function BugReportPage() {
  return (
    <div className="settings-page">
      <h1>Report a bug</h1>
      <p className="muted">
        Tell us what went wrong. This isn't one of those automatic telemetric things, you will have to type it out
        yourself.
      </p>
      <BugReportForm />
    </div>
  );
}
