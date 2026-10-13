// Campaign repository.

import { db, newId, type Campaign } from './schema';

export async function createCampaign(name: string): Promise<Campaign> {
  const campaign: Campaign = { id: newId(), name };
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

export async function renameCampaign(id: string, name: string): Promise<Campaign> {
  return db.transaction('rw', db.campaigns, async () => {
    const existing = await db.campaigns.get(id);
    if (!existing) throw new Error(`Campaign not found: ${id}`);
    const updated: Campaign = { ...existing, name };
    await db.campaigns.put(updated);
    return updated;
  });
}
