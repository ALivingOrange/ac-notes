import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { TEMPLATE_LABELS, TEMPLATE_TYPES, type TemplateType } from '../../db/schema';
import { plural } from '../../lib/format';
import type { ImportedNoteReport, MapChoices, VaultImportResult } from '../../lib/obsidianImport';
import { VaultMapTree } from './VaultMapTree';

/** Changes made by hand in the dialog. */
export interface VaultChoices {
  /** Templates by file path. */
  templates: Record<string, TemplateType>;
  maps: MapChoices;
}

/** A vault that has been read, waiting for the user to check the templates and maps and import it. */
export interface PendingVault {
  /** The import with the templates and maps the rules picked. */
  detected: VaultImportResult;
  /** Imports again with some choices made by hand. */
  preview: (choices: VaultChoices) => VaultImportResult;
}

interface VaultImportDialogProps {
  /** Opens the dialog when set; null keeps it closed. */
  vault: PendingVault | null;
  onImport: (result: VaultImportResult) => void;
  onClose: () => void;
}

/** The drag data: a JSON list of file paths. A type of our own, so other drags (like files) are ignored. */
const DRAG_TYPE = 'application/x-ac-notes-paths';

/** Notes in one column that share a folder, e.g. "NPCs/Allies" ("" for the vault's top level). */
interface FolderGroup {
  folder: string;
  notes: ImportedNoteReport[];
}

function folderOf(path: string): string {
  return path.split('/').slice(0, -1).join('/');
}

/** Groups notes by folder, in path order, so the notes of one folder can be dragged together. */
function groupByFolder(notes: readonly ImportedNoteReport[]): FolderGroup[] {
  const groups = new Map<string, ImportedNoteReport[]>();
  for (const note of [...notes].sort((a, b) => a.path.localeCompare(b.path))) {
    const folder = folderOf(note.path);
    groups.set(folder, [...(groups.get(folder) ?? []), note]);
  }
  return [...groups].map(([folder, groupNotes]) => ({ folder, notes: groupNotes }));
}

function startDrag(event: DragEvent, paths: string[]) {
  event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(paths));
  event.dataTransfer.effectAllowed = 'move';
}

function countMapChoices(choices: MapChoices): number {
  return Object.keys(choices.included ?? {}).length + Object.keys(choices.parents ?? {}).length;
}

/**
 * Shows what importing an Obsidian vault will make, in two pages. Notes: one
 * column per template; notes (or a folder of them) can be dragged to another
 * column, or moved with 1–7 while focused, and their fields are then read for
 * that template. Maps (only when the vault has images): the tree of maps, see
 * VaultMapTree.
 */
export function VaultImportDialog({ vault, onImport, onClose }: VaultImportDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const columnsRef = useRef<HTMLDivElement>(null);
  /** Templates chosen by hand, by path. Only notes moved away from the detected template are listed. */
  const [chosen, setChosen] = useState<Record<string, TemplateType>>({});
  const [mapChoices, setMapChoices] = useState<MapChoices>({});
  const [page, setPage] = useState<'notes' | 'maps'>('notes');
  const [dropTarget, setDropTarget] = useState<TemplateType>();
  /** The note to focus again after it moved to another column with the keyboard. */
  const refocusPath = useRef<string | undefined>(undefined);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (vault && !dialog.open) {
      setChosen({});
      setMapChoices({});
      setPage('notes');
      dialog.showModal();
    } else if (!vault && dialog.open) {
      dialog.close();
    }
  }, [vault]);

  const result = useMemo(
    () =>
      vault &&
      (Object.keys(chosen).length === 0 && countMapChoices(mapChoices) === 0
        ? vault.detected
        : vault.preview({ templates: chosen, maps: mapChoices })),
    [vault, chosen, mapChoices],
  );

  useEffect(() => {
    const path = refocusPath.current;
    if (path === undefined) return;
    refocusPath.current = undefined;
    const cards = columnsRef.current?.querySelectorAll<HTMLElement>('[data-path]') ?? [];
    [...cards].find((card) => card.dataset.path === path)?.focus();
  }, [result]);

  function move(paths: readonly string[], template: TemplateType) {
    if (!vault) return;
    const detected = new Map(vault.detected.report.notes.map((note) => [note.path, note.template]));
    setChosen((previous) => {
      const next = { ...previous };
      for (const path of paths) {
        if (detected.get(path) === template) delete next[path];
        else next[path] = template;
      }
      return next;
    });
  }

  function handleDrop(event: DragEvent, template: TemplateType) {
    event.preventDefault();
    setDropTarget(undefined);
    const data = event.dataTransfer.getData(DRAG_TYPE);
    if (data !== '') move(JSON.parse(data) as string[], template);
  }

  function handleCardKeyDown(event: KeyboardEvent, path: string) {
    const template = TEMPLATE_TYPES[Number(event.key) - 1];
    if (!template) return;
    event.preventDefault();
    refocusPath.current = path;
    move([path], template);
  }

  const report = result?.report;
  const brokenLinks = [...(report?.brokenLinks.values() ?? [])].reduce((total, count) => total + count, 0);
  const movedCount = Object.keys(chosen).length;
  const mapChangeCount = countMapChoices(mapChoices);
  const hasImages = (report?.maps.length ?? 0) > 0;
  const importLabel = result
    ? `Import ${plural(result.backup.notes.length, 'note')}` +
      (result.backup.maps.length > 0 ? ` and ${plural(result.backup.maps.length, 'map')}` : '')
    : '';

  return (
    // Escape is handled by the browser's <dialog>, which then fires `onClose`. A click on
    // the backdrop doesn't close it, so a drag that ends outside doesn't lose the moves.
    <dialog
      ref={dialogRef}
      className="modal vault-import-dialog"
      aria-labelledby="vault-import-title"
      onClose={onClose}
    >
      {result && report && (
        <div className="dialog-content">
          <h2 id="vault-import-title">
            Import “{result.backup.campaign.name}”
            {hasImages && <span className="muted"> · {page === 'notes' ? 'Notes (1 of 2)' : 'Maps (2 of 2)'}</span>}
          </h2>
          {page === 'maps' ? (
            <>
              <p className="muted">
                Ticked images become maps. A map under another zooms out to it and gets a pin on it, around the middle
                for you to drag into place later. Drag a map onto another to put it under that one, or the empty space
                to move it to the top level.
              </p>
              <VaultMapTree maps={report.maps} choices={mapChoices} onChange={setMapChoices} />
              <p className="dialog-hint">
                Drag to move. If you’re a real super major keyboard fan you can focus a map with <kbd>Tab</kbd> and
                press <kbd>→</kbd> to put it under the map above or <kbd>←</kbd> to move it up a level. I personally
                don’t think you should though. <kbd>Esc</kbd> to cancel.
              </p>
            </>
          ) : (
            <>
              <p className="muted">
                You can drag notes to other columns, or drag folders by the name to move the whole thing at once. Notes
                left in Blank are listed under “Needs a template” after the import. Use Lore if it doesn’t fit in a
                different category. If you think a new category should exist feel free to tell the dev.
              </p>

              <div ref={columnsRef} className="vault-columns">
                {TEMPLATE_TYPES.map((template, index) => {
                  const notes = report.notes.filter((note) => note.template === template);
                  return (
                    <section
                      key={template}
                      className={dropTarget === template ? 'vault-column vault-column-target' : 'vault-column'}
                      aria-label={`${TEMPLATE_LABELS[template]} (${notes.length})`}
                      onDragOver={(event) => {
                        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                        setDropTarget(template);
                      }}
                      onDragLeave={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(undefined);
                      }}
                      onDrop={(event) => handleDrop(event, template)}
                    >
                      <h3>
                        <kbd>{index + 1}</kbd> {TEMPLATE_LABELS[template]} <span className="muted">{notes.length}</span>
                      </h3>
                      {groupByFolder(notes).map((group) => (
                        <div key={group.folder} className="vault-folder">
                          <div
                            className="vault-folder-name"
                            draggable
                            title={`Drag to move all ${plural(group.notes.length, 'note')} in this folder`}
                            onDragStart={(event) =>
                              startDrag(
                                event,
                                group.notes.map((note) => note.path),
                              )
                            }
                          >
                            <span className="vault-folder-grip" aria-hidden="true">
                              ⠿
                            </span>
                            <span className="vault-folder-title">
                              {group.folder === '' ? 'Top level' : group.folder}
                            </span>
                            <span className="vault-folder-count">{group.notes.length}</span>
                          </div>
                          <ul>
                            {group.notes.map((note) => (
                              <li
                                key={note.path}
                                className={chosen[note.path] ? 'vault-note vault-note-moved' : 'vault-note'}
                                data-path={note.path}
                                draggable
                                tabIndex={0}
                                title={note.path}
                                onDragStart={(event) => startDrag(event, [note.path])}
                                onKeyDown={(event) => handleCardKeyDown(event, note.path)}
                              >
                                <span className="vault-note-title">{note.title}</span>
                                <span className="vault-note-detail">
                                  {chosen[note.path] ? 'Moved here' : note.reason}
                                  {note.fields.length > 0 && ` · ${note.fields.join(', ').toLowerCase()}`}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </section>
                  );
                })}
              </div>

              <ul className="vault-import-notes muted">
                {brokenLinks > 0 && (
                  <li>
                    {plural(brokenLinks, 'link')} point to notes that don’t exist yet. This is probably fine, just
                    letting you know.
                  </li>
                )}
                {report.skipped.length > 0 && (
                  <li>{plural(report.skipped.length, 'file')} in template or hidden folders left out.</li>
                )}
                <li>
                  {hasImages
                    ? `${plural(report.maps.length, 'image')} can become maps on the next page. Pictures embedded in notes are shown in them; other attachments won’t be imported.`
                    : 'The vault has no images, so you’re mapless. Other attachments aren’t imported.'}
                </li>
              </ul>
              <p className="dialog-hint">
                Drag to move. If you like keyboards better you can focus a note with <kbd>Tab</kbd> and press{' '}
                <kbd>1</kbd>–<kbd>7</kbd>. <kbd>Esc</kbd> to cancel.
              </p>
            </>
          )}

          <div className="dialog-buttons">
            {page === 'notes' && movedCount > 0 && (
              <button type="button" className="small-button" onClick={() => setChosen({})}>
                Undo {plural(movedCount, 'move')}
              </button>
            )}
            {page === 'maps' && mapChangeCount > 0 && (
              <button type="button" className="small-button" onClick={() => setMapChoices({})}>
                Undo {plural(mapChangeCount, 'change')}
              </button>
            )}
            {page === 'maps' && (
              <button type="button" className="small-button" onClick={() => setPage('notes')}>
                Back to notes
              </button>
            )}
            <button type="button" className="small-button" onClick={onClose}>
              Cancel
            </button>
            {page === 'notes' && hasImages ? (
              <button type="button" className="primary-button" onClick={() => setPage('maps')}>
                Next: maps
              </button>
            ) : (
              <button type="button" className="primary-button" onClick={() => onImport(result)}>
                {importLabel}
              </button>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}
