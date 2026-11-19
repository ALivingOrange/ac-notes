import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { recordRecentNote } from '../../db/campaigns';
import { getNote } from '../../db/notes';
import type { Note, Pin } from '../../db/schema';
import { isInSession, type SessionItem } from '../../lib/sessionLog';
import type { NoteLookup } from '../../hooks/useCampaignData';
import { OVERSCROLL_PX, WHEEL_GESTURE_GAP_MS, wheelPixels } from '../../hooks/useMapGestures';
import { useCloseShortcut } from '../../hooks/useCloseShortcut';
import { useMapImage } from '../../hooks/useMapImage';
import { usePanelOpen } from '../../hooks/usePreference';
import { useSettings } from '../../hooks/useSettings';
import { locationIdOfNote } from '../../lib/automation';
import {
  clearMapTransition,
  peekMapTransition,
  prefersReducedMotion,
  startMapTransition,
  type MapScreenView,
} from '../../lib/mapTransition';
import { percentToViewport, type Point } from '../../lib/mapView';
import { goHome, leaveDeletedNote, openMap } from '../../lib/routes';
import { LEAVE_ANIMATION_MS } from '../../lib/styleConstants';
import { OtherCampaignMessage } from '../common/OtherCampaignMessage';
import { PanelHideButton, PanelRail } from '../layout/PanelToggle';
import { MapBackdrop } from '../maps/MapBackdrop';
import { LocationPanel } from './LocationPanel';
import { NoteEditor } from './NoteEditor';

interface NotePageProps {
  noteId: string;
  /** The open campaign. */
  campaignId: string;
  onSwitchCampaign: (campaignId: string) => void;
  lookup: NoteLookup;
  favoriteNoteIds: readonly string[];
  activeSessionId: string | undefined;
  /** The active session note, for the bookmark. */
  session: Note | undefined;
  sessionItems: SessionItem[];
}

/** True if scrolling down at `target` would still scroll it or something around it, up to and including `scroller`. */
function canScrollDown(target: EventTarget | null, scroller: HTMLElement): boolean {
  let element = target instanceof Element ? target : null;
  while (element && scroller.contains(element)) {
    const overflowY = getComputedStyle(element).overflowY;
    const scrolls = overflowY === 'auto' || overflowY === 'scroll';
    if (scrolls && element.scrollHeight - element.scrollTop - element.clientHeight > 1) return true;
    element = element.parentElement;
  }
  return false;
}

/** Mount with `key={noteId}`. */
export function NotePage({
  noteId,
  campaignId,
  onSwitchCampaign,
  lookup,
  favoriteNoteIds,
  activeSessionId,
  session,
  sessionItems,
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

  // The close shortcut goes home; a note opened from a pin goes back to its map instead (in NoteOverMap).
  useCloseShortcut(fromPin ? undefined : goHome);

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
        <p>It may have been deleted.</p>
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
      favorite={favoriteNoteIds.includes(note.id)}
      sessionActive={activeSessionId === note.id}
      session={session}
      inSession={isInSession(sessionItems, { kind: 'note', id: note.id })}
      // Like closing: back to the map of the pin it was opened from, else to the page before it.
      onDeleted={fromPin ? () => openMap(fromPin.pin.mapId) : () => leaveDeletedNote(note.id)}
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
 * So does the close shortcut, and scrolling down past the end of the note, like scrolling out past a
 * map's farthest zoom (unless the Maps setting is off). The scroll that reaches
 * the end doesn't count: going on needs a pause, so reading to the end never
 * leaves by accident.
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
  const scrollerRef = useRef<HTMLDivElement>(null);
  /** 0–1: how close scrolling past the end of the note is to going back to the map. */
  const [overscroll, setOverscroll] = useState(0);
  const scrollNavigation = useSettings().maps.scrollNavigation;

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
    // eslint-disable-next-line react-hooks/set-state-in-effect -- measuring the DOM before paint is what layout effects are for
    if (hasCard) setCardOrigin(pinInCard());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pinInCard reads the latest props and DOM; these are the things that change its answer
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
    window.setTimeout(() => openMap(pin.mapId), LEAVE_ANIMATION_MS); // the note pops away first
  }

  // The latest zoomOut, so the wheel listener isn't re-attached on every render.
  const zoomOutRef = useRef(zoomOut);
  useEffect(() => {
    zoomOutRef.current = zoomOut;
  });
  useCloseShortcut(zoomOut);

  // Scrolling down past the end of the note builds up towards going back to the map.
  // Attached by hand because React's wheel listener can't call preventDefault.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !scrollNavigation) return;
    let amount = 0;
    let lastTime = 0;
    /** Set once this scroll gesture has scrolled the note, so it stops at the end instead of going on. */
    let scrolledNote = false;
    let resetTimer = 0;

    function reset() {
      window.clearTimeout(resetTimer);
      amount = 0;
      setOverscroll(0);
    }

    const handleWheel = (event: WheelEvent) => {
      if (event.timeStamp - lastTime > WHEEL_GESTURE_GAP_MS) {
        amount = 0;
        scrolledNote = false;
      }
      lastTime = event.timeStamp;
      const delta = wheelPixels(event, scroller.clientHeight);
      if (delta === 0) return;
      if (delta < 0 || canScrollDown(event.target, scroller)) {
        scrolledNote = true;
        if (amount > 0) reset();
        return;
      }
      event.preventDefault();
      if (scrolledNote) return;
      amount += delta;
      window.clearTimeout(resetTimer);
      if (amount >= OVERSCROLL_PX) {
        // The card stays shrunk; popping back into the pin starts from there.
        zoomOutRef.current();
        return;
      }
      setOverscroll(amount / OVERSCROLL_PX);
      resetTimer = window.setTimeout(reset, WHEEL_GESTURE_GAP_MS);
    };

    scroller.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      scroller.removeEventListener('wheel', handleWheel);
      window.clearTimeout(resetTimer);
    };
  }, [scrollNavigation]);

  let cardClass = 'note-over-map-card';
  if (leaving) cardClass += ' note-popping-out';
  else if (entering) cardClass += ' note-popping-in';

  return (
    <div className="note-over-map">
      {image && <MapBackdrop image={image} center={pin} sameAs={mapView} />}
      <div
        ref={scrollerRef}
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
            style={{
              transformOrigin: cardOrigin && `${cardOrigin.x}px ${cardOrigin.y}px`,
              // Shrinks towards the pin as scrolling past the end builds up, like the map does.
              transform: overscroll > 0 ? `scale(${1 - overscroll * 0.12})` : undefined,
            }}
            onAnimationEnd={() => setEntering(false)}
          >
            {children}
          </div>
        )}
      </div>
    </div>
  );
}
