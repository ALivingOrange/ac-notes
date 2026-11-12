import { useRef } from 'react';
import { useNoteImageUrl } from '../../hooks/useNoteImages';
import { isNoteImageType } from '../../lib/noteImages';
import { IMAGE_ACCEPT } from './BodyEditor';

interface MainImageFieldProps {
  campaignId: string;
  /** The note's main image, if it has one. */
  imageId: string | undefined;
  onChoose: (file: File) => void;
  onRemove: () => void;
}

/** The note's main image: a thumbnail with Change and Remove, or a button to set one. */
export function MainImageField({ campaignId, imageId, onChoose, onRemove }: MainImageFieldProps) {
  const url = useNoteImageUrl(campaignId, imageId);
  const fileInputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="field field-wide">
      <span className="field-label">Main image</span>
      <div className="main-image-row">
        {imageId !== undefined && url && <img className="main-image-thumbnail" src={url} alt="" draggable={false} />}
        {imageId !== undefined && url === null && (
          <span className="note-image-broken" title="This image was deleted or can’t be shown.">
            Image not shown
          </span>
        )}
        <button type="button" className="small-button" onClick={() => fileInputRef.current?.click()}>
          {imageId === undefined ? 'Set main image…' : 'Change…'}
        </button>
        {imageId !== undefined && (
          <button type="button" className="small-button" onClick={onRemove}>
            Remove
          </button>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept={IMAGE_ACCEPT}
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = ''; // so choosing the same file again still counts
            if (file && isNoteImageType(file.type)) onChoose(file);
          }}
        />
      </div>
      {imageId === undefined && <p className="main-image-hint">Shown when you hover this note’s links and pins.</p>}
    </div>
  );
}
