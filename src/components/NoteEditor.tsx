import { useMemo, useRef, useState } from 'react';
import { setActiveSession, setFavoriteNote } from '../db/campaigns';
import { getBacklinks } from '../db/linkIndex';
import { createNote, createStubForLink, deleteNote, updateNote } from '../db/notes';
import { listPinsTo, retargetPins } from '../db/pins';
import {
  isLinkRef,
  TEMPLATE_LABELS,
  TEMPLATE_TYPES,
  TEMPLATES,
  type CampaignMap,
  type FieldDef,
  type LinkRef,
  type Note,
  type TemplateType,
} from '../db/schema';
import { useActionError } from '../hooks/useActionError';
import { useAutosave } from '../hooks/useAutosave';
import type { NoteLookup } from '../hooks/useCampaignData';
import { isUnwrittenBody } from '../lib/automation';
import { draftFromNote, draftToChanges, withField, type NoteDraft } from '../lib/noteDraft';
import { makeTitleLookup } from '../lib/noteSummary';
import { goHome, openMap, openNote } from '../lib/routes';
import { toStorage } from '../lib/wikilinks';
import { ActionErrorText } from './ActionErrorText';
import { BacklinksPanel } from './BacklinksPanel';
import { BodyEditor } from './BodyEditor';
import { LinkFieldInput, type LinkOption } from './LinkFieldInput';
import { linkPreview } from './linkPreview';
import { MarkdownView } from './MarkdownView';
import { ReplacePinsDialog, type ReplacePinsRequest } from './ReplacePinsDialog';
import { SaveStatusText } from './SaveStatusText';

interface NoteEditorProps {
  /** The note as it was when the editor opened. Later changes come from the draft. */
  note: Note;
  lookup: NoteLookup;
  maps: CampaignMap[];
  /** Whether the note is in the campaign's favorites. */
  favorite: boolean;
  /** Whether this note is the campaign's active session. */
  sessionActive: boolean;
}

/**
 * Edits one note. Every change updates a local draft and is autosaved after
 * a short pause; there is no save button. Mount with `key={note.id}`.
 */
export function NoteEditor({ note, lookup, maps, favorite, sessionActive }: NoteEditorProps) {
  const [draft, setDraft] = useState(() => draftFromNote(note, lookup.notesById, lookup.nameIndex, lookup.mapsById));
  const draftRef = useRef(draft);
  // Notes open ready to read, unless nothing has been written in them yet.
  const [bodyMode, setBodyMode] = useState<'write' | 'preview'>(isUnwrittenBody(note.body) ? 'write' : 'preview');
  const [replacePins, setReplacePins] = useState<ReplacePinsRequest | null>(null);
  const action = useActionError();

  const autosave = useAutosave(async (value: NoteDraft) => {
    await updateNote(note.id, draftToChanges(value, lookup.nameIndex));
  });

  function change(patch: Partial<NoteDraft>) {
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    setDraft(next);
    autosave.schedule(next);
  }

  const storedBody = useMemo(() => toStorage(draft.bodyText, lookup.nameIndex), [draft.bodyText, lookup.nameIndex]);

  const noteOptions = useMemo<LinkOption[]>(
    () => lookup.notes.map((n) => ({ id: n.id, title: n.title, aliases: n.aliases, detail: TEMPLATE_LABELS[n.template] })),
    [lookup.notes],
  );
  const mapOptions = useMemo<LinkOption[]>(
    () => maps.map((map) => ({ id: map.id, title: map.title, aliases: [], detail: 'Map' })),
    [maps],
  );
  const titleOf = useMemo(() => makeTitleLookup(lookup.notesById, lookup.mapsById), [lookup.notesById, lookup.mapsById]);

  async function createLinkedStub(title: string): Promise<LinkRef> {
    const stub = await createNote({ campaignId: note.campaignId, title, template: 'blank' });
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
    const sources = new Set((await getBacklinks('note', note.id)).map((link) => link.sourceId));
    sources.delete(note.id);
    const name = draft.title.trim() || 'Untitled';
    const warning =
      sources.size > 0
        ? `\n\n${sources.size} other ${sources.size === 1 ? 'note or map links' : 'notes or maps link'} here. ` +
          'Those links will show as broken.'
        : '';
    if (!window.confirm(`Delete “${name}”?${warning}`)) return;

    await autosave.cancel();
    await deleteNote(note.id);
    goHome();
  }

  function renderField(field: FieldDef) {
    const inputId = `field-${field.key}`;
    const value = draft.fields[field.key];
    const setValue = (next: string | LinkRef | undefined) => {
      const previous = draftRef.current.fields[field.key];
      const hadMap = isLinkRef(previous) && lookup.mapsById.has(previous.id);
      change({ fields: withField(draftRef.current.fields, field.key, next) });
      if (draftRef.current.template === 'location' && field.key === 'regionMap' && !hadMap && isLinkRef(next)) {
        action.run(() => offerToReplacePins(next.id));
      }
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
            options={field.linkKind === 'map' ? mapOptions : noteOptions}
            excludeId={note.id}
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
        <SaveStatusText status={autosave.status} />
        {draft.template === 'session' && (
          <button
            type="button"
            className={sessionActive ? 'small-button session-button session-button-active' : 'small-button session-button'}
            aria-pressed={sessionActive}
            title={
              sessionActive
                ? 'Stop linking new notes to this session'
                : 'While the session runs, every new note links back to it'
            }
            onClick={() => action.run(toggleSession)}
          >
            {sessionActive ? 'End session' : 'Start session'}
          </button>
        )}
        <button
          type="button"
          className="favorite-button"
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

      <div className="note-meta">
        <div className="field">
          <label htmlFor="note-template">Template</label>
          <select
            id="note-template"
            value={draft.template}
            onChange={(event) => change({ template: event.target.value as TemplateType })}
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
            type="text"
            placeholder="Other names, separated by commas"
            value={draft.aliasesText}
            onChange={(event) => change({ aliasesText: event.target.value })}
          />
        </div>
        {TEMPLATES[draft.template].map(renderField)}
      </div>

      <section className="note-body" aria-label="Body">
        <div className="tabs" role="tablist" aria-label="Body view">
          {(['write', 'preview'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              role="tab"
              aria-selected={bodyMode === mode}
              onClick={() => setBodyMode(mode)}
            >
              {mode === 'write' ? 'Write' : 'Preview'}
            </button>
          ))}
        </div>
        {bodyMode === 'write' ? (
          <BodyEditor
            id="note-body"
            value={draft.bodyText}
            onChange={(bodyText) => change({ bodyText })}
            notes={lookup.notes}
            maps={maps}
            nameIndex={lookup.nameIndex}
          />
        ) : (
          <MarkdownView
            body={storedBody}
            notesById={lookup.notesById}
            mapsById={lookup.mapsById}
            onBrokenLinkClick={(name) => action.run(() => followBrokenLink(name))}
            previewFor={(target) => linkPreview(target, lookup, titleOf)}
          />
        )}
      </section>

      <BacklinksPanel target={{ kind: 'note', id: note.id }} notesById={lookup.notesById} mapsById={lookup.mapsById} />
      <ReplacePinsDialog
        request={replacePins}
        onReplace={replacePinsWithMap}
        onClose={() => setReplacePins(null)}
      />
    </article>
  );
}
