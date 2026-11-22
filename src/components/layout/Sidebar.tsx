import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { TEMPLATE_LABELS, type CampaignMap, type LinkRef, type Note } from '../../db/schema';
import { useLastBackup } from '../../hooks/useLastBackup';
import { useMapTree } from '../../hooks/useCampaignData';
import { usePreference } from '../../hooks/usePreference';
import { nextSessionTitle } from '../../lib/automation';
import { nextSessionNumber, titleShowsNumber } from '../../lib/sessionNumber';
import { SessionNumberSuffix } from '../notes/SessionNumberSuffix';
import { plural } from '../../lib/format';
import type { StorageStatus } from '../../hooks/useStorageStatus';
import { describeLastBackup } from '../../lib/backupReminder';
import type { SessionItem } from '../../lib/sessionLog';
import { syncServerUrl } from '../../lib/cloudSettings';
import {
  GROUP_BY_EMPTY,
  GROUP_BY_LABELS,
  GROUP_BY_OPTIONS,
  groupNotes,
  isGroupBy,
  type GroupBy,
} from '../../lib/groups';
import { setLinkDragData } from '../../lib/linkDrag';
import { parseExpandedMapIds, serializeExpandedMapIds, treeAncestorIds, type MapTreeNode } from '../../lib/mapTree';
import { loadPreference, savePreference } from '../../lib/preferences';
import {
  CAMPAIGN_HREF,
  mapHref,
  noteHref,
  ONLINE_BACKUP_HREF,
  REPORT_BUG_HREF,
  SETTINGS_HREF,
  TAGS_HREF,
} from '../../lib/routes';
import { formatBinding, formatBindings, type KeyBinding, type ShortcutSettings } from '../../lib/shortcuts';
import { formatBytes } from '../../lib/storage';
import { PanelHideButton } from './PanelToggle';

interface SidebarProps {
  campaignId: string;
  campaignName: string;
  /** Sorted by title. */
  notes: Note[];
  notesById: ReadonlyMap<string, Note>;
  favoriteNoteIds: readonly string[];
  /** Most recent first. */
  recentNoteIds: readonly string[];
  /** Sorted by title. */
  maps: CampaignMap[];
  /** The session being played, if one was started. */
  activeSession: Note | undefined;
  /** What the active session touched (empty with no session). */
  sessionItems: SessionItem[];
  storage: StorageStatus;
  activeNoteId: string | undefined;
  activeMapId: string | undefined;
  shortcuts: ShortcutSettings;
  onNewNote: () => void;
  onNewMap: () => void;
  onSearch: () => void;
  /** Creates a session note with this title and makes it the active session. */
  onStartSession: (title: string) => void;
  onEndSession: () => void;
  onHide: () => void;
  /** Shows the intro and every tip again. */
  onReplayTutorial: () => void;
}

const isYes = (value: string): value is 'yes' | 'no' => value === 'yes' || value === 'no';

export function Sidebar({
  campaignId,
  campaignName,
  notes,
  notesById,
  favoriteNoteIds,
  recentNoteIds,
  maps,
  activeSession,
  sessionItems,
  storage,
  activeNoteId,
  activeMapId,
  shortcuts,
  onNewNote,
  onNewMap,
  onSearch,
  onStartSession,
  onEndSession,
  onHide,
  onReplayTutorial,
}: SidebarProps) {
  const [warningDismissed, setWarningDismissed] = usePreference('storageWarningDismissed', 'no', isYes);

  // Ids of deleted notes are skipped. `notes` is sorted by title, so favorites are too.
  const favoriteIds = new Set(favoriteNoteIds);
  const favorites = notes.filter((note) => favoriteIds.has(note.id));
  const recents = recentNoteIds.flatMap((id) => notesById.get(id) ?? []);
  const needsTemplate = notes.filter((note) => note.template === 'blank');
  const persistenceDenied = storage.persistence === 'denied';
  const lastBackup = describeLastBackup(useLastBackup(campaignId), new Date());
  const [sessionItemsCollapsed, setSessionItemsCollapsed] = usePreference('sessionItemsCollapsed', 'no', isYes);
  // Only a running session has a list to collapse.
  const listCollapsed = activeSession !== undefined && sessionItemsCollapsed === 'yes';
  const sessionItemList = (
    <SessionItemList
      items={sessionItems}
      activeNoteId={activeNoteId}
      activeMapId={activeMapId}
      collapsed={sessionItemsCollapsed === 'yes'}
      onToggle={() => setSessionItemsCollapsed(sessionItemsCollapsed === 'yes' ? 'no' : 'yes')}
    />
  );

  return (
    <aside className="sidebar">
      {/*
        The campaign name and the session box stay pinned at the top. Collapsed, the session list
        scrolls with the rest of the sidebar.
      */}
      <div className={listCollapsed ? 'sidebar-session sidebar-session-collapsed' : 'sidebar-session'}>
        <header className="sidebar-header">
          <a className="campaign-name" href={CAMPAIGN_HREF} title="Switch campaigns, back up, or import">
            {campaignName || 'Untitled campaign'}
          </a>
          <PanelHideButton side="left" label="sidebar" onHide={onHide} />
        </header>
        <SessionNotice
          activeSession={activeSession}
          notes={notes}
          onStartSession={onStartSession}
          onEndSession={onEndSession}
        />
        {activeSession && !listCollapsed && sessionItemList}
      </div>
      {listCollapsed && sessionItemList}

      {persistenceDenied && warningDismissed === 'no' && (
        <div className="sidebar-notice sidebar-warning" role="alert">
          <p>
            Notes stored by the browser may be deleted. <a href={CAMPAIGN_HREF}>Export a backup</a> (or accept the
            consequences).
          </p>
          <button type="button" className="small-button" onClick={() => setWarningDismissed('yes')}>
            Dismiss
          </button>
        </div>
      )}

      <div className="sidebar-actions">
        <button
          type="button"
          className="primary-button sidebar-button"
          data-tour="newNote"
          onClick={onNewNote}
          title={formatBindings(shortcuts.newNote) || undefined}
        >
          New note <FirstKey bindings={shortcuts.newNote} />
        </button>
        <button
          type="button"
          className="small-button sidebar-button"
          data-tour="search"
          onClick={onSearch}
          title={formatBindings(shortcuts.search) || undefined}
        >
          Search <FirstKey bindings={shortcuts.search} />
        </button>
        <button type="button" className="small-button sidebar-button" data-tour="newMap" onClick={onNewMap}>
          New map
        </button>
        <a href={TAGS_HREF} className="small-button sidebar-button sidebar-tags-link">
          Tags
        </a>
      </div>

      {favorites.length > 0 && (
        <NoteList heading="Favorites" notes={favorites} activeNoteId={activeNoteId} collapseKey="favoritesCollapsed" />
      )}
      {recents.length > 0 && (
        <NoteList heading="Recent" notes={recents} activeNoteId={activeNoteId} collapseKey="recentCollapsed" />
      )}
      <MapList maps={maps} activeMapId={activeMapId} />
      {needsTemplate.length > 0 && (
        <NoteList
          heading="Needs template"
          notes={needsTemplate}
          activeNoteId={activeNoteId}
          showCount
          tourTarget="needsTemplate"
          collapseKey="needsTemplateCollapsed"
        />
      )}
      <GroupedNotes notes={notes} notesById={notesById} activeNoteId={activeNoteId} />

      <footer className="sidebar-footer">
        <a href={CAMPAIGN_HREF} data-tour="campaigns">
          Campaigns &amp; Backups
        </a>
        {syncServerUrl() && <a href={ONLINE_BACKUP_HREF}>Online backup</a>}
        <a href={SETTINGS_HREF}>Settings</a>
        <a href={REPORT_BUG_HREF}>Report a bug</a>
        <button type="button" className="link-button" onClick={onReplayTutorial}>
          Tutorial
        </button>
        {storage.usage && <span>{formatBytes(storage.usage.usage)} stored</span>}
        <a
          href={CAMPAIGN_HREF}
          className={lastBackup.stale ? 'sidebar-footer-warning' : undefined}
          title="Back up online or export to a file on the Campaigns & Backups page"
        >
          {lastBackup.stale && '⚠ '}
          {lastBackup.text}
        </a>
        {persistenceDenied && (
          <span className="sidebar-footer-warning" title="The browser didn’t grant persistent storage.">
            ⚠ Storage isn’t persistent
          </span>
        )}
      </footer>
    </aside>
  );
}

/** Lets a sidebar link be dragged onto a map to drop a pin there. */
function dragLink(target: LinkRef) {
  return (event: DragEvent<HTMLAnchorElement>) => {
    setLinkDragData(event.dataTransfer, target);
    // Not just 'link': some desktops (Wayland) only support copy and move drags, and drop nothing else.
    event.dataTransfer.effectAllowed = 'copyLink';
  };
}

/** A button's first shortcut; the tooltip lists the rest. */
function FirstKey({ bindings }: { bindings: readonly KeyBinding[] }) {
  return bindings[0] ? <kbd>{formatBinding(bindings[0])}</kbd> : null;
}

interface NoteListProps {
  heading: string;
  notes: Note[];
  activeNoteId: string | undefined;
  showCount?: boolean;
  /** Marks the list for a tutorial tip. */
  tourTarget?: string;
  /** Preference key that remembers whether the list is collapsed. */
  collapseKey: string;
}

function NoteList({ heading, notes, activeNoteId, showCount, tourTarget, collapseKey }: NoteListProps) {
  const headingId = useId();
  const [collapsed, toggle] = useCollapsedSection(collapseKey);
  return (
    <nav className="note-list" aria-labelledby={headingId} data-tour={tourTarget}>
      <CollapsibleHeading id={headingId} collapsed={collapsed} onToggle={toggle}>
        {heading} {showCount && <span className="count">{notes.length}</span>}
      </CollapsibleHeading>
      {!collapsed && <NoteItems notes={notes} activeNoteId={activeNoteId} />}
    </nav>
  );
}

/** Whether a sidebar section is collapsed to its heading, remembered per browser. */
function useCollapsedSection(key: string): [boolean, () => void] {
  const [value, setValue] = usePreference(key, 'no', isYes);
  return [value === 'yes', () => setValue(value === 'yes' ? 'no' : 'yes')];
}

interface CollapsibleHeadingProps {
  id: string;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}

/** A sidebar section's heading; clicking it collapses or expands the section. */
function CollapsibleHeading({ id, collapsed, onToggle, children }: CollapsibleHeadingProps) {
  return (
    <h2 id={id}>
      <button type="button" className="note-group-toggle" aria-expanded={!collapsed} onClick={onToggle}>
        <span>{children}</span>
        <span className="map-tree-toggle" aria-hidden="true">
          {collapsed ? '▸' : '▾'}
        </span>
      </button>
    </h2>
  );
}

interface SessionItemListProps {
  items: SessionItem[];
  activeNoteId: string | undefined;
  activeMapId: string | undefined;
  /** Collapsed, only the heading shows. */
  collapsed: boolean;
  onToggle: () => void;
}

/** Preference key for the height (px) the user dragged the session list to; unset = fit the items. */
const SESSION_LIST_HEIGHT_KEY = 'sessionListHeight';
const MIN_SESSION_LIST_HEIGHT = 48;
/** The tallest the list may be, as a share of the window (CSS holds it to the same, `.session-items-sized`). */
const MAX_SESSION_LIST_SHARE = 0.7;
/** How far one arrow key press moves the resize handle. */
const SESSION_LIST_KEY_STEP = 24;

function clampSessionListHeight(height: number): number {
  const max = Math.max(MIN_SESSION_LIST_HEIGHT, Math.round(window.innerHeight * MAX_SESSION_LIST_SHARE));
  return Math.min(max, Math.max(MIN_SESSION_LIST_HEIGHT, Math.round(height)));
}

function loadSessionListHeight(): number | undefined {
  const stored = Number(loadPreference(SESSION_LIST_HEIGHT_KEY));
  return Number.isInteger(stored) && stored >= MIN_SESSION_LIST_HEIGHT ? stored : undefined;
}

/**
 * The session list's own height, set by dragging (or arrow keys on) the handle
 * under it and remembered per browser. Double-clicking the handle forgets it,
 * so the list fits its items again (up to 40% of the window).
 */
function useSessionListHeight() {
  const [height, setHeight] = useState(loadSessionListHeight);
  const listRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startY: number; startHeight: number } | null>(null);

  function apply(next: number) {
    const clamped = clampSessionListHeight(next);
    setHeight(clamped);
    return clamped;
  }
  function currentHeight() {
    return height ?? listRef.current?.getBoundingClientRect().height ?? MIN_SESSION_LIST_HEIGHT;
  }

  const handleProps = {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (event.button !== 0) return;
      event.preventDefault(); // no text selection while dragging
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { startY: event.clientY, startHeight: currentHeight() };
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      if (!drag.current) return;
      apply(drag.current.startHeight + event.clientY - drag.current.startY);
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      if (!drag.current) return;
      const next = apply(drag.current.startHeight + event.clientY - drag.current.startY);
      drag.current = null;
      savePreference(SESSION_LIST_HEIGHT_KEY, String(next));
    },
    onPointerCancel() {
      drag.current = null;
    },
    onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
      const step =
        event.key === 'ArrowDown' ? SESSION_LIST_KEY_STEP : event.key === 'ArrowUp' ? -SESSION_LIST_KEY_STEP : 0;
      if (step === 0) return;
      event.preventDefault();
      savePreference(SESSION_LIST_HEIGHT_KEY, String(apply(currentHeight() + step)));
    },
    onDoubleClick() {
      setHeight(undefined);
      savePreference(SESSION_LIST_HEIGHT_KEY, undefined);
    },
  };

  return { height, listRef, handleProps };
}

/**
 * The notes and maps the active session touched, below its notice, in a list of its own adjustable height.
 * Clicking the heading collapses it to just the heading.
 */
function SessionItemList({ items, activeNoteId, activeMapId, collapsed, onToggle }: SessionItemListProps) {
  const headingId = useId();
  const { height, listRef, handleProps } = useSessionListHeight();
  const heading = (
    <CollapsibleHeading id={headingId} collapsed={collapsed} onToggle={onToggle}>
      In this session <span className="count">{items.length}</span>
    </CollapsibleHeading>
  );
  if (collapsed) {
    return (
      <nav className="note-list session-items session-items-collapsed" aria-labelledby={headingId}>
        {heading}
      </nav>
    );
  }
  return (
    <nav className="note-list session-items" aria-labelledby={headingId}>
      {heading}
      <div
        ref={listRef}
        className={height === undefined ? 'session-items-scroll' : 'session-items-scroll session-items-sized'}
        style={height === undefined ? undefined : { height }}
      >
        {items.length === 0 ? (
          <p className="muted">Notes made or bookmarked during this session show here.</p>
        ) : (
          <ul>
            {items.map((item) => {
              const isNote = item.kind === 'note';
              const record = isNote ? item.note : item.map;
              const target: LinkRef = { kind: item.kind, id: record.id };
              const current = record.id === (isNote ? activeNoteId : activeMapId);
              return (
                <li key={`${item.kind}:${record.id}`}>
                  <a
                    href={isNote ? noteHref(record.id) : mapHref(record.id)}
                    aria-current={current ? 'page' : undefined}
                    onDragStart={dragLink(target)}
                  >
                    <span className="note-list-title">{record.title || 'Untitled'}</span>
                    {!isNote && <span className="template-tag">Map</span>}
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div
        className="session-items-resize"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize the session list"
        title="Drag to resize; double-click to fit the list"
        tabIndex={0}
        {...handleProps}
      />
    </nav>
  );
}

interface NoteItemsProps {
  notes: Note[];
  activeNoteId: string | undefined;
  /** Show each note's template next to its title. */
  showTemplate?: boolean;
}

function NoteItems({ notes, activeNoteId, showTemplate }: NoteItemsProps) {
  return (
    <ul>
      {notes.map((note) => (
        <li key={note.id}>
          <a
            href={noteHref(note.id)}
            aria-current={note.id === activeNoteId ? 'page' : undefined}
            onDragStart={dragLink({ kind: 'note', id: note.id })}
          >
            <span className="note-list-title">{note.title || 'Untitled'}</span>
            <SessionNumberSuffix note={note} />
            {showTemplate && <span className="template-tag">{TEMPLATE_LABELS[note.template]}</span>}
          </a>
        </li>
      ))}
    </ul>
  );
}

interface GroupedNotesProps {
  /** Sorted by title. */
  notes: Note[];
  notesById: ReadonlyMap<string, Note>;
  activeNoteId: string | undefined;
}

/** Every note, either as one list or grouped by template, location, or faction. */
function GroupedNotes({ notes, notesById, activeNoteId }: GroupedNotesProps) {
  const headingId = useId();
  const [groupBy, setGroupBy] = usePreference<GroupBy>('groupBy', 'template', isGroupBy);
  const [collapsed, toggleCollapsed] = useCollapsedGroups(COLLAPSED_GROUPS_KEYS[groupBy]);
  const [listCollapsed, toggleList] = useCollapsedSection('notesCollapsed');
  const groups = useMemo(() => groupNotes(notes, notesById, groupBy), [notes, notesById, groupBy]);

  let content: ReactNode;
  if (groupBy === 'none') {
    content =
      notes.length === 0 ? (
        <p className="muted">{GROUP_BY_EMPTY.none}</p>
      ) : (
        <NoteItems notes={notes} activeNoteId={activeNoteId} showTemplate />
      );
  } else if (groups.length === 0) {
    content = <p className="muted">{GROUP_BY_EMPTY[groupBy]}</p>;
  } else {
    content = groups.map((group) => {
      const open = !collapsed.has(group.key);
      const items = open && (
        <NoteItems notes={group.notes} activeNoteId={activeNoteId} showTemplate={groupBy !== 'template'} />
      );
      const arrow = (
        <span className="map-tree-toggle" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      );
      if (groupBy === 'template') {
        return (
          <section key={group.key} className="note-group">
            <h3>
              <button
                type="button"
                className="note-group-toggle"
                aria-expanded={open}
                onClick={() => toggleCollapsed(group.key)}
              >
                <span>
                  {group.heading} <span className="count">{group.notes.length}</span>
                </span>
                {arrow}
              </button>
            </h3>
            {items}
          </section>
        );
      }
      // A location or faction heading links to its note, so the toggle is the rest of the row.
      return (
        <section key={group.key} className="note-group">
          <h3 className="note-group-row">
            {group.noteId ? (
              <a href={noteHref(group.noteId)} onDragStart={dragLink({ kind: 'note', id: group.noteId })}>
                {group.heading}
              </a>
            ) : (
              <span className={group.broken ? 'note-group-broken' : undefined}>{group.heading}</span>
            )}
            <button
              type="button"
              className="note-group-toggle"
              aria-expanded={open}
              aria-label={`${open ? 'Collapse' : 'Expand'} ${group.heading}`}
              onClick={() => toggleCollapsed(group.key)}
            >
              <span className="count">{group.notes.length}</span>
              {arrow}
            </button>
          </h3>
          {items}
        </section>
      );
    });
  }

  return (
    <nav className="note-list" aria-labelledby={headingId}>
      <CollapsibleHeading id={headingId} collapsed={listCollapsed} onToggle={toggleList}>
        Notes <span className="count">{notes.length}</span>
      </CollapsibleHeading>
      {!listCollapsed && (
        <select
          className="group-select"
          data-tour="groupBy"
          aria-label="Group notes"
          value={groupBy}
          onChange={(event) => {
            if (isGroupBy(event.target.value)) setGroupBy(event.target.value);
          }}
        >
          {GROUP_BY_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {GROUP_BY_LABELS[option]}
            </option>
          ))}
        </select>
      )}
      {!listCollapsed && content}
    </nav>
  );
}

/** Where each grouping remembers its collapsed groups (template names, or the ids of the notes heading them). */
const COLLAPSED_GROUPS_KEYS: Record<GroupBy, string> = {
  none: 'collapsedNoneGroups',
  template: 'collapsedTemplates',
  location: 'collapsedLocationGroups',
  faction: 'collapsedFactionGroups',
};

function loadCollapsedGroups(key: string): ReadonlySet<string> {
  return new Set((loadPreference(key) ?? '').split(' ').filter(Boolean));
}

/** Which groups of the sidebar's notes are collapsed, remembered per browser under `key`. */
function useCollapsedGroups(key: string): [ReadonlySet<string>, (groupKey: string) => void] {
  const [state, setState] = useState(() => ({ key, groups: loadCollapsedGroups(key) }));
  // Switching the grouping switches to its own remembered groups.
  const current = state.key === key ? state : { key, groups: loadCollapsedGroups(key) };
  if (current !== state) setState(current);
  function toggle(groupKey: string) {
    const next = new Set(current.groups);
    if (!next.delete(groupKey)) next.add(groupKey);
    savePreference(key, [...next].sort().join(' '));
    setState({ key, groups: next });
  }
  return [current.groups, toggle];
}

const EXPANDED_MAPS_KEY = 'expandedMaps';

/** Which maps are expanded in the sidebar's tree, remembered per browser (for every campaign at once). */
function useExpandedMaps(): [ReadonlySet<string>, (update: (ids: Set<string>) => void) => void] {
  const [expanded, setExpanded] = useState(() => parseExpandedMapIds(loadPreference(EXPANDED_MAPS_KEY)));
  useEffect(() => savePreference(EXPANDED_MAPS_KEY, serializeExpandedMapIds(expanded)), [expanded]);
  function update(change: (ids: Set<string>) => void) {
    setExpanded((current) => {
      const next = new Set(current);
      change(next);
      return next;
    });
  }
  return [expanded, update];
}

/** The maps as a tree by zoom-out parent; the open map's ancestors expand on their own. */
function MapList({ maps, activeMapId }: { maps: CampaignMap[]; activeMapId: string | undefined }) {
  const headingId = useId();
  const tree = useMapTree(maps);
  const [expanded, updateExpanded] = useExpandedMaps();
  const [collapsed, toggleList] = useCollapsedSection('mapsCollapsed');

  // Expands the open map's ancestors once each time they change (another map is
  // opened, or its parent changes), so collapsing one afterwards still works.
  const ancestorKey = activeMapId ? treeAncestorIds(tree, activeMapId).join(' ') : '';
  useEffect(() => {
    if (!ancestorKey) return;
    updateExpanded((ids) => ancestorKey.split(' ').forEach((id) => ids.add(id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- updateExpanded only calls setState, so it isn't a dependency
  }, [ancestorKey]);

  function toggle(mapId: string) {
    updateExpanded((ids) => {
      if (!ids.delete(mapId)) ids.add(mapId);
    });
  }

  return (
    <nav className="note-list" aria-labelledby={headingId}>
      <CollapsibleHeading id={headingId} collapsed={collapsed} onToggle={toggleList}>
        Maps <span className="count">{maps.length}</span>
      </CollapsibleHeading>
      {!collapsed && maps.length === 0 && <p className="muted">You got no maps. Utterly mapless. Embarrassing.</p>}
      {!collapsed && maps.length > 0 && (
        <MapTreeItems nodes={tree.roots} activeMapId={activeMapId} expanded={expanded} onToggle={toggle} />
      )}
    </nav>
  );
}

interface MapTreeItemsProps {
  nodes: MapTreeNode[];
  activeMapId: string | undefined;
  expanded: ReadonlySet<string>;
  onToggle: (mapId: string) => void;
}

function MapTreeItems({ nodes, activeMapId, expanded, onToggle }: MapTreeItemsProps) {
  return (
    <ul className="map-tree">
      {nodes.map(({ map, children }) => {
        const title = map.title || 'Untitled';
        const open = expanded.has(map.id);
        return (
          <li key={map.id}>
            <div className="map-tree-row">
              {children.length > 0 ? (
                <button
                  type="button"
                  className="map-tree-toggle"
                  aria-expanded={open}
                  aria-label={`${open ? 'Collapse' : 'Expand'} ${title}`}
                  title={`${plural(children.length, 'map')} inside`}
                  onClick={() => onToggle(map.id)}
                >
                  {open ? '▾' : '▸'}
                </button>
              ) : (
                <span className="map-tree-toggle" aria-hidden="true" />
              )}
              <a
                href={mapHref(map.id)}
                aria-current={map.id === activeMapId ? 'page' : undefined}
                onDragStart={dragLink({ kind: 'map', id: map.id })}
              >
                <span className="note-list-title">{title}</span>
              </a>
            </div>
            {open && children.length > 0 && (
              <MapTreeItems nodes={children} activeMapId={activeMapId} expanded={expanded} onToggle={onToggle} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The running session with an End button, or, with none running, the next
 * session's title (click it to rename) with a Start button.
 */
function SessionNotice({
  activeSession,
  notes,
  onStartSession,
  onEndSession,
}: {
  activeSession: Note | undefined;
  notes: readonly Note[];
  onStartSession: (title: string) => void;
  onEndSession: () => void;
}) {
  const [customTitle, setCustomTitle] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const defaultTitle = useMemo(() => nextSessionTitle(notes), [notes]);
  const title = customTitle ?? defaultTitle;
  const nextNumber = useMemo(() => nextSessionNumber(notes), [notes]);

  if (activeSession) {
    return (
      <div className="sidebar-notice session-notice" role="status">
        <p>
          <span className="session-notice-label">Session in progress</span>
          <a href={noteHref(activeSession.id)}>{activeSession.title || 'Untitled'}</a>
          <SessionNumberSuffix note={activeSession} />
        </p>
        <button
          type="button"
          className="small-button session-notice-button"
          onClick={onEndSession}
          title="Stop linking new notes to this session"
        >
          End
        </button>
      </div>
    );
  }

  function rename(value: string) {
    const trimmed = value.trim();
    setCustomTitle(trimmed === '' || trimmed === defaultTitle ? null : trimmed);
    setEditing(false);
  }

  function start() {
    onStartSession(title);
    setCustomTitle(null);
    setEditing(false);
  }

  return (
    <div className="sidebar-notice session-notice session-notice-idle">
      <p>
        <span className="session-notice-label">Next session</span>
        {editing ? (
          <input
            className="session-title-input"
            aria-label="Session title"
            defaultValue={title}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            onBlur={(event) => rename(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') rename(event.currentTarget.value);
              else if (event.key === 'Escape') {
                // A blur from closing the field then keeps the old title.
                event.currentTarget.value = title;
                event.stopPropagation();
                setEditing(false);
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="session-title-button"
            onClick={() => setEditing(true)}
            title="Click to rename"
          >
            {title}
          </button>
        )}
        {!editing && !titleShowsNumber(title, nextNumber) && (
          <span className="session-number-suffix">({nextNumber})</span>
        )}
      </p>
      <button
        type="button"
        className="small-button session-notice-button"
        onClick={start}
        title="Create this session note. New notes until it ends link to it."
      >
        Start
      </button>
    </div>
  );
}
