import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { recordRecentNote } from '../db/campaigns';
import { getNote } from '../db/notes';
import type { CampaignMap, Note, Pin } from '../db/schema';
import type { NoteLookup } from '../hooks/useCampaignData';
import { useMapImage } from '../hooks/useMapImage';
import { usePanelOpen } from '../hooks/usePreference';
import { locationIdOfNote } from '../lib/automation';
import {
  clearMapTransition,
  peekMapTransition,
  prefersReducedMotion,
  startMapTransition,
  type MapScreenView,
} from '../lib/mapTransition';
import { percentToViewport, type Point } from '../lib/mapView';
import { openMap } from '../lib/routes';
import { LocationPanel } from './LocationPanel';
import { MapBackdrop } from './MapBackdrop';
import { NoteEditor } from './NoteEditor';
import { OtherCampaignMessage } from './OtherCampaignMessage';
import { PanelHideButton, PanelRail } from './PanelToggle';

/** How long the note takes to pop away before its map opens. Keep in sync with index.css. */
const LEAVE_ANIMATION_MS = 180;

interface NotePageProps {
  noteId: string;
  /** The open campaign. */
  campaignId: string;
  onSwitchCampaign: (campaignId: string) => void;
  lookup: NoteLookup;
  maps: CampaignMap[];
  favoriteNoteIds: readonly string[];
  activeSessionId: string | undefined;
}

/** Mount with `key={noteId}`. */
export function NotePage({
  noteId,
  campaignId,
  onSwitchCampaign,
  lookup,
  maps,
  favoriteNoteIds,
  activeSessionId,
}: NotePageProps) {
  // Opened by clicking a pin: remember the pin (and how its map was drawn), so the note shows over its map.
  const [fromPin] = useState(() => {
    const transition = peekMapTransition({ kind: 'note', id: noteId });
    return transition?.pin ? { pin: transition.pin, mapView: transition.mapView } : undefined;
  });
  useEffect(() => clearMapTransition(), []);

  // Read the note directly (not from `lookup`), so a note that was just
  // created opens immediately instead of waiting for the list to refresh.
  const note = useLiveQuery(async () => (await getNote(noteId)) ?? null, [noteId]);

  // Once the note is found, it goes to the top of the sidebar's recent list.
  const foundId = note?.campaignId === campaignId ? note.id : undefined;
  useEffect(() => {
    if (foundId) void recordRecentNote(campaignId, foundId);
  }, [foundId, campaignId]);

  if (note === undefined) {
    // Opened from a pin: show the blurred map right away; the note pops up once it loads.
    if (fromPin) {
      return <NoteLayout main={<NoteOverMap noteId={noteId} pin={fromPin.pin} mapView={fromPin.mapView} />} />;
    }
    return <p className="page-message">Loading…</p>;
  }
  if (note === null) {
    return (
      <div className="page-message">
        <h1>Note not found</h1>
        <p>It may have been deleted. Links to it show up as broken.</p>
      </div>
    );
  }
  if (note.campaignId !== campaignId) {
    const otherCampaignId = note.campaignId;
    return <OtherCampaignMessage kind="note" onOpenCampaign={() => onSwitchCampaign(otherCampaignId)} />;
  }
  const editor = (
    <NoteEditor
      key={note.id}
      note={note}
      lookup={lookup}
      maps={maps}
      favorite={favoriteNoteIds.includes(note.id)}
      sessionActive={activeSessionId === note.id}
    />
  );
  const locationId = locationIdOfNote(note);
  const location = locationId === undefined ? undefined : lookup.notesById.get(locationId);
  return (
    <NoteLayout
      main={
        fromPin ? (
          <NoteOverMap noteId={note.id} pin={fromPin.pin} mapView={fromPin.mapView}>
            {editor}
          </NoteOverMap>
        ) : (
          editor
        )
      }
      side={location && <LocationSidePanel location={location} lookup={lookup} />}
    />
  );
}

/**
 * The note, with an optional panel on its right. The same elements are used
 * with or without the panel (and while loading), so the editor isn't remounted
 * when a location is picked.
 */
function NoteLayout({ main, side }: { main: ReactNode; side?: ReactNode }) {
  return (
    <div className="note-layout">
      <div className="note-layout-main">{main}</div>
      {side}
    </div>
  );
}

/** The location a note is in, beside it. Hidden (as a thin strip) until the user shows it. */
function LocationSidePanel({ location, lookup }: { location: Note; lookup: NoteLookup }) {
  const [open, setOpen] = usePanelOpen('noteLocationPanel', false);
  const title = location.title || 'Untitled';
  if (!open) return <PanelRail side="right" label={title} onShow={() => setOpen(true)} />;
  return (
    <aside className="note-location side-panel" aria-label="Location">
      <div className="side-panel-header">
        <span className="field-label">Location</span>
        <PanelHideButton side="right" label="location" onHide={() => setOpen(false)} />
      </div>
      <LocationPanel location={location} lookup={lookup} />
    </aside>
  );
}

interface NoteOverMapProps {
  noteId: string;
  /** The pin the note was opened from. */
  pin: Pin;
  /** How the map was drawn when the pin was clicked; without it the backdrop centers on the pin. */
  mapView: MapScreenView | undefined;
  /** The note; without it (still loading) only the map is shown. */
  children?: ReactNode;
}

/**
 * A note opened from a map pin: the note pops up as a card out of the pin,
 * over its map, which stays where it was on screen, blurred. Clicking the
 * blurred border shrinks the note back into the pin and goes back to the map.
 */
function NoteOverMap({ noteId, pin, mapView, children }: NoteOverMapProps) {
  const image = useMapImage(pin.mapId);
  const [entering, setEntering] = useState(() => !prefersReducedMotion());
  const [leaving, setLeaving] = useState(false);
  /** Set when a press started on the border itself, so a text selection dragged out of the note doesn't count. */
  const pressedBorderRef = useRef(false);
  const cardRef = useRef<HTMLDivElement>(null);
  /** Where the pin is, in the card's own pixels: the card grows out of it and shrinks back into it. */
  const [cardOrigin, setCardOrigin] = useState<Point>();

  /** The pin's position relative to the card, or undefined if it isn't known. */
  function pinInCard(): Point | undefined {
    const card = cardRef.current;
    const scroller = card?.parentElement;
    if (!card || !scroller || !image || !mapView) return undefined;
    const pinInViewport = percentToViewport(pin, image, mapView.view);
    // offsetLeft/Top ignore the card's own (animated) transform, unlike getBoundingClientRect.
    const scrollerRect = scroller.getBoundingClientRect();
    const cardX = scrollerRect.left + card.offsetLeft - scroller.scrollLeft;
    const cardY = scrollerRect.top + card.offsetTop - scroller.scrollTop;
    return { x: mapView.viewportAt.x + pinInViewport.x - cardX, y: mapView.viewportAt.y + pinInViewport.y - cardY };
  }

  // Measured before the first paint, once the card and the map image are there.
  const hasCard = Boolean(children);
  useLayoutEffect(() => {
    if (hasCard) setCardOrigin(pinInCard());
    // pinInCard reads the latest props and DOM; these are the things that change its answer.
  }, [hasCard, image, mapView]);

  function zoomOut() {
    if (leaving) return;
    setCardOrigin(pinInCard()); // the note may have been scrolled
    startMapTransition({
      direction: 'out',
      from: { kind: 'note', id: noteId },
      to: { kind: 'map', id: pin.mapId },
      pin,
      mapView,
    });
    if (prefersReducedMotion()) {
      openMap(pin.mapId);
      return;
    }
    setLeaving(true);
    window.setTimeout(() => openMap(pin.mapId), LEAVE_ANIMATION_MS);
  }

  let cardClass = 'note-over-map-card';
  if (leaving) cardClass += ' note-popping-out';
  else if (entering) cardClass += ' note-popping-in';

  return (
    <div className="note-over-map">
      {image && <MapBackdrop image={image} center={pin} sameAs={mapView} />}
      <div
        className="note-over-map-scroll"
        onPointerDown={(event) => {
          pressedBorderRef.current = event.target === event.currentTarget;
        }}
        onClick={(event) => {
          if (pressedBorderRef.current && event.target === event.currentTarget) zoomOut();
        }}
      >
        {children && (
          <div
            ref={cardRef}
            className={cardClass}
            style={cardOrigin && { transformOrigin: `${cardOrigin.x}px ${cardOrigin.y}px` }}
            onAnimationEnd={() => setEntering(false)}
          >
            {children}
          </div>
        )}
      </div>
    </div>
  );
}
