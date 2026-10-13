// Campaign repository. A campaign also keeps the sidebar's favorites and
// recently opened notes.

import { db, newId, type Campaign } from './schema';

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
  return campaigns.sort(
    (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id),
  );
}

/**
 * The campaign the app opens: the first one by name, or a new "My Campaign"
 * if there are none yet. Safe to call twice at once (the transaction makes the
 * second call see the first call's campaign).
 */
export async function getOrCreateFirstCampaign(): Promise<Campaign> {
  return db.transaction('rw', db.campaigns, async () => {
    const [first] = await listCampaigns();
    return first ?? createCampaign('My Campaign');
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
 * Takes a deleted note out of the favorites and recents. Must run inside a
 * transaction over campaigns.
 */
export async function forgetNote(campaignId: string, noteId: string): Promise<void> {
  const campaign = await db.campaigns.get(campaignId);
  if (!campaign) return;
  await db.campaigns.put({
    ...campaign,
    favoriteNoteIds: campaign.favoriteNoteIds.filter((id) => id !== noteId),
    recentNoteIds: campaign.recentNoteIds.filter((id) => id !== noteId),
  });
}
