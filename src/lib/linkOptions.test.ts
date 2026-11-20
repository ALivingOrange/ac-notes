import { describe, expect, it } from 'vitest';
import type { CampaignMap, Note } from '../db/schema';
import { mapOption, noteOption, suggestionDetail } from './linkOptions';
import { searchByName } from './search';

const volo: Note = {
  id: 'n1',
  campaignId: 'c',
  title: 'Volo',
  aliases: ['Volothamp'],
  template: 'npc',
  fields: {},
  body: '',
  createdAt: 1,
  updatedAt: 1,
};
const city: CampaignMap = {
  id: 'm1',
  campaignId: 'c',
  title: 'Waterdeep',
  imageBlobId: 'i',
  createdAt: 1,
  updatedAt: 1,
};

describe('link options', () => {
  it('describe notes and maps the same way, with ids that keep the kinds apart', () => {
    expect(noteOption(volo)).toEqual({
      id: 'note:n1',
      ref: { kind: 'note', id: 'n1' },
      title: 'Volo',
      aliases: ['Volothamp'],
      detail: 'Character',
    });
    expect(mapOption(city)).toEqual({
      id: 'map:m1',
      ref: { kind: 'map', id: 'm1' },
      title: 'Waterdeep',
      aliases: [],
      detail: 'Map',
    });
  });

  it('say which alias matched', () => {
    const options = [noteOption(volo), mapOption(city)];
    expect(searchByName(options, 'volothamp').map(suggestionDetail)).toEqual(['Character · alias “Volothamp”']);
    expect(searchByName(options, 'water').map(suggestionDetail)).toEqual(['Map']);
  });
});
