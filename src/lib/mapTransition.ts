// The zoom animation between two maps, or the blur between a map and a note
// opened from one of its pins. Navigation goes through the URL hash, which can't
// carry extra data, so whoever starts the navigation records it here and the
// page being opened picks it up when it mounts.

import type { LinkRef, Pin } from '../db/schema';
import type { Point, View } from './mapView';

/** How a map was drawn when a note was opened from it: its view, and where its viewport was on screen. */
export interface MapScreenView {
  view: View;
  /** The viewport's top-left corner, in client (window) pixels. */
  viewportAt: Point;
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
  /**
   * Between a map and a note opened from one of its pins: how the map was
   * drawn, so the note can show it blurred in the same place and the map
   * can come back to the same view.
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
