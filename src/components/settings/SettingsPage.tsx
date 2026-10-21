import { useSettings } from '../../hooks/useSettings';
import { saveSettings } from '../../lib/settings';
import { ShortcutsSection } from './ShortcutsSection';

/** User settings. They belong to this browser and apply to every campaign. */
export function SettingsPage() {
  const settings = useSettings();
  return (
    <div className="settings-page">
      <h1>Settings</h1>
      <p className="muted">Kept in this browser for every campaign. They aren’t part of backups.</p>
      <ShortcutsSection
        shortcuts={settings.shortcuts}
        onChange={(shortcuts) => saveSettings({ ...settings, shortcuts })}
      />
    </div>
  );
}
