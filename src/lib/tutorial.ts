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
        'Make a note for an NPC, a place, a faction, an item, a session, or anything else. Pick a template and its fields are ready to fill in.',
        shortcuts.newNote,
      ),
  },
  {
    id: 'search',
    target: 'search',
    title: 'Search',
    text: (shortcuts) =>
      withKeys('Find any note by its title, an alias, or a field. Press Enter on a new name to create it.', shortcuts.search),
  },
  {
    id: 'newMap',
    target: 'newMap',
    title: 'New map',
    text: () => 'Drop in a map image, or draft one right here. Then click the map to pin notes to it.',
  },
];

/** In the order they are shown when several are on screen at once. */
export const TIPS: TutorialStep[] = [
  {
    id: 'session',
    target: 'session',
    title: 'Start session',
    text: () => 'Press it when you start playing. Every note you create until End session links back to this one.',
  },
  {
    id: 'body',
    target: 'body',
    title: 'Links',
    text: () => 'Type [[ in the body to link a note or map. Preview shows the links you can click.',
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
    text: () => 'Star a note to keep it at the top of the sidebar.',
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
    text: (shortcuts) =>
      `Click the map, or drag a note from the sidebar onto it, to add a pin. Right-click a pin to edit it. Scroll in on a pinned map to enter it, and scroll out${
        formatBindings(shortcuts.close) ? ` (or press ${formatBindings(shortcuts.close)})` : ''
      } to go back.`,
  },
  {
    id: 'editDrawing',
    target: 'editDrawing',
    title: 'Edit drawing',
    text: () => 'Change a map you drafted. Pins stay where they are.',
  },
  {
    id: 'drafting',
    target: 'drafting',
    title: 'Quick drafts only',
    text: () =>
      "Drafting is for rough maps you need right now, like a room the players just walked into. It isn't meant for maps you'll keep using for a long time: for those, use a real map maker and upload the image.",
  },
  {
    id: 'needsTemplate',
    target: 'needsTemplate',
    title: 'Needs a template',
    text: () => 'Notes made by clicking a link to nothing wait here until you give them a template.',
  },
  {
    id: 'groupBy',
    target: 'groupBy',
    title: 'Grouping',
    text: () => 'Group the notes by template, by location, or (for NPCs) by faction.',
  },
  {
    id: 'campaigns',
    target: 'campaigns',
    title: 'Campaigns & backups',
    text: () =>
      'Switch campaigns, export or import a backup, back up online, import an Obsidian folder, or add the sample campaign.',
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
// Where the circle, arrow, and card go

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CalloutLayout {
  circle: { cx: number; cy: number; rx: number; ry: number };
  /** The arrow points from the tail to the head, which touches the circle. */
  arrow: { tailX: number; tailY: number; headX: number; headY: number };
  card: { left: number; top: number };
}

const ARROW_LENGTH = 160;
/** How far the arrow tail is pushed sideways, so it comes in at a slant. */
const ARROW_SLANT = 0.45;
const GAP = 8;
const EDGE = 12;
/** A target bigger than this (both ways) is circled in the middle, e.g. the map. */
const BIG_TARGET = 300;
const BIG_TARGET_FOCUS = 120;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

type Side = 'right' | 'below' | 'left' | 'above';

/**
 * Lays out a callout for `target` in a `viewport`-sized window: an ellipse around the target, an arrow from
 * the side with the most room, and the card at the arrow's tail, kept inside the window.
 */
export function calloutLayout(
  target: Box,
  viewport: { width: number; height: number },
  card: { width: number; height: number },
): CalloutLayout {
  const focus =
    target.width > BIG_TARGET && target.height > BIG_TARGET
      ? {
          left: target.left + (target.width - BIG_TARGET_FOCUS) / 2,
          top: target.top + (target.height - BIG_TARGET_FOCUS) / 2,
          width: BIG_TARGET_FOCUS,
          height: BIG_TARGET_FOCUS,
        }
      : target;

  const cx = focus.left + focus.width / 2;
  const cy = focus.top + focus.height / 2;
  const rx = (focus.width / 2) * 1.2 + 10;
  const ry = (focus.height / 2) * 1.3 + 10;

  // Ties go to the earlier side.
  const room: [Side, number][] = [
    ['right', viewport.width - (cx + rx)],
    ['below', viewport.height - (cy + ry)],
    ['left', cx - rx],
    ['above', cy - ry],
  ];
  const side = room.reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];

  const slant = ARROW_LENGTH * ARROW_SLANT;
  let headX = cx;
  let headY = cy;
  let tailX = cx;
  let tailY = cy;
  let cardLeft: number;
  let cardTop: number;
  if (side === 'right' || side === 'left') {
    const direction = side === 'right' ? 1 : -1;
    headX = cx + direction * (rx + GAP);
    tailX = headX + direction * ARROW_LENGTH;
    tailY = headY + slant;
    cardLeft = side === 'right' ? tailX + GAP : tailX - GAP - card.width;
    cardTop = tailY - card.height / 4;
  } else {
    const direction = side === 'below' ? 1 : -1;
    headY = cy + direction * (ry + GAP);
    tailY = headY + direction * ARROW_LENGTH;
    tailX = headX + slant;
    cardLeft = tailX - card.width / 4;
    cardTop = side === 'below' ? tailY + GAP : tailY - GAP - card.height;
  }

  return {
    circle: { cx, cy, rx, ry },
    arrow: { tailX, tailY, headX, headY },
    card: {
      left: clamp(cardLeft, EDGE, viewport.width - card.width - EDGE),
      top: clamp(cardTop, EDGE, viewport.height - card.height - EDGE),
    },
  };
}
