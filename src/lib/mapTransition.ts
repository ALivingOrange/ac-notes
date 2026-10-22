// The zoom animation between two maps (the old one fading out over the new
// one), or the blur between a map and a note opened from one of its pins. Navigation goes through the URL hash, which can't
// carry extra data, so whoever starts the navigation records it here and the
// page being opened picks it up when it mounts.

import type { LinkRef, Pin } from '../db/schema';
import type { Point, Size, View } from './mapView';

/** How a map was drawn on screen: its view, and where its viewport was. */
export interface MapScreenView {
  mapId: string;
  view: View;
  /** The viewport's top-left corner, in client (window) pixels. */
  viewportAt: Point;
  viewportSize: Size;
  /** The parent map drawn blurred around it, centered on `center` (percentages of the parent's image). */
  backdrop?: { mapId: string; center?: Point };
}

export interface MapTransition {
  /** 'in' zooms into a pin's target, 'out' zooms back out to the map it was on. */
  direction: 'in' | 'out';
  /** The page being left. */
  from: LinkRef;
  /** The page being opened. */
  to: LinkRef;
  /**
   * The pin being zoomed through, when the leaving page knows it. Opening a
   * note from a pin needs it to draw the map blurred behind the note.
   */
  pin?: Pin;
  /** True when `pin` had opened into a round peek at its map (MapPinBubble), so the next map grows out of it. */
  bubble?: boolean;
  /**
   * How the last map on screen was drawn: the map being left, or, coming
   * back from a note, the map that was behind it. The next page draws it in
   * the same place: still sharp to fade out over a new map, blurred behind a
   * note, or as the view to come back to.
   */
  mapView?: MapScreenView;
}

let pending: MapTransition | undefined;

export function startMapTransition(transition: MapTransition): void {
  pending = transition;
}

/**
 * The transition into `to`, if one was started. Reading it has no side
 * effects (React may render twice); call `clearMapTransition` once it is used.
 */
export function peekMapTransition(to: LinkRef): MapTransition | undefined {
  return pending?.to.kind === to.kind && pending.to.id === to.id ? pending : undefined;
}

export function clearMapTransition(): void {
  pending = undefined;
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
