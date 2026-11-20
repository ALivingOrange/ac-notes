// The tutorial: three intro pop-ups on the first visit, then one tip for each
// button the first time it is on screen. Pop-ups point at elements marked
// with `data-tour="<target>"`. What has been seen is remembered per browser.

import { formatBindings, type KeyBinding, type ShortcutSettings } from './shortcuts';

export interface TutorialStep {
  id: string;
  /** The `data-tour` value of the element it points at. */
  target: string;
  title: string;
  text: (shortcuts: ShortcutSettings) => string;
  /** Circle the whole element even when it is big (else a big one is circled in the middle, e.g. the map). */
  circleWhole?: boolean;
}

/** Adds the shortcut, if there is one (they can be removed in Settings). */
function withKeys(text: string, bindings: readonly KeyBinding[]): string {
  const keys = formatBindings(bindings);
  return keys ? `${text} Shortcut: ${keys}.` : text;
}

export const INTRO_STEPS: TutorialStep[] = [
  {
    id: 'newNote',
    target: 'newNote',
    title: 'New note',
    text: (shortcuts) =>
      withKeys(
        'Make a note for a character, a place, a faction, an item, a session, or anything else. Pick a template and its fields are ready to fill in.',
        shortcuts.newNote,
      ),
  },
  {
    id: 'search',
    target: 'search',
    title: 'Search',
    text: (shortcuts) =>
      withKeys(
        'Find any note by its title, an alias, or a field. Press Enter on a new name to create it.',
        shortcuts.search,
      ),
  },
  {
    id: 'newMap',
    target: 'newMap',
    title: 'New map',
    text: () => 'Drop in a map image, or draft a quick and dirty one right here.',
  },
];

/** In the order they are shown when several are on screen at once. */
export const TIPS: TutorialStep[] = [
  {
    id: 'session',
    target: 'session',
    title: 'Start session',
    text: () => 'Automatically connects notes to the session they’re made during.',
  },
  {
    id: 'body',
    target: 'body',
    title: 'Links',
    circleWhole: true,
    text: (shortcuts) =>
      withKeys(
        'You can link a note or map by title in a note\'s text or fields. Try typing "[["',
        shortcuts.togglePreview,
      ),
  },
  {
    id: 'aliases',
    target: 'aliases',
    title: 'Aliases',
    text: () => 'Other names for this note. Links and search find it under them too.',
  },
  {
    id: 'favorite',
    target: 'favorite',
    title: 'Favorite',
    text: () => 'Favorited notes are kept at the top of the sidebar.',
  },
  {
    id: 'backlinks',
    target: 'backlinks',
    title: 'Backlinks',
    text: () => 'Every note and map that links here.',
  },
  {
    id: 'map',
    target: 'map',
    title: 'Pins',
    text: () => 'Click the map or drag a note from the sidebar to add a pin. Right-click a pin to edit it.',
  },
  {
    id: 'editDrawing',
    target: 'editDrawing',
    title: 'Edit drawing',
    text: () => 'Change a drafted map. Pins remain.',
  },
  {
    id: 'drafting',
    target: 'drafting',
    title: 'Quick drafts only',
    text: () =>
      'Drafting is meant for rough quick maps. For results that actually look good, I recommend a software that’s focused on them. Or drawing them digitally. Or drawing them on paper.',
  },
  {
    id: 'needsTemplate',
    target: 'needsTemplate',
    title: 'Needs a template',
    text: () =>
      'You’ll never guess what this group is for (notes without a template, it’s for notes that don’t have a template yet).',
  },
  {
    id: 'groupBy',
    target: 'groupBy',
    title: 'Grouping',
    text: () => 'Sort the notes by template, by location, or (for characters) by faction.',
  },
  {
    id: 'campaigns',
    target: 'campaigns',
    title: 'Campaigns & backups',
    text: () =>
      'Switch campaigns, export or import a backup, back up online, import a folder of external notes (markdown only for now), or add the sample campaign.',
  },
];

export interface TutorialState {
  introDone: boolean;
  /** Ids of tips that were dismissed. */
  seen: string[];
  /** "No more tips" was pressed. */
  off: boolean;
}

export const FRESH_TUTORIAL: TutorialState = { introDone: false, seen: [], off: false };

/** Reads a stored state; anything missing or unreadable starts fresh. */
export function parseTutorialState(text: string | undefined): TutorialState {
  if (text === undefined) return FRESH_TUTORIAL;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null) return FRESH_TUTORIAL;
    const { introDone, seen, off } = value as Record<string, unknown>;
    return {
      introDone: introDone === true,
      seen: Array.isArray(seen) ? seen.filter((id): id is string => typeof id === 'string') : [],
      off: off === true,
    };
  } catch {
    return FRESH_TUTORIAL;
  }
}

/** The tip to show: the first one not yet seen whose target is on screen. */
export function nextTip(state: TutorialState, visibleTargets: ReadonlySet<string>): TutorialStep | undefined {
  if (!state.introDone || state.off) return undefined;
  return TIPS.find((tip) => !state.seen.includes(tip.id) && visibleTargets.has(tip.target));
}

// ---------------------------------------------------------------------------
// Where the circle and card go

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Ellipse {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

/** From the tail to the head, which touches the circle. */
export interface Line {
  tailX: number;
  tailY: number;
  headX: number;
  headY: number;
}

/**
 * An arrow whose shaft is part of a circle (it curves the same amount all along), turning `turn` degrees from
 * tail to head: clockwise on screen if positive.
 */
export interface ArrowPlace extends Line {
  turn: number;
}

export interface CalloutLayout {
  circle: Ellipse;
  /**
   * The way from the circle to the card, which sits at its tail. No arrow is drawn along it (the card is enough),
   * and the arrows that are drawn keep away from it.
   */
  toCard: Line;
  card: Box;
}

/** How far from the circle the card is. */
const CARD_DISTANCE = 48;
/** How far the card is pushed sideways, so the way to it comes in at a slant. */
const CARD_SLANT = 0.45;
const ARROW_LENGTH = 150;
const GAP = 8;
const EDGE = 12;
/** A target bigger than this (both ways) is circled in the middle, e.g. the map, unless `circleWhole`. */
const BIG_TARGET = 300;
const BIG_TARGET_FOCUS = 120;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

type Side = 'right' | 'below' | 'left' | 'above';

/**
 * Lays out a callout for `target` in a `viewport`-sized window: an ellipse around the target, and the card
 * just off it on the side with the most room, kept inside the window. With `circleWhole`, a big target is
 * circled whole, corners included.
 */
export function calloutLayout(
  target: Box,
  viewport: { width: number; height: number },
  card: { width: number; height: number },
  circleWhole = false,
): CalloutLayout {
  const big = target.width > BIG_TARGET && target.height > BIG_TARGET;
  const focus =
    big && !circleWhole
      ? {
          left: target.left + (target.width - BIG_TARGET_FOCUS) / 2,
          top: target.top + (target.height - BIG_TARGET_FOCUS) / 2,
          width: BIG_TARGET_FOCUS,
          height: BIG_TARGET_FOCUS,
        }
      : target;

  const cx = focus.left + focus.width / 2;
  const cy = focus.top + focus.height / 2;
  // A small target's ellipse may cut its corners a little; a big one circled whole uses √2, the smallest
  // ellipse of the box's shape that goes through its corners.
  const rx = (focus.width / 2) * (big ? Math.SQRT2 : 1.2) + 10;
  const ry = (focus.height / 2) * (big ? Math.SQRT2 : 1.3) + 10;

  // Ties go to the earlier side.
  const room: [Side, number][] = [
    ['right', viewport.width - (cx + rx)],
    ['below', viewport.height - (cy + ry)],
    ['left', cx - rx],
    ['above', cy - ry],
  ];
  const side = room.reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];

  const slant = CARD_DISTANCE * CARD_SLANT;
  let headX = cx;
  let headY = cy;
  let tailX: number;
  let tailY: number;
  let cardLeft: number;
  let cardTop: number;
  if (side === 'right' || side === 'left') {
    const direction = side === 'right' ? 1 : -1;
    headX = cx + direction * (rx + GAP);
    tailX = headX + direction * CARD_DISTANCE;
    tailY = headY + slant;
    cardLeft = side === 'right' ? tailX + GAP : tailX - GAP - card.width;
    cardTop = tailY - card.height / 4;
  } else {
    const direction = side === 'below' ? 1 : -1;
    headY = cy + direction * (ry + GAP);
    tailY = headY + direction * CARD_DISTANCE;
    tailX = headX + slant;
    cardLeft = tailX - card.width / 4;
    cardTop = side === 'below' ? tailY + GAP : tailY - GAP - card.height;
  }

  return {
    circle: { cx, cy, rx, ry },
    toCard: { tailX, tailY, headX, headY },
    card: {
      left: clamp(cardLeft, EDGE, viewport.width - card.width - EDGE),
      top: clamp(cardTop, EDGE, viewport.height - card.height - EDGE),
      width: card.width,
      height: card.height,
    },
  };
}

// ---------------------------------------------------------------------------
// The arrow's arc

/** How far back from the tip the shaft stops, so its round end is hidden under the head (see `ARROW_HEAD`). */
export const SHAFT_STOP = 12;
/** The head, pointing along +x with its tip at the origin. The shaft ends in its notch. */
export const ARROW_HEAD = '0,0 -18,-12 -13,0 -18,12';

export interface ArrowShape {
  /** Where the tip is, and the way the head points there (degrees, clockwise from +x). */
  headX: number;
  headY: number;
  angle: number;
  /** The shaft as an SVG path, drawn with the tip at the origin and the head pointing along +x. */
  shaft: string;
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/** Radians to degrees, between -180 and 180. */
function degrees(radians: number): number {
  const turned = (((((radians * 180) / Math.PI) % 360) + 540) % 360) - 180;
  return turned === -180 ? 180 : turned;
}

/**
 * First works in a frame with the tip at the origin and the curve heading along +x there. The shaft's circle
 * then touches the origin, with its center straight across from it at (0, ±radius), and going back along the
 * shaft by an angle `a` (round that center) reaches (-radius·sin a, ±radius·(1 - cos a)). The tail is `turn`
 * back, and the shaft stops `SHAFT_STOP` short of the tip, still on the circle.
 *
 * By the shaft's end the curve has already turned a little, so the head is aimed from there to the tip: the
 * frame is turned that little bit more, which puts the shaft's end straight behind the tip, in the head's notch.
 */
export function arrowShape(arrow: ArrowPlace): ArrowShape {
  const length = Math.hypot(arrow.tailX - arrow.headX, arrow.tailY - arrow.headY) || 1;
  // Which way from the tip, on screen, the tail is.
  const toTail = Math.atan2(arrow.tailY - arrow.headY, arrow.tailX - arrow.headX);
  const turn = (Math.abs(arrow.turn) * Math.PI) / 180;

  if (turn < 0.01) {
    return {
      headX: arrow.headX,
      headY: arrow.headY,
      angle: degrees(toTail + Math.PI),
      shaft: `M ${round1(-length)} 0 L ${-SHAFT_STOP} 0`,
    };
  }

  // A clockwise turn on screen has the center to the right of the way it heads, which is +y in the head's frame.
  const side = arrow.turn > 0 ? 1 : -1;
  const radius = length / (2 * Math.sin(turn / 2));
  const pointBack = (angle: number) => ({
    x: -radius * Math.sin(angle),
    y: side * radius * (1 - Math.cos(angle)),
  });
  const curveEnd = pointBack(Math.min(SHAFT_STOP / radius, turn));
  // Turning by `aim` puts the shaft's end on the -x axis.
  const aim = Math.atan2(-curveEnd.y, -curveEnd.x);
  const turnBy = (point: { x: number; y: number }) => ({
    x: point.x * Math.cos(aim) + point.y * Math.sin(aim),
    y: -point.x * Math.sin(aim) + point.y * Math.cos(aim),
  });
  const tail = turnBy(pointBack(turn));
  const end = turnBy(curveEnd);
  // Turn the frame so the tail lands where it was asked for.
  const angle = toTail - Math.atan2(tail.y, tail.x);
  const largeArc = turn - SHAFT_STOP / radius > Math.PI ? 1 : 0;
  // Going forward means the angle round the center grows for a clockwise turn (SVG's sweep flag 1).
  const sweep = side > 0 ? 1 : 0;

  return {
    headX: arrow.headX,
    headY: arrow.headY,
    angle: degrees(angle),
    shaft:
      `M ${round1(tail.x)} ${round1(tail.y)} ` +
      `A ${round1(radius)} ${round1(radius)} 0 ${largeArc} ${sweep} ${round1(end.x)} ${round1(end.y)}`,
  };
}

// ---------------------------------------------------------------------------
// More circles and arrows, coming slower and slower

/** When the first extra mark is drawn, after the callout appears (ms). */
const FIRST_EXTRA_MS = 2000;
/** Each wait is this much longer than the one before, so the count grows with the log of the time. */
const EXTRA_SLOWDOWN = 1.5;
/** By then the wait is over an hour. */
export const MAX_EXTRA_MARKS = 20;

/** How long after the callout appears extra mark `index` (1, 2, …) is drawn, in ms. */
export function extraMarkTime(index: number): number {
  return (FIRST_EXTRA_MS * (EXTRA_SLOWDOWN ** index - 1)) / (EXTRA_SLOWDOWN - 1);
}

/** A repeatable "random" number in [0, 1) for a mark and a property of it. */
function wobble(index: number, which: number): number {
  const value = Math.sin(index * 12.9898 + which * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

export interface ExtraMark {
  circle: Ellipse;
  /** The way the circle is turned (degrees). */
  tilt: number;
  /** Left out when no direction has room for it. */
  arrow?: ArrowPlace;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** How many directions round the circle are tried before allowing arrows closer together. */
const EXTRA_ARROW_TRIES = 60;
/** How far an arrow's shaft turns from tail to head (degrees). */
const MIN_ARROW_TURN = 30;
const MAX_ARROW_TURN = 120;
/** The space between a circle and the tips of the arrows pointing at it. */
const ARROW_GAP = 14;
/** Arrows closer together than this (radians, about 25°) would look like they come from one place. */
const MIN_ARROW_SPREAD = 0.45;

/** How far apart two directions are, the short way round (radians). */
function angleBetween(a: number, b: number): number {
  const turn = Math.abs(a - b) % (2 * Math.PI);
  return Math.min(turn, 2 * Math.PI - turn);
}

/**
 * How far the line from tip to tail is turned from straight back along the way the head points (radians): half
 * the turn, as the arc meets its chord at half the angle it turns through, less the bit `arrowShape` aims the
 * head back by. Positive is clockwise on screen.
 */
function arrowChordTurn(length: number, turn: number): number {
  const radians = (Math.abs(turn) * Math.PI) / 180;
  const radius = length / (2 * Math.sin(radians / 2));
  const aimedBack = Math.min(SHAFT_STOP / radius, radians) / 2;
  return -Math.sign(turn) * (radians / 2 - aimedBack);
}

/** Whether a point is on the card, or nearly. */
function underCard(card: Box, x: number, y: number): boolean {
  return (
    x > card.left - GAP && x < card.left + card.width + GAP && y > card.top - GAP && y < card.top + card.height + GAP
  );
}

/**
 * Extra marks 1 to `count` around the same target as `layout`: each a looser circle, and an arrow from a new
 * direction. Directions step round by the golden angle from the way to the card, skipping any whose tail would be
 * off screen or under the card, or that are too close to an arrow already drawn (a closer gap is allowed once none
 * is left), so no two arrows share a direction. Same inputs, same marks.
 */
export function extraMarks(
  layout: CalloutLayout,
  count: number,
  viewport: { width: number; height: number },
): ExtraMark[] {
  const { toCard } = layout;
  const first = Math.atan2(toCard.tailY - toCard.headY, toCard.tailX - toCard.headX);
  const used = [first];
  let step = 0;
  const marks: ExtraMark[] = [];

  for (let index = 1; index <= count; index++) {
    const { cx, cy, rx, ry } = layout.circle;
    const grow = 1 + 0.12 * Math.log1p(index) + 0.06 * wobble(index, 1);
    const circle = {
      cx: cx + (wobble(index, 2) - 0.5) * 8,
      cy: cy + (wobble(index, 3) - 0.5) * 6,
      rx: rx * grow + 4,
      ry: ry * grow + 3,
    };
    const tilt = (wobble(index, 4) - 0.5) * 16;
    const mark: ExtraMark = { circle, tilt };

    const length = ARROW_LENGTH * (0.7 + 0.3 * wobble(index, 5));
    const turn = (index % 2 === 0 ? 1 : -1) * (MIN_ARROW_TURN + (MAX_ARROW_TURN - MIN_ARROW_TURN) * wobble(index, 6));
    // Once the circle is crowded, arrows may come closer together, but never from the same place.
    for (let spread = MIN_ARROW_SPREAD; !mark.arrow && spread > MIN_ARROW_SPREAD / 8; spread /= 2) {
      for (let tries = 0; tries < EXTRA_ARROW_TRIES; tries++) {
        step++;
        const direction = first + step * GOLDEN_ANGLE;
        if (used.some((other) => angleBetween(direction, other) < spread)) continue;
        // The tip stands a little off the circle (its outer stroke is 5 bigger), in this direction from the center.
        const headX = circle.cx + (circle.rx + 5 + ARROW_GAP) * Math.cos(direction);
        const headY = circle.cy + (circle.ry + 5 + ARROW_GAP) * Math.sin(direction);
        // The tail goes back from there so that the head ends up pointing at the center.
        const back = Math.atan2(headY - circle.cy, headX - circle.cx) + arrowChordTurn(length, turn);
        const tailX = headX + length * Math.cos(back);
        const tailY = headY + length * Math.sin(back);
        if (tailX < EDGE || tailX > viewport.width - EDGE || tailY < EDGE || tailY > viewport.height - EDGE) continue;
        if (underCard(layout.card, tailX, tailY) || underCard(layout.card, (tailX + headX) / 2, (tailY + headY) / 2)) {
          continue;
        }
        used.push(direction);
        mark.arrow = { tailX, tailY, headX, headY, turn };
        break;
      }
    }
    marks.push(mark);
  }
  return marks;
}
