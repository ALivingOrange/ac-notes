import type { AnimationEvent, CSSProperties } from 'react';
import { useMapImage } from '../../hooks/useMapImage';

/**
 * After zooming out of the pin's map: 'landing' swells outward, then it is
 * 'staying' open (the mouse is on it; it eases back to its usual size rather
 * than opening again) or 'closing'. 'closing' shrinks back into the pin from
 * whatever size it had, also when the mouse leaves a bubble opened by hovering.
 */
export type BubbleStage = 'landing' | 'staying' | 'closing';

interface MapPinBubbleProps {
  mapId: string;
  /** Undefined when simply open. */
  stage?: BubbleStage;
  /** While closing: the CSS transform it shrinks from (its size when it began to close). */
  closeFrom?: string;
  onAnimationEnd?: (event: AnimationEvent<HTMLElement>) => void;
}

/**
 * A map pin opened up into a round peek at the map it leads to, centered on
 * the pin. Part of the pin, so it can be clicked to zoom in. Only mounted
 * while the pin is hovered, or just after zooming out of its map.
 */
export function MapPinBubble({ mapId, stage, closeFrom, onAnimationEnd }: MapPinBubbleProps) {
  const image = useMapImage(mapId);
  if (!image) return null;

  return (
    <span
      className={stage ? `map-pin-bubble map-pin-bubble-${stage}` : 'map-pin-bubble'}
      aria-hidden="true"
      style={stage === 'closing' && closeFrom ? ({ '--bubble-close-from': closeFrom } as CSSProperties) : undefined}
      onAnimationEnd={onAnimationEnd}
    >
      <img src={image.url} alt="" draggable={false} />
    </span>
  );
}
