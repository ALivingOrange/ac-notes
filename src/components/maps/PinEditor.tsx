import { useState } from 'react';
import { deletePin, updatePin } from '../../db/pins';
import { isLinkRef, type LinkRef, type Pin, type TemplateType } from '../../db/schema';
import { useActionError } from '../../hooks/useActionError';
import { useAutosave } from '../../hooks/useAutosave';
import { DELETED_LABEL } from '../../lib/format';
import type { LinkOption } from '../../lib/linkOptions';
import type { TitleLookup } from '../../lib/noteSummary';
import { isWebUrl } from '../../lib/webUrl';
import { ActionErrorText } from '../common/ActionErrorText';
import { TargetSearch } from './TargetSearch';

/** The name a pin shows on the map: its label, or else what it points at. */
export function pinLabel(pin: Pin, titleOf: TitleLookup): string {
  if (pin.label) return pin.label;
  if (!isLinkRef(pin.target)) return pin.target.url;
  return titleOf(pin.target) ?? DELETED_LABEL[pin.target.kind];
}

/** True if the pin points at a note or map that no longer exists, or at a link that isn't a web page. */
export function isBrokenPin(pin: Pin, titleOf: TitleLookup): boolean {
  return isLinkRef(pin.target) ? titleOf(pin.target) === undefined : !isWebUrl(pin.target.url);
}

interface PinEditorProps {
  pin: Pin;
  titleOf: TitleLookup;
  targetOptions: LinkOption[];
  /** See MapViewerProps.mapLocationTitle. */
  mapLocationTitle?: string;
  onCreateNote: (title: string, template: TemplateType) => Promise<LinkRef>;
  /** Asks for an image for a new map; `onCreated` runs if the user goes through with it. */
  onCreateMap: (title: string, onCreated: (target: LinkRef) => void) => void;
  onOpen: (pin: Pin) => void;
  /** After the pin is deleted, with the pin as it was stored, so it can be put back (undo). */
  onDeleted: (pin: Pin) => void;
  onClose: () => void;
}

/**
 * Edits one pin: its label (autosaved), what it points at, whether scrolling
 * in opens it, or deletes it.
 * Mount with `key={pin.id}`.
 */
export function PinEditor({
  pin,
  titleOf,
  targetOptions,
  mapLocationTitle,
  onCreateNote,
  onCreateMap,
  onOpen,
  onDeleted,
  onClose,
}: PinEditorProps) {
  const broken = isBrokenPin(pin, titleOf);
  const [label, setLabel] = useState(pin.label ?? '');
  const [ignoreScrollZoom, setIgnoreScrollZoom] = useState(pin.ignoreScrollZoom === true);
  const [retargeting, setRetargeting] = useState(broken);
  const action = useActionError();
  const autosave = useAutosave(async (value: string) => {
    await updatePin(pin.id, { label: value.trim() === '' ? undefined : value.trim() });
  });

  const retarget = (target: LinkRef) => {
    setRetargeting(false);
    action.run(() => updatePin(pin.id, { target }));
  };

  async function handleDelete() {
    await autosave.cancel();
    const deleted = await deletePin(pin.id);
    if (deleted) onDeleted(deleted);
    onClose();
  }

  const targetText = isLinkRef(pin.target) ? (titleOf(pin.target) ?? DELETED_LABEL[pin.target.kind]) : pin.target.url;
  const targetKind = isLinkRef(pin.target) ? (pin.target.kind === 'map' ? 'Map' : 'Note') : 'Web link';

  return (
    <div className="pin-editor">
      <div className="pin-editor-target">
        <span className="template-tag">{targetKind}</span>
        {broken ? (
          <span className="link-chip link-chip-broken">{targetText}</span>
        ) : (
          <button type="button" className="link-button" onClick={() => onOpen(pin)}>
            {targetText}
          </button>
        )}
      </div>

      {retargeting ? (
        <>
          <TargetSearch
            options={targetOptions}
            mapLocationTitle={mapLocationTitle}
            onPick={retarget}
            onCreateNote={(title, template) => action.run(() => onCreateNote(title, template).then(retarget))}
            onCreateMap={(title) => onCreateMap(title, retarget)}
            onCancel={() => (broken ? onClose() : setRetargeting(false))}
          />
          {broken && (
            <div className="pin-editor-buttons">
              <button type="button" className="danger-button" onClick={() => action.run(handleDelete)}>
                Delete pin
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="field">
            <label htmlFor="pin-label">Label</label>
            <input
              id="pin-label"
              type="text"
              value={label}
              placeholder={isLinkRef(pin.target) ? (titleOf(pin.target) ?? '') : pin.target.url}
              autoComplete="off"
              onChange={(event) => {
                setLabel(event.target.value);
                autosave.schedule(event.target.value);
              }}
            />
          </div>
          {isLinkRef(pin.target) && (
            <label className="pin-editor-check" title="Scrolling in past the closest zoom won’t open this pin">
              <input
                type="checkbox"
                checked={ignoreScrollZoom}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setIgnoreScrollZoom(checked);
                  action.run(() => updatePin(pin.id, { ignoreScrollZoom: checked ? true : undefined }));
                }}
              />
              Ignore scroll wheel zoom
            </label>
          )}
          <div className="pin-editor-buttons">
            <button type="button" className="small-button" onClick={() => setRetargeting(true)}>
              Change target
            </button>
            <button type="button" className="danger-button" onClick={() => action.run(handleDelete)}>
              Delete pin
            </button>
          </div>
        </>
      )}
      <ActionErrorText error={action.error} />
    </div>
  );
}
