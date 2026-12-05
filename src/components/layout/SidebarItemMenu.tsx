import { useLayoutEffect, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { setActiveSession, setFavoriteNote } from '../../db/campaigns';
import { countLinkingRecords } from '../../db/linkIndex';
import { deleteMap, getMapContext } from '../../db/maps';
import { deleteNote, setSessionRelevant } from '../../db/notes';
import { listPinsForMap } from '../../db/pins';
import type { LinkRef, Note } from '../../db/schema';
import { brokenLinksWarning, deleteMapMessage } from '../../lib/format';
import { goHome, leaveDeletedNote, openMap } from '../../lib/routes';
import { sessionBookmarkState } from '../../lib/sessionLog';
import { useConfirm } from '../common/ConfirmDialog';
import { useRecordNoteDelete } from '../notes/NoteUndo';

/** One row of a menu: a button, or a line between groups. */
export type MenuEntry = { label: string; onSelect: () => void; disabled?: boolean; danger?: boolean } | 'separator';

interface ItemMenuProps {
  /** Where the mouse was; for a menu opened by keyboard, the link's bottom-left corner. */
  x: number;
  y: number;
  entries: MenuEntry[];
  /** `restoreFocus`: put focus back on the link that opened the menu. */
  onClose: (restoreFocus: boolean) => void;
}

/**
 * A small context menu at a point, kept inside the window. Arrow keys, Home and
 * End move between its enabled items; Escape and Tab close it, and so do a click
 * outside, the window losing focus, scrolling, and resizing.
 */
export function ItemMenu({ x, y, entries, onClose }: ItemMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });

  // Measured after the first render: shifts left or up when the menu would run off the window.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    setPosition({
      left: Math.max(0, Math.min(x, window.innerWidth - width)),
      top: Math.max(0, Math.min(y, window.innerHeight - height)),
    });
  }, [x, y, entries.length]);

  useEffect(() => {
    enabledItems()[0]?.focus({ preventScroll: true });
    const close = () => onClose(false);
    const closeOutside = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) close();
    };
    document.addEventListener('pointerdown', closeOutside, true);
    document.addEventListener('scroll', closeOutside, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true);
      document.removeEventListener('scroll', closeOutside, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- set up once per open menu; `enabledItems` reads the DOM and `onClose` only closes it
  }, []);

  function enabledItems(): HTMLButtonElement[] {
    return [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = enabledItems();
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: number | undefined;
    if (event.key === 'ArrowDown') next = (index + 1) % items.length;
    else if (event.key === 'ArrowUp') next = (index - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;

    if (next !== undefined) {
      event.preventDefault();
      items[next]?.focus({ preventScroll: true });
    } else if (event.key === 'Escape') {
      // Not the app's close-note shortcut as well.
      event.stopPropagation();
      onClose(true);
    } else if (event.key === 'Tab') {
      onClose(false);
    }
  }

  return (
    <div
      ref={menuRef}
      className="item-menu"
      role="menu"
      style={position}
      onKeyDown={handleKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {entries.map((entry, index) =>
        entry === 'separator' ? (
          <div key={index} className="item-menu-separator" role="separator" />
        ) : (
          <button
            key={entry.label}
            type="button"
            role="menuitem"
            className={entry.danger ? 'item-menu-item item-menu-danger' : 'item-menu-item'}
            disabled={entry.disabled}
            onClick={() => {
              onClose(false);
              entry.onSelect();
            }}
          >
            {entry.label}
          </button>
        ),
      )}
    </div>
  );
}

interface SidebarItemMenuProps {
  campaignId: string;
  target: LinkRef;
  /** The note, for a note target. */
  note: Note | undefined;
  /** The title shown for the target (empty = untitled). */
  title: string;
  x: number;
  y: number;
  favorite: boolean;
  activeSession: Note | undefined;
  /** Whether the target is in the session's list for any reason. */
  inSession: boolean;
  /** The note or map that is open, if any. */
  activeNoteId: string | undefined;
  activeMapId: string | undefined;
  onRename: () => void;
  /** Runs an action and shows its failure (the sidebar's `useActionError`). */
  run: (action: () => Promise<unknown>) => void;
  onClose: (restoreFocus: boolean) => void;
}

/** The right-click menu of a note or map link in the sidebar. */
export function SidebarItemMenu(props: SidebarItemMenuProps) {
  const { campaignId, target, note, title, favorite, activeSession, run } = props;
  const confirm = useConfirm();
  const recordNoteDelete = useRecordNoteDelete();
  const name = title.trim() || 'Untitled';

  async function deleteTheNote() {
    const warning = brokenLinksWarning(await countLinkingRecords('note', target.id));
    if (!(await confirm({ title: `Delete “${name}”?`, message: warning, confirmLabel: 'Delete note', danger: true }))) {
      return;
    }
    const deleted = await deleteNote(target.id);
    if (deleted) recordNoteDelete(deleted);
    if (props.activeNoteId === target.id) leaveDeletedNote(target.id);
  }

  async function deleteTheMap() {
    const pinCount = (await listPinsForMap(target.id)).length;
    const message = deleteMapMessage(pinCount, await countLinkingRecords('map', target.id));
    if (
      !(await confirm({
        title: `Delete the map “${name}”?`,
        message,
        confirmLabel: 'Delete map',
        danger: true,
      }))
    ) {
      return;
    }
    // Where the open map zooms out to, found while it still exists.
    const parent = props.activeMapId === target.id ? (await getMapContext(target.id))?.ancestors.at(-1) : undefined;
    await deleteMap(target.id);
    if (props.activeMapId === target.id) {
      if (parent) openMap(parent.id);
      else goHome();
    }
  }

  const entries: MenuEntry[] = [{ label: 'Rename', onSelect: props.onRename }];
  if (target.kind === 'note') {
    entries.push({
      label: favorite ? 'Remove from favorites' : 'Add to favorites',
      onSelect: () => run(() => setFavoriteNote(campaignId, target.id, !favorite)),
    });
  }
  const bookmark = sessionBookmarkState(activeSession, target, props.inSession);
  if (bookmark === 'locked') {
    entries.push({ label: 'Part of this session', onSelect: () => undefined, disabled: true });
  } else if (bookmark !== 'hidden') {
    const bookmarked = bookmark === 'bookmarked';
    entries.push({
      label: bookmarked ? 'Remove from session' : 'Add to session',
      onSelect: () => run(() => setSessionRelevant(campaignId, target, !bookmarked)),
    });
  }
  if (note?.template === 'session') {
    entries.push(
      activeSession?.id === note.id
        ? { label: 'End session', onSelect: () => run(() => setActiveSession(campaignId, undefined)) }
        : { label: 'Start this session', onSelect: () => run(() => setActiveSession(campaignId, note.id)) },
    );
  }
  entries.push('separator');
  entries.push(
    target.kind === 'note'
      ? { label: 'Delete note…', danger: true, onSelect: () => run(deleteTheNote) }
      : { label: 'Delete map…', danger: true, onSelect: () => run(deleteTheMap) },
  );

  return <ItemMenu x={props.x} y={props.y} entries={entries} onClose={props.onClose} />;
}
