import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ShortcutSettings } from '../../lib/shortcuts';
import { calloutLayout, INTRO_STEPS, nextTip, type Box, type TutorialState } from '../../lib/tutorial';

interface TutorialProps {
  state: TutorialState;
  onChange: (state: TutorialState) => void;
  shortcuts: ShortcutSettings;
}

/**
 * The intro pop-ups on the first visit, then a tip the first time each marked
 * (`data-tour`) element is on screen. While a dialog is open, only tips for
 * elements inside it show, drawn inside it so they sit above it.
 */
export function Tutorial({ state, onChange, shortcuts }: TutorialProps) {
  const [introPage, setIntroPage] = useState(0);
  const screen = useTourTargets();

  // The intro points at the sidebar, which is out of reach while a dialog is open.
  if (screen.dialog && !state.introDone) return null;

  function finishIntro() {
    setIntroPage(0); // so a replay starts at the beginning
    onChange({ ...state, introDone: true });
  }

  let content: { id: string; title: string; text: string; buttons: ReactNode; target: string };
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
  title: string;
  text: string;
  buttons: ReactNode;
}

/** Until the card has been measured. */
const DEFAULT_CARD_SIZE = { width: 300, height: 160 };

/** A big red circle around the target, a big red arrow pointing at it, and the card. */
function Callout({ target, viewport, title, text, buttons }: CalloutProps) {
  const titleId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const [cardSize, setCardSize] = useState(DEFAULT_CARD_SIZE);

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    if (width !== cardSize.width || height !== cardSize.height) setCardSize({ width, height });
  });

  const layout = target ? calloutLayout(target, viewport, cardSize) : undefined;
  const cardStyle = layout
    ? { left: layout.card.left, top: layout.card.top }
    : { left: (viewport.width - cardSize.width) / 2, top: (viewport.height - cardSize.height) / 2 };

  return (
    <div className="tutorial">
      {layout && (
        <svg className="tutorial-marks" aria-hidden="true">
          <Circle {...layout.circle} />
          <Arrow {...layout.arrow} />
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

/** Two slightly crooked ellipses, like a circle drawn with a marker. */
function Circle({ cx, cy, rx, ry }: { cx: number; cy: number; rx: number; ry: number }) {
  return (
    <g className="tutorial-circle">
      <ellipse cx={cx} cy={cy} rx={rx} ry={ry} transform={`rotate(-4 ${cx} ${cy})`} />
      <ellipse
        className="tutorial-circle-second"
        cx={cx + 2}
        cy={cy - 1}
        rx={rx + 5}
        ry={ry + 3}
        transform={`rotate(3 ${cx} ${cy})`}
      />
    </g>
  );
}

/** Drawn pointing along +x with its tip at the origin, then turned into place. */
function Arrow({ tailX, tailY, headX, headY }: { tailX: number; tailY: number; headX: number; headY: number }) {
  const length = Math.hypot(headX - tailX, headY - tailY);
  const angle = (Math.atan2(headY - tailY, headX - tailX) * 180) / Math.PI;
  return (
    <g transform={`translate(${headX} ${headY}) rotate(${angle})`}>
      {/* The inner group bounces along the arrow's own direction. */}
      <g className="tutorial-arrow">
        <line className="tutorial-arrow-outline" x1={-length} y1={0} x2={-50} y2={0} />
        <line className="tutorial-arrow-shaft" x1={-length} y1={0} x2={-50} y2={0} />
        <polygon className="tutorial-arrow-head" points="0,0 -64,-44 -52,0 -64,44" />
      </g>
    </g>
  );
}

interface TourScreen {
  /** Marked elements that are on screen and not covered, by `data-tour` value. */
  targets: Map<string, Box>;
  /** The open dialog, if any. Only elements inside it count. */
  dialog: HTMLDialogElement | null;
  viewport: { width: number; height: number };
}

function scanScreen(): TourScreen {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const targets = new Map<string, Box>();
  // A modal dialog sits above everything and makes the rest of the page inert.
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');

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
  return { targets, dialog, viewport };
}

/** Compares screens by what would change the drawing. */
function screenKey(screen: TourScreen): string {
  const boxes = [...screen.targets].map(
    ([name, box]) => `${name}:${Math.round(box.left)},${Math.round(box.top)},${Math.round(box.width)},${Math.round(box.height)}`,
  );
  return `${screen.dialog !== null}|${screen.viewport.width}x${screen.viewport.height}|${boxes.join(';')}`;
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
