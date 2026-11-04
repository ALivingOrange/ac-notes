import { describe, expect, it } from 'vitest';
import type { Pin } from '../../db/schema';
import { isBrokenPin } from './PinEditor';

function urlPin(url: string): Pin {
  return { id: 'pin', mapId: 'map', x: 50, y: 50, target: { kind: 'url', url } };
}

describe('isBrokenPin', () => {
  const titleOf = (target: { id: string }) => (target.id === 'known' ? 'Known' : undefined);

  it('breaks a pin to a missing record, not one to a record that exists', () => {
    const pin = (id: string): Pin => ({ ...urlPin(''), target: { kind: 'note', id } });
    expect(isBrokenPin(pin('known'), titleOf)).toBe(false);
    expect(isBrokenPin(pin('gone'), titleOf)).toBe(true);
  });

  it('breaks a web-link pin only if it isn’t http(s), so it can’t be opened', () => {
    expect(isBrokenPin(urlPin('https://example.com'), titleOf)).toBe(false);
    expect(isBrokenPin(urlPin('javascript:alert(1)'), titleOf)).toBe(true);
    expect(isBrokenPin(urlPin('data:text/html,hi'), titleOf)).toBe(true);
  });
});
