import { BugReportForm } from './BugReportForm';

/** "Report a bug", from the sidebar. */
export function BugReportPage() {
  return (
    <div className="settings-page">
      <h1>Report a bug</h1>
      <p className="muted">Tell us what went wrong. You’ll send the report yourself, so you can read it first.</p>
      <BugReportForm />
    </div>
  );
}
