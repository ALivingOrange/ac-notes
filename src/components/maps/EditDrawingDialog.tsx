import { useEffect, useRef, useState } from 'react';
import { replaceMapImage } from '../../db/maps';
import type { CampaignMap } from '../../db/schema';
import { useAutosave } from '../../hooks/useAutosave';
import { reloadMapImage } from '../../hooks/useMapImage';
import { drawingToBlob, type Drawing } from '../../lib/drawing';
import { SaveStatusText } from '../common/SaveStatusText';
import { DrawingEditor, type PinMarker } from './DrawingEditor';

interface EditDrawingDialogProps {
  map: CampaignMap;
  /** The map's drawing when the dialog opened. */
  drawing: Drawing;
  pins: PinMarker[];
  onClose: () => void;
}

/** Edits a drawn map's drawing. Every change autosaves, replacing the map's image; the pins stay put. */
export function EditDrawingDialog({ map, drawing, pins, onClose }: EditDrawingDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string>();
  const autosave = useAutosave(async (value: Drawing) => {
    await replaceMapImage(map.id, drawingToBlob(value));
    reloadMapImage(map.id);
  });

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  async function close() {
    try {
      await autosave.flush();
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="modal new-map-dialog-drawing"
      aria-labelledby="edit-drawing-title"
      onCancel={(event) => {
        event.preventDefault(); // closes once the last change is saved
        void close();
      }}
    >
      <div className="dialog-content">
        <div className="edit-drawing-header">
          <h2 id="edit-drawing-title">Edit drawing: {map.title || 'Untitled'}</h2>
          <SaveStatusText status={autosave.status} />
        </div>
        <DrawingEditor initial={drawing} onChange={autosave.schedule} pins={pins} />
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-buttons">
          <button type="button" className="primary-button" onClick={() => void close()}>
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}
