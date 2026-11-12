import type { ReactNode } from 'react';
import type { LinkRef } from '../../db/schema';
import type { NoteLookup } from '../../hooks/useCampaignData';
import { MapPreview } from '../maps/MapPreview';
import { NotePreview } from './NotePreview';

/** What a hover card shows for a link in a note body; null if the target was deleted. */
export function linkPreview(target: LinkRef, lookup: NoteLookup): ReactNode {
  if (target.kind === 'map') {
    const linked = lookup.mapsById.get(target.id);
    return linked ? <MapPreview map={linked} /> : null;
  }
  const linked = lookup.notesById.get(target.id);
  return linked ? (
    <NotePreview note={linked} notesById={lookup.notesById} mapsById={lookup.mapsById} titleOf={lookup.titleOf} />
  ) : null;
}
