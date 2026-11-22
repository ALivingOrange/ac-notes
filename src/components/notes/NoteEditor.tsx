import { useEffect, useMemo, useRef, useState } from 'react';
import { setActiveSession, setFavoriteNote } from '../../db/campaigns';
import { addNoteImage } from '../../db/images';
import { countLinkingRecords } from '../../db/linkIndex';
import { createNote, createStubForLink, deleteNote, deleteNoteIfEmpty, updateNote } from '../../db/notes';
import { listPinsTo, retargetPins } from '../../db/pins';
import {
  isLinkRef,
  MAIN_IMAGE_FIELD_KEY,
  SESSION_NUMBER_FIELD_KEY,
  TEMPLATE_LABELS,
  TEMPLATE_TYPES,
  TEMPLATES,
  type FieldDef,
  type LinkRef,
  type Note,
  type TemplateType,
} from '../../db/schema';
import { useActionError } from '../../hooks/useActionError';
import { useAutosave } from '../../hooks/useAutosave';
import type { NoteLookup } from '../../hooks/useCampaignData';
import { isUnwrittenBody, newRegionMapId } from '../../lib/automation';
import { recordError } from '../../lib/errorLog';
import { brokenLinksWarning } from '../../lib/format';
import { hiddenFieldsHint } from '../../lib/hiddenFields';
import { shrinkIfBig } from '../../lib/imageShrink';
import { externalChange } from '../../lib/noteConflict';
import { draftFromNote, draftToChanges, withField, type NoteDraft } from '../../lib/noteDraft';
import { imageMarkdown, mainImageId } from '../../lib/noteImages';
import { isNoteOpen, openMap, openNote } from '../../lib/routes';
import { nextSessionNumber } from '../../lib/sessionNumber';
import { toStorage } from '../../lib/wikilinks';
import { ActionErrorText } from '../common/ActionErrorText';
import { SessionBookmarkButton } from '../common/SessionBookmarkButton';
import { useConfirm } from '../common/ConfirmDialog';
import { SaveStatusText } from '../common/SaveStatusText';
import { useRecordNoteDelete } from './NoteUndo';
import { BacklinksPanel } from './BacklinksPanel';
import { LocalGraph } from './LocalGraph';
import { BodyEditor, BodyModeTabs } from './BodyEditor';
import { LinkFieldInput } from './LinkFieldInput';
import { MainImageField } from './MainImageField';
import { TagInput } from './TagInput';
import { buildTagIndex, noteTags, withTags } from '../../lib/tags';
import { linkPreview } from './linkPreview';
import { MarkdownView } from './MarkdownView';
import { ReplacePinsDialog, type ReplacePinsRequest } from './ReplacePinsDialog';

interface NoteEditorProps {
  /** The note as it was when the editor opened. Later changes come from the draft. */
  note: Note;
  lookup: NoteLookup;
  /** Whether the note is in the campaign's favorites. */
  favorite: boolean;
  /** Whether this note is the campaign's active session. */
  sessionActive: boolean;
  /** The active session note, if any, for the bookmark. */
  session: Note | undefined;
  /** Whether this note is in the session's list. */
  inSession: boolean;
  /** Leaves the page once the note is deleted. */
  onDeleted: () => void;
}

/** Saves the last edits first, so what was just typed counts. A failed save keeps the note. */
async function discardIfEmpty(noteId: string, flushEdits: () => Promise<void>) {
  try {
    await flushEdits();
  } catch {
    return; // already logged by autosave
  }
  try {
    await deleteNoteIfEmpty(noteId);
  } catch (error) {
    console.error('Couldn’t remove the empty note', error);
    recordError(error, 'removing an empty note');
  }
}

/**
 * Edits one note. Every change updates a local draft and is autosaved after
 * a short pause; there is no save button. Mount with `key={note.id}`.
 */
export function NoteEditor({ note, lookup, favorite, sessionActive, session, inSession, onDeleted }: NoteEditorProps) {
  const [draft, setDraft] = useState(() => draftFromNote(note, lookup.notesById, lookup.nameIndex, lookup.mapsById));
  const draftRef = useRef(draft);
  const campaignTags = useMemo(
    () => [...buildTagIndex(lookup.notes).values()].map((info) => info.path),
    [lookup.notes],
  );
  // Notes open ready to read, unless nothing has been written in them yet.
  const [bodyMode, setBodyMode] = useState<'write' | 'preview'>(isUnwrittenBody(note.body) ? 'write' : 'preview');
  const [replacePins, setReplacePins] = useState<ReplacePinsRequest | null>(null);
  const action = useActionError();
  const confirm = useConfirm();
  const recordNoteDelete = useRecordNoteDelete();

  // The `updatedAt` this window last loaded or saved. A newer one in the live note came from somewhere else.
  const knownUpdatedAt = useRef(note.updatedAt);
  // Set while another window's change is waiting for the user's choice; saving is held meanwhile.
  const [conflict, setConflict] = useState(false);

  const autosave = useAutosave(async (value: NoteDraft) => {
    const saved = await updateNote(note.id, draftToChanges(value, lookup.nameIndex));
    knownUpdatedAt.current = Math.max(knownUpdatedAt.current, saved.updatedAt);
  });

  /** Replaces what is on screen with the saved note. */
  function loadSaved(saved: Note) {
    knownUpdatedAt.current = saved.updatedAt;
    const next = draftFromNote(saved, lookup.notesById, lookup.nameIndex, lookup.mapsById);
    draftRef.current = next;
    setDraft(next);
  }
  const loadSavedLatest = useRef(loadSaved);
  useEffect(() => {
    loadSavedLatest.current = loadSaved;
  });

  // Another window (or a change made outside the editor) saved this note.
  const { isPending, hold } = autosave;
  const liveNote = useRef(note);
  useEffect(() => {
    liveNote.current = note;
  });
  const savedAt = note.updatedAt;
  useEffect(() => {
    const verdict = externalChange(knownUpdatedAt.current, { updatedAt: savedAt }, isPending());
    if (verdict === 'reload') {
      loadSavedLatest.current(liveNote.current);
    } else if (verdict === 'conflict') {
      hold(true);
      setConflict(true);
    }
  }, [savedAt, isPending, hold]);

  async function useOtherVersion() {
    await autosave.cancel();
    autosave.hold(false);
    setConflict(false);
    loadSaved(note);
  }

  async function keepMine() {
    autosave.hold(false);
    setConflict(false);
    await autosave.flush();
  }

  // Leaving a note with nothing in it removes it, so backing out of New note leaves nothing behind.
  // The URL check tells really leaving from being remounted in place (StrictMode, a crash).
  const noteId = note.id;
  const flushEdits = autosave.flush; // stable, unlike `autosave`
  useEffect(() => {
    return () => {
      if (!isNoteOpen(noteId)) void discardIfEmpty(noteId, flushEdits);
    };
  }, [noteId, flushEdits]);

  function change(patch: Partial<NoteDraft>) {
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    setDraft(next);
    autosave.schedule(next);
  }

  /** Switching to Session gives the note the next session number, unless it already has one. */
  function changeTemplate(template: TemplateType) {
    const fields = draftRef.current.fields;
    if (template === 'session' && (fields[SESSION_NUMBER_FIELD_KEY] ?? '') === '') {
      const number = String(nextSessionNumber(lookup.notes, note.id));
      change({ template, fields: { ...fields, [SESSION_NUMBER_FIELD_KEY]: number } });
    } else {
      change({ template });
    }
  }

  // Values kept from an earlier template; not shown or indexed until the note is switched back.
  const hiddenHint = hiddenFieldsHint(draft.template, draft.fields);

  const storedBody = useMemo(() => toStorage(draft.bodyText, lookup.nameIndex), [draft.bodyText, lookup.nameIndex]);

  const bodyLinkOptions = useMemo(
    () => [...lookup.noteOptions, ...lookup.mapOptions],
    [lookup.noteOptions, lookup.mapOptions],
  );

  async function createLinkedStub(title: string, template: TemplateType): Promise<LinkRef> {
    const stub = await createNote({ campaignId: note.campaignId, title, template });
    return { kind: 'note', id: stub.id };
  }

  /** Whether the draft's Region map points at the map (it may have been changed again since). */
  function hasRegionMap(mapId: string): boolean {
    const regionMap = draftRef.current.fields.regionMap;
    return draftRef.current.template === 'location' && isLinkRef(regionMap) && regionMap.id === mapId;
  }

  /**
   * A location without a map just got one: if the note is pinned on other
   * maps, ask whether those pins should point at the new map instead.
   */
  async function offerToReplacePins(mapId: string) {
    const groups = (await listPinsTo({ kind: 'note', id: note.id })).filter((group) => group.map.id !== mapId);
    const map = lookup.mapsById.get(mapId);
    if (groups.length === 0 || !map || !hasRegionMap(mapId)) return;
    setReplacePins({ locationTitle: draftRef.current.title.trim(), mapTitle: map.title, groups });
  }

  async function replacePinsWithMap(pinIds: string[]) {
    const regionMap = draftRef.current.fields.regionMap;
    if (isLinkRef(regionMap)) await retargetPins(pinIds, regionMap);
    setReplacePins(null);
  }

  /** Stores the image (a smaller copy if it is big) and returns the markdown that shows it. */
  async function addImage(file: File): Promise<string> {
    const imageId = await addNoteImage(note.campaignId, await shrinkIfBig(file));
    return imageMarkdown(imageId);
  }

  async function followBrokenLink(name: string) {
    // Save first, so the stored body has the link that is about to be resolved.
    await autosave.flush();
    const target = await createStubForLink(note.id, name);
    if (target.kind === 'map') openMap(target.id);
    else openNote(target.id);
  }

  async function toggleSession() {
    // Save a template change first, so the note is stored as a session.
    await autosave.flush();
    await setActiveSession(note.campaignId, sessionActive ? undefined : note.id);
  }

  async function handleDelete() {
    const name = draft.title.trim() || 'Untitled';
    const warning = brokenLinksWarning(await countLinkingRecords('note', note.id));
    if (!(await confirm({ title: `Delete “${name}”?`, message: warning, confirmLabel: 'Delete note', danger: true }))) {
      return;
    }

    await autosave.cancel();
    const deleted = await deleteNote(note.id);
    if (deleted) recordNoteDelete(deleted);
    onDeleted();
  }

  function renderField(field: FieldDef) {
    const inputId = `field-${field.key}`;
    const value = draft.fields[field.key];
    const setValue = (next: string | LinkRef | undefined) => {
      const { template, fields } = draftRef.current;
      const mapId = newRegionMapId(template, field.key, fields[field.key], next, (id) => lookup.mapsById.has(id));
      change({ fields: withField(fields, field.key, next) });
      if (mapId !== undefined) action.run(() => offerToReplacePins(mapId));
    };

    return (
      <div className="field" key={field.key}>
        <label htmlFor={inputId}>{field.label}</label>
        {field.type === 'text' ? (
          <input
            id={inputId}
            type="text"
            value={typeof value === 'string' ? value : ''}
            onChange={(event) => setValue(event.target.value)}
          />
        ) : (
          <LinkFieldInput
            id={inputId}
            kind={field.linkKind ?? 'note'}
            value={isLinkRef(value) ? value : undefined}
            options={field.linkKind === 'map' ? lookup.mapOptions : lookup.noteOptions}
            excludeId={note.id}
            templates={field.noteTemplates}
            onChange={setValue}
            onCreate={field.linkKind === 'map' ? undefined : createLinkedStub}
          />
        )}
      </div>
    );
  }

  return (
    <article className="note-editor">
      <header className="note-editor-header">
        <input
          className="title-input"
          aria-label="Title"
          placeholder="Untitled"
          value={draft.title}
          autoFocus={note.title === ''}
          onChange={(event) => change({ title: event.target.value })}
        />
        <SaveStatusText status={conflict ? 'unsaved' : autosave.status} />
        {draft.template === 'session' && (
          <button
            type="button"
            className={
              sessionActive ? 'small-button session-button session-button-active' : 'small-button session-button'
            }
            aria-pressed={sessionActive}
            data-tour="session"
            title={
              sessionActive ? 'Stop linking new notes to this session' : 'New notes will link to the active session.'
            }
            onClick={() => action.run(toggleSession)}
          >
            {sessionActive ? 'End session' : 'Start session'}
          </button>
        )}
        <SessionBookmarkButton
          campaignId={note.campaignId}
          target={{ kind: 'note', id: note.id }}
          session={session}
          inSession={inSession}
        />
        <button
          type="button"
          className="favorite-button"
          data-tour="favorite"
          aria-pressed={favorite}
          aria-label="Favorite"
          title={favorite ? 'Remove from favorites' : 'Add to favorites'}
          onClick={() => action.run(() => setFavoriteNote(note.campaignId, note.id, !favorite))}
        >
          {favorite ? '★' : '☆'}
        </button>
        <button type="button" className="danger-button" onClick={() => action.run(handleDelete)}>
          Delete
        </button>
      </header>
      <ActionErrorText error={action.error} />
      {conflict && (
        <div className="conflict-notice" role="alert">
          <p>This note was changed in another window.</p>
          <button type="button" className="small-button" onClick={() => action.run(useOtherVersion)}>
            Use the other version
          </button>
          <button type="button" className="small-button" onClick={() => action.run(keepMine)}>
            Keep mine
          </button>
        </div>
      )}

      <div className="note-meta">
        <div className="field">
          <label htmlFor="note-template">Template</label>
          <select
            id="note-template"
            value={draft.template}
            onChange={(event) => changeTemplate(event.target.value as TemplateType)}
          >
            {TEMPLATE_TYPES.map((template) => (
              <option key={template} value={template}>
                {TEMPLATE_LABELS[template]}
              </option>
            ))}
          </select>
        </div>
        <div className="field field-wide">
          <label htmlFor="note-aliases">Aliases</label>
          <input
            id="note-aliases"
            data-tour="aliases"
            type="text"
            value={draft.aliasesText}
            onChange={(event) => change({ aliasesText: event.target.value })}
          />
        </div>
        {TEMPLATES[draft.template].map(renderField)}
        <div className="field field-wide">
          <label htmlFor="note-tags">Tags</label>
          <TagInput
            id="note-tags"
            tags={noteTags(draft)}
            campaignTags={campaignTags}
            onChange={(tags) => change({ fields: withTags(draftRef.current.fields, tags) })}
          />
        </div>
        <MainImageField
          campaignId={note.campaignId}
          imageId={mainImageId(draft.fields)}
          onChoose={(file) =>
            action.run(async () => {
              const id = await addNoteImage(note.campaignId, await shrinkIfBig(file));
              change({ fields: withField(draftRef.current.fields, MAIN_IMAGE_FIELD_KEY, id) });
            })
          }
          onRemove={() => change({ fields: withField(draftRef.current.fields, MAIN_IMAGE_FIELD_KEY, undefined) })}
        />
        {hiddenHint && <p className="hidden-fields-hint">{hiddenHint}</p>}
      </div>

      <section className="note-body" aria-label="Body">
        <BodyModeTabs mode={bodyMode} onChange={setBodyMode} textareaId="note-body" />
        {bodyMode === 'write' ? (
          <BodyEditor
            id="note-body"
            value={draft.bodyText}
            onChange={(bodyText) => change({ bodyText })}
            options={bodyLinkOptions}
            nameIndex={lookup.nameIndex}
            onAddImage={addImage}
          />
        ) : (
          <MarkdownView
            body={storedBody}
            campaignId={note.campaignId}
            notesById={lookup.notesById}
            mapsById={lookup.mapsById}
            onBrokenLinkClick={(name) => action.run(() => followBrokenLink(name))}
            previewFor={(target) => linkPreview(target, lookup)}
          />
        )}
      </section>

      <div className="note-connections">
        <BacklinksPanel
          target={{ kind: 'note', id: note.id }}
          notesById={lookup.notesById}
          mapsById={lookup.mapsById}
        />
        <LocalGraph target={{ kind: 'note', id: note.id }} notesById={lookup.notesById} mapsById={lookup.mapsById} />
      </div>
      <ReplacePinsDialog request={replacePins} onReplace={replacePinsWithMap} onClose={() => setReplacePins(null)} />
    </article>
  );
}
