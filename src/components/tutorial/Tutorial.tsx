import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ShortcutSettings } from '../../lib/shortcuts';
import {
  ARROW_HEAD,
  arrowShape,
  calloutLayout,
  extraMarks,
  extraMarkTime,
  INTRO_STEPS,
  MAX_EXTRA_MARKS,
  nextTip,
  type ArrowPlace,
  type Box,
  type Ellipse,
  type TutorialState,
} from '../../lib/tutorial';

interface TutorialProps {
  state: TutorialState;
  onChange: (state: TutorialState) => void;
  shortcuts: ShortcutSettings;
}

/**
 * The intro pop-ups on the first visit, then a tip the first time each marked
 * (`data-tour`) element is on screen. While a dialog is open, only tips for
 * elements inside it show, drawn inside it so they sit above it. Nothing shows
 * over the crash screen or the small-screen notice; what was showing comes back
 * after it, still unseen.
 */
export function Tutorial({ state, onChange, shortcuts }: TutorialProps) {
  const [introPage, setIntroPage] = useState(0);
  const screen = useTourTargets();

  if (screen.covered) return null;

  // The intro points at the sidebar, which is out of reach while a dialog is open.
  if (screen.dialog && !state.introDone) return null;

  function finishIntro() {
    setIntroPage(0); // so a replay starts at the beginning
    onChange({ ...state, introDone: true });
  }

  let content: {
    id: string;
    title: string;
    text: string;
    buttons: ReactNode;
    target: string;
    circleWhole?: boolean;
  };
  if (!state.introDone) {
    const step = INTRO_STEPS[introPage] ?? INTRO_STEPS[0]!;
    const last = introPage === INTRO_STEPS.length - 1;
    content = {
      ...step,
      text: step.text(shortcuts),
      buttons: (
        <>
          <button type="button" className="small-button tutorial-button-start" onClick={finishIntro}>
            Skip
          </button>
          {introPage > 0 && (
            <button type="button" className="small-button" onClick={() => setIntroPage(introPage - 1)}>
              Back
            </button>
          )}
          <button
            type="button"
            className="primary-button"
            autoFocus
            onClick={() => (last ? finishIntro() : setIntroPage(introPage + 1))}
          >
            {last ? 'Done' : `Next (${introPage + 1}/${INTRO_STEPS.length})`}
          </button>
        </>
      ),
    };
  } else {
    const tip = nextTip(state, new Set(screen.targets.keys()));
    if (!tip) return null;
    content = {
      ...tip,
      text: tip.text(shortcuts),
      buttons: (
        <>
          <button
            type="button"
            className="small-button tutorial-button-start"
            onClick={() => onChange({ ...state, off: true })}
          >
            No more tips
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={() => onChange({ ...state, seen: [...state.seen, tip.id] })}
          >
            Got it
          </button>
        </>
      ),
    };
  }

  return createPortal(
    <Callout
      key={content.id}
      target={screen.targets.get(content.target)}
      viewport={screen.viewport}
      circleWhole={content.circleWhole ?? false}
      title={content.title}
      text={content.text}
      buttons={content.buttons}
    />,
    screen.dialog ?? document.body,
  );
}

interface CalloutProps {
  /** Where the element pointed at is; without one, the card is centered with no arrow. */
  target: Box | undefined;
  viewport: { width: number; height: number };
  /** Circle the whole target even when it is big. */
  circleWhole: boolean;
  title: string;
  text: string;
  buttons: ReactNode;
}

/** Until the card has been measured. */
const DEFAULT_CARD_SIZE = { width: 300, height: 160 };

/**
 * A big red circle around the target and the card next to it. The circle is drawn in like a marker, and more
 * circles and arrows keep being drawn around the target, each after a longer wait.
 */
function Callout({ target, viewport, circleWhole, title, text, buttons }: CalloutProps) {
  const titleId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const [cardSize, setCardSize] = useState(DEFAULT_CARD_SIZE);
  const extraCount = useExtraMarkCount();

  // Measures the card after every render; it only sets state when the size changed, so it settles.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- no dependency list on purpose (see above)
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    if (width !== cardSize.width || height !== cardSize.height) setCardSize({ width, height });
  });

  const layout = target ? calloutLayout(target, viewport, cardSize, circleWhole) : undefined;
  const cardStyle = layout
    ? { left: layout.card.left, top: layout.card.top }
    : { left: (viewport.width - cardSize.width) / 2, top: (viewport.height - cardSize.height) / 2 };

  const extras = layout
    ? extraMarks(layout, extraCount, viewport).map((mark, index) => (
        <g key={index}>
          <Circle {...mark.circle} tilt={mark.tilt} />
          {mark.arrow && <Arrow {...mark.arrow} />}
        </g>
      ))
    : [];

  return (
    <div className="tutorial">
      {layout && (
        <svg className="tutorial-marks" aria-hidden="true">
          {extras}
          <Circle {...layout.circle} tilt={-4} />
        </svg>
      )}
      <div ref={cardRef} className="tutorial-card" style={cardStyle} role="dialog" aria-labelledby={titleId}>
        <h2 id={titleId}>{title}</h2>
        <p>{text}</p>
        <div className="tutorial-buttons">{buttons}</div>
      </div>
    </div>
  );
}

/** How many extra marks to draw: one more at each `extraMarkTime`, counted from when the callout appeared. */
function useExtraMarkCount(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (count >= MAX_EXTRA_MARKS) return;
    const wait = extraMarkTime(count + 1) - extraMarkTime(count);
    const timer = setTimeout(() => setCount(count + 1), wait);
    return () => clearTimeout(timer);
  }, [count]);
  return count;
}

/** Two slightly crooked ellipses, like a circle drawn with a marker. */
function Circle({ cx, cy, rx, ry, tilt }: Ellipse & { tilt: number }) {
  return (
    <g className="tutorial-circle">
      <ellipse
        className="tutorial-draw"
        pathLength={1}
        cx={cx}
        cy={cy}
        rx={rx}
        ry={ry}
        transform={`rotate(${tilt} ${cx} ${cy})`}
      />
      <ellipse
        className="tutorial-draw tutorial-circle-second"
        pathLength={1}
        cx={cx + 2}
        cy={cy - 1}
        rx={rx + 5}
        ry={ry + 3}
        transform={`rotate(${tilt + 7} ${cx} ${cy})`}
      />
    </g>
  );
}

/** Drawn pointing along +x with its tip at the origin, then turned into place. */
function Arrow(place: ArrowPlace) {
  const { headX, headY, angle, shaft } = arrowShape(place);
  return (
    <g className="tutorial-arrow" transform={`translate(${headX} ${headY}) rotate(${angle})`}>
      <path className="tutorial-draw" pathLength={1} d={shaft} />
      <polygon points={ARROW_HEAD} />
    </g>
  );
}

interface TourScreen {
  /** Marked elements that are on screen and not covered, by `data-tour` value. */
  targets: Map<string, Box>;
  /** The open dialog, if any. Only elements inside it count. */
  dialog: HTMLDialogElement | null;
  /** Whether the crash screen or the small-screen notice is showing. */
  covered: boolean;
  viewport: { width: number; height: number };
}

function scanScreen(): TourScreen {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const targets = new Map<string, Box>();
  // A modal dialog sits above everything and makes the rest of the page inert.
  // With two open (a question asked from inside New map), the later one in the
  // page is on top: the confirmation dialog is rendered after everything else.
  const openDialogs = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
  const dialog = openDialogs.item(openDialogs.length - 1); // null if none is open

  for (const element of document.querySelectorAll<HTMLElement>('[data-tour]')) {
    const name = element.dataset.tour;
    if (!name || targets.has(name) || element.closest('dialog') !== dialog) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const left = Math.max(rect.left, 0);
    const right = Math.min(rect.right, viewport.width);
    const top = Math.max(rect.top, 0);
    const bottom = Math.min(rect.bottom, viewport.height);
    if (left >= right || top >= bottom) continue;
    // Skip elements scrolled out of their container or covered by something else (but not by the tutorial).
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    if (!hit || !(element.contains(hit) || hit.closest('.tutorial'))) continue;
    targets.set(name, { left: rect.left, top: rect.top, width: rect.width, height: rect.height });
  }
  return { targets, dialog, covered: document.querySelector('.crash-screen, .small-screen-notice') !== null, viewport };
}

/** Compares screens by what would change the drawing. */
function screenKey(screen: TourScreen): string {
  const boxes = [...screen.targets].map(
    ([name, box]) =>
      `${name}:${Math.round(box.left)},${Math.round(box.top)},${Math.round(box.width)},${Math.round(box.height)}`,
  );
  return `${screen.dialog !== null}|${screen.covered}|${screen.viewport.width}x${screen.viewport.height}|${boxes.join(';')}`;
}

/** Rescans for marked elements (at most once a frame) whenever the page changes, scrolls, or resizes. */
function useTourTargets(): TourScreen {
  const [screen, setScreen] = useState(scanScreen);

  useEffect(() => {
    let frame = 0;
    let lastKey = '';
    let lastDialog: HTMLDialogElement | null = null;
    function scan() {
      frame = 0;
      const next = scanScreen();
      const key = screenKey(next);
      if (key === lastKey && next.dialog === lastDialog) return;
      lastKey = key;
      lastDialog = next.dialog;
      setScreen(next);
    }
    function schedule() {
      if (frame === 0) frame = requestAnimationFrame(scan);
    }
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(frame);
    };
  }, []);

  return screen;
}
