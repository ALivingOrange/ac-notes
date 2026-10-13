import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent } from 'react';

/** What the dialog was opened for. */
export interface NewMapRequest {
  /** Pre-filled title, e.g. what was typed into a pin's search box. */
  initialTitle?: string;
}

interface NewMapDialogProps {
  /** Opens the dialog when set; null keeps it closed. */
  request: NewMapRequest | null;
  onCreate: (title: string, image: File) => Promise<void>;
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

/** Creates a map from an image that is chosen with a file picker, dropped, or pasted. */
export function NewMapDialog({ request, onCreate, onClose }: NewMapDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [image, setImage] = useState<File>();
  const [previewUrl, setPreviewUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (request && !dialog.open) {
      setTitle(request.initialTitle ?? '');
      setImage(undefined);
      setError(undefined);
      setBusy(false);
      dialog.showModal();
      titleRef.current?.focus();
    } else if (!request && dialog.open) {
      dialog.close();
    }
  }, [request]);

  useEffect(() => {
    if (!image) {
      setPreviewUrl(undefined);
      return;
    }
    const url = URL.createObjectURL(image);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  function chooseFile(file: File | undefined) {
    if (!file) {
      setError('That isn’t an image. Try a PNG, JPEG, WebP, GIF, or SVG file.');
      return;
    }
    setError(undefined);
    setImage(file);
    if (title.trim() === '') setTitle(titleFromFileName(file.name));
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    chooseFile(firstImage(event.dataTransfer.files));
  }

  function handlePaste(event: ClipboardEvent) {
    // Pasting text into the title box still works; only images are taken over.
    const file = firstImage(event.clipboardData.files);
    if (!file) return;
    event.preventDefault();
    chooseFile(file);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!image || busy) return;
    setBusy(true);
    try {
      await onCreate(title.trim() || 'Untitled map', image);
    } catch (caught) {
      console.error('Creating the map failed', caught);
      setError('Couldn’t save the map. The browser may be out of storage space.');
      setBusy(false);
    }
  }

  return (
    // Escape is handled by the browser's <dialog>, which then fires `onClose`.
    <dialog
      ref={dialogRef}
      className="modal new-map-dialog"
      aria-labelledby="new-map-title"
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && onClose()}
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
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        <div className="dialog-buttons">
          <button type="button" className="small-button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary-button" disabled={!image || busy}>
            Create map
          </button>
        </div>
      </form>
    </dialog>
  );
}
