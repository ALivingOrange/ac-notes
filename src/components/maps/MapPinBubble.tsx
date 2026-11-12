import type { AnimationEvent, CSSProperties } from 'react';
import { useMapImage } from '../../hooks/useMapImage';
import { useNoteImageUrl } from '../../hooks/useNoteImages';

/**
 * After zooming out of the pin's map: 'landing' swells outward, then it is
 * 'staying' open (the mouse is on it; it eases back to its usual size rather
 * than opening again) or 'closing'. 'closing' shrinks back into the pin from
 * whatever size it had, also when the mouse leaves a bubble opened by hovering.
 */
export type BubbleStage = 'landing' | 'staying' | 'closing';

interface BubbleProps {
  /** Undefined when simply open. */
  stage?: BubbleStage;
  /** While closing: the CSS transform it shrinks from (its size when it began to close). */
  closeFrom?: string;
  onAnimationEnd?: (event: AnimationEvent<HTMLElement>) => void;
}

interface MapPinBubbleProps extends BubbleProps {
  mapId: string;
}

interface NotePinBubbleProps extends BubbleProps {
  campaignId: string;
  /** The note's main image. */
  imageId: string;
}

/** The round frame around an image, with the animations for each stage. */
function Bubble({ url, stage, closeFrom, onAnimationEnd }: BubbleProps & { url: string }) {
  return (
    <span
      className={stage ? `map-pin-bubble map-pin-bubble-${stage}` : 'map-pin-bubble'}
      aria-hidden="true"
      style={stage === 'closing' && closeFrom ? ({ '--bubble-close-from': closeFrom } as CSSProperties) : undefined}
      onAnimationEnd={onAnimationEnd}
    >
      <img src={url} alt="" draggable={false} />
    </span>
  );
}

/**
 * A map pin opened up into a round peek at the map it leads to, centered on
 * the pin. Part of the pin, so it can be clicked to zoom in. Only mounted
 * while the pin is hovered, or just after zooming out of its map.
 */
export function MapPinBubble({ mapId, ...props }: MapPinBubbleProps) {
  const image = useMapImage(mapId);
  if (!image) return null;
  return <Bubble url={image.url} {...props} />;
}

/** A note pin opened up into its note's main image, the same way. Shows nothing until the image has loaded. */
export function NotePinBubble({ campaignId, imageId, ...props }: NotePinBubbleProps) {
  const url = useNoteImageUrl(campaignId, imageId);
  if (!url) return null;
  return <Bubble url={url} {...props} />;
}
