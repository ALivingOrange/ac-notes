import { describe, expect, it } from 'vitest';
import { calloutLayout, FRESH_TUTORIAL, INTRO_STEPS, nextTip, parseTutorialState, TIPS } from './tutorial';
import { DEFAULT_SHORTCUTS } from './shortcuts';

const done = { ...FRESH_TUTORIAL, introDone: true };

describe('tutorial steps', () => {
  it('has unique ids', () => {
    const ids = [...INTRO_STEPS, ...TIPS].map((step) => step.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('mentions shortcuts only when they are bound', () => {
    const newNote = INTRO_STEPS[0]!;
    expect(newNote.text(DEFAULT_SHORTCUTS)).toContain('Shortcut:');
    expect(newNote.text({ ...DEFAULT_SHORTCUTS, newNote: [] })).not.toContain('Shortcut:');
  });
});

describe('nextTip', () => {
  it('shows nothing until the intro is done, or once tips are off', () => {
    const visible = new Set(['favorite']);
    expect(nextTip(FRESH_TUTORIAL, visible)).toBeUndefined();
    expect(nextTip({ ...done, off: true }, visible)).toBeUndefined();
    expect(nextTip(done, visible)?.id).toBe('favorite');
  });

  it('picks the first unseen tip on screen, in a fixed order', () => {
    const visible = new Set(['campaigns', 'favorite', 'session']);
    expect(nextTip(done, visible)?.id).toBe('session');
    expect(nextTip({ ...done, seen: ['session'] }, visible)?.id).toBe('favorite');
    expect(nextTip({ ...done, seen: ['session', 'favorite', 'campaigns'] }, visible)).toBeUndefined();
    expect(nextTip(done, new Set())).toBeUndefined();
  });
});

describe('parseTutorialState', () => {
  it('round-trips a stored state', () => {
    const state = { introDone: true, seen: ['map'], off: false };
    expect(parseTutorialState(JSON.stringify(state))).toEqual(state);
  });

  it('starts fresh from missing or unreadable values', () => {
    expect(parseTutorialState(undefined)).toEqual(FRESH_TUTORIAL);
    expect(parseTutorialState('not json')).toEqual(FRESH_TUTORIAL);
    expect(parseTutorialState('null')).toEqual(FRESH_TUTORIAL);
    expect(parseTutorialState('{"introDone":"yes","seen":[1,"map"]}')).toEqual({
      introDone: false,
      seen: ['map'],
      off: false,
    });
  });
});

describe('calloutLayout', () => {
  const viewport = { width: 1200, height: 800 };
  const card = { width: 300, height: 160 };

  it('points from the side with the most room', () => {
    // A sidebar button: lots of room to the right.
    const button = calloutLayout({ left: 10, top: 100, width: 220, height: 36 }, viewport, card);
    expect(button.arrow.headX).toBeGreaterThan(button.circle.cx + button.circle.rx);
    expect(button.arrow.tailX).toBeGreaterThan(button.arrow.headX);

    // Something in the bottom right corner: the arrow comes from the left or above.
    const corner = calloutLayout({ left: 1100, top: 700, width: 80, height: 80 }, viewport, card);
    expect(corner.arrow.tailX).toBeLessThan(corner.arrow.headX);
  });

  it('keeps the card inside the window', () => {
    for (const target of [
      { left: 0, top: 0, width: 40, height: 20 },
      { left: 1160, top: 0, width: 40, height: 20 },
      { left: 0, top: 780, width: 40, height: 20 },
      { left: 1160, top: 780, width: 40, height: 20 },
    ]) {
      const { card: position } = calloutLayout(target, viewport, card);
      expect(position.left).toBeGreaterThanOrEqual(0);
      expect(position.top).toBeGreaterThanOrEqual(0);
      expect(position.left + card.width).toBeLessThanOrEqual(viewport.width);
      expect(position.top + card.height).toBeLessThanOrEqual(viewport.height);
    }
  });

  it('circles the middle of a big target', () => {
    const { circle } = calloutLayout({ left: 250, top: 50, width: 900, height: 700 }, viewport, card);
    expect(circle.cx).toBe(700);
    expect(circle.cy).toBe(400);
    expect(circle.rx).toBeLessThan(200);
  });
});
