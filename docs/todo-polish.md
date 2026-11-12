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

### Duplicated numbers
Changing one of these without the others quietly breaks the alignment.
- [x] Bubble size: 144px box, 3px border, 138px image. Written in `.map-pin-bubble` and `.map-reveal-ring`
  (`styles/maps.css`) and as `BUBBLE_IMAGE_PX` (`bubbleReveal.ts`). (Done: `PIN_BUBBLE_SIZE_PX` and
  `PIN_BUBBLE_BORDER_PX` in `src/lib/styleConstants.ts`, set as `--pin-bubble-size`/`--pin-bubble-border` at
  startup; the image size is derived from them.)
- [x] 360ms zoom duration, in about six rules (`.map-entering-bubble`, `.map-revealing`, `.map-reveal-ring`,
  `.map-ghost-window`, `.map-ghost-content`, `.map-entering-out-bubble`). Could be one custom property.
  (Done: `--bubble-zoom-duration` at the top of `maps.css`.)
- [x] Past-the-edge offsets: -48px in `map-reveal`, -51px (48 + border) in `map-reveal-ring`. (Done:
  `--reveal-overshoot`; the ring's is a `calc()` with the bubble border.)
- [x] The 9px pin offset, in `.map-pin`, `.map-pin-bubble` and `.map-ghost-pin`. (Done: half of
  `--pin-marker-size`, which also sizes the marker.)

### Fragile code
- [x] The map frame's `onAnimationEnd` (`MapViewer.tsx`) ignored any event from inside a `.map-pin` to tell pin
  animations apart from the zoom. (Fixed: it and the bubble check `event.animationName`, and a 1s fallback timer
  finishes the zoom or the bubble's swell/shrink if its animation never reports its end.)
- [ ] The zoom-out relies on `.map-entering-out-bubble` stretching the parent map's animation to 360ms, so it
  ends together with the old map's. Ending it on the ghost's own `animationend` would be sturdier.
- [x] `src/lib/pointer.ts` added a page-wide `pointermove` listener. (Removed: `:hover` is already up to date
  after zooming out under a resting mouse in Chromium, Firefox, and WebKit.)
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
- [x] There is no formatter or linter, and some files have drifted: the `MapPinBubble` block in `MapViewer.tsx` is
  indented one level too little, `<SaveStatusText>` in `CampaignPage.tsx` sits at column 0, `automation.ts`,
  `mapNavigation.ts` and `CampaignPage.tsx` have double blank lines, and `MapViewer.tsx`'s imports are out of
  order. Prettier, plus ESLint with `react-hooks`, would catch these and check the hook dependency lists that are
  now justified by hand in comments (`NotePage.tsx`'s `useLayoutEffect`). These are new dev dependencies, so ask first.
  (Done: Prettier and ESLint, `npm run lint` / `npm run format`, also in CI; see `docs/development.md`. Import order
  has no rule; `MapViewer.tsx`'s was fixed by hand.)
- [x] Nothing in `src/components/` has tests. A few React Testing Library tests of the autosaving editors
  (note, pin label, map title, campaign name) would cover invariant 6 from start to finish. This is also a new dependency.
  (Done: `NoteEditor`, `PinEditor`, `MapPage`, and `CampaignPage` tests in jsdom; see `docs/development.md`.)
- [ ] Small `src/lib/` files with no tests: `format.ts` (`plural`, `brokenLinksWarning`, `formatDate`),
  `preferences.ts`, `mapTransition.ts`, `isTyping.ts`. They are pure or nearly
  pure, so they're quick to test.

### Duplicated numbers
- [x] The 180ms blur and pop-out: `LEAVE_ANIMATION_MS` (`NotePage.tsx`), `BLUR_ANIMATION_MS` (`MapPage.tsx`), and
  seven rules in `maps.css`. The fix is the same as for the 360ms zoom: one custom property, or end on `animationend`
  instead of a timer. (Done: one `LEAVE_ANIMATION_MS` in `styleConstants.ts`, set as `--leave-animation-duration`
  for the four rules the timers wait for. Still a timer, so reduced motion waits the same. The other three 180ms
  rules are the pin bubble's own opening, swell, and label move, which nothing waits for.)
- [x] `POPOVER_WIDTH_PX`/`POPOVER_HEIGHT_PX` (`MapViewer.tsx`) copy `.pin-popover`, and `HoverCard.tsx` copies
  `.hover-card`. Measuring the element once it renders would remove both copies. (Done: the sizes are in rem in
  `styleConstants.ts`, set as custom properties, and converted with the root font size where positioned. Not
  measured: placement still assumes the full max height, as before.)
- [x] Pin colors are hex values in `maps.css` (`#2f6fdf` is the light `--accent`, `#c0392b` is `--danger`). Pins sit
  on the map image, so they rightly ignore dark mode, but `--pin-note`/`--pin-map`/... tokens in `theme.css` would
  keep each color defined once. (Done: `--pin-note`, `--pin-map`, `--pin-url`, `--pin-broken`, `--pin-edge`; the
  hover rings use `color-mix()` of `--pin-note`.)

### Consistency
- [x] Deleted targets are worded several ways: "Missing note" (`pinLabel`), "Missing note (deleted)" (`PinEditor`),
  "deleted note" (`markdown.ts`), "Deleted note" (sidebar group), "Missing map (deleted)" (Zoom out to). Pick one.
  (Done: "Deleted note" / "Deleted map", lower-case mid-sentence: `DELETED_LABEL` and `DELETED_TEXT` in
  `src/lib/format.ts`.)
- [x] The old name "DM Notes" is still used in the `CLAUDE.md` title and in the drag type
  `application/x-dm-notes-paths` (`VaultImportDialog.tsx`).
  (Done: `application/x-ac-notes-paths`, and `VaultMapTree`'s `application/x-ac-notes-map`.)
- [x] `CampaignPage`'s `handleDelete` calls `autosave.cancel()` without `await`. `NoteEditor` and `MapPage` await it.
  This is harmless today (a late rename fails on a deleted campaign that is no longer shown), but it reads like a bug. (Done: it awaits it now.)
- [x] Seven confirmations use `window.confirm`. They can't be styled and they block the page. An in-app `<dialog>`
  like `ReplacePinsDialog` would match the rest of the app. (Done: `ConfirmDialog` and `useConfirm`; see
  "Confirmations" in `docs/architecture.md`.)
- [x] The browser tab always says "AC Notes", because nothing sets `document.title`. Using the note's or map's title
  would make tabs and the back-button history readable. (Done: `src/lib/documentTitle.ts`.)

## Notes and the editor

### Rough edges
- [x] New note saves the note right away with an empty title, so backing out leaves an "Untitled" note behind.
  A fixed rule would fix this and stay deterministic: delete a note that is still completely empty (no title,
  aliases, fields, or body) when its editor closes.
- [x] Changing a note's template keeps the old fields' values but hides them, and they aren't indexed
  (`linksFromNote`). Switching back brings them back, but nothing says so. A hint such as "2 hidden fields from NPC"
  would explain it. (Done: `hiddenFieldsHint` in `src/lib/hiddenFields.ts`.)
- [x] Switching between Write and Preview always takes a click. Add a fixed key, or a configurable one in
  `shortcuts.ts`. (Done: "Write / Preview", Ctrl+E by default.)
- [x] Deleting a note goes to the home page (`goHome`). Going back, or to the note's location, would keep the
  user where they were. (Done: it goes back, or to the pin's map; see `leaveDeletedNote` in `src/lib/routes.ts`.)
- [x] The command palette searches only notes, so the sidebar is the only way to find a map. Adding maps, as the
  `[[` autocomplete does, would let the palette reach everything. (Done: it finds map titles, and note body text
  with a highlighted snippet; see "Command palette search" in `docs/architecture.md`.)
- [x] Markdown images are turned off (`markdown.ts`), so a note can't hold a picture such as an NPC portrait.
  These images could be stored in the images table, like map images. (Done: `![](image:<id>)`, see Note images in
  `CLAUDE.md`.)
- [ ] `BacklinksPanel` uses the fixed id `backlinks-heading`. Using `useId()`, as the sidebar does, would keep it
  unique if two panels ever render at once.

### Performance (fine at the sample campaign's size)
- [x] Every autosave re-runs `listNotes` (a live query) and rebuilds the whole `NoteLookup` in `useNoteLookup`
  (name index, options, maps by id), which re-renders the sidebar and the palette. Measure this with a large
  Obsidian import. (Done: measured with `scripts/generate-large-vault.ts`, 3000 notes and 200 maps, in a production
  build in headless Chromium. Save to repainted page took 135 ms (median), with a 56 ms main-thread task; rebuilding
  the lookup took only ~2.5 ms and the re-render ~4 ms. The time was `listNotes`' sort: `localeCompare` with options
  makes a new collator per call, ~50 ms for 3000 titles. `compareNames` now uses one `Intl.Collator` (2 ms, same
  order), so a save takes 92 ms with no long task: ~25 ms writing the note and ~45 ms reading the notes back.)
- [x] `NoteEditor` converts the body with `toStorage` (`storedBody`) on every keystroke, even in Write mode,
  where nothing uses the result. (Measured, left as is: in a 13 KB session log of that campaign a keystroke's
  handlers take 1.3 ms (median, at most 5 ms), well inside a frame.)

## Maps (beyond the bubble)

### Rough edges
- [ ] A map's image is fixed once the map is made (`imageCache.ts` relies on this). Pins are percentages, so they
  would stay in place on a redrawn image of the same shape. A "Replace image" button would be cheap.
- [x] Images are stored at full size. (Done: `NewMapDialog` offers a smaller copy of a big image; see
  `src/lib/imageShrink.ts`.)
- [ ] Labels of pins that sit close together overlap.
- [x] The sidebar's Maps list is flat. Showing it as a tree by zoom-out parent would match how maps are navigated.
  (Done: `buildMapTree` in `src/lib/mapTree.ts`; expanded maps are remembered per browser, and the open map's
  ancestors expand.)

### Not yet checked
- [ ] Importing a backup that replaces a campaign whose map image changed. The image cache (`useMapImage.ts`) is
  keyed by map id and assumes images never change, so the old image may show until the page reloads.

## Campaigns and backups
- [x] Nothing reminds the user to back up. (Done: the sidebar footer says "Last backed up 12 days ago", counting
  online backups and exports to a file.)
