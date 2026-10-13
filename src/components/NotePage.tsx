import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect } from 'react';
import { recordRecentNote } from '../db/campaigns';
import { getNote } from '../db/notes';
import type { CampaignMap } from '../db/schema';
import type { NoteLookup } from '../hooks/useCampaignData';
import { NoteEditor } from './NoteEditor';

interface NotePageProps {
  noteId: string;
  lookup: NoteLookup;
  maps: CampaignMap[];
  favoriteNoteIds: readonly string[];
}

export function NotePage({ noteId, lookup, maps, favoriteNoteIds }: NotePageProps) {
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
  return (
    <NoteEditor
      key={note.id}
      note={note}
      lookup={lookup}
      maps={maps}
      favorite={favoriteNoteIds.includes(note.id)}
    />
  );
}
