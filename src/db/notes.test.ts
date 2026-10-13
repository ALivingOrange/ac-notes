import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCampaign } from './campaigns';
import { getBacklinks, getOutgoingLinks, setLinksForSource } from './linkIndex';
import { createNote, deleteNote, getNote, listNotes, updateNote } from './notes';

describe('notes repository', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates, reads, updates, and lists notes by campaign', async () => {
    // Fake only Date so IndexedDB's own timers keep running.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));

    const campaign = await createCampaign('Waterdeep');
    const otherCampaign = await createCampaign('Elsewhere');
    const volo = await createNote({
      campaignId: campaign.id,
      title: 'Volo',
      template: 'npc',
      aliases: ['Volothamp'],
      fields: { status: 'Alive', location: { kind: 'note', id: 'some-location' } },
    });
    await createNote({ campaignId: campaign.id, title: 'alley', template: 'blank' });
    await createNote({ campaignId: otherCampaign.id, title: 'Not in Waterdeep', template: 'blank' });

    expect(await getNote(volo.id)).toEqual(volo);
    expect(volo.body).toBe('');

    vi.setSystemTime(new Date('2026-01-01T10:05:00Z'));
    const updated = await updateNote(volo.id, { title: 'Volothamp Geddarm', body: 'Writes guidebooks.' });

    expect(updated.title).toBe('Volothamp Geddarm');
    expect(updated.aliases).toEqual(['Volothamp']);
    expect(updated.createdAt).toBe(volo.createdAt);
    expect(updated.updatedAt).toBeGreaterThan(volo.updatedAt);
    expect(await getNote(volo.id)).toEqual(updated);

    const titles = (await listNotes(campaign.id)).map((note) => note.title);
    expect(titles).toEqual(['alley', 'Volothamp Geddarm']);
  });

  it('deleting a note removes its outgoing links but keeps links pointing at it', async () => {
    const campaign = await createCampaign('Waterdeep');
    const tavern = await createNote({ campaignId: campaign.id, title: 'Yawning Portal', template: 'location' });
    const durnan = await createNote({ campaignId: campaign.id, title: 'Durnan', template: 'npc' });
    await setLinksForSource('note', tavern.id, [{ targetKind: 'note', targetId: durnan.id, via: 'wikilink' }]);
    await setLinksForSource('note', durnan.id, [{ targetKind: 'note', targetId: tavern.id, via: 'field' }]);

    await deleteNote(tavern.id);

    expect(await getNote(tavern.id)).toBeUndefined();
    expect(await getOutgoingLinks('note', tavern.id)).toEqual([]);
    // Durnan still links to the deleted note; the UI will show that link as broken.
    expect(await getBacklinks('note', tavern.id)).toEqual([
      { sourceKind: 'note', sourceId: durnan.id, targetKind: 'note', targetId: tavern.id, via: 'field' },
    ]);
  });
});
