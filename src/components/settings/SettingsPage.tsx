import { useSettings } from '../../hooks/useSettings';
import { saveSettings } from '../../lib/settings';
import { AppearanceSection } from './AppearanceSection';
import { MapsSection } from './MapsSection';
import { ShortcutsSection } from './ShortcutsSection';

/** User settings. They belong to this browser and apply to every campaign. */
export function SettingsPage() {
  const settings = useSettings();
  return (
    <div className="settings-page">
      <h1>Settings</h1>
      <ShortcutsSection
        shortcuts={settings.shortcuts}
        onChange={(shortcuts) => saveSettings({ ...settings, shortcuts })}
      />
      <MapsSection maps={settings.maps} onChange={(maps) => saveSettings({ ...settings, maps })} />
      <AppearanceSection
        appearance={settings.appearance}
        onChange={(appearance) => saveSettings({ ...settings, appearance })}
      />
    </div>
  );
}
