import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type AnimationEvent,
  type CSSProperties,
  type DragEvent,
  type PointerEvent,
  type Ref,
} from 'react';
import { createPin, restorePin, updatePin } from '../../db/pins';
import { isLinkRef, type CampaignMap, type LinkRef, type Note, type Pin, type TemplateType } from '../../db/schema';
import { useActionError } from '../../hooks/useActionError';
import { useLinkHover } from '../../hooks/useLinkHover';
import { useMapGestures } from '../../hooks/useMapGestures';
import { preloadMapImage, useMapImage, type LoadedImage } from '../../hooks/useMapImage';
import { useSettings } from '../../hooks/useSettings';
import { isTyping } from '../../lib/isTyping';
import { linkDragKind, readLinkDragData } from '../../lib/linkDrag';
import type { LinkOption } from '../../lib/linkOptions';
import { pinPointingTo } from '../../lib/mapNavigation';
import {
  clearMapTransition,
  peekMapTransition,
  prefersReducedMotion,
  type MapScreenView,
  type MapTransition,
} from '../../lib/mapTransition';
import {
  drawnSize,
  isZoomedIn,
  isZoomedOut,
  nearestPinWithin,
  percentToViewport,
  pixelToPercent,
  viewportToPercent,
  type PanDirection,
  type Point,
  type View,
} from '../../lib/mapView';
import { mainImageId } from '../../lib/noteImages';
import type { TitleLookup } from '../../lib/noteSummary';
import { pinUndoMessage, type PinUndo } from '../../lib/pinUndo';
import { popUndo, pushUndo } from '../../lib/undoStack';
import { UNDO_TOAST_MS, UndoToast } from '../common/UndoToast';
import { matchesShortcut, SHORTCUT_ACTIONS } from '../../lib/shortcuts';
import {
  PIN_BUBBLE_SIZE_PX,
  PIN_POPOVER_MAX_HEIGHT_REM,
  PIN_POPOVER_WIDTH_REM,
  remToPx,
} from '../../lib/styleConstants';
import { ActionErrorText } from '../common/ActionErrorText';
import { HoverCard } from '../common/HoverCard';
import { ShortcutKeys } from '../common/ShortcutKeys';
import { NotePreview } from '../notes/NotePreview';
import { bubbleEntryStyle, bubbleRevealStyle } from './bubbleReveal';
import { MapBackdrop } from './MapBackdrop';
import { MapGhost } from './MapGhost';
import { MapPinBubble, NotePinBubble, type BubbleStage } from './MapPinBubble';
import { isBrokenPin, PinEditor, pinLabel } from './PinEditor';
import { TargetSearch } from './TargetSearch';

/** How long the mouse rests on a map pin before it opens into a peek at its map. */
const BUBBLE_DELAY_MS = 200;

/** Scrolling in past the maximum zoom opens the pin nearest the mouse, if it is at most this far away (pixels). */
const ZOOM_IN_RANGE_PX = 200;

/** How long the "Pin moved · Undo" toast stays. */

/** The animations of a map coming on screen (styles/maps.css) whose end ends `entering`; pins have their own. */
const ENTERING_ANIMATIONS = new Set(['map-enter-in', 'map-enter-out', 'map-enter-bubble', 'map-reveal', 'map-unblur']);

/** The pin's box grown up and down by the bubble's radius, since the bubble is centered on its marker. */
function withBubbleRoom(rect: DOMRect): DOMRect {
  const radius = PIN_BUBBLE_SIZE_PX / 2;
  return new DOMRect(rect.left, rect.top - radius, rect.width, rect.height + 2 * radius);
}

/**
 * Longer than any map or bubble animation (the longest is --bubble-zoom-duration, 360ms, in maps.css). If one
 * hasn't reported its end by then, it isn't going to (it never ran, or its element went away), so it is treated as over.
 */
const ANIMATION_FALLBACK_MS = 1000;

/** Ctrl+Z (Cmd+Z on a Mac), fixed like the other map keys. */
function isUndoKey(event: KeyboardEvent): boolean {
  return event.code === 'KeyZ' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
}

/** The fixed keys on a map, by KeyboardEvent.key (so + works on any layout, and on the number pad). */
const MAP_KEYS: Record<
  string,
  { kind: 'zoom'; direction: 'in' | 'out' } | { kind: 'fit' } | { kind: 'pan'; direction: PanDirection } | undefined
> = {
  '+': { kind: 'zoom', direction: 'in' },
  '=': { kind: 'zoom', direction: 'in' },
  '-': { kind: 'zoom', direction: 'out' },
  '0': { kind: 'fit' },
  ArrowLeft: { kind: 'pan', direction: 'left' },
  ArrowRight: { kind: 'pan', direction: 'right' },
  ArrowUp: { kind: 'pan', direction: 'up' },
  ArrowDown: { kind: 'pan', direction: 'down' },
};

/** Pins in the order they are drawn: top to bottom, so lower pins overlap higher ones. */
function drawOrder(pins: readonly Pin[]): Pin[] {
  return [...pins].sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));
}

/**
 * The map is on its way out: blurring in place while a note opened from one
 * of its pins pops up over it, or holding still while the next map's image
 * loads (the next page then fades it out over the new map).
 */
export type Leaving = 'blur' | 'hold';

/** Lets the map page ask how the map is drawn right now. */
export interface MapViewerHandle {
  screenView(): MapScreenView | undefined;
}

type Popover = { kind: 'create'; at: Point } | { kind: 'edit'; pinId: string };

export interface MapViewerProps {
  map: CampaignMap;
  image: LoadedImage;
  pins: Pin[];
  /** The map to zoom out to, drawn blurred behind this one. */
  parent?: { mapId: string; image: LoadedImage | null | undefined; pin?: Pin };
  notesById: ReadonlyMap<string, Note>;
  mapsById: ReadonlyMap<string, CampaignMap>;
  titleOf: TitleLookup;
  targetOptions: LinkOption[];
  /** Title of the location note whose region map this is; new notes made from pins start out there. */
  mapLocationTitle?: string;
  leaving?: Leaving;
  /** Undefined when there is nothing to zoom out to. */
  onZoomOut?: () => void;
  /**
   * Follows a working pin: opens its note, enters its map, or opens its web
   * link. `bubble` is true when the pin had opened into a peek at its map.
   */
  onFollowPin: (pin: Pin, bubble: boolean) => void;
  onCreateNote: (title: string, template: TemplateType) => Promise<LinkRef>;
  onCreateMap: (title: string, onCreated: (target: LinkRef) => void) => void;
  ref?: Ref<MapViewerHandle>;
}

/**
 * Pan (drag, arrow keys, or two-finger scroll in pan mode), zoom (wheel, pinch,
 * the corner buttons, + and − keys), and pins on one map image. Clicking empty space on
 * the image drops a pin, as does dragging a note or map in from the sidebar; a press that turned into a drag never does anything
 * else. Clicking outside the image, the close shortcut (Escape by default),
 * or scrolling out past the minimum zoom calls `onZoomOut` (buttons and keys
 * stop at the zoom limits instead). Scrolling in past
 * the maximum zoom follows the pin nearest the mouse, unless it is a web link,
 * broken, or set to ignore scroll wheel zoom. Scrolling in on a map pin's open
 * bubble enters its map at any zoom, and on a note pin showing its preview
 * opens its note. The Maps setting turns all of these off.
 */
export function MapViewer({
  map,
  image,
  pins,
  parent,
  notesById,
  mapsById,
  titleOf,
  targetOptions,
  mapLocationTitle,
  leaving,
  onZoomOut,
  onFollowPin,
  onCreateNote,
  onCreateMap,
  ref,
}: MapViewerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  /** Set when a press on a pin became a drag, so the click that follows is ignored. */
  const draggedPinRef = useRef(false);
  const [dragged, setDragged] = useState<{ pinId: string; at: Point }>();
  const [popover, setPopover] = useState<Popover>();
  /** Where a note or map dragged in from the sidebar would be pinned if dropped now (percentages). */
  const [dropAt, setDropAt] = useState<{ at: Point; kind: LinkRef['kind'] }>();
  /** The map pin the mouse rests on, opened into a peek at its map (MapPinBubble). */
  const [bubblePinId, setBubblePinId] = useState<string>();
  /** How the bubble got here, when it wasn't simply opened by hovering: see BubbleStage. */
  const [bubbleStage, setBubbleStage] = useState<BubbleStage>();
  /** The transform a closing bubble shrinks from: see MapPinBubble's `closeFrom`. */
  const [bubbleCloseFrom, setBubbleCloseFrom] = useState<string>();
  const bubbleTimerRef = useRef<number | undefined>(undefined);
  const finishBubbleStageRef = useRef<(bubble: Element | null) => void>(() => {});
  /** Pin moves and deletes that can be undone, newest last. Forgotten when the map is left. */
  const [undoStack, setUndoStack] = useState<PinUndo[]>([]);
  /** The newest of them, offered in a toast for a few seconds. */
  const [undoToast, setUndoToast] = useState<PinUndo>();
  const undoToastTimerRef = useRef<number | undefined>(undefined);
  const [entering, setEntering] = useState<MapTransition | undefined>(() =>
    prefersReducedMotion() ? undefined : peekMapTransition({ kind: 'map', id: map.id }),
  );
  // From another map: it is drawn on top where it was, and fades out as this one zooms in under it.
  const ghost =
    entering?.from.kind === 'map' && entering.mapView?.mapId === entering.from.id ? entering.mapView : undefined;
  const ghostImage = useMapImage(ghost?.mapId);
  const finishEnteringRef = useRef<() => void>(() => {});
  /** Back from a note opened from a pin here: the view the map had when the note opened. */
  const [restoredView] = useState(() => {
    const transition = peekMapTransition({ kind: 'map', id: map.id });
    return transition?.from.kind === 'note' && transition.mapView?.mapId === map.id
      ? transition.mapView.view
      : undefined;
  });
  const settings = useSettings();
  const { hovered, handlers: hoverHandlers } = useLinkHover();
  const hoveredNote = hovered?.kind === 'note' && !dragged && !popover ? notesById.get(hovered.id) : undefined;
  // A hovered pin whose note has a main image shows it as a bubble, so the card leaves it out and keeps clear.
  const hoveredPinHasBubble =
    hovered?.element.dataset.pinId !== undefined && mainImageId(hoveredNote?.fields ?? {}) !== undefined;
  const {
    viewportRef,
    viewport,
    viewportAt,
    view,
    viewRef,
    overscroll,
    startGesture,
    moveGesture,
    endGesture,
    panWithGesture,
    gesturePinId,
    zoomByStep,
    panByStep,
    fit,
  } = useMapGestures({
    image,
    scrollMode: settings.maps.scrollMode,
    restoredView,
    // Scrolling past the zoom limits only zooms when the Maps setting is off.
    onZoomOut: settings.maps.scrollNavigation ? onZoomOut : undefined,
    findZoomInTarget: settings.maps.scrollNavigation ? findZoomInTarget : undefined,
    openOnScrollPinId: settings.maps.scrollNavigation ? (hoveredBubblePinId() ?? previewedNotePinId()) : undefined,
    onZoomIn: zoomIntoPin,
  });
  const action = useActionError();
  const zoomOutKeys = settings.shortcuts.close;

  useEffect(() => clearMapTransition(), []);
  useEffect(() => () => window.clearTimeout(bubbleTimerRef.current), []);
  useEffect(() => () => window.clearTimeout(undoToastTimerRef.current), []);

  useImperativeHandle(ref, () => ({
    screenView() {
      const element = viewportRef.current;
      const current = viewRef.current;
      if (!element || !current) return undefined;
      const rect = element.getBoundingClientRect();
      return {
        mapId: map.id,
        view: current,
        viewportAt: { x: rect.left, y: rect.top },
        viewportSize: { width: rect.width, height: rect.height },
        backdrop: parent?.image
          ? { mapId: parent.mapId, center: parent.pin && { x: parent.pin.x, y: parent.pin.y } }
          : undefined,
      };
    },
  }));

  // Ctrl+Z undoes the last pin move or delete. It listens in the capture phase so it runs before
  // the note-delete undo (which bubbles and skips handled keys): on a map, pins are undone first.
  useEffect(() => {
    function handleUndoKey(event: KeyboardEvent) {
      if (event.defaultPrevented || !isUndoKey(event) || isTyping(event.target)) return;
      if (event.target instanceof Element && event.target.closest('dialog')) return;
      if (SHORTCUT_ACTIONS.some((shortcut) => matchesShortcut(event, settings.shortcuts[shortcut], false))) return;
      if (undoStack.length === 0 || leaving || dragged) return;
      event.preventDefault();
      undoLast();
    }
    window.addEventListener('keydown', handleUndoKey, true);
    return () => window.removeEventListener('keydown', handleUndoKey, true);
  });

  // Escape closes the pin popover; otherwise the close shortcut (Escape
  // unless changed in Settings) zooms out. Then the fixed map keys: + or = and − zoom a step, 0 fits the
  // map, arrows pan. None of them navigates.
  // Typing in a field or a dialog is left alone, and so are the app-wide
  // shortcuts (App handles them). Re-attached on every render so it sees the
  // latest state.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || isTyping(event.target)) return;
      const target = event.target instanceof Element ? event.target : undefined;
      if (target?.closest('dialog')) return;
      if (popover && event.key === 'Escape') {
        setPopover(undefined);
        return;
      }
      if (onZoomOut && matchesShortcut(event, zoomOutKeys, false)) {
        event.preventDefault();
        onZoomOut();
        return;
      }
      if (SHORTCUT_ACTIONS.some((shortcut) => matchesShortcut(event, settings.shortcuts[shortcut], false))) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (leaving || popover || target?.closest('.pin-popover')) return;
      const key = MAP_KEYS[event.key];
      if (!key) return;
      // Arrow keys still scroll the sidebar or side panel while one of them has focus.
      const onMap = !target || target === document.body || rootRef.current?.contains(target);
      if (key.kind === 'pan' && !onMap) return;
      event.preventDefault();
      if (key.kind === 'zoom') zoomByStep(key.direction);
      else if (key.kind === 'fit') fit();
      else panByStep(key.direction);
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  // ---------------------------------------------------------------------------
  // Pointer handling: one press is either a click or a drag, never both (see
  // useMapGestures). A drag on the map pans it, a drag on a pin moves the pin.
  // ---------------------------------------------------------------------------

  function handleViewportPointerUp(event: PointerEvent<HTMLDivElement>) {
    const gesture = endGesture(event);
    if (!gesture || gesture.dragging || !view) return;
    // A plain click.
    if (popover) {
      setPopover(undefined);
      return;
    }
    const at = viewportToPercent(gesture.start, image, view);
    if (at) {
      setPopover({ kind: 'create', at });
    } else if (onZoomOut) {
      onZoomOut(); // the blurred border around the image
    }
  }

  function handlePinPointerDown(event: PointerEvent<HTMLButtonElement>, pin: Pin) {
    event.stopPropagation(); // don't start panning the map
    draggedPinRef.current = false;
    startGesture(event, pin.id);
  }

  function handlePinPointerMove(event: PointerEvent<HTMLButtonElement>) {
    const step = moveGesture(event);
    const pinId = gesturePinId();
    if (!step || !pinId || !view) return;
    draggedPinRef.current = true;
    const offset = { x: step.point.x - view.x, y: step.point.y - view.y };
    setDragged({ pinId, at: pixelToPercent(offset, drawnSize(image, view)) });
  }

  async function handlePinPointerUp(event: PointerEvent<HTMLButtonElement>) {
    const gesture = endGesture(event);
    if (!gesture?.dragging || !gesture.pinId || !dragged) return;
    const before = pins.find((pin) => pin.id === gesture.pinId);
    try {
      await updatePin(gesture.pinId, dragged.at);
    } finally {
      setDragged(undefined);
    }
    if (before && (before.x !== dragged.at.x || before.y !== dragged.at.y)) {
      recordUndo({ kind: 'move', pinId: before.id, from: { x: before.x, y: before.y } });
    }
  }

  // ---------------------------------------------------------------------------
  // Undo for moving and deleting pins
  // ---------------------------------------------------------------------------

  function recordUndo(entry: PinUndo) {
    setUndoStack((stack) => pushUndo(stack, entry));
    window.clearTimeout(undoToastTimerRef.current);
    setUndoToast(entry);
    undoToastTimerRef.current = window.setTimeout(() => setUndoToast(undefined), UNDO_TOAST_MS);
  }

  /** Undoes the newest pin move or delete: the pin goes back where it was, or comes back as it was. */
  function undoLast() {
    const { entry, rest } = popUndo(undoStack);
    if (!entry) return;
    setUndoStack(rest);
    window.clearTimeout(undoToastTimerRef.current);
    setUndoToast(undefined);
    action.run(async () => {
      if (entry.kind === 'move') await updatePin(entry.pinId, entry.from);
      else await restorePin(entry.pin);
    });
  }

  function handlePinClick(pin: Pin) {
    // The click that ends a drag isn't a click on the pin.
    if (draggedPinRef.current) {
      draggedPinRef.current = false;
      return;
    }
    if (isBrokenPin(pin, titleOf)) {
      setPopover({ kind: 'edit', pinId: pin.id });
    } else {
      followPin(pin);
    }
  }

  /** The map pin opened into its bubble by the mouse resting on it, if any: scrolling in enters its map at once. */
  function hoveredBubblePinId() {
    if (leaving || popover || dragged) return undefined;
    // A bubble that is landing or shrinking away isn't under the mouse.
    return bubbleStage === undefined || bubbleStage === 'staying' ? bubblePinId : undefined;
  }

  /** The note pin showing its preview because the mouse rests on it, if any: scrolling in opens its note at once. */
  function previewedNotePinId() {
    if (leaving || !hoveredNote) return undefined;
    return hovered?.element.dataset.pinId;
  }

  /** The pin that scrolling in at `point` would follow. */
  function findZoomInTarget(point: Point, current: View) {
    if (leaving || popover || dragged) return undefined;
    const candidates = drawOrder(pins).filter(
      (pin) => isLinkRef(pin.target) && !pin.ignoreScrollZoom && !isBrokenPin(pin, titleOf),
    );
    const pin = nearestPinWithin(candidates, point, image, current, ZOOM_IN_RANGE_PX);
    return pin && { pinId: pin.id, at: percentToViewport(pin, image, current) };
  }

  function zoomIntoPin(pinId: string) {
    const pin = pins.find((candidate) => candidate.id === pinId);
    if (pin) followPin(pin);
  }

  function followPin(pin: Pin) {
    setPopover(undefined);
    // Only a map pin's bubble is a peek at a map to zoom through.
    const peekingAtMap = isLinkRef(pin.target) && pin.target.kind === 'map';
    onFollowPin(pin, peekingAtMap && bubblePinId === pin.id && !dragged && !popover);
  }

  function openBubbleSoon(pinId: string, mapId?: string) {
    window.clearTimeout(bubbleTimerRef.current);
    if (bubblePinId === pinId) {
      // Already showing: one shrinking away stays open instead; one swelling checks for the mouse when it's done.
      if (bubbleStage === 'closing') setBubbleStage(undefined);
      return;
    }
    if (mapId !== undefined) void preloadMapImage(mapId); // so the bubble, and the zoom in if the pin is clicked, show it at once
    bubbleTimerRef.current = window.setTimeout(() => {
      setBubblePinId(pinId);
      setBubbleStage(undefined);
    }, BUBBLE_DELAY_MS);
  }

  function closeBubble() {
    window.clearTimeout(bubbleTimerRef.current);
    setBubblePinId(undefined);
    setBubbleStage(undefined);
  }

  /** The mouse left the pin: an open bubble shrinks back into it, unless it is still swelling after a zoom-out. */
  function handleBubblePinLeave(pinId: string, pinElement: Element) {
    if (bubblePinId !== pinId) {
      closeBubble(); // not open yet: just stop it opening
    } else if (bubbleStage !== 'landing' && bubbleStage !== 'closing') {
      shrinkBubble(pinElement.querySelector('.map-pin-bubble'));
    } // a swelling bubble checks for the mouse when it's done (handleBubbleAnimationEnd)
  }

  /** Shrinks the open bubble back into its pin, from the size it has now. */
  function shrinkBubble(bubble: Element | null) {
    if (!bubble || prefersReducedMotion()) {
      closeBubble(); // no animation will end to close it
      return;
    }
    setBubbleCloseFrom(getComputedStyle(bubble).transform);
    setBubbleStage('closing');
  }

  /** Zoomed out of the map this pin leads to: it lands here as the pin's bubble, which swells outward. */
  function landBubble(pinId: string) {
    window.clearTimeout(bubbleTimerRef.current);
    setBubblePinId(pinId);
    setBubbleStage('landing');
  }

  /** The bubble's swell or shrink ended (only those: not its opening, or the settle after a swell). */
  function handleBubbleAnimationEnd(event: AnimationEvent<HTMLElement>) {
    const done =
      (bubbleStage === 'landing' && event.animationName === 'map-pin-bubble-swell') ||
      (bubbleStage === 'closing' && event.animationName === 'map-pin-bubble-close');
    if (done) finishBubbleStage(event.currentTarget);
  }

  /**
   * After swelling, the bubble shrinks back into its pin, unless the mouse is on it; then it stays open.
   * After shrinking, it closes. `bubble` is null when it isn't on screen (e.g. the fallback timer found none).
   */
  function finishBubbleStage(bubble: Element | null) {
    if (bubbleStage === 'landing') {
      // The page changed under a mouse that may not have moved: `:hover` is already up to date in Chrome,
      // Firefox, and WebKit (checked with Playwright).
      if (bubble?.closest('.map-pin')?.matches(':hover')) setBubbleStage('staying');
      else shrinkBubble(bubble);
    } else if (bubbleStage === 'closing') {
      closeBubble();
    }
  }

  // ---------------------------------------------------------------------------
  // Creating pins
  // ---------------------------------------------------------------------------

  function addPin(at: Point, target: LinkRef) {
    setPopover(undefined);
    action.run(() => createPin({ mapId: map.id, x: at.x, y: at.y, target }));
  }

  // A note or map dragged in from the sidebar is pinned where it's dropped,
  // if that's on the image. A map dropped on itself is ignored.

  /** The image point under a drag, or undefined when it's off the image or not a sidebar link. */
  function dragPoint(event: DragEvent<HTMLDivElement>): Point | undefined {
    if (!view || leaving || !linkDragKind(event.dataTransfer)) return undefined;
    const rect = event.currentTarget.getBoundingClientRect();
    return viewportToPercent({ x: event.clientX - rect.left, y: event.clientY - rect.top }, image, view);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    const at = dragPoint(event);
    const kind = linkDragKind(event.dataTransfer);
    setDropAt(at && kind ? { at, kind } : undefined);
    if (!at) return; // not a drop target here, so the browser shows "not allowed"
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy'; // see dragLink in Sidebar: 'link' never drops on some desktops
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    // Moving between the viewport's children fires dragleave too; only leaving the viewport counts.
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    setDropAt(undefined);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    const at = dragPoint(event);
    const target = readLinkDragData(event.dataTransfer);
    setDropAt(undefined);
    if (!at || !target) return;
    event.preventDefault();
    if (target.kind === 'map' && target.id === map.id) return;
    addPin(at, target);
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------

  const ready = view && viewport;
  const pinPosition = (pin: Pin): Point => (dragged?.pinId === pin.id ? dragged.at : pin);
  const pinStyle = (at: Point): CSSProperties | undefined => {
    if (!view) return undefined;
    const position = percentToViewport(at, image, view);
    return { left: position.x, top: position.y };
  };
  const editedPin = popover?.kind === 'edit' ? pins.find((pin) => pin.id === popover.pinId) : undefined;

  function popoverStyle(at: Point): CSSProperties | undefined {
    if (!view || !viewport) return undefined;
    const anchor = percentToViewport(at, image, view);
    const width = remToPx(PIN_POPOVER_WIDTH_REM);
    const maxHeight = remToPx(PIN_POPOVER_MAX_HEIGHT_REM);
    const fitsRight = anchor.x + 16 + width <= viewport.width;
    const left = fitsRight ? anchor.x + 16 : Math.max(8, anchor.x - 16 - width);
    const top = Math.max(8, Math.min(anchor.y - 24, viewport.height - maxHeight));
    return { left, top };
  }

  const backFromNote = entering?.from.kind === 'note' && entering.pin?.mapId === map.id;
  // The note's backdrop is only this map, so the parent map around it fades out as this one blurs, and back in after.
  let parentClass: string | undefined;
  if (leaving === 'blur') parentClass = 'map-backdrop-fading-out';
  else if (backFromNote) parentClass = 'map-backdrop-fading-in';

  // Animation origins, in viewport pixels.
  let layerClass = 'map-layer';
  let layerOrigin: Point | undefined;
  /** Zooming out of the map this pin leads to: that map shrinks into the pin's bubble. */
  let closingPin: Pin | undefined;
  if (ready && leaving) {
    layerClass += ` map-leaving-${leaving}`;
  } else if (ready && backFromNote) {
    layerClass += ' map-entering-unblur'; // back from a note that was shown over this map
  } else if (ready && entering) {
    layerClass += entering.direction === 'in' ? ' map-entering-in' : ' map-entering-out';
    // Zooming in: grow out of the pin that was clicked, where it was on screen.
    if (entering.direction === 'in' && ghost && ghostImage && viewportAt && entering.pin?.mapId === ghost.mapId) {
      const pinInOldViewport = percentToViewport(entering.pin, ghostImage, ghost.view);
      layerOrigin = {
        x: ghost.viewportAt.x + pinInOldViewport.x - viewportAt.x,
        y: ghost.viewportAt.y + pinInOldViewport.y - viewportAt.y,
      };
    }
    // Zooming out: start zoomed in on the pin that leads to the map or note we came from.
    let fromPin: Pin | undefined;
    if (entering.direction === 'out' && entering.pin?.mapId === map.id) fromPin = entering.pin;
    else if (entering.direction === 'out' && entering.from.kind === 'map')
      fromPin = pinPointingTo(pins, entering.from.id);
    if (fromPin) layerOrigin = percentToViewport(fromPin, image, view);
    const pinToGhost = fromPin && isLinkRef(fromPin.target) && fromPin.target.id === ghost?.mapId;
    if (pinToGhost && entering.direction === 'out') {
      closingPin = fromPin;
      layerClass += ' map-entering-out-bubble';
    }
  }
  // Scrolling past the zoom limits: the map shrinks towards zooming out, or swells into the pin it will open.
  let overscrollScale: number | undefined;
  if (overscroll?.direction === 'out') overscrollScale = 1 - overscroll.progress * 0.12;
  if (overscroll?.direction === 'in') overscrollScale = 1 + overscroll.progress * 0.12;
  if (overscroll?.target) layerOrigin = overscroll.target.at;
  let layerStyle: CSSProperties = {
    transformOrigin: layerOrigin ? `${layerOrigin.x}px ${layerOrigin.y}px` : undefined,
    transform: overscrollScale !== undefined ? `scale(${overscrollScale})` : undefined,
  };
  // Zooming in from a pin's bubble: start as the bubble, then grow into the whole map.
  let reveal: CSSProperties | undefined;
  if (ready && entering?.direction === 'in' && entering.bubble && layerOrigin && !leaving && !backFromNote) {
    layerClass = 'map-layer map-entering-bubble';
    layerStyle = bubbleEntryStyle(image, view, layerOrigin);
    reveal = bubbleRevealStyle(viewport, layerOrigin);
  }

  /** The zoom or unblur into this map is over: the old map goes, and a map zoomed out of lands as its pin's bubble. */
  function finishEntering() {
    if (closingPin) landBubble(closingPin.id);
    setEntering(undefined);
  }

  // The fallback timers below call the latest version of these.
  useEffect(() => {
    finishEnteringRef.current = finishEntering;
    finishBubbleStageRef.current = finishBubbleStage;
  });
  // An animation that never reports its end (it didn't run, or its element went away) mustn't leave the old map on
  // screen or the bubble half-closed: finish anyway once it surely should have ended.
  const isReady = Boolean(ready);
  useEffect(() => {
    if (!isReady || !entering) return;
    const timer = window.setTimeout(() => finishEnteringRef.current(), ANIMATION_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [isReady, entering]);
  useEffect(() => {
    if (bubbleStage !== 'landing' && bubbleStage !== 'closing') return;
    const timer = window.setTimeout(() => {
      finishBubbleStageRef.current(rootRef.current?.querySelector('.map-pin-open .map-pin-bubble') ?? null);
    }, ANIMATION_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [bubbleStage, bubblePinId]);

  /** A point in this viewport, in the ghost's (the old map's viewport, which may have been elsewhere on screen). */
  function toGhost(point: Point): Point {
    if (!ghost || !viewportAt) return point;
    return { x: point.x + viewportAt.x - ghost.viewportAt.x, y: point.y + viewportAt.y - ghost.viewportAt.y };
  }

  const parentImage = parent?.image;

  const zoomedIn = ready ? isZoomedIn(view, viewport, image) : true;
  const zoomedOut = ready ? isZoomedOut(view, viewport, image) : true;

  return (
    <div ref={rootRef} className="map-viewer">
      <div
        ref={viewportRef}
        className={onZoomOut ? 'map-viewport map-viewport-has-parent' : 'map-viewport'}
        data-tour="map"
        onPointerDown={(event) => startGesture(event)}
        onPointerMove={panWithGesture}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={(event) => endGesture(event)}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {parentImage && <MapBackdrop image={parentImage} center={parent.pin} className={parentClass} />}
        {entering && ghost && (
          <MapGhost
            screen={ghost}
            leaving={ready ? entering.direction : undefined}
            towards={entering.pin?.mapId === ghost.mapId ? entering.pin : undefined}
            bubbleMapId={entering.direction === 'in' && entering.bubble ? entering.to.id : undefined}
            into={entering.direction === 'out' && layerOrigin && viewportAt ? toGhost(layerOrigin) : undefined}
            closeIntoBubble={closingPin !== undefined}
          />
        )}
        {ready && (
          <div
            className={reveal ? 'map-frame map-revealing' : 'map-frame'}
            style={reveal}
            onAnimationEnd={(event) => {
              if (ENTERING_ANIMATIONS.has(event.animationName)) finishEntering();
            }}
          >
            <div className={layerClass} style={layerStyle}>
              <img
                className="map-image"
                src={image.url}
                alt={map.title}
                draggable={false}
                style={{
                  width: image.width,
                  height: image.height,
                  transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
                }}
              />
              <div className="map-pins" {...hoverHandlers}>
                {drawOrder(pins).map((pin) => {
                  const broken = isBrokenPin(pin, titleOf);
                  const kind = broken ? 'broken' : isLinkRef(pin.target) ? pin.target.kind : 'url';
                  const label = pinLabel(pin, titleOf);
                  const childMapId = kind === 'map' && isLinkRef(pin.target) ? pin.target.id : undefined;
                  const noteImageId =
                    kind === 'note' && isLinkRef(pin.target)
                      ? mainImageId(notesById.get(pin.target.id)?.fields ?? {})
                      : undefined;
                  const hasBubble = childMapId !== undefined || noteImageId !== undefined;
                  const bubbleOpen = hasBubble && bubblePinId === pin.id && !dragged && !popover;
                  let className = `map-pin map-pin-${kind}`;
                  // Location and character pins have their own colors (Settings → Appearance).
                  const template =
                    kind === 'note' && isLinkRef(pin.target) ? notesById.get(pin.target.id)?.template : undefined;
                  if (template === 'location' || template === 'npc') className += ` map-pin-note-${template}`;
                  if (dragged?.pinId === pin.id) className += ' map-pin-dragging';
                  if (bubbleOpen) className += ' map-pin-open';
                  if (overscroll?.target?.pinId === pin.id) className += ' map-pin-zoom-target';
                  return (
                    <button
                      key={pin.id}
                      type="button"
                      className={className}
                      style={pinStyle(pinPosition(pin))}
                      data-note-id={kind === 'note' && isLinkRef(pin.target) ? pin.target.id : undefined}
                      data-pin-id={pin.id}
                      aria-label={broken ? `${label}, broken pin` : `${label}, ${kind === 'url' ? 'web link' : kind}`}
                      title={broken ? 'Click to fix' : undefined}
                      onPointerEnter={hasBubble ? () => openBubbleSoon(pin.id, childMapId) : undefined}
                      // Stays open while the map holds still before zooming in through it.
                      onPointerLeave={
                        hasBubble && !leaving ? (event) => handleBubblePinLeave(pin.id, event.currentTarget) : undefined
                      }
                      onPointerDown={(event) => handlePinPointerDown(event, pin)}
                      onPointerMove={handlePinPointerMove}
                      onPointerUp={(event) => action.run(() => handlePinPointerUp(event))}
                      onPointerCancel={(event) => {
                        endGesture(event);
                        setDragged(undefined);
                      }}
                      onClick={() => handlePinClick(pin)}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        setPopover({ kind: 'edit', pinId: pin.id });
                      }}
                    >
                      <span className="map-pin-marker" aria-hidden="true" />
                      {bubbleOpen && childMapId !== undefined && (
                        <MapPinBubble
                          mapId={childMapId}
                          stage={bubbleStage}
                          closeFrom={bubbleCloseFrom}
                          onAnimationEnd={handleBubbleAnimationEnd}
                        />
                      )}
                      {bubbleOpen && noteImageId !== undefined && (
                        <NotePinBubble
                          campaignId={map.campaignId}
                          imageId={noteImageId}
                          stage={bubbleStage}
                          closeFrom={bubbleCloseFrom}
                          onAnimationEnd={handleBubbleAnimationEnd}
                        />
                      )}
                      <span className="map-pin-label">{label}</span>
                    </button>
                  );
                })}
                {popover?.kind === 'create' && (
                  <span className="map-pin map-pin-draft" style={pinStyle(popover.at)} aria-hidden="true">
                    <span className="map-pin-marker" />
                  </span>
                )}
                {dropAt && (
                  <span
                    className={`map-pin map-pin-draft${dropAt.kind === 'map' ? ' map-pin-map' : ''}`}
                    style={pinStyle(dropAt.at)}
                    aria-hidden="true"
                  >
                    <span className="map-pin-marker" />
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
        {reveal && <div className="map-reveal-ring" style={reveal} aria-hidden="true" />}
      </div>

      {/* Outside the viewport, so pressing them never pans the map or drops a pin. */}
      {ready && (
        <div className="map-controls" role="group" aria-label="Zoom">
          <button
            type="button"
            className="map-control"
            aria-label="Zoom in"
            title="Zoom in (+)"
            disabled={zoomedIn}
            onClick={() => zoomByStep('in')}
          >
            +
          </button>
          <button
            type="button"
            className="map-control"
            aria-label="Zoom out"
            title="Zoom out (−)"
            disabled={zoomedOut}
            onClick={() => zoomByStep('out')}
          >
            −
          </button>
          <button
            type="button"
            className="map-control map-control-fit"
            aria-label="Fit to screen"
            title="Fit to screen (0)"
            disabled={zoomedOut}
            onClick={fit}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" />
            </svg>
          </button>
        </div>
      )}

      {popover?.kind === 'create' && (
        <div className="pin-popover" role="dialog" aria-label="New pin" style={popoverStyle(popover.at)}>
          <TargetSearch
            options={targetOptions}
            mapLocationTitle={mapLocationTitle}
            onPick={(target) => addPin(popover.at, target)}
            onCreateNote={(title, template) => {
              const at = popover.at;
              action.run(() => onCreateNote(title, template).then((target) => addPin(at, target)));
            }}
            onCreateMap={(title) => {
              const at = popover.at;
              setPopover(undefined);
              onCreateMap(title, (target) => addPin(at, target));
            }}
            onCancel={() => setPopover(undefined)}
          />
        </div>
      )}
      {editedPin && (
        <div
          className="pin-popover"
          role="dialog"
          aria-label="Edit pin"
          style={popoverStyle(editedPin)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              setPopover(undefined);
            }
          }}
        >
          <PinEditor
            key={editedPin.id}
            pin={editedPin}
            titleOf={titleOf}
            targetOptions={targetOptions}
            mapLocationTitle={mapLocationTitle}
            onCreateNote={onCreateNote}
            onCreateMap={onCreateMap}
            onOpen={followPin}
            onDeleted={(pin) => recordUndo({ kind: 'delete', pin })}
            onClose={() => setPopover(undefined)}
          />
        </div>
      )}

      {hovered && hoveredNote && (
        <HoverCard anchor={hoveredPinHasBubble ? withBubbleRoom(hovered.rect) : hovered.rect}>
          <NotePreview
            note={hoveredNote}
            notesById={notesById}
            mapsById={mapsById}
            titleOf={titleOf}
            showMainImage={!hoveredPinHasBubble}
          />
        </HoverCard>
      )}

      <ActionErrorText error={action.error} className="map-error" />
      {undoToast && <UndoToast className="map-toast" message={pinUndoMessage(undoToast)} onUndo={undoLast} />}
      <p className="map-hint">
        Click to add a pin ·{' '}
        {settings.maps.scrollMode === 'pan'
          ? 'Scroll or drag to pan · Pinch or +/− to zoom'
          : 'Drag to pan · Scroll or +/− to zoom'}
        {onZoomOut &&
          (zoomOutKeys.length > 0 ? (
            <>
              {' · '}
              <ShortcutKeys bindings={zoomOutKeys} /> or click outside the map to zoom out
            </>
          ) : (
            ' · Click outside the map to zoom out'
          ))}
        {' · Right-click a pin to edit it · Drag a note or map here from the sidebar to pin it'}
      </p>
    </div>
  );
}
