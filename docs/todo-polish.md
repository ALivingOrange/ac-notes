# Polish to-do

Things that work but could be better. Not needed for the MVP; pick them up after the sprint.

This list is provisional: it collects suggestions, not commitments, and we may not get to every entry.

## Map pin bubble and zoom (commits 732cff6, bf7bd0d, 179ccda, 5fb962b)

A pin that leads to a map opens into a round preview on hover. Zooming in grows the map out of that bubble,
and zooming out shrinks the map back into it.

### Tests
- [ ] Unit-test `bubbleEntryStyle` and `bubbleRevealStyle` (`src/components/maps/bubbleReveal.ts`). They are pure
  functions. For example, the starting circle is centered on the pin with radius 69, and the content scale
  matches `object-fit: cover` in 138px.

### Fragile code
- [ ] The zoom-out relies on `.map-entering-out-bubble` stretching the parent map's animation to 360ms, so it
  ends together with the old map's. Ending it on the ghost's own `animationend` would be sturdier.
- [ ] `MapViewer.tsx` keeps growing. The bubble state (`bubblePinId`, `bubbleStage`, the timer, `landBubble`,
  `handleBubbleAnimationEnd`) could move into a `usePinBubble` hook, the way `useMapGestures` is split out.

### Rough edges
- [ ] While zooming in, the old map (`.map-ghost`, `position: fixed`) grows 3× and spills over the sidebar and the
  side panel. This was already happening before the bubble work. Clip it to the map area.
- [ ] While zooming in, the bubble (`object-fit: cover`) and the map's fitted view don't line up exactly for a
  moment.

### Checked in other browsers
Checked with Playwright 1.63 (headless Chromium, Firefox, and WebKit as the stand-in for Safari) at 1280×800,
with screenshots paused at points mid-animation (Web Animations API) compared side by side. All three matched:
the bubble opening, the zoom in through it and out into it (`clip-path: inset(... round var(...))` and the
`var()` transforms in keyframes work in all three), the bubble swelling and then staying or shrinking, the
parent blurred behind a child map, and the blur into a note. Also checked: a pin at the viewport's edge, zooming
out after zooming into the child map, a 4000×500 map with a pin into a 300×2400 one, and `:hover` after the page
changes under a mouse that hasn't moved.
- [ ] Real Safari (not just Playwright's WebKit), and older Safari versions: `var()` inside `@keyframes` had bugs
  in older WebKit. Not checked.
- [ ] Real wheels and trackpads in Firefox (Playwright's wheel sends pixels). `deltaPixels` handles line and page
  deltas and is unit-tested.
- Only in WebKit: when the parent map appears under a mouse resting on the pin after a zoom-out, WebKit fires
  `pointerenter`, so the bubble starts opening under the shrinking map before it lands. It looks the same.
- In all three: the blurred parent behind a child map fades to light at the viewport's edges (the blur reads
  transparent past the edge). Drawing `.map-backdrop` a little past the edges would fix it.

## App-wide

### Tooling
- [ ] Small `src/lib/` files with no tests: `format.ts` (`plural`, `brokenLinksWarning`, `formatDate`),
  `preferences.ts`, `mapTransition.ts`, `isTyping.ts`. They are pure or nearly
  pure, so they're quick to test.

## Notes and the editor

### Rough edges
- [ ] `BacklinksPanel` uses the fixed id `backlinks-heading`. Using `useId()`, as the sidebar does, would keep it
  unique if two panels ever render at once.

## Maps (beyond the bubble)

### Rough edges
- [ ] A map's image is fixed once the map is made (`imageCache.ts` relies on this). Pins are percentages, so they
  would stay in place on a redrawn image of the same shape. A "Replace image" button would be cheap.
- [ ] Labels of pins that sit close together overlap.

### Not yet checked
- [ ] Importing a backup that replaces a campaign whose map image changed. The image cache (`useMapImage.ts`) is
  keyed by map id and assumes images never change, so the old image may show until the page reloads.
