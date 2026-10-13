import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { recordRecentNote } from '../db/campaigns';
import { getNote } from '../db/notes';
import type { CampaignMap, Pin } from '../db/schema';
import type { NoteLookup } from '../hooks/useCampaignData';
import { useMapImage } from '../hooks/useMapImage';
import { clearMapTransition, peekMapTransition, prefersReducedMotion, startMapTransition } from '../lib/mapTransition';
import { openMap } from '../lib/routes';
import { MapBackdrop } from './MapBackdrop';
import { NoteEditor } from './NoteEditor';

/** How long the note takes to animate away before its map opens. Keep in sync with index.css. */
const LEAVE_ANIMATION_MS = 180;

interface NotePageProps {
  noteId: string;
  lookup: NoteLookup;
  maps: CampaignMap[];
  favoriteNoteIds: readonly string[];
}

/** Mount with `key={noteId}`. */
export function NotePage({ noteId, lookup, maps, favoriteNoteIds }: NotePageProps) {
  // Opened by clicking a pin: remember the pin, so the note shows over its map.
  const [fromPin] = useState(() => peekMapTransition({ kind: 'note', id: noteId })?.pin);
  useEffect(() => clearMapTransition(), []);

  // Read the note directly (not from `lookup`), so a note that was just
  // created opens immediately instead of waiting for the list to refresh.
  const note = useLiveQuery(async () => (await getNote(noteId)) ?? null, [noteId]);

  // Once the note is found, it goes to the top of the sidebar's recent list.
  const foundId = note?.id;
  const campaignId = note?.campaignId;
  useEffect(() => {
    if (foundId && campaignId) void recordRecentNote(campaignId, foundId);
  }, [foundId, campaignId]);

  if (note === undefined) return <p className="page-message">Loading…</p>;
  if (note === null) {
    return (
      <div className="page-message">
        <h1>Note not found</h1>
        <p>It may have been deleted. Links to it show up as broken.</p>
      </div>
    );
  }
  const editor = (
    <NoteEditor
      key={note.id}
      note={note}
      lookup={lookup}
      maps={maps}
      favorite={favoriteNoteIds.includes(note.id)}
    />
  );
  return fromPin ? (
    <NoteOverMap noteId={note.id} pin={fromPin}>
      {editor}
    </NoteOverMap>
  ) : (
    editor
  );
}

interface NoteOverMapProps {
  noteId: string;
  /** The pin the note was opened from. */
  pin: Pin;
  children: ReactNode;
}

/**
 * A note opened from a map pin: the note zooms in as a card over its map,
 * which is drawn blurred and centered on the pin. Clicking the blurred border
 * zooms back out to the map.
 */
function NoteOverMap({ noteId, pin, children }: NoteOverMapProps) {
  const image = useMapImage(pin.mapId);
  const [entering, setEntering] = useState(() => !prefersReducedMotion());
  const [leaving, setLeaving] = useState(false);
  /** Set when a press started on the border itself, so a text selection dragged out of the note doesn't count. */
  const pressedBorderRef = useRef(false);

  function zoomOut() {
    if (leaving) return;
    startMapTransition({ direction: 'out', from: { kind: 'note', id: noteId }, to: { kind: 'map', id: pin.mapId }, pin });
    if (prefersReducedMotion()) {
      openMap(pin.mapId);
      return;
    }
    setLeaving(true);
    window.setTimeout(() => openMap(pin.mapId), LEAVE_ANIMATION_MS);
  }

  let cardClass = 'note-over-map-card';
  if (leaving) cardClass += ' map-leaving-out';
  else if (entering) cardClass += ' map-entering-in';

  return (
    <div className="note-over-map">
      {image && <MapBackdrop image={image} center={pin} />}
      <div
        className="note-over-map-scroll"
        onPointerDown={(event) => {
          pressedBorderRef.current = event.target === event.currentTarget;
        }}
        onClick={(event) => {
          if (pressedBorderRef.current && event.target === event.currentTarget) zoomOut();
        }}
      >
        <div className={cardClass} onAnimationEnd={() => setEntering(false)}>
          {children}
        </div>
      </div>
    </div>
  );
}
