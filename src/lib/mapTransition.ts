// The zoom animation between two maps. Navigation goes through the URL hash,
// which can't carry extra data, so whoever starts a map-to-map navigation
// records it here and the next map viewer picks it up when it mounts.

export interface MapTransition {
  /** 'in' zooms into a child map, 'out' zooms back out to a parent. */
  direction: 'in' | 'out';
  fromMapId: string;
  toMapId: string;
}

let pending: MapTransition | undefined;

export function startMapTransition(transition: MapTransition): void {
  pending = transition;
}

/**
 * The transition into `mapId`, if one was started. Reading it has no side
 * effects (React may render twice); call `clearMapTransition` once it is used.
 */
export function peekMapTransition(mapId: string): MapTransition | undefined {
  return pending?.toMapId === mapId ? pending : undefined;
}

export function clearMapTransition(): void {
  pending = undefined;
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
