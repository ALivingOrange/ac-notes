import { useState, type KeyboardEvent } from 'react';
import {
  bindingFromEvent,
  bindingProblem,
  DEFAULT_SHORTCUTS,
  formatBinding,
  SHORTCUT_ACTIONS,
  SHORTCUT_HINTS,
  SHORTCUT_LABELS,
  sameBinding,
  sameBindings,
  type KeyBinding,
  type ShortcutAction,
  type ShortcutSettings,
} from '../../lib/shortcuts';

interface ShortcutsSectionProps {
  shortcuts: ShortcutSettings;
  onChange: (shortcuts: ShortcutSettings) => void;
}

/** Every app-wide shortcut: add keys by pressing them, remove them, or go back to the defaults. */
export function ShortcutsSection({ shortcuts, onChange }: ShortcutsSectionProps) {
  /** The action whose new shortcut is being recorded. */
  const [recording, setRecording] = useState<ShortcutAction>();
  const [problem, setProblem] = useState<string>();

  function stopRecording() {
    setRecording(undefined);
    setProblem(undefined);
  }

  function change(action: ShortcutAction, bindings: KeyBinding[]) {
    onChange({ ...shortcuts, [action]: bindings });
  }

  function record(action: ShortcutAction, key: KeyBinding) {
    const reason = bindingProblem(shortcuts, action, key);
    if (reason) {
      setProblem(reason); // keep listening, so another combination can be tried
      return;
    }
    change(action, [...shortcuts[action], key]);
    stopRecording();
  }

  const allDefault = SHORTCUT_ACTIONS.every((action) => sameBindings(shortcuts[action], DEFAULT_SHORTCUTS[action]));

  return (
    <section className="settings-section" aria-labelledby="shortcuts-heading">
      <h2 id="shortcuts-heading">Keyboard shortcuts</h2>
      <p className="muted">
        Shortcuts without Ctrl or Alt don’t work while typing in a field. Some combinations, like Ctrl+W or Ctrl+N, are
        usually used by the browser and can’t be used (without installing this as a browser app).
      </p>
      <table className="shortcut-table">
        <tbody>
          {SHORTCUT_ACTIONS.map((action) => (
            <tr key={action}>
              <th scope="row">
                {SHORTCUT_LABELS[action]}
                <span className="shortcut-hint">{SHORTCUT_HINTS[action]}</span>
              </th>
              <td>
                <ul className="shortcut-keys">
                  {shortcuts[action].map((key) => (
                    <li key={formatBinding(key)}>
                      <kbd>{formatBinding(key)}</kbd>
                      <button
                        type="button"
                        className="shortcut-remove"
                        aria-label={`Remove ${formatBinding(key)}`}
                        title="Remove"
                        onClick={() =>
                          change(
                            action,
                            shortcuts[action].filter((other) => !sameBinding(other, key)),
                          )
                        }
                      >
                        ×
                      </button>
                    </li>
                  ))}
                  {shortcuts[action].length === 0 && <li className="muted">None</li>}
                </ul>
                {recording === action && problem && (
                  <p className="form-error" role="alert">
                    {problem}
                  </p>
                )}
              </td>
              <td className="shortcut-buttons">
                {recording === action ? (
                  <KeyRecorder onRecord={(key) => record(action, key)} onCancel={stopRecording} />
                ) : (
                  <button
                    type="button"
                    className="small-button"
                    onClick={() => {
                      setProblem(undefined);
                      setRecording(action);
                    }}
                  >
                    Add
                  </button>
                )}
                <button
                  type="button"
                  className="small-button"
                  disabled={sameBindings(shortcuts[action], DEFAULT_SHORTCUTS[action])}
                  onClick={() => change(action, DEFAULT_SHORTCUTS[action])}
                >
                  Reset
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="button-row">
        <button
          type="button"
          className="small-button"
          disabled={allDefault}
          onClick={() => {
            stopRecording();
            onChange(DEFAULT_SHORTCUTS);
          }}
        >
          Reset all shortcuts
        </button>
      </div>
    </section>
  );
}

interface KeyRecorderProps {
  onRecord: (key: KeyBinding) => void;
  onCancel: () => void;
}

/**
 * A focused button that turns the next key press into a binding. Escape is a
 * key like any other here (it is the default close shortcut), so clicking
 * the button or moving focus away cancels instead.
 */
function KeyRecorder({ onRecord, onCancel }: KeyRecorderProps) {
  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const plainTab = event.code === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (plainTab) return; // moves focus away, which cancels
    // Keep the press from reaching the app's own shortcuts or the browser.
    event.preventDefault();
    event.stopPropagation();
    const key = bindingFromEvent(event.nativeEvent);
    if (key) onRecord(key);
  }

  return (
    <button
      type="button"
      className="small-button shortcut-recorder"
      autoFocus
      onKeyDown={handleKeyDown}
      onClick={onCancel}
      onBlur={onCancel}
    >
      Press keys… <span className="muted">(click to cancel)</span>
    </button>
  );
}
