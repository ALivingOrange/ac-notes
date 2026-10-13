import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { getCampaign, getCampaignToOpen } from '../db/campaigns';
import { listMaps } from '../db/maps';
import { listNotes } from '../db/notes';
import type { Campaign, CampaignMap, Note } from '../db/schema';
import { buildNameIndex, type NameIndex } from '../lib/wikilinks';

/**
 * The campaign to show: `preferredId` if it exists, else the first one. Or an
 * error if the database can't be opened.
 */
export function useCampaign(preferredId: string | undefined): { campaign?: Campaign; error?: Error } {
  const [state, setState] = useState<{ campaign?: Campaign; error?: Error }>({});
  useEffect(() => {
    let cancelled = false;
    getCampaignToOpen(preferredId).then(
      (campaign) => {
        if (!cancelled) setState({ campaign });
      },
      (error: unknown) => {
        if (!cancelled) setState({ error: error instanceof Error ? error : new Error(String(error)) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [preferredId]);
  return state;
}

/** Live view of a campaign (its name, favorites, and recents), starting from `initial`. */
export function useLiveCampaign(initial: Campaign): Campaign {
  return useLiveQuery(() => getCampaign(initial.id), [initial.id]) ?? initial;
}

/** Every note in the campaign, plus the lookups the editor and renderer need. */
export interface NoteLookup {
  /** Sorted by title. */
  notes: Note[];
  notesById: Map<string, Note>;
  nameIndex: NameIndex;
}

/** Live view of the campaign's notes; undefined while the first load runs. */
export function useNoteLookup(campaignId: string): NoteLookup | undefined {
  const notes = useLiveQuery(() => listNotes(campaignId), [campaignId]);
  return useMemo(
    () => notes && { notes, notesById: new Map(notes.map((note) => [note.id, note])), nameIndex: buildNameIndex(notes) },
    [notes],
  );
}

export function useMaps(campaignId: string): CampaignMap[] {
  return useLiveQuery(() => listMaps(campaignId), [campaignId], []);
}
