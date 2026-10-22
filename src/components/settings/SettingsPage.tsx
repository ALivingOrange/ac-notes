import { useSettings } from '../../hooks/useSettings';
import { saveSettings } from '../../lib/settings';
import { MapsSection } from './MapsSection';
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
      <MapsSection maps={settings.maps} onChange={(maps) => saveSettings({ ...settings, maps })} />
    </div>
  );
}
