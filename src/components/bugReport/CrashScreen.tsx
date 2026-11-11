import { useState } from 'react';
import { saveExportTime } from '../../lib/cloudSettings';
import { downloadFile } from '../../lib/download';
import { recordError } from '../../lib/errorLog';
import { loadPreference, OPEN_CAMPAIGN_KEY } from '../../lib/preferences';
import { goHome } from '../../lib/routes';
import { BugReportForm } from './BugReportForm';

// Loaded when used, as on the campaign page: the zip library isn't in the bundle the app starts with.
const loadBackup = () => import('../../db/backup');

/** The way out when reloading isn't one: the link would reopen the page that crashed. */
function reloadAtHome() {
  goHome();
  window.location.reload();
}

/**
 * Shown after a crash. It reads nothing while rendering and takes nothing from
 * the app, so whatever broke the app can't break this too.
 */
export function CrashScreen({ fullWindow = false }: { fullWindow?: boolean }) {
  const [saveMessage, setSaveMessage] = useState<string>();
  const [saving, setSaving] = useState(false);
  const campaignId = loadPreference(OPEN_CAMPAIGN_KEY);

  async function saveCopy(id: string) {
    setSaving(true);
    setSaveMessage(undefined);
    try {
      const { backupFileName, backupToZip, readCampaignBackup } = await loadBackup();
      const backup = await readCampaignBackup(id);
      const bytes = await backupToZip(backup);
      const now = new Date();
      const fileName = backupFileName(backup.campaign.name, now);
      downloadFile(new Blob([bytes], { type: 'application/zip' }), fileName);
      saveExportTime(id, now.toISOString());
      setSaveMessage(`Saved a copy as ${fileName}.`);
    } catch (error) {
      recordError(error, 'crash screen backup');
      setSaveMessage('Couldn’t save a copy. Your notes are still in this browser, so try again after reloading.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={fullWindow ? 'crash-screen crash-screen-window' : 'crash-screen'}>
      <div role="alert">
        <h1>Something broke</h1>
        <p>
          This is a bug in AC Notes, not something you did. It didn’t delete anything: your notes are saved in this
          browser as you type, so at most the last moment of typing may be missing.
        </p>
      </div>
      <div className="crash-screen-actions">
        <button type="button" className="primary-button" onClick={() => window.location.reload()}>
          Reload
        </button>
        <button type="button" className="small-button" onClick={reloadAtHome}>
          Go to home page
        </button>
        {campaignId && (
          <button type="button" className="small-button" disabled={saving} onClick={() => void saveCopy(campaignId)}>
            Save a copy of this campaign
          </button>
        )}
      </div>
      {saveMessage && (
        <p className="field-hint" role="status">
          {saveMessage}
        </p>
      )}
      <h2>Report it</h2>
      <BugReportForm />
    </div>
  );
}
