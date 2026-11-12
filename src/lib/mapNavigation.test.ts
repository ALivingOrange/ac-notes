import { describe, expect, it } from 'vitest';
import type { CampaignMap, LinkIndexEntry, Pin } from '../db/schema';
import { makeParentLookup, mapAncestors, pinPointingTo, resolveParentMapId } from './mapNavigation';

function map(id: string, title: string, primaryParentMapId?: string): CampaignMap {
  const result: CampaignMap = { id, campaignId: 'c', title, imageBlobId: `img-${id}`, createdAt: 1, updatedAt: 1 };
  if (primaryParentMapId) result.primaryParentMapId = primaryParentMapId;
  return result;
}

const world = map('world', 'World');
const coast = map('coast', 'Sword Coast');
const north = map('north', 'The North');
const byId = (...maps: CampaignMap[]) => new Map(maps.map((m) => [m.id, m]));

describe('resolveParentMapId', () => {
  it('uses the primary parent when it is set, even if other maps pin this one', () => {
    const city = map('city', 'Waterdeep', 'coast');
    expect(resolveParentMapId(city, byId(world, coast, city), ['world'])).toBe('coast');
  });

  it('falls back to a map that pins it when there is no primary parent', () => {
    const city = map('city', 'Waterdeep');
    expect(resolveParentMapId(city, byId(world, coast, city), ['coast'])).toBe('coast');
  });

  it('falls back when the primary parent was deleted', () => {
    const city = map('city', 'Waterdeep', 'deleted');
    expect(resolveParentMapId(city, byId(world, city), ['world'])).toBe('world');
  });

  it('has no parent when nothing pins it and no primary parent is set', () => {
    expect(resolveParentMapId(world, byId(world, coast), [])).toBeUndefined();
    // A primary parent that no longer exists, with nothing to fall back to.
    const orphan = map('orphan', 'Orphan', 'deleted');
    expect(resolveParentMapId(orphan, byId(orphan), [])).toBeUndefined();
  });

  it('with several maps pinning it, picks the first by title, whatever order they come in', () => {
    const city = map('city', 'Waterdeep');
    const maps = byId(world, coast, north, city);
    // "Sword Coast" < "The North" < "World"
    expect(resolveParentMapId(city, maps, ['world', 'north', 'coast'])).toBe('coast');
    expect(resolveParentMapId(city, maps, ['coast', 'world', 'north', 'coast'])).toBe('coast');
    // Pins on deleted maps don't count.
    expect(resolveParentMapId(city, maps, ['deleted', 'north'])).toBe('north');
  });

  it('never makes a map its own parent', () => {
    expect(resolveParentMapId(map('loop', 'Loop', 'loop'), byId(map('loop', 'Loop')), ['loop'])).toBeUndefined();
  });
});

describe('ancestors and parent lookup', () => {
  const pinLink = (sourceId: string, targetId: string): LinkIndexEntry => ({
    sourceKind: 'map',
    sourceId,
    targetKind: 'map',
    targetId,
    via: 'pin',
  });

  it('walks up from a map to the outermost one', () => {
    const city = map('city', 'Waterdeep', 'coast');
    const parentOf = makeParentLookup([world, coast, city], [pinLink('world', 'coast')]);
    expect(mapAncestors('city', parentOf)).toEqual(['world', 'coast']);
    expect(mapAncestors('world', parentOf)).toEqual([]);
  });

  it('ignores links that are not map-to-map pins', () => {
    const fieldLink: LinkIndexEntry = { ...pinLink('world', 'coast'), sourceKind: 'note', via: 'field' };
    const parentOf = makeParentLookup([world, coast], [fieldLink]);
    expect(parentOf('coast')).toBeUndefined();
  });

  it('stops when parents loop', () => {
    const a = map('a', 'A', 'b');
    const b = map('b', 'B', 'a');
    const parentOf = makeParentLookup([a, b], []);
    expect(mapAncestors('a', parentOf)).toEqual(['b']);
    expect(mapAncestors('b', parentOf)).toEqual(['a']);
  });
});

describe('pinPointingTo', () => {
  const pin = (id: string, x: number, y: number, targetId: string): Pin => ({
    id,
    mapId: 'world',
    x,
    y,
    target: { kind: 'map', id: targetId },
  });

  it('picks the topmost pin to the child, then the leftmost', () => {
    const pins = [
      pin('p1', 50, 40, 'coast'),
      pin('p2', 10, 70, 'coast'),
      pin('p3', 5, 40, 'coast'),
      pin('p4', 0, 0, 'other'),
    ];
    expect(pinPointingTo(pins, 'coast')?.id).toBe('p3');
    expect(pinPointingTo([...pins].reverse(), 'coast')?.id).toBe('p3');
    expect(pinPointingTo(pins, 'nowhere')).toBeUndefined();
  });
});
