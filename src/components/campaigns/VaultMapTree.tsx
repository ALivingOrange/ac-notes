import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { plural } from '../../lib/format';
import type { ImportedMapReport, MapChoices } from '../../lib/obsidianImport';

interface VaultMapTreeProps {
  /** Every image in the vault, from the current import's report. */
  maps: readonly ImportedMapReport[];
  choices: MapChoices;
  onChange: (choices: MapChoices) => void;
}

/** The drag data: one image path. A type of our own, so other drags (like files) are ignored. */
const DRAG_TYPE = 'application/x-ac-notes-map';

/** Children in the order their pins go around the parent: by title, then path. */
function byTitle(a: ImportedMapReport, b: ImportedMapReport): number {
  return a.title.localeCompare(b.title) || a.path.localeCompare(b.path);
}

/**
 * The maps page of the Obsidian import: the imported maps as a tree (a map
 * under another zooms out to it and gets a pin on it), and the images that
 * aren't imported. Drag a map onto another to put it under that one, or onto
 * "Top level"; or focus it and press ← / →.
 */
export function VaultMapTree({ maps, choices, onChange }: VaultMapTreeProps) {
  const treeRef = useRef<HTMLDivElement>(null);
  /** The map (image path) being dragged over, or '' for the top level. */
  const [dropTarget, setDropTarget] = useState<string>();
  const [dragged, setDragged] = useState<string>();
  /** The map to focus again after it moved with the keyboard. */
  const refocusPath = useRef<string | undefined>(undefined);

  const imported = maps.filter((map) => map.imported);
  const children = new Map<string, ImportedMapReport[]>();
  for (const map of [...imported].sort(byTitle)) {
    const parent = map.parentPath ?? '';
    children.set(parent, [...(children.get(parent) ?? []), map]);
  }
  const notImported = maps.filter((map) => !map.imported);
  const parentOf = new Map(imported.map((map) => [map.path, map.parentPath ?? '']));

  useEffect(() => {
    const path = refocusPath.current;
    if (path === undefined) return;
    refocusPath.current = undefined;
    const rows = treeRef.current?.querySelectorAll<HTMLElement>('[data-path]') ?? [];
    [...rows].find((row) => row.dataset.path === path)?.focus();
  }, [maps]);

  /** Whether `path` is `ancestor` or somewhere under it. */
  function isWithin(path: string, ancestor: string): boolean {
    const visited = new Set<string>();
    for (let current: string | undefined = path; current && !visited.has(current); current = parentOf.get(current)) {
      if (current === ancestor) return true;
      visited.add(current);
    }
    return false;
  }

  function setParent(path: string, parent: string) {
    if (parent !== '' && isWithin(parent, path)) return; // a map can't go under itself
    onChange({ ...choices, parents: { ...choices.parents, [path]: parent } });
  }

  function setIncluded(path: string, included: boolean) {
    onChange({ ...choices, included: { ...choices.included, [path]: included } });
  }

  function allowDrop(event: DragEvent, target: string) {
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
    // Dropping a map on itself or under itself is refused (`dragged` is only known in this tab).
    if (target !== '' && dragged !== undefined && isWithin(target, dragged)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget(target);
  }

  function handleDrop(event: DragEvent, target: string) {
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(undefined);
    setDragged(undefined);
    const path = event.dataTransfer.getData(DRAG_TYPE);
    if (path !== '' && path !== target) setParent(path, target);
  }

  function handleKeyDown(event: KeyboardEvent, map: ImportedMapReport) {
    const parent = map.parentPath ?? '';
    if (event.key === 'ArrowLeft' && parent !== '') {
      // Up a level: next to its parent.
      setParent(map.path, parentOf.get(parent) ?? '');
    } else if (event.key === 'ArrowRight') {
      // Under the map just above it.
      const siblings = children.get(parent) ?? [];
      const above = siblings[siblings.findIndex((sibling) => sibling.path === map.path) - 1];
      if (!above) return;
      setParent(map.path, above.path);
    } else {
      return;
    }
    event.preventDefault();
    refocusPath.current = map.path;
  }

  function renderMap(map: ImportedMapReport) {
    const mapChildren = children.get(map.path) ?? [];
    const moved = choices.parents?.[map.path] !== undefined;
    const details = [
      map.locations.length > 0 ? `region map of ${map.locations.join(', ')}` : map.reason,
      mapChildren.length > 0 ? plural(mapChildren.length, 'pin') : undefined,
    ].filter((detail) => detail !== undefined);
    return (
      <li key={map.path}>
        <div
          className={[
            'vault-note',
            'vault-map',
            moved ? 'vault-note-moved' : '',
            dropTarget === map.path ? 'vault-map-target' : '',
          ].join(' ')}
          data-path={map.path}
          draggable
          tabIndex={0}
          title={map.path}
          onDragStart={(event) => {
            event.stopPropagation();
            event.dataTransfer.setData(DRAG_TYPE, map.path);
            event.dataTransfer.effectAllowed = 'move';
            setDragged(map.path);
          }}
          onDragEnd={() => {
            setDragged(undefined);
            setDropTarget(undefined);
          }}
          onDragOver={(event) => allowDrop(event, map.path)}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(undefined);
          }}
          onDrop={(event) => handleDrop(event, map.path)}
          onKeyDown={(event) => handleKeyDown(event, map)}
        >
          <input
            type="checkbox"
            checked
            aria-label={`Import ${map.title}`}
            onChange={() => setIncluded(map.path, false)}
          />
          <span className="vault-note-title">{map.title}</span>
          <span className="vault-note-detail">{moved ? 'Moved here' : details.join(' · ')}</span>
        </div>
        {mapChildren.length > 0 && <ul className="vault-map-children">{mapChildren.map(renderMap)}</ul>}
      </li>
    );
  }

  return (
    <div className="vault-map-columns">
      <section
        ref={treeRef}
        className={dropTarget === '' ? 'vault-column vault-column-target' : 'vault-column'}
        aria-label={`Maps (${imported.length})`}
        onDragOver={(event) => allowDrop(event, '')}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(undefined);
        }}
        onDrop={(event) => handleDrop(event, '')}
      >
        <h3>
          Maps <span className="muted">{imported.length}</span>
        </h3>
        {imported.length === 0 ? (
          <p className="muted">No images are imported as maps. Check the right for images you could add.</p>
        ) : (
          <ul className="vault-map-tree">{(children.get('') ?? []).map(renderMap)}</ul>
        )}
        <p className="vault-map-top-level muted">Drop here to move a map to the top level.</p>
      </section>

      <section className="vault-column" aria-label={`Not imported (${notImported.length})`}>
        <h3>
          Not imported <span className="muted">{notImported.length}</span>
        </h3>
        <ul className="vault-map-tree">
          {notImported.map((map) => (
            <li key={map.path}>
              <label
                className={
                  choices.included?.[map.path] === false
                    ? 'vault-note vault-map vault-note-moved'
                    : 'vault-note vault-map'
                }
                title={map.path}
              >
                <input type="checkbox" checked={false} onChange={() => setIncluded(map.path, true)} />
                <span className="vault-note-title">{map.title}</span>
                <span className="vault-note-detail">
                  {choices.included?.[map.path] === false ? 'Won’t be imported' : map.path}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
