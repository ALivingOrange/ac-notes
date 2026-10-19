import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState, type MouseEvent } from 'react';
import { getBacklinks } from '../db/linkIndex';
import { deleteMap, getMap, getMapContext, updateMap } from '../db/maps';
import { createNote } from '../db/notes';
import { listPinsForMap } from '../db/pins';
import { isLinkRef, TEMPLATE_LABELS, type CampaignMap, type LinkRef, type Pin, type TemplateType } from '../db/schema';
import { useAutosave } from '../hooks/useAutosave';
import type { NoteLookup } from '../hooks/useCampaignData';
import { useMapImage } from '../hooks/useMapImage';
import { locationOfMap } from '../lib/automation';
import { prefersReducedMotion, startMapTransition, type MapScreenView } from '../lib/mapTransition';
import { makeTitleLookup } from '../lib/noteSummary';
import { goHome, mapHref, noteHref, openMap, openNote } from '../lib/routes';
import { BacklinksPanel } from './BacklinksPanel';
import { MapViewer, type Leaving } from './MapViewer';
import { OtherCampaignMessage } from './OtherCampaignMessage';
import { SaveStatusText } from './SaveStatusText';
import { targetOptionId, type TargetOption } from './TargetSearch';

/** How long the old map takes to animate away before the next one opens. Keep in sync with index.css. */
const LEAVE_ANIMATION_MS = 180;

interface MapPageProps {
  mapId: string;
  /** The open campaign. */
  campaignId: string;
  onSwitchCampaign: (campaignId: string) => void;
  lookup: NoteLookup;
  /** Every map in the campaign, sorted by title. */
  maps: CampaignMap[];
  /** Opens the new-map dialog; `onCreated` runs with the new map if one is made. */
  onNewMap: (title: string, onCreated: (map: CampaignMap) => void) => void;
}

export function MapPage({ mapId, campaignId, onSwitchCampaign, lookup, maps, onNewMap }: MapPageProps) {
  const map = useLiveQuery(async () => (await getMap(mapId)) ?? null, [mapId]);

  if (map === undefined) return <p className="page-message">Loading…</p>;
  if (map === null) {
    return (
      <div className="page-message">
        <h1>Map not found</h1>
        <p>It may have been deleted. Links and pins to it show up as broken.</p>
      </div>
    );
  }
  if (map.campaignId !== campaignId) {
    const otherCampaignId = map.campaignId;
    return <OtherCampaignMessage kind="map" onOpenCampaign={() => onSwitchCampaign(otherCampaignId)} />;
  }
  return <MapEditor key={map.id} map={map} lookup={lookup} maps={maps} onNewMap={onNewMap} />;
}

interface MapEditorProps extends Omit<MapPageProps, 'mapId' | 'campaignId' | 'onSwitchCampaign'> {
  map: CampaignMap;
}

/** One map: breadcrumbs, title, the viewer, and a side panel with settings and backlinks. */
function MapEditor({ map, lookup, maps, onNewMap }: MapEditorProps) {
  const context = useLiveQuery(() => getMapContext(map.id), [map.id]);
  const pins = useLiveQuery(() => listPinsForMap(map.id), [map.id]);
  const image = useMapImage(map.id);
  const parent = context?.ancestors.at(-1);
  const parentImage = useMapImage(parent?.id);
  const [title, setTitle] = useState(map.title);
  const [leaving, setLeaving] = useState<Leaving>();

  const autosave = useAutosave(async (value: string) => {
    await updateMap(map.id, { title: value });
  });

  const mapsById = useMemo(() => new Map(maps.map((m) => [m.id, m])), [maps]);
  const titleOf = useMemo(() => makeTitleLookup(lookup.notesById, mapsById), [lookup.notesById, mapsById]);
  const targetOptions = useMemo<TargetOption[]>(() => {
    const noteOptions = lookup.notes.map((note): TargetOption => {
      const ref: LinkRef = { kind: 'note', id: note.id };
      return { id: targetOptionId(ref), ref, title: note.title, aliases: note.aliases, detail: TEMPLATE_LABELS[note.template] };
    });
    const mapOptions = maps
      .filter((other) => other.id !== map.id)
      .map((other): TargetOption => {
        const ref: LinkRef = { kind: 'map', id: other.id };
        return { id: targetOptionId(ref), ref, title: other.title, aliases: [], detail: 'Map' };
      });
    return [...noteOptions, ...mapOptions];
  }, [lookup.notes, maps, map.id]);

  /** Animates this map away, then opens the other map or note, which animates in. */
  function goTo(target: LinkRef, nextLeaving: Leaving, pin?: Pin, mapView?: MapScreenView) {
    if (leaving) return;
    const direction = nextLeaving.direction === 'out' ? 'out' : 'in';
    startMapTransition({ direction, from: { kind: 'map', id: map.id }, to: target, pin, mapView });
    void autosave.flush();
    const open = () => (target.kind === 'note' ? openNote(target.id) : openMap(target.id));
    if (prefersReducedMotion()) {
      open();
      return;
    }
    setLeaving(nextLeaving);
    window.setTimeout(open, LEAVE_ANIMATION_MS);
  }

  function goToMap(targetId: string, nextLeaving: Leaving) {
    goTo({ kind: 'map', id: targetId }, nextLeaving);
  }

  function followPin(pin: Pin, screen: MapScreenView) {
    if (isLinkRef(pin.target) && pin.target.kind === 'note') {
      // The map stays put and blurs; the note pops up over it.
      goTo(pin.target, { direction: 'under' }, pin, screen);
    } else if (isLinkRef(pin.target)) {
      goTo(pin.target, { direction: 'in', towards: pin }, pin);
    } else {
      window.open(pin.target.url, '_blank', 'noopener,noreferrer');
    }
  }

  function followBreadcrumb(event: MouseEvent, ancestorId: string) {
    // Plain clicks animate; Ctrl/middle clicks keep the browser's behavior.
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    goToMap(ancestorId, { direction: 'out' });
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
    const sources = new Set((await getBacklinks('map', map.id)).map((link) => link.sourceId));
    sources.delete(map.id);
    const pinCount = pins?.length ?? 0;
    const name = title.trim() || 'Untitled';
    const pinWarning =
      pinCount > 0 ? `\n\nIts ${pinCount === 1 ? 'pin' : `${pinCount} pins`} will be deleted too. ` +
        'The notes and maps they point at are kept.' : '';
    const linkWarning =
      sources.size > 0
        ? `\n\n${sources.size} ${sources.size === 1 ? 'note or map links' : 'notes or maps link'} here. ` +
          'Those links will show as broken.'
        : '';
    if (!window.confirm(`Delete the map “${name}”?${pinWarning}${linkWarning}`)) return;

    autosave.cancel();
    await autosave.flush(); // wait for a save that is already running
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
        <button type="button" className="danger-button" onClick={() => void handleDelete()}>
          Delete
        </button>
      </header>

      <div className="map-body">
        {image === undefined || pins === undefined ? (
          <p className="page-message">Loading…</p>
        ) : image === null ? (
          <div className="page-message">
            <h1>Can’t show this map</h1>
            <p>Its image is missing or the browser can’t display it.</p>
          </div>
        ) : (
          <MapViewer
            map={map}
            image={image}
            pins={pins}
            parent={parent ? { image: parentImage, pin: context?.parentPin } : undefined}
            notesById={lookup.notesById}
            mapsById={mapsById}
            titleOf={titleOf}
            targetOptions={targetOptions}
            mapLocationTitle={mapLocation ? mapLocation.title || 'Untitled' : undefined}
            leaving={leaving}
            onZoomOut={parent ? () => goToMap(parent.id, { direction: 'out' }) : undefined}
            onFollowPin={followPin}
            onCreateNote={createNoteTarget}
            onCreateMap={createMapTarget}
          />
        )}

        <aside className="map-details">
          <div className="field">
            <label htmlFor="map-parent">Zoom out to</label>
            <select
              id="map-parent"
              value={map.primaryParentMapId ?? ''}
              onChange={(event) =>
                void updateMap(map.id, { primaryParentMapId: event.target.value === '' ? undefined : event.target.value })
              }
            >
              <option value="">Automatic{parent && !map.primaryParentMapId ? ` (${parent.title || 'Untitled'})` : ''}</option>
              {maps
                .filter((other) => other.id !== map.id)
                .map((other) => (
                  <option key={other.id} value={other.id}>
                    {other.title || 'Untitled'}
                  </option>
                ))}
              {primaryParentMissing && <option value={map.primaryParentMapId}>Missing map (deleted)</option>}
            </select>
            <p className="field-hint">
              Automatic uses the first map (by title) with a pin to this one.
            </p>
          </div>
          <div className="field">
            <span className="field-label">Location</span>
            {mapLocation ? (
              <a className="link-chip" href={noteHref(mapLocation.id)}>
                {mapLocation.title || 'Untitled'}
              </a>
            ) : (
              <span className="muted">None</span>
            )}
            <p className="field-hint">
              {mapLocation
                ? 'Notes created from pins here start out in this location.'
                : 'Set this map as a location’s Region map, and notes created from pins here will start out there.'}
            </p>
          </div>
          <BacklinksPanel target={{ kind: 'map', id: map.id }} notesById={lookup.notesById} mapsById={mapsById} />
        </aside>
      </div>
    </div>
  );
}
