import { useMemo } from 'react';
import { TEMPLATE_LABELS, type Note } from '../../db/schema';
import { renderBody } from '../../lib/markdown';
import { fieldTexts, type TitleLookup } from '../../lib/noteSummary';
import type { NamedMap } from '../../lib/wikilinks';

interface NotePreviewProps {
  note: Note;
  notesById: ReadonlyMap<string, Note>;
  mapsById: ReadonlyMap<string, NamedMap>;
  titleOf: TitleLookup;
}

/** A read-only peek at a note: title, template, fields, and the start of the body. */
export function NotePreview({ note, notesById, mapsById, titleOf }: NotePreviewProps) {
  const fields = fieldTexts(note, titleOf);
  const html = useMemo(() => renderBody(note.body, notesById, mapsById), [note.body, notesById, mapsById]);

  return (
    <div className="note-preview">
      <div className="note-preview-header">
        <strong>{note.title || 'Untitled'}</strong>
        <span className="template-tag">{TEMPLATE_LABELS[note.template]}</span>
      </div>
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
        <div className="markdown note-preview-body" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        fields.length === 0 && <p className="markdown-empty">Nothing written yet.</p>
      )}
    </div>
  );
}
