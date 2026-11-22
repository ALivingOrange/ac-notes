import { describe, expect, it } from 'vitest';
import type { CampaignMap, Note, TemplateType } from '../db/schema';
import { fieldSearchPlaceholder, mapOption, noteOption, searchFieldOptions, suggestionDetail } from './linkOptions';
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
      template: 'npc',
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

  describe('in a link field limited to some templates', () => {
    const note = (id: string, title: string, template: TemplateType, aliases: string[] = []): Note => ({
      ...volo,
      id,
      title,
      aliases,
      template,
    });
    const options = [
      note('a', 'Harpers', 'faction'),
      note('b', 'Harper Hall', 'location'),
      note('c', 'Zhentarim', 'faction', ['Black Network']),
      note('d', 'Black Network', 'lore'),
      note('e', 'Zhentarim', 'blank'),
    ].map(noteOption);
    const titles = (query: string, templates?: TemplateType[]) =>
      searchFieldOptions(options, query, templates, 8).map((result) => result.item.title);

    it('search only those templates', () => {
      expect(titles('harp', ['faction'])).toEqual(['Harpers']);
      expect(titles('', ['faction'])).toEqual(['Harpers', 'Zhentarim']);
    });

    it('still offer a note of another template when its name is typed exactly, first', () => {
      expect(titles('harper hall', ['faction'])).toEqual(['Harper Hall']);
      expect(titles('ZHENTARIM', ['faction'])).toEqual(['Zhentarim', 'Zhentarim']);
      expect(searchFieldOptions(options, 'zhentarim', ['faction'], 8)[0]?.item.template).toBe('blank');
      expect(titles('black network', ['faction'])).toEqual(['Black Network', 'Zhentarim']);
    });

    it('search every note without templates', () => {
      expect(titles('harp')).toEqual(['Harper Hall', 'Harpers']);
    });

    it('name what they search', () => {
      expect(fieldSearchPlaceholder(['npc', 'faction'])).toBe('Search characters and factions…');
      expect(fieldSearchPlaceholder(undefined)).toBe('Search notes…');
    });
  });
});
