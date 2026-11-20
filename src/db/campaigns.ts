// Campaign repository. A campaign also keeps the sidebar's favorites and
// recently opened notes.

import { compareNames } from '../lib/compare';
import { db } from './database';
import { deleteLinksForSource } from './linkIndex';
import { newId, type Campaign } from './schema';

/** How many recently opened notes a campaign remembers. */
export const RECENT_NOTES_LIMIT = 8;

export async function createCampaign(name: string): Promise<Campaign> {
  const campaign: Campaign = { id: newId(), name, favoriteNoteIds: [], recentNoteIds: [] };
  await db.campaigns.add(campaign);
  return campaign;
}

export function getCampaign(id: string): Promise<Campaign | undefined> {
  return db.campaigns.get(id);
}

/** All campaigns, sorted by name (case-insensitive). */
export async function listCampaigns(): Promise<Campaign[]> {
  const campaigns = await db.campaigns.toArray();
  return campaigns.sort((a, b) => compareNames(a.name, b.name) || a.id.localeCompare(b.id));
}

/**
 * The campaign the app opens: the first one by name, or a new "Untitled campaign"
 * if there are none yet. Safe to call twice at once (the transaction makes the
 * second call see the first call's campaign).
 */
export async function getOrCreateFirstCampaign(): Promise<Campaign> {
  return db.transaction('rw', db.campaigns, async () => {
    const [first] = await listCampaigns();
    return first ?? createCampaign('Untitled campaign');
  });
}

/** Applies `change` to the stored campaign and saves it, unless it returns the campaign unchanged. */
async function modifyCampaign(id: string, change: (campaign: Campaign) => Campaign): Promise<Campaign> {
  return db.transaction('rw', db.campaigns, async () => {
    const existing = await db.campaigns.get(id);
    if (!existing) throw new Error(`Campaign not found: ${id}`);
    const updated = change(existing);
    if (updated !== existing) await db.campaigns.put(updated);
    return updated;
  });
}

/**
 * The campaign the app opens: `preferredId` if that campaign still exists,
 * otherwise the first one by name (created if there are none).
 */
export async function getCampaignToOpen(preferredId: string | undefined): Promise<Campaign> {
  return db.transaction('rw', db.campaigns, async () => {
    const preferred = preferredId === undefined ? undefined : await db.campaigns.get(preferredId);
    return preferred ?? getOrCreateFirstCampaign();
  });
}

/** How many notes and maps a campaign holds, for confirmation messages. */
export async function countCampaignRecords(id: string): Promise<{ notes: number; maps: number }> {
  const [notes, maps] = await Promise.all([
    db.notes.where('campaignId').equals(id).count(),
    db.maps.where('campaignId').equals(id).count(),
  ]);
  return { notes, maps };
}

/**
 * Deletes a campaign and everything in it: its notes, its maps with their
 * pins, its images (maps' and notes'), and the links all of those made. Nothing outside the
 * campaign is touched. The UI asks the user to confirm first.
 */
export async function deleteCampaign(id: string): Promise<void> {
  await db.transaction('rw', db.tables, () => deleteCampaignRecords(id));
}

/** The body of deleteCampaign. Must run inside a transaction over every table. */
export async function deleteCampaignRecords(id: string): Promise<void> {
  const noteIds = await db.notes.where('campaignId').equals(id).primaryKeys();
  const maps = await db.maps.where('campaignId').equals(id).toArray();

  for (const noteId of noteIds) {
    await deleteLinksForSource('note', noteId);
  }
  for (const map of maps) {
    await deleteLinksForSource('map', map.id);
    await db.pins.where('mapId').equals(map.id).delete();
  }
  await db.images.where('campaignId').equals(id).delete();
  await db.maps.bulkDelete(maps.map((map) => map.id));
  await db.notes.bulkDelete(noteIds);
  await db.campaigns.delete(id);
}

export function renameCampaign(id: string, name: string): Promise<Campaign> {
  return modifyCampaign(id, (campaign) => ({ ...campaign, name }));
}

/** Moves the note to the front of the campaign's recent notes, dropping the oldest past the limit. */
export function recordRecentNote(campaignId: string, noteId: string): Promise<Campaign> {
  return modifyCampaign(campaignId, (campaign) => {
    if (campaign.recentNoteIds[0] === noteId) return campaign;
    const others = campaign.recentNoteIds.filter((id) => id !== noteId);
    return { ...campaign, recentNoteIds: [noteId, ...others].slice(0, RECENT_NOTES_LIMIT) };
  });
}

/** Stars or un-stars a note. Doing it twice has the same effect as once. */
export function setFavoriteNote(campaignId: string, noteId: string, favorite: boolean): Promise<Campaign> {
  return modifyCampaign(campaignId, (campaign) => {
    const isFavorite = campaign.favoriteNoteIds.includes(noteId);
    if (isFavorite === favorite) return campaign;
    const favoriteNoteIds = favorite
      ? [...campaign.favoriteNoteIds, noteId]
      : campaign.favoriteNoteIds.filter((id) => id !== noteId);
    return { ...campaign, favoriteNoteIds };
  });
}

/**
 * Starts a session: notes created from now on link to `sessionNoteId`. Pass
 * undefined to end it. Only one session is active at a time.
 */
export function setActiveSession(campaignId: string, sessionNoteId: string | undefined): Promise<Campaign> {
  return modifyCampaign(campaignId, (campaign) => {
    if (campaign.activeSessionId === sessionNoteId) return campaign;
    const updated = { ...campaign, activeSessionId: sessionNoteId };
    if (sessionNoteId === undefined) delete updated.activeSessionId;
    return updated;
  });
}

/**
 * Takes a deleted note out of the favorites and recents, and ends its session
 * if it was the active one. Must run inside a transaction over campaigns.
 */
export async function forgetNote(campaignId: string, noteId: string): Promise<void> {
  const campaign = await db.campaigns.get(campaignId);
  if (!campaign) return;
  const updated: Campaign = {
    ...campaign,
    favoriteNoteIds: campaign.favoriteNoteIds.filter((id) => id !== noteId),
    recentNoteIds: campaign.recentNoteIds.filter((id) => id !== noteId),
  };
  if (updated.activeSessionId === noteId) delete updated.activeSessionId;
  await db.campaigns.put(updated);
}
