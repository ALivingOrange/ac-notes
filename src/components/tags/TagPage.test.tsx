// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createCampaign } from '../../db/campaigns';
import { createNote, getNote } from '../../db/notes';
import { withTags } from '../../lib/tags';
import { renderApp, SAVE_TIMEOUT } from '../../test/renderApp';

async function tagged(campaignId: string, title: string, template: 'npc' | 'item', tags: string[]) {
  return createNote({ campaignId, title, template, fields: withTags({}, tags) });
}

describe('tag pages', () => {
  it('shows parent, children, and one heading per template with entries', async () => {
    const campaign = await createCampaign('Sword Coast');
    await tagged(campaign.id, 'Anduril', 'item', ['weapons/slashing/longswords']);
    await tagged(campaign.id, 'Volo', 'npc', ['weapons/slashing']);
    renderApp(campaign.id, `#/tag/${encodeURIComponent('weapons/slashing')}`);

    expect(await screen.findByRole('heading', { name: 'Items in slashing and subtags' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Characters in slashing' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Characters in slashing and subtags' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Items in slashing' })).toBeNull();
    expect(screen.getByText('(weapons/slashing/longswords)')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /Locations/ })).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'weapons/slashing' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'weapons' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'longswords' })).toBeTruthy();
  });

  it('shows only the subtags section when the tag is used only through children', async () => {
    const campaign = await createCampaign('Sword Coast');
    await tagged(campaign.id, 'Anduril', 'item', ['weapons/slashing']);
    renderApp(campaign.id, '#/tag/weapons');

    expect(await screen.findByRole('heading', { name: 'Items in weapons and subtags' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Items in weapons' })).toBeNull();
  });

  it('says so for a tag nothing uses', async () => {
    const campaign = await createCampaign('Sword Coast');
    renderApp(campaign.id, '#/tag/nothing');
    expect(await screen.findByText('No notes have this tag.')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'nothing' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'All tags' })).toBeTruthy();
  });
});

describe('TagInput', () => {
  it('adds a tag with Enter, ignores a repeat, and removes with the x', async () => {
    const campaign = await createCampaign('Sword Coast');
    const note = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    const { user } = renderApp(campaign.id, `#/note/${note.id}`);

    const input = await screen.findByRole('combobox', { name: 'Tags' });
    await user.type(input, '#Act 2{Enter}act 2{Enter}');
    expect(screen.getAllByRole('link', { name: 'Act 2' })).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Remove tag Act 2' }));
    await user.type(input, 'loot,');
    await waitForTags(note.id, '["loot"]');
  });
});

async function waitForTags(id: string, expected: string) {
  const { waitFor } = await import('@testing-library/react');
  await waitFor(async () => expect((await getNote(id))?.fields.tags).toBe(expected), SAVE_TIMEOUT);
}
