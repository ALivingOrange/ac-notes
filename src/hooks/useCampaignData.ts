import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { getCampaign, getCampaignToOpen } from '../db/campaigns';
import { listMaps } from '../db/maps';
import { listNotes } from '../db/notes';
import type { Campaign, CampaignMap, Note } from '../db/schema';
import { mapOption, noteOption, type LinkOption } from '../lib/linkOptions';
import { makeTitleLookup, type TitleLookup } from '../lib/noteSummary';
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

/**
 * Every note and map in the campaign, plus the lookups the editor and
 * renderer need. Built once per change, so components don't rebuild them.
 */
export interface NoteLookup {
  /** Sorted by title. */
  notes: Note[];
  notesById: Map<string, Note>;
  /** Sorted by title. */
  maps: CampaignMap[];
  mapsById: Map<string, CampaignMap>;
  /** The current title of a linked note or map. */
  titleOf: TitleLookup;
  /** The notes and maps as options for pick lists (in the same order). */
  noteOptions: LinkOption[];
  mapOptions: LinkOption[];
  /** Resolves `[[Name]]` against note titles, map titles, and note aliases. */
  nameIndex: NameIndex;
}

/** Live view of the campaign's notes (and the given maps); undefined while the first load runs. */
export function useNoteLookup(campaignId: string, maps: CampaignMap[]): NoteLookup | undefined {
  const notes = useLiveQuery(() => listNotes(campaignId), [campaignId]);
  return useMemo(() => {
    if (!notes) return undefined;
    const notesById = new Map(notes.map((note) => [note.id, note]));
    const mapsById = new Map(maps.map((map) => [map.id, map]));
    return {
      notes,
      notesById,
      maps,
      mapsById,
      titleOf: makeTitleLookup(notesById, mapsById),
      noteOptions: notes.map(noteOption),
      mapOptions: maps.map(mapOption),
      nameIndex: buildNameIndex(notes, maps),
    };
  }, [notes, maps]);
}

// Stable while the maps load, so the lookup above isn't rebuilt on every render.
const NO_MAPS: CampaignMap[] = [];

export function useMaps(campaignId: string): CampaignMap[] {
  return useLiveQuery(() => listMaps(campaignId), [campaignId], NO_MAPS);
}
