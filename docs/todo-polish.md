# Polish to-do

Things that work but could be better. Not needed for the MVP; pick them up after the sprint.

## Map pin bubble and zoom (commits 732cff6, bf7bd0d, 179ccda, 5fb962b)

A pin that leads to a map opens into a round preview on hover. Zooming in grows the map out of that bubble,
and zooming out shrinks the map back into it.

### Tests
- [ ] Unit-test `bubbleEntryStyle` and `bubbleRevealStyle` (`src/components/maps/bubbleReveal.ts`). They are pure
  functions. For example, the starting circle is centered on the pin with radius 69, and the content scale
  matches `object-fit: cover` in 138px.

### Duplicated numbers
Changing one of these without the others quietly breaks the alignment.
- [ ] Bubble size: 144px box, 3px border, 138px image. Written in `.map-pin-bubble` and `.map-reveal-ring`
  (`styles/maps.css`) and as `BUBBLE_IMAGE_PX` (`bubbleReveal.ts`).
- [ ] 360ms zoom duration, in about six rules (`.map-entering-bubble`, `.map-revealing`, `.map-reveal-ring`,
  `.map-ghost-window`, `.map-ghost-content`, `.map-entering-out-bubble`). Could be one custom property.
- [ ] Past-the-edge offsets: -48px in `map-reveal`, -51px (48 + border) in `map-reveal-ring`.
- [ ] The 9px pin offset, in `.map-pin`, `.map-pin-bubble` and `.map-ghost-pin`.

### Fragile code
- [ ] The map frame's `onAnimationEnd` (`MapViewer.tsx`) ignores any event from inside a `.map-pin` to tell pin
  animations apart from the zoom. Checking `event.animationName` would be sturdier.
- [ ] The zoom-out relies on `.map-entering-out-bubble` stretching the parent map's animation to 360ms, so it
  ends together with the old map's. Ending it on the ghost's own `animationend` would be sturdier.
- [ ] `src/lib/pointer.ts` adds a page-wide `pointermove` listener when it's first imported. Check whether
  `:hover` alone is enough after zooming out (in Chrome it may be), and remove the listener if so.
- [ ] `MapViewer.tsx` keeps growing. The bubble state (`bubblePinId`, `bubbleStage`, the timer, `landBubble`,
  `handleBubbleAnimationEnd`) could move into a `usePinBubble` hook, the way `useMapGestures` is split out.

### Rough edges
- [ ] While zooming in, the old map (`.map-ghost`, `position: fixed`) grows 3× and spills over the sidebar and the
  side panel. This was already happening before the bubble work. Clip it to the map area.
- [x] Moving the mouse off the pin while the bubble swells after a zoom-out closes it instantly instead of
  shrinking it. (Fixed: the swell finishes, then the bubble shrinks. Any bubble now shrinks from its current
  size when the mouse leaves.)
- [ ] While zooming in, the bubble (`object-fit: cover`) and the map's fitted view don't line up exactly for a
  moment.

### Not yet checked
Only tested in headless Chrome, with the sample campaign (Ystra ↔ Aldmere), at 1280×800.
- [ ] Firefox and Safari: `clip-path: inset(... round ...)` with `var()` in keyframes, and hover after the page
  changes under a mouse that hasn't moved.
- [ ] A pin near the edge of the viewport.
- [ ] Zooming out after zooming into the child map, so the view isn't the fitted one.
- [ ] Very wide or very tall map images.
- [ ] A child map that has its parent blurred behind it while it shrinks into the bubble on zoom-out.
