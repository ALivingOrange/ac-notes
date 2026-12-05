import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useRef, useState, type MouseEvent } from 'react';
import { countLinkingRecords } from '../../db/linkIndex';
import { deleteMap, getMap, getMapContext, updateMap } from '../../db/maps';
import { createNote, getNote, setRegionMap } from '../../db/notes';
import { listPinsForMap, listPinsTo, retargetPins } from '../../db/pins';
import { isLinkRef, type CampaignMap, type LinkRef, type Note, type Pin, type TemplateType } from '../../db/schema';
import { useActionError } from '../../hooks/useActionError';
import { useAutosave } from '../../hooks/useAutosave';
import { useMapDrawing } from '../../hooks/useMapDrawing';
import type { NoteLookup } from '../../hooks/useCampaignData';
import { preloadMapImage, useMapImage } from '../../hooks/useMapImage';
import { usePanelOpen } from '../../hooks/usePreference';
import { locationOfMap, newRegionMapId } from '../../lib/automation';
import type { Drawing } from '../../lib/drawing';
import { DELETED_LABEL, deleteMapMessage } from '../../lib/format';
import { isWebUrl } from '../../lib/webUrl';
import { peekMapTransition, prefersReducedMotion, startMapTransition } from '../../lib/mapTransition';
import { goHome, mapHref, openMap, openNote } from '../../lib/routes';
import { LEAVE_ANIMATION_MS } from '../../lib/styleConstants';
import { ActionErrorText } from '../common/ActionErrorText';
import { useConfirm } from '../common/ConfirmDialog';
import { OtherCampaignMessage } from '../common/OtherCampaignMessage';
import { SaveStatusText } from '../common/SaveStatusText';
import { PanelHideButton, PanelRail } from '../layout/PanelToggle';
import { BacklinksPanel } from '../notes/BacklinksPanel';
import { LinkFieldInput } from '../notes/LinkFieldInput';
import { LocationPanel } from '../notes/LocationPanel';
import { ReplacePinsDialog, type ReplacePinsRequest } from '../notes/ReplacePinsDialog';
import { EditDrawingDialog } from './EditDrawingDialog';
import { isInSession, type SessionItem } from '../../lib/sessionLog';
import { SessionBookmarkButton } from '../common/SessionBookmarkButton';
import { MapFromAreaDialog } from './MapFromAreaDialog';
import { MapBackdrop } from './MapBackdrop';
import { MapGhost } from './MapGhost';
import { MapViewer, type Leaving, type MapViewerHandle } from './MapViewer';
import { pinLabel } from './PinEditor';

/** The longest to wait for the next map's image before opening it anyway (it then shows once loaded). */
const MAX_PRELOAD_WAIT_MS = 1500;

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

interface MapPageProps {
  mapId: string;
  /** The open campaign. */
  campaignId: string;
  onSwitchCampaign: (campaignId: string) => void;
  lookup: NoteLookup;
  /** The active session note, for the bookmark. */
  session: Note | undefined;
  sessionItems: SessionItem[];
  /** Opens the new-map dialog; `onCreated` runs with the new map if one is made. */
  onNewMap: (title: string, onCreated: (map: CampaignMap) => void) => void;
}

export function MapPage({
  mapId,
  campaignId,
  onSwitchCampaign,
  lookup,
  session,
  sessionItems,
  onNewMap,
}: MapPageProps) {
  const map = useLiveQuery(async () => (await getMap(mapId)) ?? null, [mapId]);

  if (map === undefined) return <MapLoading mapId={mapId} />;
  if (map === null) {
    return (
      <div className="page-message">
        <h1>Map not found</h1>
        <p>It may have been deleted.</p>
      </div>
    );
  }
  if (map.campaignId !== campaignId) {
    const otherCampaignId = map.campaignId;
    return <OtherCampaignMessage kind="map" onOpenCampaign={() => onSwitchCampaign(otherCampaignId)} />;
  }
  return (
    <MapEditor
      key={map.id}
      map={map}
      lookup={lookup}
      session={session}
      sessionItems={sessionItems}
      onNewMap={onNewMap}
    />
  );
}

interface MapEditorProps extends Omit<MapPageProps, 'mapId' | 'campaignId' | 'onSwitchCampaign'> {
  map: CampaignMap;
}

/** One map: breadcrumbs, title, the viewer, and a side panel with the map's location note, settings, and backlinks. */
function MapEditor({ map, lookup, session, sessionItems, onNewMap }: MapEditorProps) {
  const context = useLiveQuery(() => getMapContext(map.id), [map.id]);
  const pins = useLiveQuery(() => listPinsForMap(map.id), [map.id]);
  const image = useMapImage(map.id);
  /** Null unless the map was drawn in the app; then it can be edited. */
  const drawing = useMapDrawing(map.id);
  /** The drawing as it was when "Edit drawing" was clicked, while it is being edited. */
  const [editingDrawing, setEditingDrawing] = useState<Drawing>();
  /** Whether "New map from area" is open. */
  const [choosingArea, setChoosingArea] = useState(false);
  const parent = context?.ancestors.at(-1);
  const parentImage = useMapImage(parent?.id);
  const [title, setTitle] = useState(map.title);
  const [leaving, setLeaving] = useState<Leaving>();
  const viewerRef = useRef<MapViewerHandle>(null);
  const [detailsOpen, setDetailsOpen] = usePanelOpen('mapDetailsPanel', true);
  const action = useActionError();
  const confirm = useConfirm();
  const [replacePins, setReplacePins] = useState<ReplacePinsRequest | null>(null);

  const autosave = useAutosave(async (value: string) => {
    await updateMap(map.id, { title: value });
  });
  // A stored title that changed to something other than what is typed here came
  // from elsewhere (the sidebar's Rename). With nothing unsaved it is adopted quietly.
  const [storedTitle, setStoredTitle] = useState(map.title);
  if (map.title !== storedTitle) {
    setStoredTitle(map.title);
    if (!autosave.isPending()) setTitle(map.title);
  }

  const { maps, mapsById } = lookup;
  // Any note, or another map.
  const targetOptions = useMemo(
    () => [...lookup.noteOptions, ...lookup.mapOptions.filter((option) => option.ref.id !== map.id)],
    [lookup.noteOptions, lookup.mapOptions, map.id],
  );

  // Only locations: any other template could not have a Region map.
  const locationOptions = useMemo(
    () => lookup.noteOptions.filter((option) => option.template === 'location'),
    [lookup.noteOptions],
  );

  async function createLocation(title: string): Promise<LinkRef> {
    const note = await createNote({
      campaignId: map.campaignId,
      title,
      template: 'location',
      fields: { regionMap: { kind: 'map', id: map.id } },
    });
    return { kind: 'note', id: note.id };
  }

  /** Makes this map the Region map of the chosen location, asking first if it has another one. */
  async function assignLocation(noteId: string) {
    const note = await getNote(noteId);
    if (!note || note.template !== 'location') return;
    const previous = note.fields.regionMap;
    if (isLinkRef(previous) && previous.id === map.id) return;
    const other = isLinkRef(previous) ? mapsById.get(previous.id) : undefined;
    if (other) {
      const ok = await confirm({
        title: `Make this the Region map of “${note.title || 'Untitled'}”?`,
        message: `Its Region map is “${other.title || 'Untitled'}” now. That map stays, but the location won’t show on it.`,
        confirmLabel: 'Use this map',
      });
      if (!ok) return;
    }
    await setRegionMap(note.id, map.id);
    if (newRegionMapId('location', 'regionMap', previous, { kind: 'map', id: map.id }, (id) => mapsById.has(id))) {
      const groups = (await listPinsTo({ kind: 'note', id: note.id })).filter((group) => group.map.id !== map.id);
      if (groups.length > 0) setReplacePins({ locationTitle: note.title.trim(), mapTitle: map.title, groups });
    }
  }

  /**
   * Opens another map or a note. A note: this map blurs, then the note pops up
   * over it. A map: this one holds still until the other's image is ready,
   * then the other page zooms it away, fading it out over the new map.
   */
  function goTo(target: LinkRef, direction: 'in' | 'out', pin?: Pin, bubble?: boolean) {
    if (leaving) return;
    const mapView = viewerRef.current?.screenView();
    startMapTransition({ direction, from: { kind: 'map', id: map.id }, to: target, pin, bubble, mapView });
    // Navigates even if the title can't be saved: the status shows it, and leaving the page tries again.
    void autosave.flush().catch(() => undefined);
    const leftFrom = window.location.hash;
    const open = () => {
      if (window.location.hash !== leftFrom) return; // went somewhere else while waiting
      if (target.kind === 'note') openNote(target.id);
      else openMap(target.id);
    };
    if (prefersReducedMotion()) {
      open();
      return;
    }
    if (target.kind === 'note') {
      setLeaving('blur');
      window.setTimeout(open, LEAVE_ANIMATION_MS); // the map blurs first
      return;
    }
    setLeaving('hold');
    void Promise.race([preloadMapImage(target.id), wait(MAX_PRELOAD_WAIT_MS)]).then(open);
  }

  function goToMap(targetId: string, direction: 'in' | 'out') {
    goTo({ kind: 'map', id: targetId }, direction);
  }

  function followPin(pin: Pin, bubble: boolean) {
    if (isLinkRef(pin.target)) {
      goTo(pin.target, 'in', pin, bubble);
    } else if (isWebUrl(pin.target.url)) {
      window.open(pin.target.url, '_blank', 'noopener,noreferrer');
    }
  }

  function followBreadcrumb(event: MouseEvent, ancestorId: string) {
    // Plain clicks animate; Ctrl/middle clicks keep the browser's behavior.
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    goToMap(ancestorId, 'out');
  }

  /** A note made from a pin on this map; it starts out at the map's location (see src/lib/automation.ts). */
  async function createNoteTarget(noteTitle: string, template: TemplateType): Promise<LinkRef> {
    const note = await createNote({ campaignId: map.campaignId, title: noteTitle, template, pinnedOnMapId: map.id });
    return { kind: 'note', id: note.id };
  }

  function createMapTarget(mapTitle: string, onCreated: (target: LinkRef) => void) {
    onNewMap(mapTitle, (created) => onCreated({ kind: 'map', id: created.id }));
  }

  async function handleDelete() {
    const name = title.trim() || 'Untitled';
    const message = deleteMapMessage(pins?.length ?? 0, await countLinkingRecords('map', map.id));
    if (!(await confirm({ title: `Delete the map “${name}”?`, message, confirmLabel: 'Delete map', danger: true })))
      return;

    await autosave.cancel();
    await deleteMap(map.id);
    if (parent) openMap(parent.id);
    else goHome();
  }

  const mapLocation = locationOfMap(map.id, lookup.notes);
  const primaryParentMissing = map.primaryParentMapId !== undefined && !mapsById.has(map.primaryParentMapId);

  return (
    <div className="map-page">
      <header className="map-header">
        <nav className="breadcrumbs" aria-label="Maps above this one">
          {context?.ancestors.map((ancestor) => (
            <span key={ancestor.id} className="breadcrumb">
              <a href={mapHref(ancestor.id)} onClick={(event) => followBreadcrumb(event, ancestor.id)}>
                {ancestor.title || 'Untitled'}
              </a>
              <span className="breadcrumb-separator" aria-hidden="true">
                ›
              </span>
            </span>
          ))}
        </nav>
        <input
          className="title-input map-title-input"
          aria-label="Map title"
          placeholder="Untitled"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            autosave.schedule(event.target.value);
          }}
        />
        <SaveStatusText status={autosave.status} />
        {drawing && (
          <button
            type="button"
            className="small-button"
            data-tour="editDrawing"
            onClick={() => setEditingDrawing(drawing)}
          >
            Edit drawing
          </button>
        )}
        {drawing && (
          <button type="button" className="small-button" onClick={() => setChoosingArea(true)}>
            New map from area
          </button>
        )}
        <SessionBookmarkButton
          campaignId={map.campaignId}
          target={{ kind: 'map', id: map.id }}
          session={session}
          inSession={isInSession(sessionItems, { kind: 'map', id: map.id })}
        />
        <button type="button" className="danger-button" onClick={() => action.run(handleDelete)}>
          Delete
        </button>
      </header>
      <ActionErrorText error={action.error} className="page-error" />
      {editingDrawing && (
        <EditDrawingDialog
          map={map}
          drawing={editingDrawing}
          pins={(pins ?? []).map((pin) => ({ id: pin.id, x: pin.x, y: pin.y, label: pinLabel(pin, lookup.titleOf) }))}
          onClose={() => setEditingDrawing(undefined)}
        />
      )}
      {choosingArea && drawing && (
        <MapFromAreaDialog
          map={map}
          drawing={drawing}
          pins={pins ?? []}
          pinLabel={(pin) => pinLabel(pin, lookup.titleOf)}
          onClose={() => setChoosingArea(false)}
        />
      )}

      <ReplacePinsDialog
        request={replacePins}
        onReplace={(pinIds) => retargetPins(pinIds, { kind: 'map', id: map.id }).then(() => setReplacePins(null))}
        onClose={() => setReplacePins(null)}
      />

      <div className="map-body">
        {image === undefined || pins === undefined ? (
          <MapLoading mapId={map.id} />
        ) : image === null ? (
          <div className="page-message">
            <h1>Can’t show this map</h1>
            <p>Its image is missing or the browser can’t display it.</p>
          </div>
        ) : (
          <MapViewer
            ref={viewerRef}
            map={map}
            image={image}
            pins={pins}
            parent={parent ? { mapId: parent.id, image: parentImage, pin: context?.parentPin } : undefined}
            notesById={lookup.notesById}
            mapsById={mapsById}
            titleOf={lookup.titleOf}
            targetOptions={targetOptions}
            mapLocationTitle={mapLocation ? mapLocation.title || 'Untitled' : undefined}
            leaving={leaving}
            onZoomOut={parent ? () => goToMap(parent.id, 'out') : undefined}
            onFollowPin={followPin}
            onCreateNote={createNoteTarget}
            onCreateMap={createMapTarget}
          />
        )}

        {detailsOpen ? (
          <aside className="map-details side-panel" aria-label="Map details">
            <div className="side-panel-header">
              <span className="field-label">Location</span>
              <PanelHideButton side="right" label="map details" onHide={() => setDetailsOpen(false)} />
            </div>
            {mapLocation ? (
              <LocationPanel location={mapLocation} lookup={lookup} currentMapId={map.id} />
            ) : (
              <div className="field">
                <label htmlFor="map-location" className="field-hint">
                  None. Set as map of location note:
                </label>
                <LinkFieldInput
                  id="map-location"
                  kind="note"
                  value={undefined}
                  options={locationOptions}
                  templates={['location']}
                  onCreate={createLocation}
                  onChange={(ref) => {
                    if (ref) action.run(() => assignLocation(ref.id));
                  }}
                />
              </div>
            )}
            <div className="field map-parent-field">
              <label htmlFor="map-parent">Zoom out to</label>
              <select
                id="map-parent"
                value={map.primaryParentMapId ?? ''}
                onChange={(event) => {
                  const primaryParentMapId = event.target.value === '' ? undefined : event.target.value;
                  action.run(() => updateMap(map.id, { primaryParentMapId }));
                }}
              >
                <option value="">
                  Automatic{parent && !map.primaryParentMapId ? ` (${parent.title || 'Untitled'})` : ''}
                </option>
                {maps
                  .filter((other) => other.id !== map.id)
                  .map((other) => (
                    <option key={other.id} value={other.id}>
                      {other.title || 'Untitled'}
                    </option>
                  ))}
                {primaryParentMissing && <option value={map.primaryParentMapId}>{DELETED_LABEL.map}</option>}
              </select>
              <p className="field-hint">Automatic uses the first map (by title) with a pin to this one.</p>
            </div>
            <BacklinksPanel target={{ kind: 'map', id: map.id }} notesById={lookup.notesById} mapsById={mapsById} />
          </aside>
        ) : (
          <PanelRail
            side="right"
            label={mapLocation ? mapLocation.title || 'Untitled' : 'Map details'}
            onShow={() => setDetailsOpen(true)}
          />
        )}
      </div>
    </div>
  );
}

/**
 * Stands in for the map while it loads (usually a moment), showing what was
 * on screen before so nothing flashes: the map just left, or, coming back
 * from a note shown over this map, this map blurred as the note had it.
 */
function MapLoading({ mapId }: { mapId: string }) {
  const transition = peekMapTransition({ kind: 'map', id: mapId });
  const mapView = transition?.mapView;
  const backFromNote = transition?.from.kind === 'note' && mapView?.mapId === mapId;
  const fromMap = transition?.from.kind === 'map' && mapView?.mapId === transition.from.id;
  const bubbleMapId = transition?.direction === 'in' && transition.bubble ? mapId : undefined;
  const image = useMapImage(backFromNote ? mapId : undefined);
  return (
    <div className="map-loading" aria-busy="true" aria-label="Loading map">
      {backFromNote && image && <MapBackdrop image={image} sameAs={mapView} />}
      {fromMap && (
        <MapGhost
          screen={mapView}
          towards={transition.pin?.mapId === mapView.mapId ? transition.pin : undefined}
          bubbleMapId={bubbleMapId}
        />
      )}
    </div>
  );
}
