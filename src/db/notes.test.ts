import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCampaign, getCampaign, recordRecentNote, setActiveSession, setFavoriteNote } from './campaigns';
import { buildNameIndex, toEditor, toStorage } from '../lib/wikilinks';
import { getAllLinks, getBacklinks, getOutgoingLinks, rebuildLinkIndex } from './linkIndex';
import { db } from './database';
import { createMap } from './maps';
import { createPin } from './pins';
import {
  createNote,
  createStubForLink,
  deleteNote,
  deleteNoteIfEmpty,
  getNote,
  listNotes,
  setSessionRelevant,
  restoreNote,
  setRegionMap,
  startNewSession,
  updateNote,
} from './notes';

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
    const durnan = await createNote({ campaignId: campaign.id, title: 'Durnan', template: 'npc' });
    const tavern = await createNote({
      campaignId: campaign.id,
      title: 'Yawning Portal',
      template: 'location',
      body: `Run by [[id:${durnan.id}]].`,
    });
    await updateNote(durnan.id, { fields: { location: { kind: 'note', id: tavern.id } } });
    expect(await getOutgoingLinks('note', tavern.id)).toHaveLength(1);

    await deleteNote(tavern.id);

    expect(await getNote(tavern.id)).toBeUndefined();
    expect(await getOutgoingLinks('note', tavern.id)).toEqual([]);
    // Durnan still links to the deleted note; the UI will show that link as broken.
    expect(await getBacklinks('note', tavern.id)).toEqual([
      { sourceKind: 'note', sourceId: durnan.id, targetKind: 'note', targetId: tavern.id, via: 'field' },
    ]);
  });

  it('restores a deleted note with its links, favorite, recent, and active session', async () => {
    const campaign = await createCampaign('Waterdeep');
    const city = await createNote({ campaignId: campaign.id, title: 'Waterdeep', template: 'location' });
    const other = await createNote({ campaignId: campaign.id, title: 'Other', template: 'session' });
    const session = await createNote({
      campaignId: campaign.id,
      title: 'Session 1',
      template: 'session',
      body: `In [[id:${city.id}]].`,
    });
    await setFavoriteNote(campaign.id, other.id, true);
    await setFavoriteNote(campaign.id, session.id, true);
    await setFavoriteNote(campaign.id, city.id, true);
    await recordRecentNote(campaign.id, session.id);
    await setActiveSession(campaign.id, session.id);
    const before = await getCampaign(campaign.id);
    const linksBefore = await getAllLinks();

    const deleted = await deleteNote(session.id);
    expect(deleted).toBeDefined();
    await restoreNote(deleted!);

    expect(await getNote(session.id)).toEqual(session);
    expect(await getCampaign(campaign.id)).toEqual(before);
    // Invariant 2: the incremental index matches one rebuilt from scratch.
    const incremental = await getAllLinks();
    expect(incremental).toEqual(linksBefore);
    await rebuildLinkIndex();
    expect(await getAllLinks()).toEqual(incremental);
  });

  it('starts a new session note, dated today, and makes it the active session', async () => {
    // Fake only Date so IndexedDB's own timers keep running.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 19, 30));
    const campaign = await createCampaign('Waterdeep');
    const session = await startNewSession(campaign.id, 'Session 4');
    expect(session).toMatchObject({ title: 'Session 4', template: 'session', body: '' });
    expect(session.fields.date).toBe('2026-11-28');
    expect(await getNote(session.id)).toEqual(session);
    expect((await getCampaign(campaign.id))?.activeSessionId).toBe(session.id);
  });

  it('returns nothing when deleting a note that does not exist', async () => {
    expect(await deleteNote('missing')).toBeUndefined();
  });

  it('will not restore a note into a campaign that was deleted', async () => {
    const campaign = await createCampaign('Waterdeep');
    const note = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    const deleted = await deleteNote(note.id);
    await db.campaigns.delete(campaign.id);
    await expect(restoreNote(deleted!)).rejects.toThrow();
    expect(await getNote(note.id)).toBeUndefined();
  });

  it('updates the LinkIndex on every save, from body wikilinks and link fields', async () => {
    const campaign = await createCampaign('Waterdeep');
    const city = await createNote({ campaignId: campaign.id, title: 'Waterdeep', template: 'location' });
    const harpers = await createNote({ campaignId: campaign.id, title: 'Harpers', template: 'faction' });
    const volo = await createNote({
      campaignId: campaign.id,
      title: 'Volo',
      template: 'npc',
      fields: { location: { kind: 'note', id: city.id }, status: 'Alive' },
      body: `Sometimes works with the [[id:${harpers.id}|Harpers]].`,
    });

    const outgoing = (await getOutgoingLinks('note', volo.id)).map((link) => `${link.via}:${link.targetId}`);
    expect(outgoing.sort()).toEqual([`field:${city.id}`, `wikilink:${harpers.id}`].sort());

    await updateNote(volo.id, { body: 'Left town.', fields: {} });
    expect(await getOutgoingLinks('note', volo.id)).toEqual([]);
    expect(await getBacklinks('note', city.id)).toEqual([]);
  });

  it('renaming a note does not break links to it, and their text follows the new title', async () => {
    const campaign = await createCampaign('Waterdeep');
    const volo = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc', aliases: ['Volothamp'] });
    const diary = await createNote({ campaignId: campaign.id, title: 'Session 1', template: 'session' });
    const index = buildNameIndex(await listNotes(campaign.id));
    await updateNote(diary.id, { body: toStorage('Met [[volo]]. Asked [[Volothamp|the author]].', index) });
    const storedBefore = (await getNote(diary.id))?.body;

    await updateNote(volo.id, { title: 'Volothamp Geddarm', aliases: [] });

    // The linking note is untouched: the links are ids, not titles.
    const after = await getNote(diary.id);
    expect(after?.body).toBe(storedBefore);
    expect(after?.body).toBe(`Met [[id:${volo.id}]]. Asked [[id:${volo.id}|the author]].`);
    expect(await getBacklinks('note', volo.id)).toEqual([
      { sourceKind: 'note', sourceId: diary.id, targetKind: 'note', targetId: volo.id, via: 'wikilink' },
    ]);

    // The editor shows the new title, and custom display text is kept.
    const notes = await listNotes(campaign.id);
    const editorText = toEditor(after?.body ?? '', new Map(notes.map((n) => [n.id, n])), buildNameIndex(notes));
    expect(editorText).toBe('Met [[Volothamp Geddarm]]. Asked [[Volothamp Geddarm|the author]].');
  });

  it('clicking a broken link creates a blank stub and links the source to it by id', async () => {
    const campaign = await createCampaign('Waterdeep');
    const diary = await createNote({
      campaignId: campaign.id,
      title: 'Session 1',
      template: 'session',
      body: 'Found [[Blackstaff Tower]] and [[ blackstaff tower |the tower]].',
    });
    expect(await getOutgoingLinks('note', diary.id)).toEqual([]);

    const target = await createStubForLink(diary.id, ' Blackstaff Tower ');
    expect(target.kind).toBe('note');
    const stub = (await getNote(target.id))!;

    expect(stub).toMatchObject({ title: 'Blackstaff Tower', template: 'blank', campaignId: campaign.id });
    expect((await getNote(diary.id))?.body).toBe(`Found [[id:${stub.id}]] and [[id:${stub.id}|the tower]].`);
    expect(await getBacklinks('note', stub.id)).toHaveLength(1);
  });

  it('a broken link whose name now exists (as an alias) links to that note instead of a new stub', async () => {
    const campaign = await createCampaign('Waterdeep');
    const diary = await createNote({
      campaignId: campaign.id,
      title: 'Session 1',
      template: 'session',
      body: '[[Volo]]',
    });
    const volo = await createNote({
      campaignId: campaign.id,
      title: 'Volothamp Geddarm',
      template: 'npc',
      aliases: ['Volo'],
    });

    const target = await createStubForLink(diary.id, 'Volo');

    expect(target).toEqual({ kind: 'note', id: volo.id });
    expect(await listNotes(campaign.id)).toHaveLength(2);
    expect((await getNote(diary.id))?.body).toBe(`[[id:${volo.id}|Volo]]`);
  });

  it('a broken link whose name is a map links to that map instead of creating a note', async () => {
    const campaign = await createCampaign('Waterdeep');
    const coast = await createMap({ campaignId: campaign.id, title: 'Sword Coast', image: new Blob(['c']) });
    const diary = await createNote({
      campaignId: campaign.id,
      title: 'Session 1',
      template: 'session',
      body: 'Sailed the [[sword coast]] and saw [[Sword Coast|the map]].',
    });
    expect(await getOutgoingLinks('note', diary.id)).toEqual([]);

    const target = await createStubForLink(diary.id, 'Sword Coast');

    expect(target).toEqual({ kind: 'map', id: coast.id });
    expect(await listNotes(campaign.id)).toHaveLength(1);
    expect((await getNote(diary.id))?.body).toBe(`Sailed the [[map:${coast.id}]] and saw [[map:${coast.id}|the map]].`);
    expect(await getBacklinks('map', coast.id)).toEqual([
      { sourceKind: 'note', sourceId: diary.id, targetKind: 'map', targetId: coast.id, via: 'wikilink' },
    ]);
  });

  describe('deleteNoteIfEmpty', () => {
    it('deletes an untouched note and forgets it from the recent list', async () => {
      const campaign = await createCampaign('Waterdeep');
      const note = await createNote({ campaignId: campaign.id, title: '', template: 'npc' });
      await recordRecentNote(campaign.id, note.id);

      expect(await deleteNoteIfEmpty(note.id)).toBe(true);

      expect(await getNote(note.id)).toBeUndefined();
      expect((await getCampaign(campaign.id))?.recentNoteIds).toEqual([]);
    });

    it('deletes a note holding only the session line, and its backlink to the session', async () => {
      const campaign = await createCampaign('Waterdeep');
      const session = await createNote({ campaignId: campaign.id, title: 'Session 1', template: 'session' });
      await setActiveSession(campaign.id, session.id);
      const note = await createNote({ campaignId: campaign.id, title: '', template: 'blank' });
      expect(await getBacklinks('note', session.id)).toHaveLength(1);

      expect(await deleteNoteIfEmpty(note.id)).toBe(true);

      expect(await getBacklinks('note', session.id)).toEqual([]);
    });

    it('keeps a note that has anything in it', async () => {
      const campaign = await createCampaign('Waterdeep');
      const note = await createNote({ campaignId: campaign.id, title: '', template: 'blank', body: 'A rumor.' });

      expect(await deleteNoteIfEmpty(note.id)).toBe(false);
      expect(await getNote(note.id)).toBeDefined();
    });

    it('keeps a note that has only a main image', async () => {
      const campaign = await createCampaign('Waterdeep');
      const note = await createNote({
        campaignId: campaign.id,
        title: '',
        template: 'blank',
        fields: { mainImage: '0f8fad5b-d9cb-469f-a165-70867728950e' },
      });

      expect(await deleteNoteIfEmpty(note.id)).toBe(false);
    });

    it('keeps an empty note that a link or pin points at, so they do not turn broken', async () => {
      const campaign = await createCampaign('Waterdeep');
      const linked = await createNote({ campaignId: campaign.id, title: '', template: 'blank' });
      await createNote({ campaignId: campaign.id, title: 'Source', template: 'blank', body: `[[id:${linked.id}]]` });
      const pinned = await createNote({ campaignId: campaign.id, title: '', template: 'blank' });
      const map = await createMap({
        campaignId: campaign.id,
        title: 'City',
        image: new Blob(['x'], { type: 'image/png' }),
      });
      await createPin({ mapId: map.id, x: 10, y: 10, target: { kind: 'note', id: pinned.id } });

      expect(await deleteNoteIfEmpty(linked.id)).toBe(false);
      expect(await deleteNoteIfEmpty(pinned.id)).toBe(false);
    });

    it('keeps an empty note that is a favorite or the active session', async () => {
      const campaign = await createCampaign('Waterdeep');
      const favorite = await createNote({ campaignId: campaign.id, title: '', template: 'blank' });
      await setFavoriteNote(campaign.id, favorite.id, true);
      const session = await createNote({ campaignId: campaign.id, title: '', template: 'session' });
      await setActiveSession(campaign.id, session.id);

      expect(await deleteNoteIfEmpty(favorite.id)).toBe(false);
      expect(await deleteNoteIfEmpty(session.id)).toBe(false);
      expect(await getNote(favorite.id)).toBeDefined();
    });

    it('does nothing for a note that is already gone', async () => {
      expect(await deleteNoteIfEmpty('no-such-note')).toBe(false);
    });
  });

  describe('setRegionMap', () => {
    it('sets the Region map, keeps the other fields, and links the map', async () => {
      const campaign = await createCampaign('Waterdeep');
      const map = await createMap({ campaignId: campaign.id, title: 'City', image: new Blob(['c']) });
      const city = await createNote({
        campaignId: campaign.id,
        title: 'Waterdeep',
        template: 'location',
        fields: { region: 'Sword Coast' },
      });

      const updated = await setRegionMap(city.id, map.id);

      expect(updated.fields).toEqual({ region: 'Sword Coast', regionMap: { kind: 'map', id: map.id } });
      expect((await getNote(city.id))?.fields.regionMap).toEqual({ kind: 'map', id: map.id });
      const links = await getOutgoingLinks('note', city.id);
      expect(links).toHaveLength(1);
      expect(links[0]).toMatchObject({ targetKind: 'map', targetId: map.id, via: 'field' });
      await expect(setRegionMap('missing', map.id)).rejects.toThrow('Note not found');
    });
  });

  describe('automation rules', () => {
    it("a note created from a pin starts at the map's location, if the map has one", async () => {
      const campaign = await createCampaign('Waterdeep');
      const cityMap = await createMap({ campaignId: campaign.id, title: 'City', image: new Blob(['c']) });
      const sewers = await createMap({ campaignId: campaign.id, title: 'Sewers', image: new Blob(['s']) });
      const city = await createNote({
        campaignId: campaign.id,
        title: 'Waterdeep',
        template: 'location',
        fields: { regionMap: { kind: 'map', id: cityMap.id } },
      });
      const here = { kind: 'note', id: city.id };

      const durnan = await createNote({
        campaignId: campaign.id,
        title: 'Durnan',
        template: 'npc',
        pinnedOnMapId: cityMap.id,
      });
      const tavern = await createNote({
        campaignId: campaign.id,
        title: 'Tavern',
        template: 'location',
        pinnedOnMapId: cityMap.id,
      });
      const stub = await createNote({
        campaignId: campaign.id,
        title: 'Stub',
        template: 'blank',
        pinnedOnMapId: cityMap.id,
      });
      const lost = await createNote({
        campaignId: campaign.id,
        title: 'Rat',
        template: 'npc',
        pinnedOnMapId: sewers.id,
      });
      const chosen = await createNote({
        campaignId: campaign.id,
        title: 'Volo',
        template: 'npc',
        fields: { location: { kind: 'note', id: tavern.id } },
        pinnedOnMapId: cityMap.id,
      });

      expect(durnan.fields).toEqual({ location: here });
      expect(tavern.fields).toEqual({ parentLocation: here });
      expect(stub.fields).toEqual({});
      expect(lost.fields).toEqual({}); // the sewers map has no location note
      expect(chosen.fields).toEqual({ location: { kind: 'note', id: tavern.id } }); // what the caller passed wins
      // The defaults are real field links, so they show up as backlinks.
      expect((await getBacklinks('note', city.id)).map((link) => link.sourceId).sort()).toEqual(
        [durnan.id, tavern.id].sort(),
      );
    });

    it('notes created during a session link to it, so the session gets backlinks', async () => {
      const campaign = await createCampaign('Waterdeep');
      const session = await createNote({ campaignId: campaign.id, title: 'Session 3', template: 'session' });
      const before = await createNote({ campaignId: campaign.id, title: 'Before', template: 'npc' });
      await setActiveSession(campaign.id, session.id);

      const durnan = await createNote({
        campaignId: campaign.id,
        title: 'Durnan',
        template: 'npc',
        body: 'Runs the inn.',
      });
      const source = await createNote({
        campaignId: campaign.id,
        title: 'Rumors',
        template: 'blank',
        body: '[[Xanathar]]',
      });
      const stubRef = await createStubForLink(source.id, 'Xanathar');
      const stub = (await getNote(stubRef.id))!;

      expect(before.body).toBe('');
      expect(durnan.body).toBe(`Runs the inn.\n\nIntroduced during [[id:${session.id}]].`);
      expect(stub.body).toBe(`Introduced during [[id:${session.id}]].`);
      const backlinks = (await getBacklinks('note', session.id)).map((link) => link.sourceId);
      expect(backlinks.sort()).toEqual([durnan.id, source.id, stub.id].sort());

      await setActiveSession(campaign.id, undefined);
      const after = await createNote({ campaignId: campaign.id, title: 'After', template: 'npc' });
      expect(after.body).toBe('');
    });

    it('a session stops being active when its note is deleted or stops being a session', async () => {
      const campaign = await createCampaign('Waterdeep');
      const session = await createNote({ campaignId: campaign.id, title: 'Session 3', template: 'session' });
      await setActiveSession(campaign.id, session.id);

      await updateNote(session.id, { template: 'blank' });
      expect((await createNote({ campaignId: campaign.id, title: 'A', template: 'npc' })).body).toBe('');

      await deleteNote(session.id);
      expect((await getCampaign(campaign.id))?.activeSessionId).toBeUndefined();
    });
  });
  describe('session numbers', () => {
    it('numbers sessions from 0, keeps numbers through renames, and reuses the highest after a delete', async () => {
      const campaign = await createCampaign('Numbers');
      const make = (title: string, fields?: Record<string, string>) =>
        createNote({ campaignId: campaign.id, title, template: 'session', fields });
      const first = await make('Session 0');
      const second = await make('The Heist');
      await updateNote(first.id, { title: 'Prologue' });
      const third = await make('Anything');
      expect([first, second, third].map((n) => n.fields.sessionNumber)).toEqual(['0', '1', '2']);

      await deleteNote(third.id);
      expect((await make('Again')).fields.sessionNumber).toBe('2');
      expect((await make('Chosen', { sessionNumber: '10' })).fields.sessionNumber).toBe('10');
      expect((await make('After')).fields.sessionNumber).toBe('11');
    });

    it('startNewSession assigns a number, and other templates get none', async () => {
      const campaign = await createCampaign('Start');
      const session = await startNewSession(campaign.id, 'Opening');
      expect(session.fields.sessionNumber).toBe('0');
      const npc = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
      expect(npc.fields.sessionNumber).toBeUndefined();
    });
  });

  describe('session log', () => {
    async function setup() {
      const campaign = await createCampaign('Waterdeep');
      const session = await startNewSession(campaign.id, 'Session 0');
      const durnan = await createNote({ campaignId: campaign.id, title: 'Durnan', template: 'npc' });
      return { campaign, session, durnan };
    }

    it('adds one bullet when marked relevant, even twice, and removes it again', async () => {
      const { campaign, session, durnan } = await setup();
      const line = `- [[id:${durnan.id}]] deemed relevant`;
      const before = (await getNote(session.id))!.body;

      await setSessionRelevant(campaign.id, { kind: 'note', id: durnan.id }, true);
      await setSessionRelevant(campaign.id, { kind: 'note', id: durnan.id }, true);
      const marked = (await getNote(session.id))!;
      expect(marked.body.split('\n').filter((l) => l === line)).toHaveLength(1);
      expect(await getBacklinks('note', durnan.id)).toHaveLength(1);

      await setSessionRelevant(campaign.id, { kind: 'note', id: durnan.id }, false);
      expect((await getNote(session.id))!.body).toBe(before);
      expect(await getBacklinks('note', durnan.id)).toEqual([]);
    });

    it('keeps the link index equal to a rebuild', async () => {
      const { campaign, durnan } = await setup();
      const world = await createMap({ campaignId: campaign.id, title: 'World', image: new Blob(['w']) });
      await setSessionRelevant(campaign.id, { kind: 'note', id: durnan.id }, true);
      await setSessionRelevant(campaign.id, { kind: 'map', id: world.id }, true);
      const incremental = await getAllLinks();
      await rebuildLinkIndex();
      expect(await getAllLinks()).toEqual(incremental);
    });

    it('rejects when no session is running', async () => {
      const campaign = await createCampaign('Waterdeep');
      const durnan = await createNote({ campaignId: campaign.id, title: 'Durnan', template: 'npc' });
      await expect(setSessionRelevant(campaign.id, { kind: 'note', id: durnan.id }, true)).rejects.toThrow(
        'No session is running.',
      );
    });
  });
});
