import { describe, expect, it } from 'vitest';
import {
  arrowShape,
  calloutLayout,
  extraMarks,
  extraMarkTime,
  FRESH_TUTORIAL,
  INTRO_STEPS,
  MAX_EXTRA_MARKS,
  nextTip,
  parseTutorialState,
  SHAFT_STOP,
  TIPS,
} from './tutorial';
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

  it('puts the card on the side with the most room', () => {
    // A sidebar button: lots of room to the right.
    const button = calloutLayout({ left: 10, top: 100, width: 220, height: 36 }, viewport, card);
    expect(button.toCard.headX).toBeGreaterThan(button.circle.cx + button.circle.rx);
    expect(button.toCard.tailX).toBeGreaterThan(button.toCard.headX);

    // Something in the bottom right corner: the card goes to the left or above.
    const corner = calloutLayout({ left: 1100, top: 700, width: 80, height: 80 }, viewport, card);
    expect(corner.toCard.tailX).toBeLessThan(corner.toCard.headX);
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

  it('circles a big target whole, corners included, when asked', () => {
    const target = { left: 250, top: 100, width: 700, height: 400 };
    const { circle } = calloutLayout(target, viewport, card, true);
    expect(circle.cx).toBe(600);
    expect(circle.cy).toBe(300);
    const corner = ((target.left - circle.cx) / circle.rx) ** 2 + ((target.top - circle.cy) / circle.ry) ** 2;
    expect(corner).toBeLessThan(1);
  });
});

describe('arrowShape', () => {
  /** The numbers in "M x y A r r 0 large sweep x y". */
  function arc(shaft: string) {
    const [, tailX, tailY, , radius, , , largeArc, sweep, endX, endY] = shaft.split(' ');
    return {
      tailX: Number(tailX),
      tailY: Number(tailY),
      radius: Number(radius),
      largeArc,
      sweep,
      endX: Number(endX),
      endY: Number(endY),
    };
  }

  /** From the head's frame back to the screen. */
  function toScreen(shape: { headX: number; headY: number; angle: number }, x: number, y: number) {
    const radians = (shape.angle * Math.PI) / 180;
    return {
      x: shape.headX + x * Math.cos(radians) - y * Math.sin(radians),
      y: shape.headY + x * Math.sin(radians) + y * Math.cos(radians),
    };
  }

  it('draws a straight arrow when there is no turn', () => {
    const shape = arrowShape({ tailX: 0, tailY: 0, headX: 100, headY: 0, turn: 0 });
    expect(shape.angle).toBe(0);
    expect(shape.shaft).toBe(`M -100 0 L -${SHAFT_STOP} 0`);
  });

  it('turns the head about half the turn away from the straight line, the way it was asked', () => {
    // A circle's arc meets its chord at half the angle it turns through. The head is aimed along the shaft's last
    // stretch, which has turned a little less.
    const cases = [
      { place: { tailX: 0, tailY: 0, headX: 100, headY: 0, turn: 90 }, tangent: 45 },
      { place: { tailX: 0, tailY: 0, headX: 100, headY: 0, turn: -90 }, tangent: -45 },
      { place: { tailX: 0, tailY: 0, headX: 0, headY: 150, turn: 120 }, tangent: 150 },
    ];
    for (const { place, tangent } of cases) {
      const { angle } = arrowShape(place);
      const short = Math.abs(tangent - angle);
      expect(short).toBeGreaterThan(0);
      expect(short).toBeLessThan(6);
      // Short of the tangent means back towards the straight line.
      expect(Math.abs(angle - (tangent - place.turn / 2))).toBeLessThan(Math.abs(place.turn / 2));
    }
  });

  it('curves the same amount all along, and runs straight into the head', () => {
    for (const turn of [30, -75, 120]) {
      const place = { tailX: 30, tailY: 40, headX: 150, headY: 90, turn };
      const shape = arrowShape(place);
      const { tailX, tailY, radius, sweep, endX, endY } = arc(shape.shaft);
      // One circle through the tail, the end of the shaft, and the tip: its radius is abc / (4 · area).
      const a = Math.hypot(tailX, tailY);
      const b = Math.hypot(endX, endY);
      const c = Math.hypot(tailX - endX, tailY - endY);
      const area = Math.abs(tailX * endY - tailY * endX) / 2;
      expect((a * b * c) / (4 * area)).toBeCloseTo(radius, -1);
      expect(sweep).toBe(turn > 0 ? '1' : '0');
      // The shaft stops short of the tip, straight behind it, in the head's notch.
      expect(endY).toBeCloseTo(0, 1);
      expect(endX).toBeCloseTo(-SHAFT_STOP, 0);

      const tail = toScreen(shape, tailX, tailY);
      expect(tail.x).toBeCloseTo(place.tailX, 0);
      expect(tail.y).toBeCloseTo(place.tailY, 0);
    }
  });
});

describe('extra marks', () => {
  const viewport = { width: 1200, height: 800 };
  const layout = calloutLayout({ left: 500, top: 380, width: 120, height: 36 }, viewport, { width: 300, height: 160 });

  it('come slower and slower', () => {
    expect(extraMarkTime(0)).toBe(0);
    let lastGap = 0;
    for (let index = 1; index <= MAX_EXTRA_MARKS; index++) {
      const gap = extraMarkTime(index) - extraMarkTime(index - 1);
      expect(gap).toBeGreaterThan(lastGap);
      lastGap = gap;
    }
  });

  it('are the same every time', () => {
    expect(extraMarks(layout, 5, viewport)).toEqual(extraMarks(layout, 5, viewport));
  });

  it('circle the target, with arrows that start on screen and not under the card', () => {
    const { card } = layout;
    for (const mark of extraMarks(layout, 10, viewport)) {
      expect(mark.circle.rx).toBeGreaterThan(layout.circle.rx);
      expect(Math.abs(mark.circle.cx - layout.circle.cx)).toBeLessThan(10);
      const arrow = mark.arrow!;
      expect(arrow.tailX).toBeGreaterThan(0);
      expect(arrow.tailX).toBeLessThan(viewport.width);
      expect(arrow.tailY).toBeGreaterThan(0);
      expect(arrow.tailY).toBeLessThan(viewport.height);
      const onCard =
        arrow.tailX > card.left &&
        arrow.tailX < card.left + card.width &&
        arrow.tailY > card.top &&
        arrow.tailY < card.top + card.height;
      expect(onCard).toBe(false);
    }
  });

  it('point at the middle of the target, from a little way off the circle', () => {
    for (const mark of extraMarks(layout, 10, viewport)) {
      const arrow = mark.arrow!;
      const { cx, cy, rx, ry } = mark.circle;
      const towardCenter = (Math.atan2(cy - arrow.headY, cx - arrow.headX) * 180) / Math.PI;
      const off = Math.abs(arrowShape(arrow).angle - towardCenter) % 360;
      expect(Math.min(off, 360 - off)).toBeLessThan(1);
      // Outside the circle's outer stroke (5 bigger), with room to spare.
      const outside = Math.hypot((arrow.headX - cx) / (rx + 5), (arrow.headY - cy) / (ry + 5));
      expect(outside).toBeGreaterThan(1.05);
    }
  });

  it('spread their arrows out, even by the edge of the window', () => {
    // A sidebar button: half the directions point off screen, and the card covers more. The first 40 seconds'
    // arrows stay well apart.
    const sidebar = calloutLayout({ left: 10, top: 100, width: 220, height: 36 }, viewport, {
      width: 300,
      height: 160,
    });
    const tips = extraMarks(sidebar, 6, viewport).flatMap((mark) => (mark.arrow ? [mark.arrow] : []));
    expect(tips.length).toBeGreaterThan(3);
    for (const [i, a] of tips.entries()) {
      for (const b of tips.slice(i + 1)) {
        expect(Math.hypot(a.headX - b.headX, a.headY - b.headY)).toBeGreaterThan(20);
      }
    }
  });

  it('leave out the arrow when there is no room for one', () => {
    const tiny = { width: 200, height: 120 };
    const cramped = calloutLayout({ left: 60, top: 40, width: 80, height: 40 }, tiny, { width: 100, height: 60 });
    expect(extraMarks(cramped, 1, tiny)[0]!.arrow).toBeUndefined();
  });
});
