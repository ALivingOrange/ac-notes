import { useMemo, useRef } from 'react';
import { TEMPLATE_LABELS, type Note } from '../../db/schema';
import { useNoteImages, useNoteImageUrl } from '../../hooks/useNoteImages';
import { mainImageId } from '../../lib/noteImages';
import { SessionNumberSuffix } from './SessionNumberSuffix';
import { renderBody } from '../../lib/markdown';
import { fieldTexts, type TitleLookup } from '../../lib/noteSummary';
import type { NamedMap } from '../../lib/wikilinks';

interface NotePreviewProps {
  note: Note;
  notesById: ReadonlyMap<string, Note>;
  mapsById: ReadonlyMap<string, NamedMap>;
  titleOf: TitleLookup;
  /** Whether to show the note's main image under the header. On by default; off where something else already shows it. */
  showMainImage?: boolean;
}

/** A read-only peek at a note: title, template, fields, and the start of the body. */
export function NotePreview({ note, notesById, mapsById, titleOf, showMainImage = true }: NotePreviewProps) {
  const fields = fieldTexts(note, titleOf);
  const html = useMemo(() => renderBody(note.body, notesById, mapsById), [note.body, notesById, mapsById]);
  const bodyRef = useRef<HTMLDivElement>(null);
  useNoteImages(bodyRef, html, note.campaignId);
  const imageUrl = useNoteImageUrl(note.campaignId, showMainImage ? mainImageId(note.fields) : undefined);

  return (
    <div className="note-preview">
      <div className="note-preview-header">
        <strong>
          {note.title || 'Untitled'}
          <SessionNumberSuffix note={note} />
        </strong>
        <span className="template-tag">{TEMPLATE_LABELS[note.template]}</span>
      </div>
      {imageUrl && <img className="note-preview-image" src={imageUrl} alt="" draggable={false} />}
      {fields.length > 0 && (
        <dl className="note-preview-fields">
          {fields.map((field) => (
            <div key={field.label}>
              <dt>{field.label}</dt>
              <dd>{field.text}</dd>
            </div>
          ))}
        </dl>
      )}
      {note.body.trim() !== '' ? (
        // `renderBody` escapes everything the user wrote, so this HTML is safe.
        <div ref={bodyRef} className="markdown note-preview-body" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        fields.length === 0 && <p className="markdown-empty">Nothing written yet.</p>
      )}
    </div>
  );
}
