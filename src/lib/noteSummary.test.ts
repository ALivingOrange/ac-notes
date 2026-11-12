import { describe, expect, it } from 'vitest';
import type { CampaignMap, Note } from '../db/schema';
import { bodyToPlainText, fieldTexts, firstBodyLine, makeTitleLookup, noteSummary } from './noteSummary';

function note(overrides: Partial<Note>): Note {
  return {
    id: 'n',
    campaignId: 'c',
    title: '',
    aliases: [],
    template: 'blank',
    fields: {},
    body: '',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

const city = note({ id: 'city', title: 'Waterdeep', template: 'location' });
const notesById = new Map([[city.id, city]]);
const cityMap: CampaignMap = {
  id: 'map',
  campaignId: 'c',
  title: 'Sword Coast',
  imageBlobId: 'img',
  createdAt: 1,
  updatedAt: 1,
};
const titleOf = makeTitleLookup(notesById, new Map([[cityMap.id, cityMap]]));

describe('note summaries', () => {
  it('lists filled-in fields in template order, with current titles for links', () => {
    const volo = note({
      template: 'npc',
      fields: { status: ' Alive ', faction: { kind: 'note', id: 'deleted' }, location: { kind: 'note', id: 'city' } },
    });
    expect(fieldTexts(volo, titleOf)).toEqual([
      { label: 'Location', text: 'Waterdeep' },
      { label: 'Status', text: 'Alive' },
    ]);
    expect(noteSummary(volo, titleOf)).toBe('Location: Waterdeep · Status: Alive');

    const district = note({ template: 'location', fields: { regionMap: { kind: 'map', id: 'map' } } });
    expect(noteSummary(district, titleOf)).toBe('Region map: Sword Coast');
  });

  it('falls back to the first line of the body, with wikilinks as their text and markdown stripped', () => {
    const session = note({ body: '\n\n## Arrived in [[id:city]]\nMet [[id:gone]].' });
    expect(noteSummary(session, titleOf)).toBe('Arrived in Waterdeep');
    expect(bodyToPlainText('[[id:city|the city]], [[id:gone]], [[Unknown]]', titleOf)).toBe(
      'the city, deleted note, Unknown',
    );
    expect(bodyToPlainText('[[map:map]], [[map:map|the coast]], [[map:gone]]', titleOf)).toBe(
      'Sword Coast, the coast, deleted map',
    );
    expect(firstBodyLine('- **Bold** `code` item', titleOf)).toBe('Bold code item');
    expect(noteSummary(note({}), titleOf)).toBe('');
  });

  it('shows an image as its alt text, and skips a line holding only an image without one', () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    expect(firstBodyLine(`![Volo, smiling](image:${id}) The author.`, titleOf)).toBe('Volo, smiling The author.');
    expect(firstBodyLine(`![](image:${id})\nA wandering sage.`, titleOf)).toBe('A wandering sage.');
  });
});
