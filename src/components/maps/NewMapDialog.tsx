import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent } from 'react';
import { drawingToBlob, emptyDrawing, type Drawing } from '../../lib/drawing';
import { recordError } from '../../lib/errorLog';
import { createImageUrl } from '../../lib/imageUrl';
import { formatImageSize, shrinkImage, type ShrinkCheck } from '../../lib/imageShrink';
import { formatBytes } from '../../lib/storage';
import { useConfirm } from '../common/ConfirmDialog';
import { DrawingEditor } from './DrawingEditor';

/** What the dialog was opened for. */
export interface NewMapRequest {
  /** Pre-filled title, e.g. what was typed into a pin's search box. */
  initialTitle?: string;
}

interface NewMapDialogProps {
  /** Opens the dialog when set; null keeps it closed. */
  request: NewMapRequest | null;
  onCreate: (title: string, image: Blob) => Promise<void>;
  onClose: () => void;
}

function firstImage(files: FileList | null | undefined): File | undefined {
  return [...(files ?? [])].find((file) => file.type.startsWith('image/'));
}

/** "sword-coast_v2.png" → "sword coast v2" */
function titleFromFileName(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .replace(/[-_]+/g, ' ')
    .trim();
}

/**
 * Creates a map from an image that is chosen with a file picker, dropped, or
 * pasted, or from a drawing made right here (see DrawingEditor).
 */
export function NewMapDialog({ request, onCreate, onClose }: NewMapDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const confirm = useConfirm();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [image, setImage] = useState<File>();
  const [previewUrl, setPreviewUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Set while drawing the map instead of choosing an image. */
  const [drawing, setDrawing] = useState<Drawing>();
  /** Whether the chosen image is big and has a smaller copy; undefined while it is checked. */
  const [shrinkCheck, setShrinkCheck] = useState<ShrinkCheck>();
  /** Whether to use the smaller copy, if there is one. */
  const [useShrunk, setUseShrunk] = useState(true);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (request && !dialog.open) {
      setTitle(request.initialTitle ?? '');
      setImage(undefined);
      setDrawing(undefined);
      setError(undefined);
      setBusy(false);
      dialog.showModal();
      titleRef.current?.focus();
    } else if (!request && dialog.open) {
      dialog.close();
    }
  }, [request]);

  // A big image gets an offer to use a smaller copy (rules in imageShrink.ts).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- forgets the last image's check, then checks this one
    setShrinkCheck(undefined);
    setUseShrunk(true);
    if (!image) return;
    let cancelled = false;
    void shrinkImage(image).then((check) => {
      if (!cancelled) setShrinkCheck(check);
    });
    return () => {
      cancelled = true;
    };
  }, [image]);

  useEffect(() => {
    if (!image) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the preview's URL is made asynchronously, so it lives in state
      setPreviewUrl(undefined);
      return;
    }
    let cancelled = false;
    let url: string | undefined;
    void createImageUrl(image).then((created) => {
      url = created;
      if (cancelled) URL.revokeObjectURL(created);
      else setPreviewUrl(created);
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [image]);

  function chooseFile(file: File | undefined) {
    if (!file) {
      setError('Not recognized as an image. Try a PNG, JPEG, WebP, GIF, or SVG file.');
      return;
    }
    setError(undefined);
    setImage(file);
    if (title.trim() === '') setTitle(titleFromFileName(file.name));
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    if (drawing) return;
    setDragging(false);
    chooseFile(firstImage(event.dataTransfer.files));
  }

  function handlePaste(event: ClipboardEvent) {
    // Pasting text into the title box still works; only images are taken over.
    const file = firstImage(event.clipboardData.files);
    if (!file || drawing) return;
    event.preventDefault();
    chooseFile(file);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const shrunk = shrinkCheck?.kind === 'offer' && useShrunk ? shrinkCheck.result : undefined;
    const chosen = drawing ? drawingToBlob(drawing) : (shrunk ?? image);
    if (!chosen || busy || checking) return;
    setBusy(true);
    try {
      await onCreate(title.trim() || 'Untitled map', chosen);
    } catch (caught) {
      console.error('Creating the map failed', caught);
      recordError(caught, 'creating a map');
      setError('Couldn’t save the map. The browser may be out of storage space.');
      setBusy(false);
    }
  }

  /** Whether the chosen image is still being checked for size. */
  const checking = !drawing && image !== undefined && shrinkCheck === undefined;

  /** Whether leaving the drawing now would throw shapes away. */
  const hasShapes = drawing !== undefined && drawing.shapes.length > 0;

  /** Runs `leave` after leaving the drawing, asking first if that would throw shapes away. */
  async function leaveDrawing(leave: () => void) {
    if (hasShapes) {
      const confirmed = await confirm({
        title: 'Throw away this drawing?',
        confirmLabel: 'Throw away drawing',
        danger: true,
      });
      if (!confirmed) return;
    }
    leave();
  }

  return (
    // Escape is handled by the browser's <dialog>, which then fires `onClose`.
    <dialog
      ref={dialogRef}
      className={drawing ? 'modal new-map-dialog new-map-dialog-drawing' : 'modal new-map-dialog'}
      aria-labelledby="new-map-title"
      onClose={onClose}
      // Escape asks first if it would throw away a drawing; the question is its own dialog, above this one.
      onCancel={(event) => {
        if (!hasShapes) return;
        event.preventDefault();
        void leaveDrawing(onClose);
      }}
      // A stray click beside a drawing shouldn't close it.
      onClick={(event) => event.target === event.currentTarget && !drawing && onClose()}
      onPaste={handlePaste}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (event.target === event.currentTarget) setDragging(false);
      }}
      onDrop={handleDrop}
    >
      <form className="dialog-content" onSubmit={(event) => void handleSubmit(event)}>
        <h2 id="new-map-title">New map</h2>
        <div className="field">
          <label htmlFor="new-map-name">Title</label>
          <input
            ref={titleRef}
            id="new-map-name"
            type="text"
            value={title}
            placeholder="Untitled map"
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>

        {drawing ? (
          <DrawingEditor initial={drawing} onChange={setDrawing} canResize />
        ) : (
          <>
            <button
              type="button"
              className={dragging ? 'drop-zone drop-zone-active' : 'drop-zone'}
              onClick={() => fileInputRef.current?.click()}
            >
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt=""
                  className="drop-zone-preview"
                  onError={() => {
                    setImage(undefined);
                    setError('The browser can’t show that image. Try a PNG, JPEG, WebP, GIF, or SVG file.');
                  }}
                />
              ) : (
                <span>
                  Drop an image here, paste one with <kbd>Ctrl+V</kbd>, or click to choose a file
                </span>
              )}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(event) => {
                chooseFile(firstImage(event.target.files));
                event.target.value = '';
              }}
            />
            {image && <p className="muted drop-zone-name">{image.name || 'Pasted image'}</p>}
            {image && <ShrinkOffer image={image} check={shrinkCheck} useShrunk={useShrunk} onChange={setUseShrunk} />}
            <p className="new-map-draw">
              No map yet?{' '}
              <button type="button" className="small-button" onClick={() => setDrawing(emptyDrawing())}>
                Draft one
              </button>
            </p>
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        <div className="dialog-buttons">
          {drawing && (
            <button
              type="button"
              className="small-button dialog-button-start"
              onClick={() => void leaveDrawing(() => setDrawing(undefined))}
            >
              Use an image instead
            </button>
          )}
          <button type="button" className="small-button" onClick={() => void leaveDrawing(onClose)}>
            Cancel
          </button>
          <button type="submit" className="primary-button" disabled={(!image && !drawing) || busy || checking}>
            Create map
          </button>
        </div>
      </form>
    </dialog>
  );
}

interface ShrinkOfferProps {
  image: Blob;
  /** Undefined while the image is being checked. */
  check: ShrinkCheck | undefined;
  useShrunk: boolean;
  onChange: (useShrunk: boolean) => void;
}

/** The choice between a big image and its smaller copy. Shows nothing for a small image. */
function ShrinkOffer({ image, check, useShrunk, onChange }: ShrinkOfferProps) {
  // Shown only if checking takes a moment (see .shrink-offer-checking).
  if (!check) return <p className="muted shrink-offer-note shrink-offer-checking">Checking the image size…</p>;
  if (check.kind === 'none') return null;
  const original = `${formatImageSize(check.original)}, ${formatBytes(image.size)}`;
  if (check.kind === 'notSmaller') {
    return (
      <p className="muted shrink-offer-note">
        This image is large ({original}), but a smaller copy would hardly save any space, so it is kept as it is.
      </p>
    );
  }
  return (
    <fieldset className="shrink-offer">
      <legend>This image is large ({original})</legend>
      <p className="muted">Large images fill up online backup space faster and make backups slower.</p>
      <label>
        <input type="radio" name="new-map-shrink" checked={useShrunk} onChange={() => onChange(true)} />
        Shrink to {formatImageSize(check.resultSize)} (about {formatBytes(check.result.size)})
      </label>
      <label>
        <input type="radio" name="new-map-shrink" checked={!useShrunk} onChange={() => onChange(false)} />
        Keep original
      </label>
    </fieldset>
  );
}
