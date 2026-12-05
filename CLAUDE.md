# AC Notes — Project Guide

Offline-first, DM-focused D&D notes web app. Solo project, deployed and being prepared for public release.
Core values: **fast retrieval at the table**, **deterministic (predictable) automation**, no sorting busywork.

## Stack (do not change without asking)
- Vite + React + TypeScript (strict mode)
- Dexie.js over IndexedDB for all persistence; images stored as Blobs
- PWA via vite-plugin-pwa (works fully offline after first load)
- Vitest for unit tests; component tests (`src/components/**/*.test.tsx`) use React Testing Library + jsdom
  (`// @vitest-environment jsdom` per file, helpers in `src/test/renderApp.tsx`)
- Prettier + ESLint (typescript-eslint, react-hooks), configured at the root for the app and `server/` alike
- Optional online backup server in `server/` (see "Server" below): Node + Hono + Postgres. Access is by account
  (username, email, password).
- Network calls only on explicit Back up/Restore (the Online backup section of `#/campaign`); the app works fully
  offline otherwise, and without the server at all
- Desktop browser only for MVP (no touch/tablet work yet). A window under 900px wide, or a touch-only device, gets
  one full-window notice (`SmallScreenNotice`, `src/lib/smallScreen.ts`); "Continue anyway" is remembered per
  browser (a preference). Tutorial pop-ups hide while it shows, as for the crash screen.

## Data model (source of truth — keep `src/db/schema.ts` in sync)
`schema.ts` holds the plain types and constants; the Dexie tables and their indexes are in `src/db/database.ts`,
which only `src/db/` and tests import. One table isn't campaign data and is never exported: `dataKeys` holds the key
that opens online backups in this browser (`src/db/dataKeyStore.ts`).
- **Note**: id (uuid), campaignId, title, aliases[], template (`npc|location|faction|item|session|lore|blank`),
  fields (Record<string, string | LinkRef>), body (markdown), createdAt, updatedAt. `fields.mainImage`
  (`MAIN_IMAGE_FIELD_KEY`) is the id of the note's main image, on any template (see Note images);
  `fields.tags` (`TAGS_FIELD_KEY`) is a JSON array string of its tags, on any template (see Tags)
- **Map** (`CampaignMap` in code): id, campaignId, title, imageBlobId, primaryParentMapId?, createdAt, updatedAt
- **Image** (`CampaignImage` in code; exported as `StoredImage`, only id and blob): id, campaignId, blob, addedAt
  (ms; set when stored here, by import too). A map's picture, one shown in a note body, or a note's main image
  (see Note images)
- **Pin**: id, mapId, x, y (**percentages 0–100 of image size, never pixels**), target (LinkRef | url), label?,
  ignoreScrollZoom? (only stored when true; see Map navigation)
- **LinkRef**: `{ kind: 'note' | 'map', id: string }` — links are stored by **id**, never by title
- **LinkIndex**: derived table (sourceKind, sourceId, targetKind, targetId, via: `wikilink|field|pin`).
  Rebuilt from a note/map/pin whenever it is saved. Never edited directly.
- **Campaign**: id, name, favoriteNoteIds[], recentNoteIds[] (most recent first, max 8; both shown in the sidebar),
  activeSessionId? (the session note being played; set by Start/End session)

## Invariants (never break these; write tests for them)
1. Links are stored by id. Renaming a note never breaks links; displayed text updates everywhere.
2. LinkIndex is always derivable from notes + pins. A `rebuildLinkIndex()` function must exist and match incremental updates.
3. Pin coordinates are percentages. Pins stay in place when the image is rendered at any size.
4. Deleting a note/map never silently deletes other data; dangling links/pins render as "broken", not crash.
   Their text is always "Deleted note" / "Deleted map" (lower-case mid-sentence): `DELETED_LABEL`/`DELETED_TEXT` in
   `src/lib/format.ts`.
5. All automation is deterministic: same inputs → same structure. No guessing/classification.
6. Every user edit autosaves (debounced ~500ms). There is no save button.
   Two windows on one note: the editor remembers the `updatedAt` it last loaded or saved (`externalChange`,
   `src/lib/noteConflict.ts`). A newer saved note with nothing unsaved here is loaded quietly; with unsaved edits,
   saving is held (`useAutosave().hold`) and a notice offers "Use the other version" or "Keep mine". It warns and
   never merges, and nothing is overwritten without the user's answer.

## Wikilink syntax
- `[[Title]]` and `[[Title|display text]]`, matched against note titles, map titles, **and note aliases** (case-insensitive).
  If names collide, a note title beats a map title, which beats an alias; then the oldest wins.
- In storage, body text keeps `[[id:<uuid>|display]]` for notes and `[[map:<uuid>|display]]` for maps (the prefix
  keeps LinkIndex derivable without a lookup); the editor shows/accepts titles and converts.
  The `|display` part is only stored when the user wrote display text, so plain links always show the
  current title. A `[[Title]]` that matches nothing is stored as typed and renders as broken.
- Unknown `[[Thing]]` → clicking creates a `blank` stub note titled "Thing" (unless it now matches a map or note).

## Templates (fixed for MVP)
- npc (shown as "Character"; the id stays `npc`): location (link), faction (link), status (text)
- location: parent location (link), region map (link)
- faction: headquarters (link), leader (link)
- item: owner (link), location (link)
- session: session number (text), date (text), body is the log
- lore: no fields; for history, legends, and anything else that fits no other template. Unlike `blank`, it is
  a deliberate choice, so it stays out of "Needs a template"
- blank: no fields
Every template also has Tags and a main image (see Tags, Note images); neither is in `TEMPLATES`.
Link-typed fields use a picker (same fuzzy search as `[[`) and feed LinkIndex with `via: 'field'`.
Note link fields search only fitting templates (`noteTemplates` on the field: Location, Parent location, Headquarters →
location; Faction → faction; Leader → character; Owner → character or faction), and "New note" from one creates the
first of them. A note of another template whose title or alias is typed exactly is still offered, first, and linked as
it is (`searchFieldOptions`, `src/lib/linkOptions.ts`).
Changing the template keeps the other templates' field values, hidden and not indexed; the editor says so in one muted
line naming them and the templates that show them (`hiddenFieldsHint`, `src/lib/hiddenFields.ts`).

## Deterministic automation
Rules live in `src/lib/automation.ts` and are applied by `createNote` in the repository.
- Note created from a map pin → its location field defaults to that map's linked location (if any).
  The map's location is the location note whose Region map is that map (first by title). The location field is
  `LOCATION_FIELD_KEYS` in schema.ts: character/item location, location's parent location, faction's headquarters.
  Creating a note from a pin asks for its template so this can apply.
- Note created while a session note is "active" → the session gets a backlink automatically: the new note's body
  ends with "Introduced during [[the session]]." (a wikilink). A session is active from Start session until End session.
  The box at the top of the sidebar (under the campaign name, both always pinned) shows the active session with End,
  or with none, the next one's title (`nextSessionTitle`: "Session <n>"; click it to rename) with Start, which
  creates that session note, its Date field set to today's local date as YYYY-MM-DD (`sessionDateText`), and makes it
  active (`startNewSession`) without leaving the page. Start and End are the
  same size.
- Session numbers survive renames: each session note stores its number in `fields.sessionNumber`
  (`SESSION_NUMBER_FIELD_KEY`, an editable template field), assigned by `createNote` or by switching a note to the
  session template as the highest number + 1 (the count of sessions if none has one, so the first is 0). Deleting the
  newest session frees its number. An older note without the field reads its number from a "Session <n>" title.
  A gray "(n)" follows the title in the sidebar, the hover card, and the idle Next session box when the title doesn't
  contain the number as a standalone number (`SessionNumberSuffix`). Not in wikilinks or the palette. The number alone
  doesn't make a note non-empty, and it is never a "hidden field". Sessions are sorted by number, then those without
  one by title (`compareSessions`), in the sidebar's By template view, on tag pages, and at the end of the sidebar's
  All notes view (after every other note). Helpers: `src/lib/sessionNumber.ts`.
- While a session is active, that box and an "In this session" list under it are pinned (sticky) at the top of the
  sidebar. The list is derived, nothing stored (`sessionItems`, `src/lib/sessionLog.ts`): everything
  the session note links to, plus notes whose body links to it, by title. A map created during a session appends
  "- [[Map]] created" to the session note (`mapCreatedLine`, in `createMap`/`createChildMap`). The list scrolls on its
  own, fitting its items up to 40% of the window; the handle under it (always shown, even with nothing listed yet)
  drags (or arrow keys move) it to a fixed height, 48 px to 70% of the window, remembered per browser;
  double-clicking the handle goes back to fitting. Clicking the list's heading collapses it to the heading alone
  (remembered per browser); collapsed, it scrolls with the sidebar and only the session box stays pinned.
- The bookmark button on a note's or map's page (`SessionBookmarkButton`, shown only during a session) appends
  "- [[Title]] deemed relevant" to the session note (`relevantLine`, `setSessionRelevant`); pressing it again removes
  that exact line. Something in the session for another reason shows the bookmark pressed and disabled.
- Each note page shows a local graph, "All Links ( Fancy )" (`LocalGraph`, `src/lib/localGraph.ts`), beside
  Backlinks (under it when narrow; beside them its heading is right-aligned, by a container query). "Fancy" is in the
  font's decorative counterpart (`fancy` in `FONT_CHOICES`, `--font-fancy`). It shows the note and what it links to or is linked from, depth 1, nothing stored. Laid out on a ring by
  title (two rings past 12, labels then on hover), no simulation. Nodes take the note pin colors (map nodes the map
  pin color, deleted ones the broken style).
- Grouped views ("Characters in Waterdeep") are queries over LinkIndex + fields, never stored folders. The sidebar
  groups by template, location (`LOCATION_FIELD_KEYS`), or faction (characters only).
  By template is the default; clicking a template's heading collapses it. By location and By faction headings link to
  their note, and the rest of the row collapses the group. Which groups are collapsed is one preference per browser for
  each grouping (`useCollapsedGroups`).
  Favorites, Recent, Maps, Needs template, and Notes each collapse to their heading when it is clicked (one
  preference per browser each; `CollapsibleHeading`, `useCollapsedSection` in `Sidebar.tsx`).
- Right-clicking a note or map link in the sidebar (any list, the location/faction headings, "In this session"; not
  the session box) opens its menu (`SidebarItemMenu`, `src/components/layout/SidebarItemMenu.tsx`): Rename (an inline
  field in that row; Enter or leaving saves, Esc cancels), Add to / Remove from favorites (notes), the session bookmark
  while a session runs (`sessionBookmarkState` in `src/lib/sessionLog.ts`, shared with `SessionBookmarkButton`), Start
  this session / End session (session notes), and Delete, with the same confirmation as the page's own button (note
  deletes get the undo toast). Deleting the open note or map leaves it as its page's button does. An open map's title
  follows a rename made elsewhere when nothing is unsaved.
- Stubs with template `blank` appear in a "Needs a template" list.
- Leaving a note with nothing in it (no title, aliases, field values, or body beyond the session line) deletes it
  (`deleteNoteIfEmpty`), unless a link or pin points at it or it is a favorite or the active session.
- A location with no Region map gets one while it is pinned (as a note) on other maps → the editor asks whether
  those pins should point at the new map instead (`ReplacePinsDialog`): yes/no for one map, a checklist (all ticked)
  for several. Nothing changes without the user's answer.
- A map with no location gets a search box in its side panel (`MapPage`) that lists **only** location notes (unlike
  link fields, an exact title of another template is never offered); picking one sets its Region map to this map
  (`setRegionMap`), asking first if it has another, and "New note" creates a location with it. The same pin question
  follows when the location had no map before.

## Tags
- Every template has a tags section under its fields (`TagInput`, `src/components/notes/`): chips that link to the tag's
  page, with a ×; Enter, comma, or Tab adds the typed text, Backspace in the empty box removes the last chip, and
  suggestions are the campaign's tags (`searchByName`, arrows + Enter). Stored as `fields.tags`, a JSON array string,
  absent when empty, read only through `noteTags` and written through `withTags` (`src/lib/tags.ts`). Being a string
  field value, backups, encryption, and `isEmptyNote` need nothing special; it is not a "hidden field". The palette shows
  it as `#a #b`.
- `normalizeTag`: trim, drop a leading `#`, split on `/`, tidy each segment, drop empty ones. Tags match
  case-insensitively (`tagKey`); one is shown with the spelling on the oldest note that uses it.
- Nesting by `/` ("weapons/slashing/longswords"): a tag counts toward its whole ancestor chain, and notes may tag a
  parent directly. `buildTagIndex` derives everything from the notes (no tag table); `tagPage` makes a page's content.
- Routes: `#/tags` (top-level tags with counts; "Tags" link in the sidebar) and `#/tag/<encoded path>` (`TagPage`),
  titled by its full path ("weapons/slashing/longswords", each ancestor a link). A tag page shows, top to bottom: that
  title, "(All tags)", links to its children, then its notes with one heading per template ("Characters in longswords", `TEMPLATE_PLURALS`; blank
  is "Other notes"), sorted by title, in two columns when the page is wide enough; templates with none are left out. A tag with child tags has two such sections:
  first the notes tagged with exactly it (left out if none), then "Characters in weapons and subtags": every note with it or
  any tag below it, each followed by the exact tags it uses there as full paths, "(weapons, weapons/slashing)". A tag
  with no children has only the first. The hierarchy is mentioned nowhere else.

## Big images
- When an image chosen in "New map" is big (longest side over 4096 px or file over 2 MB; not SVG, GIF, or APNG),
  `NewMapDialog` offers a smaller copy: longest side 4096 px (aspect ratio kept, so pins are unaffected), WebP at a
  fixed quality, else PNG if it has any transparency or JPEG if not. Shown with both sizes; "Keep original" is always
  an option, and a copy that doesn't save at least 10% isn't offered. Rules and the canvas code: `src/lib/imageShrink.ts`.
- An image added to a note is shrunk by the same rules without asking (`shrinkIfBig`): the smaller copy whenever one
  would be offered, else the original.
- Only a new map's image and images added in the note editor are shrunk; stored images, drawings, and imported
  files never are.

## Note images
- A note body shows a picture with `![alt](image:<uuid>)` (alt text optional). The image is in the images table with
  the note's campaignId. Pasting or dropping a picture file into the body, or "Add image" under it, stores the file
  first (`addNoteImage`, `src/db/images.ts`), then inserts the markdown at the caret, so nothing shows broken while
  saving. Exact picture types only (`isPictureType`, `src/lib/imageUrl.ts`). Helpers: `src/lib/noteImages.ts`.
- `renderBody` turns an `image:<uuid>` source into an `<img>` with no src; `useNoteImages` fills it in from that
  campaign's image through `createImageUrl`, or swaps in a broken placeholder if the image is missing or belongs to
  another campaign. Any other source (http, data:, blob:, a file name) renders as a broken placeholder and is never
  fetched. CSS caps the size (`.note-image`). Summaries (`firstBodyLine`) and search snippets show the alt text.
- **Main image**: a note may have one (a portrait, a picture of the place), set under the fields in the editor
  (`MainImageField`; stored and shrunk like an image added to the body). It is a field value, not a Note property:
  `fields.mainImage` holds the image id on every template, read only through `mainImageId` (`src/lib/noteImages.ts`),
  which takes nothing but a UUID. So it autosaves, exports, and encrypts like any field, with no server change; it is
  never a "hidden field". It shows at the top of the note's hover card (`NotePreview`), and on a map a note pin whose
  note has one opens into the same round bubble as a map pin (`NotePinBubble`; the card then sits below the bubble and
  leaves the picture out). `useNoteImageUrl` loads it from the note images cache.
- Lifetime: an image is deleted only when nothing in its campaign uses it (no map's `imageBlobId`, no note body
  naming it, no note's main image) and it was stored over 24 hours ago (`UNUSED_IMAGE_GRACE_MS`). `deleteUnusedImages` does this once when
  the app starts, never on save, so cutting and pasting an image's markdown, undoing its removal, or a note still
  unsaved in another tab never loses the picture. Deleting a map keeps its
  image if a note body names it; deleting a campaign deletes all its images.

## Drawn maps
- "New map" can draw a map instead of taking an image ("Draft one"; `DrawingEditor`, rules in `src/lib/drawing.ts`).
  Tools: rectangle, ellipse (Shift = circle), freehand area, freehand line (Shift = straight), label, select/move; fixed named styles (no
  color picking), number keys pick a style; optional 50px grid that rectangles snap to; undo/redo.
- A drawing is saved as the map's image: a small SVG (`image/svg+xml`, marked `data-ac-drawing="1"`), one element
  per shape, styles as CSS classes, whole-pixel coordinates. No schema, backup, or server change. The SVG is the
  only copy: `parseDrawingSvg` reads it back for "Edit drawing" (map page), and refuses any SVG it didn't write.
- A new shape goes on top of its kind's layer, not on top of everything: areas, then rectangles and ellipses, then
  lines, then labels. Ctrl+↑ / Ctrl+↓ (or Forward / Back) moves the selected shape one step past its neighbor, of any
  kind; the SVG's element order is the draw order. Zoom: − / + / 0 keys, buttons, or Ctrl+wheel, 1×–8× of the fitted size.
- Grass, forest, water, and mountain fills are textured: SVG `<pattern>` tiles (`TEXTURES`) lined up with the
  drawing, not the shape. A saved SVG holds only the patterns it uses; the parser skips `<defs>`.
- Editing autosaves through `replaceMapImage` (same image id, so pins stay put) and `reloadMapImage` (the image
  cache is keyed by map id + version). The size is fixed once the map exists, since pins are percentages.
- "New map from area" (map page, drawn maps only; `MapFromAreaDialog`): drag a box over part of the drawing to make
  a child map of it. `cropDrawing` copies the shapes that show in the box (`shapeShowsIn`: exact, not by bounding box;
  a label only if its middle is inside), scaled so the box's longest side is 1600 px. Shapes are not clipped (they run
  off the canvas and the viewBox hides the rest) and styles are not scaled. `createChildMap` (`src/db/maps.ts`) stores
  the new map, a pin to it at the box's center on the parent, and, if ticked, copies of the parent's note and web-link
  pins inside the box, in one transaction. Map pins are never copied: that would change where those maps zoom out to.
  The new map is a copy; after that the two drawings are edited separately.
- Backup zips compress SVG images (level 6); other images are stored as they are. Keep client and server alike.

## Backups and storage
- Export writes one campaign to a .zip: `campaign.json` (records as stored, plus format/version) and
  `images/<id>.<ext>` (each image the campaign's maps, note bodies, and main images use). LinkIndex is not exported; import re-derives it. Import keeps ids and replaces a campaign
  with the same id (after confirming); it refuses if any id belongs to another campaign.
- The sidebar footer (sticky at the bottom of the sidebar, so always in view) says when the open campaign was last
  backed up ("Backed up today", "Last backed up 12 days ago", "Never backed up"; `describeLastBackup` in
  `src/lib/backupReminder.ts`), linking to `#/campaign`, in the warning color when never or over 7 days ago. It takes the later of the last online backup and the last export to a file (Export on
  `#/campaign` and the crash screen's "Save a copy"), both kept per campaign in localStorage (`src/lib/cloudSettings.ts`,
  not backed up; logging out forgets the online times). `useLastBackup` updates it live.
- Persistent storage is requested on startup; if denied, the sidebar warns. Usage is shown in the sidebar footer
  and on the Campaigns & backups page (`#/campaign`), which also switches campaigns and adds the sample campaign
  (`src/sample/seed.ts`).

## Tab title
- `document.title` follows the page (`documentTitle` in `src/lib/documentTitle.ts`, set by `useDocumentTitle` in
  `App.tsx`): "<note or map title> · AC Notes" ("Untitled" without one), the page's name elsewhere, "AC Notes" on
  home. It follows a rename once it is saved. Bug reports never read it.

## Settings
- `#/settings` (`src/components/settings/`), linked from the sidebar footer. Settings belong to the browser, not
  a campaign: one JSON object in localStorage (`src/lib/settings.ts`, read with `useSettings()`), not backed up.
  Each section is read with defaults for anything missing or unreadable, so older stored settings still load.
- Keyboard shortcuts (`src/lib/shortcuts.ts`): the app-wide ones (New note, Search, Close note, Write / Preview) are
  configurable; each action has zero or more bindings (`KeyboardEvent.code` + Ctrl/Alt/Shift; Ctrl also matches Cmd).
  A binding another action has is refused, never moved. Bindings without Ctrl/Alt don't fire while typing in a field.
  Write / Preview (Ctrl+E; `BodyModeTabs` in `BodyEditor.tsx`) puts the caret back where it was on returning to Write.
  Keys inside lists and dialogs (arrows, Enter, Esc to close, number keys to pick a template) stay fixed.
- Maps: `scrollNavigation` (on by default) turns scrolling past the zoom limits into zooming out / into a pin
  (see Map navigation). Off, scrolling only zooms. `scrollMode`: `zoom` (default, mouse wheel: scrolling zooms) or
  `pan` (trackpad: scrolling pans on both axes, pinch zooms). Ctrl+wheel (also how a pinch arrives) always zooms.
- Appearance (`src/lib/appearance.ts`, `AppearanceSection`): a style is only numbers, named choices, and `#rrggbb`
  colors, never CSS text: color mode (match device / light / dark), accent hue, background tint hue and strength
  (0 = the plain backgrounds, exactly), font (fixed system font stacks, no web fonts), text size, line spacing, corner
  roundness, and the three note pin colors (below). Sliders move in steps, shown as notches (a `<datalist>`; `APPEARANCE_RANGES`). Two ways past them: clicking
  a number value turns it into a field to type in (`EditableNumber`; Enter or leaving it applies, Esc cancels), and
  clicking a color circle opens the browser's color picker for an exact color (`accentColor` / `tintColor`, used as
  it is in light and dark; moving the hue slider clears it). `APPEARANCE_LIMITS` are the wider bounds a typed, stored,
  or imported number is held to (`limitNumber`), so none can make the page unusable. Color math (hex ↔ OKLCH, which
  text color reads on a color) is `src/lib/color.ts`.
- `applyAppearance` (at startup in `main.tsx`, and on every settings change) sets eight custom properties (`--font-fancy` is the font's decorative counterpart) and
  `data-theme` on the root element, plus `--accent-color`, `--accent-contrast`, `--tint-color` and `data-accent` /
  `data-tint` while a custom color is set. `theme.css` builds its colors from them (`oklch` from the hue, `color-mix`
  for the tint) and holds the default values for the moment before the app starts. A test keeps those equal to
  `DEFAULT_APPEARANCE`, and the two dark blocks (dark device, dark forced) identical. Pin colors don't follow the
  accent: pins sit on the image. Three are settings (`pinLocationColor`, `pinCharacterColor`, `pinOtherColor`, always
  `#rrggbb`; `--pin-location`, `--pin-character`, `--pin-note`): note pins are colored by their note's template
  (location green, character red, any other blue; `map-pin-note-<template>` in `MapViewer`). Map pins use the
  location color (`--pin-map` is `var(--pin-location)`); web-link and broken pins keep fixed colors.
  Pin colors also have color-vision palettes (`PIN_PALETTES`: red–green, blue–yellow, light/dark; `pinPalette`,
  'none' = the style's own). While one is chosen, choosing a preset or importing a style keeps its pin colors
  (`applyStyle`), preset matching ignores pin colors, and the exported file leaves it out with the style's own pin
  colors (`withPinPalette(…, 'none')`). Picking a pin color by hand lets the palette go.
- Presets: `STYLE_PRESETS` (Default, Parchment, Midnight, Typewriter); the dropdown shows "Custom" when none matches.
  Export saves `{ format: 'ac-notes-style', version: 1, style }` as a JSON file; Import reads one through
  `parseStylePreset` → `readAppearance` and applies it. No list of the user's own presets is kept.

## Confirmations
- Every yes/no question is the in-app `ConfirmDialog` (`src/components/common/`), never `window.confirm`:
  `const confirm = useConfirm()`, then `await confirm({ title, message?, confirmLabel, danger? })`. Labels say what
  happens ("Delete note"); `danger` draws it red and focuses Cancel. It stacks above an open dialog.

## Crashes and bug reports
- `CrashBoundary` (`src/components/bugReport/`) shows `CrashScreen` when rendering throws: one around the main pane
  (`key` = the URL hash, so going to another page clears it, and the sidebar keeps working) and one around the whole
  app (`fullWindow`). The screen has Reload, Go to home page (a reload alone reopens the page that crashed), Save a
  copy of this campaign, and the report form. It uses no app context or live queries. Tutorial pop-ups hide while it
  shows, without counting as seen.
- `src/lib/errorLog.ts` keeps the last 5 errors in memory: crashes, uncaught errors and rejections, and handled ones
  (anywhere that logs with `console.error` also calls `recordError`). Logging one changes nothing on screen.
- Reports (`#/report-bug`, the sidebar footer, the crash screen, "Couldn't open your notes"; text built in
  `src/lib/bugReport.ts`) hold the description, build id, browser, time, and those errors with the page's *type*.
  Never the URL hash, which can hold an emailed link's token; `redactSecrets` also scrubs recovery codes, tokens, and ids from the
  whole text. The user sees all of it first and sends it themselves: **Email report** (a `mailto:` link, cut to fit)
  or **Copy report**. The app makes no network call for this.
- Client env `VITE_BUG_REPORT_EMAIL` is the address (visible to everyone using the app; unset → Copy only). The build id
  comes from `VERCEL_GIT_COMMIT_SHA` or `CF_PAGES_COMMIT_SHA` (`vite.config.ts`), else `dev`.

## Tutorial
- Pop-ups that point at real buttons with a big red circle (`src/components/tutorial/Tutorial.tsx`; steps, order,
  and layout in `src/lib/tutorial.ts`). Marks are drawn in like a marker, and more circles and small arcing arrows
  (each shaft part of a circle) keep being drawn round the target, each wait 1.5× the last (`extraMarks`, placed
  without randomness, never two arrows from one direction). First visit: three intro pages (New note, Search, New
  map) with Skip. After that, a tip shows the first time its element is on screen, one at a time in `TIPS` order; "Got it"
  marks it seen, "No more tips" turns them off. Elements are marked `data-tour="<target>"`; one that is off screen or
  covered doesn't count. While a dialog is open only elements inside the top one (the last open in the page) count,
  and the tip is rendered inside that dialog (modal dialogs are in the top layer). The drawing tools get a "Quick drafts only" tip: drafting is for
  rough maps, not long-term ones.
- Seen state is one preference per browser (`useTutorialState`), not backed up. "Tutorial" in the sidebar footer
  resets it, replaying the intro and every tip.

## Folder import and Markdown export
- `src/lib/folderImport/` (`index.ts` runs the steps; one file per step) turns a folder's files and images into a
  `CampaignBackup` (new ids, a new campaign). The folder can come from Obsidian, Logseq, a Notion export, or be any
  folder of notes: the importer is not Obsidian-only. The "Import folder…" button on `#/campaign` (section "Markdown
  files") reads a folder (`webkitdirectory`, via `readVaultFolder`) and opens `VaultImportDialog`, which has two pages.
  Notes: one column per template; notes or whole folders can be dragged, or moved with 1–7, to another template, which
  re-runs `importVault` with `templates` overrides so fields are read for it. Maps (only if the folder has images;
  `VaultMapTree`): the imported maps as a tree plus the images left out; ticking, and dragging a map onto another (or
  ←/→), re-runs it with `maps` overrides. Then it calls `importCampaign`. `npm run import-folder -- <folder>`
  (`scripts/import-folder.ts`, loads src through Vite's `runnerImport`) writes the same backup as a zip and
  prints a per-note report.
- Files read as notes: `.md`, `.markdown`, `.mdown`, `.mkd`, `.txt`, `.text` (`isNoteFile`); a `.txt` goes through the
  same rules. Excalidraw files, hidden folders, and templates folders are skipped. Notion's ` <32 hex digits>` suffix
  is dropped from titles and folder names, and links using it still resolve.
- Rules, in a fixed order, no guessing: template from the `type:` property (`blank` is a valid value), then tags, then
  the closest folder (a known non-template folder like `Bestiary` stops the search), then the file name, then telling
  field names; else `blank`. Fields come from frontmatter or `Key:: v` / `**Key:** v` / `| Key | v |` / `Key: v` lines,
  matched by name; a line that became a field is removed, everything else is kept.
- Tags (`normalizeTag`, written with `withTags`): frontmatter `tags` / `tag`, `tags::` and `Tags:` lines, and inline
  `#tag` / `#a/b` outside code. Inline tags stay in the body as written; the other forms are removed from it.
  `alias::` / `aliases:` lines and Logseq's `title::` are read as aliases. A property `image` / `portrait` /
  `picture` / `main image` that names an image becomes the note's main image.
- A `title:` property is the note's title when the file name is that title made safe (`safeFileName`, with an optional
  " (2)"), which is how the export keeps titles with a ":" in them; otherwise it is an alias, as before.
- Links to notes in the folder become id links; links to missing notes stay `[[Title]]` (broken).
- Maps (`maps.ts`): an image is imported if it is in a folder named Maps (or "World Maps"…) or a location note links
  to, embeds, or names it in a field (an `image` field is a picture, not a map; the `Note images` folder is never
  maps). A location's Region map is its map field, else the first map it links to. A
  map's primary parent is the region map of the nearest location up its Parent location chain (loops broken).
  Each map gets a pin on its parent: centered for one child, else around a circle (radius 25%, by title). Links to
  imported images become `[[map:<id>]]`. An image embedded in a note (`![[portrait.png]]`, `![alt](portrait.png)`)
  that isn't a map becomes a note image (`![alt](image:<id>)`, stored once, Obsidian sizes like `|200` dropped);
  other attachments stay "not imported".
- **Export as Markdown** (the same section; `exportCampaignMarkdown` in `src/db/markdownExport.ts` zips what the pure
  `campaignToMarkdown` in `src/lib/folderImport/exportMarkdown.ts` returns; downloads `<campaign> markdown.zip`). Layout:
  `<Template plural>/<file name>.md` (blank notes in `Other notes/`), `Maps/<map>.<ext>`, `Note images/<id>.<ext>`.
  Each note has quoted frontmatter (`type`, `title` only if the file name differs, `aliases`, `tags`, each field by
  its label, link fields as `"[[File name]]"`, `image`), then the body with links as file names (a display is added
  when the file name isn't the title) and pictures as `![alt](<../Note images/<id>.<ext>>)`. A link to something
  deleted becomes plain "Deleted note" / "Deleted map". Names clash case-insensitively, oldest first (" (2)").
  The importer reads it back (a round-trip test keeps it so). Lost: pins, map nesting beyond Region map / Parent
  location, favorites, recents, the active session, timestamps. "Export campaign" stays the full backup.

## Server (online backup)
- IndexedDB stays the working copy. The server keeps a copy of each campaign that the user pushes ("Back up
  online") or pulls ("Restore") with a button; nothing syncs in the background. The UI calls it "online backup" and avoids
  jargon (no tokens or env var names); code names (`cloudSync`) stay.
- The Online backup section comes right after Campaigns on `#/campaign`. `#/campaign/online-backup`
  (`ONLINE_BACKUP_HREF`) opens the page scrolled to it; the sidebar footer links there, and so does the home page of an
  empty campaign while logged out ("Already backed up online?"). Both only when the build has a server.
- Until its email is confirmed, an account is shown as numbered steps (`AccountSetupSteps`), one open at a time: 1 save
  the recovery code, 2 confirm the email, 3 back up. After that the section is as usual, except that a waiting account
  (no storage granted) sees the "Free online backup is full" notice with Check again in place of Back up.
- Before backing up, the section shows the campaign's estimated stored size (`estimateBackupSize`,
  `src/lib/backupSize.ts`: the plain records plus what encrypting adds, not encrypted for real; in all and for the records
  alone) and the account's usage once known. `backupRoom` subtracts the campaign's online copy (best case if the list
  wasn't fetched) and checks both quotas: overall, and records ("too much text"; `usedRecordBytes`/`recordsQuotaBytes`
  from the account, skipped when an older server leaves them out). A backup that clearly won't fit disables Back up
  with the reason, and pressing Back up checks again before uploading.
- **The wire format is the backup zip** above, with what the user wrote encrypted (see "End-to-end encryption").
  Push: `readCampaignBackup` → `encryptBackup` → `backupToZip` → PUT. PUT unpacks it into tables; GET rebuilds a zip,
  which the client reads with `backupFromZip` → `decryptBackup` → `importCampaign` (same confirm-before-replace as
  importing a file). Exporting to a file stays plain text: it is the user's own copy.
- Stack: Node 22+, TypeScript (strict), `hono` + `@hono/node-server`, `pg`, `fflate`; Vitest tests run against a
  real Postgres (`TEST_DATABASE_URL`). Own `package.json`; never imports from `../src` (the client needs Dexie and
  the DOM), so it duplicates the manifest types and checks it needs. The client's `backupFromZip` applies the same
  checks (lowercase UUID ids, whole-millisecond timestamps, no duplicate ids), and `src/db/backup.test.ts` runs the
  server's reader and ciphertext check on an encrypted client export to catch drift.
- **Accounts**: username + email + password. An owner is an account. Email must be confirmed (emailed link) before
  backing up; logging in takes the username or the email. A session token (random, sent as a Bearer token, kept in
  localStorage; the server stores its SHA-256) lasts until 90 days unused. Password rules live only in the app
  (`src/lib/accountRules.ts`), since the server never sees the password. Rate limits: 10 wrong passwords per login in
  15 minutes, 5 emails per account per hour, `EMAILS_PER_DAY` overall (counted in the `emails_sent` table, times only,
  so a restart doesn't reset it). `POST /api/accounts` says whether the confirmation went (`emailSent`). Emails go through a Google Apps Script relay
  (`server/email-relay/Code.gs`, `server/src/mailer.ts`), since Render's free plan blocks SMTP. Without a relay they
  print to the console, and with `NODE_ENV=production` the server refuses to start, so reset links never reach its logs.
- **Recovery code**: 160 random bits in Crockford base32, shown as 8 groups of 4 (`src/lib/recoveryCode.ts`). Shown once,
  at sign-up or when a new one is made; stored nowhere, in the browser or on the server. A lost one can be replaced
  while logged in, with the password.
- **Forgotten password**: an emailed link alone never opens backups. With the recovery code, the data key is wrapped
  again for the new password and everything carries on. Without it, an account with backups is **locked** for 30 days
  (`BACKUP_DELETE_DELAY_DAYS`): `backups_delete_at` is set (another no-code reset never moves it), the password's copy of
  the key is cleared, and a notice is emailed. While locked, the server refuses (423, checked under the owner's lock)
  anything that replaces or deletes backups, including account deletion, so a break-in to someone's email can't destroy
  them. There is deliberately no "delete now". The recovery code and password cancel it any time before the date
  (`POST /api/accounts/me/recover`), as does a later reset link with the code. At the date the backups and the recovery
  copy are deleted (`purgeDueBackups`: on start, and when that owner logs in, loads their account, or uses a link), and
  the app makes a new data key and recovery code from the password (state `none`). An account with no backups goes
  straight to `none`. `backupState` is `ready`, `locked`, or `none` (of the newest key).
- **Paid accounts get a second key** (`paid_until` in the future): after a no-code reset, the app makes a new data key and
  recovery code at once (`setNewDataKey`; `owners.key_generation` + 1), and the locked key becomes the **old key**
  (`old_recovery_hash`, `old_recovery_wrapped_data_key`, `old_backups_delete_at` = the same date), which only its old code
  opens. Each campaign names its key (`campaigns.key_generation`); uploads go under the newest (`PUT ?keyGeneration=<n>`,
  409 if it isn't). An old-key campaign can't be replaced or deleted (423, under the owner's lock; the message says until
  when), nor the account deleted; the list marks it (`lockedUntil`) and the app offers no restore. The old code cancels it
  (`/me/recover` with `oldWrappedDataKey`: the old key wrapped by the newest, needing the newest open): both keys then stay,
  each campaign opens with its own, one backed up again moves to the newest, and the old key goes once no campaign names it.
  At the date only the old key's campaigns go. **At most two keys**: a no-code reset of an account that already holds an
  old key locks only the newest, as for a free account; the old key keeps its own wait. The reset page takes only the
  newest code. When paid ends nothing stored changes; uploads then need a free slot.
- Images in R2 (optional; `server/src/imageStore.ts`, S3 API signed with `aws4fetch`): with the `R2_*` settings,
  an `images` row holds `object_key` instead of `bytes` (exactly one is set). Objects are
  `<owner>/<campaign>/<upload id>/<image id>`, a fresh upload id per PUT. Order, since R2 isn't transactional:
  upload objects → transaction → delete the replaced ones (on failure, delete the new ones). Deletes note the objects
  under the owner's lock and remove them after commit. Failed object deletes are logged; `sweepOrphans` (on start)
  removes objects no row names that are over an hour old. Rows with `bytes` still read; they move on the next PUT.
- **Free slots**: only `FREE_SLOTS` accounts get online storage (default `TOTAL_QUOTA_MB / OWNER_QUOTA_MB` rounded down,
  at least 1: 10, or 200 with R2), so every slot's quota exists. `owners.storage_granted_at` (null = waiting; visible to
  the server) is set by `grantFreeSlots` (`server/src/db.ts`, under a server-wide advisory lock): confirmed accounts,
  longest-confirmed first, while slots are free. It runs on start, after an email is confirmed (link or reset), after an
  account is deleted, and when a waiting account is loaded or tries to back up; no timer (the server sleeps), and no
  holding a slot for an absent account. A waiting account's PUT is 403; listing, restoring, and deleting still work.
  Locked and `none` accounts keep their slot; deleting the account frees it. Paid accounts need none: they aren't given
  one (one got while free stays) nor refused as waiting. `account.storageGranted` is a slot or paid.
- **Cleanup of free accounts** (`server/src/cleanup.ts`, periods `CLEANUP_PERIODS` next to `BACKUP_DELETE_DELAY_DAYS`):
  free = `owners.paid_until` null or past (no billing; set by hand with SQL; paid accounts are skipped). With backups and
  unused 6 months (`last_used_at`: any login or session request, written at most every 10 minutes, or upload) → notice emailed
  (counts in `emails_sent`; `unused_notice_at` set only once it really went, else retried later); 30 days later the
  backups are cleared like `purgeDueBackups`. Any use before then cancels it (`recordUse`; after the date it clears
  first). With no backups for 30 days (`no_backups_since`: sign-up, or when the last backup went, by the user, this rule,
  or a lock's purge) and unused for an hour (no mid-visit deletion) → account deleted, no email, then `grantFreeSlots`.
  Locked accounts (either key) are left to their lock. Runs on start and after a request once 24 hours have passed since the last run
  (`cleanupScheduler`: no timer, never two at once, not awaited), oldest first, `CLEANUP_BATCH_SIZE` per step;
  rechecked under the owner's lock.
  `account.accountDeleteAt` shows the no-backups date (a muted line in the Account panel).
- Tables (`server/src/migrate.ts`): owners, campaigns (with `size_bytes`, `record_bytes`, `postgres_bytes`, `key_generation`), notes,
  maps, pins, images, and `emails_sent`. Columns mirror the data model plus `owner_id`; record tables are keyed by `(owner_id, id)`, so ids are unique **per owner** (two owners may hold the
  same ids), and a PUT that reuses another of the owner's campaigns' ids is refused (409), like import. Deleting an
  owner or campaign cascades. **Versioned migrations**: `schema_version` + the `MIGRATIONS` array, each in a
  transaction under an advisory lock, run on startup; the server won't start on a database newer than it knows. Migration 1
  is the baseline. **Read "Rules for new migrations" in `server/README.md` first**: add to the end, never edit (tests
  hold a hash of each), destroy nothing (tested), the previous server and cached apps must keep working, never touch
  encrypted values, forward only.
- Every query is scoped to the caller's owner; another owner's campaign is 404, never revealed.
- Quotas: 40 MB per owner (413) and 400 MB for the server (8000 MB with R2) (507), counting bytes as stored (`storedBytes`), not the zip, and checked under a per-owner advisory lock.
  Records (everything but images) always live in Postgres, so they have their own caps: 10 MB per owner (413, "too much
  text") and 400 MB kept in Postgres for the server (507; records plus images not in R2). At most
  60 new accounts per hour, one global in-memory sliding window (not per IP). `npm run stats` (in `server/`) prints
  counts only (accounts, slots, bytes, emails), never names or user content.
- The account response (`/me`, login, sign-up) includes `usedBytes`/`quotaBytes` and `usedRecordBytes`/`recordsQuotaBytes`, `accountDeleteAt`,
  `keyGeneration`, `oldWrappedDataKey`, `oldBackupsDeleteAt`, and `paid`/`paidUntil` (paid is one muted line in the Account panel).
- API: `GET /api/health`; `GET /api/status` (no session: `{ slotsLeft, quotaBytes }`, for the sign-up form); `POST /api/accounts`; `POST /api/sessions/salt`, `POST /api/sessions`,
  `DELETE /api/sessions/current`; `GET|DELETE /api/accounts/me`; `POST /api/accounts/me/` + `password`, `data-key`,
  `recovery-key`, `recover`, `recovery-code`, `verification`; `POST /api/email-verifications`; `POST /api/password-resets`
  and its `/recovery-key` and `/complete`; `GET /api/campaigns`; `GET|PUT|DELETE /api/campaigns/:id`. `/me`,
  `/sessions/current`, and campaign routes need a known session (else 401). Details in `server/README.md`.
  CORS allows only `CLIENT_ORIGIN`. Body limit ~50 MB; an upload may unzip to at most 100 MB (413), counted as it
  is unzipped (`MAX_UNZIPPED_BYTES`). A backup may hold at most 1000 images and 40,000 notes, maps, and pins (413), and
  each image needs its own file, so a file can't be stored many times over. `campaign.json` may unzip to at most
  8 MB (413, `MAX_MANIFEST_BYTES`), since parsing it takes up to 22 times that in memory.
- Requests at once: one change per account, and one upload or restore on the whole server (429, checked before the body is
  read, since the largest upload peaks near Render's 512 MB). Request transactions set time limits with `SET LOCAL`
  (`inRequestTransaction`), not connection settings, which Neon's pooled connections refuse; migrations don't use them.
  Image bytes are read from Postgres 1 MB at a time (`readImageBytes`), never with a plain `SELECT bytes`.
- Env: server `PORT`, `DATABASE_URL`, `CLIENT_ORIGIN`, `EMAIL_RELAY_URL` and `EMAIL_RELAY_SECRET` (needed in production), optional `APP_URL`, `OWNER_QUOTA_MB`, `TOTAL_QUOTA_MB`, `OWNER_RECORDS_QUOTA_MB`, `RECORDS_QUOTA_MB`, `FREE_SLOTS`, `SIGNUPS_PER_HOUR`, `EMAILS_PER_DAY`,
  `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` (all four or none);
  client `VITE_SYNC_URL` (unset → the Online backup section is hidden). Client code lives in `src/db/cloudSync.ts`
  (repository layer).
- Hosting: frontend on Vercel (Cloudflare Pages prepared as the replacement: `docs/deployment.md`), server on Render (free; sleeps, so the UI says "Connecting… can take up to a minute"), Postgres on
  Neon, images optionally on Cloudflare R2. Both hosts auto-deploy `main` (Render, via `render.yaml`, only after CI passes). CI
  (`.github/workflows/ci.yml`) checks the client and the server. Setup steps: `docs/deployment.md`.
- Workbox must not cache the API (it is cross-origin; don't add runtime caching for it).

## End-to-end encryption (online backups)
The server holds only ciphertext for what users write, and nothing that can decrypt it. Web Crypto only, no
dependencies. Primitives in `src/lib/encryption.ts`; applying them to a backup in `src/db/backupEncryption.ts`.
- **Two secrets, each giving two values** (HKDF-SHA256, fixed salts): the password, first stretched with PBKDF2-SHA256
  (600,000 rounds, random per-account salt; `deriveAccountSecrets`), gives the **login secret** and a wrap key. The
  recovery code gives the **recovery proof** and a wrap key (`deriveRecoverySecrets`). The login secret and proof (256 bits as
  64 lowercase hex) are sent, and the server stores only their SHA-256 (`server/src/clientSecret.ts`; no slow hash there,
  since each guess already costs PBKDF2, and the wrapped key in the same row offers the same test). The password, code,
  and wrap keys never leave the browser. The login secret and proof have fixed test vectors, so they can't change by accident
  (that would lock everyone out). The salt and rounds come from `POST /api/sessions/salt`; a login with no account gets a
  made-up salt. The app refuses rounds outside 600,000 to 10,000,000, so a server can't weaken the password or hang the browser.
- **Data key**: 256 random bits (`createDataKey`), stored on the server wrapped once per secret
  (`owners.wrapped_data_key`, `owners.recovery_wrapped_data_key`), in places that can't be swapped (`data key:password`,
  `data key:recovery`). It encrypts the backups, so a new password or code only wraps it again (`rewrapDataKey`) and no backup is
  re-encrypted. In the browser it is a non-extractable `CryptoKey` in IndexedDB, tied to the session, so a reload needs no
  password; logging out or a 401 forgets it. If it is missing, the app asks for the password. A paid account may also hold
  one **old key** (see "Paid accounts get a second key"): while it waits, only its untouched recovery copy
  (`data key:recovery`, under the old code); once open, wrapped by the newest data key (`owners.old_wrapped_data_key`, place
  `data key:old:<generation>`; `wrapOldDataKey`), so whatever opens the newest opens it, and password or code changes
  touch only the newest. The browser keeps the newest with its number and unwraps the old one when a campaign names it.
- **The recovery proof is what makes cancelling safe**: the server can't tell a wrapped key from noise, so without the proof,
  someone holding only an emailed link could "cancel" a deletion with noise and then delete the backups. The recovery copy
  of the key is only handed out for the proof.
- **Format**: AES-256-GCM, a fresh 96-bit IV per value. Text is `e1:` + base64(IV ‖ ciphertext+tag); image bytes
  are IV ‖ ciphertext. Each value's additional data names its place (`note:<id>:title`, `note:<id>:alias:<i>`,
  `note:<id>:field:<key>`, `note:<id>:body`, `map:<id>:title`, `pin:<id>:label`, `pin:<id>:url`,
  `campaign:<id>:name`, `image:<id>`), so a ciphertext moved elsewhere fails to decrypt. Any failure aborts the
  restore with one message and imports nothing; an unreadable campaign name in the list shows `UNREADABLE_NAME`.
- **Encrypted**: campaign name; note titles, each alias, bodies, every field value (JSON-encoded first, so a link
  field is a string too; a main image's id is one); map titles; pin labels and web links; image bytes.
  **Visible to the server** (and listed in the UI under "What the server can see"): username, email, ids, timestamps, templates,
  field names, pin positions and the notes/maps they point to, favorite/recent/active-session ids, image types,
  sizes, counts, which key (a number) made each backup, and whether the account is paid (left out of the UI list, and the
  UI mentions paid accounts nowhere, until payments exist).
- **The server refuses plain text**: PUT runs `checkEncrypted` (`server/src/backupFormat.ts`), so every encrypted
  text must be `e1:` + base64, else 400. Image bytes can't be checked.
- **Limits, by design**: if the database leaks, each password can be attacked offline at PBKDF2 speed; whoever controls the
  deployed JavaScript could capture a password.

## Map navigation
- Zoom-out target = `primaryParentMapId`, else the first map (by title) containing a pin to this map.
- The sidebar's Maps list is a tree by zoom-out target (`buildMapTree` in `src/lib/mapTree.ts`, over `makeParentLookup`).
  A missing parent puts a map at the root; a loop is broken at its first map by title. Children sorted by title.
  Which maps are expanded is one preference per browser; the open map's ancestors expand on their own.
- On a child map, the parent image renders behind it, scaled up and blurred (CSS filter), centered on the pin's
  position. Image only, no parent pins. Animated zoom transition on navigate.
- Zoom-out triggers: the close shortcut (Escape by default; on a note it closes the note, back to its map if opened
  from a pin, else home), breadcrumb, scrolling out past minimum zoom, clicking the blurred border.
- Zoom-in by scrolling mirrors it: scrolling in past maximum zoom opens the pin nearest the mouse (within 200px;
  ties go to the pin drawn first). Web-link pins, broken pins, and pins with "Ignore scroll wheel zoom" (set in the
  right-click editor) are never picked. Both build up over the same scroll distance (`OVERSCROLL_PX`). Any scroll in on a map pin's open preview bubble
  enters that map at once, at any zoom; likewise on a note pin showing its hover preview. A note opened from a pin
  goes back to the map when scrolled down past its end (`OVERSCROLL_PX`; the scroll that reached the end must
  pause first). The Maps setting turns all of this off.
  **Never** on plain clicks inside the canvas (drag-release must not navigate).
- Overscroll counts only wheel zooming (in `pan` mode, a pinch). The corner buttons (zoom in, zoom out, fit) and the
  fixed keys (+ or =, −, 0, arrows; not while typing, in a dialog, with Ctrl/Alt, or when a configurable shortcut
  matches) stop at the zoom limits and never navigate. Math in `src/lib/mapView.ts` (`wheelAction`, `zoomStep`, `panStep`).
  The hint under the map follows the settings: the scroll mode, and the close shortcut's actual keys (`ShortcutKeys`;
  with none, only "click outside the map").
- Undo toast and Ctrl+Z (Cmd+Z; not while typing or in a dialog): one `UndoToast` ("<what happened> · Undo", about 7 s,
  replaced by the next one) and a short in-memory stack (`src/lib/undoStack.ts`, last 5) serve two kinds of change.
  Moving or deleting a pin: the stack (`src/lib/pinUndo.ts`) is forgotten when the map is left; a delete is undone with
  `restorePin` (same id and fields, LinkIndex refreshed), a move by putting x/y back. Deleting a note ("Note deleted"):
  `NoteUndoProvider` (`NoteUndo.tsx`) keeps the stack for the open campaign until reload. `deleteNote` returns a
  `DeletedNote` (the note and its place in favorites, recents, and active session); `restoreNote` puts it back in one
  transaction (same id, links rebuilt; favorite, recent, and session only where still free; fails if its campaign is
  gone) and opens it. Links and pins to it were never removed, so they stop being broken. Emptied new notes
  (`deleteNoteIfEmpty`) get no undo. On a map, Ctrl+Z undoes pins first: `MapViewer` takes the key in the capture phase
  and marks it handled, and the note undo (bubble phase) skips handled keys.
- Deleting a note leaves like closing it: to its map if opened from a pin, else `history.back()` when the entry before
  is in the app and isn't that note or an emailed link, else home (`leaveDeletedNote`; each entry the app makes keeps
  the hash before it in `history.state`, see `trackPreviousPages` in `src/lib/routes.ts`).
- Animation sizes and durations are defined once. Ones the code needs (pin bubble size and border, the 180ms
  blur/pop-out before the next page opens, pin popover and hover card sizes) live in `src/lib/styleConstants.ts`,
  which sets them as CSS custom properties at startup; the rest are custom properties at the top of `maps.css`.
  Pin colors are `--pin-*` in `theme.css` (not redefined for dark mode: pins sit on the image).
- Pins are added by clicking the image (then searching), or by dragging a note or map link from the sidebar onto
  the image (`src/lib/linkDrag.ts`; its own drag type, so files and text are ignored). A map dropped on itself is ignored.

## Untrusted content
Imported files (backups, vaults, map images) may be hostile. Each rule holds at the point of use, so what is
already stored is covered too.
- Images: every image shown gets its URL from `createImageUrl` (`src/lib/imageUrl.ts`), note images included. A blob: URL has the app's
  origin and can be opened in its own tab, so SVGs become data: URLs and types other than exact picture types are
  replaced by `application/octet-stream`. Stored images are not changed.
- Web-link pins open only if `isWebUrl` (`src/lib/webUrl.ts`, http/https). Others stay stored and render as broken.
- Note bodies go through markdown-it with raw HTML off; it refuses `javascript:`-style links. Markdown images show
  only `image:<uuid>` sources from the note's own campaign; any other source is never fetched (see Note images).
- Style files (Settings → Appearance → Import) can carry only numbers, named choices, and colors: `readAppearance`
  holds each number to its limits, takes only known font and color-mode names, and takes a color only as six hex
  digits, so nothing from the file reaches the page as CSS.
- Builds carry a Content Security Policy (`vite.config.ts`): scripts only from the app's own files. It is a backstop for
  the app's page and doesn't reach blob: pages the browser opens itself, so it never replaces `createImageUrl`.

## Working rules for Claude
- Work in small, reviewable steps; stop at the end of each phase and summarize what changed.
- Run `npm run typecheck`, `npm test`, and `npm run lint` (and typecheck and test in `server/` when it changed) before
  saying a step is done. `npm run format` fixes formatting.
- Don't add dependencies beyond the stack without asking.
- Keep data access in `src/db/` behind functions (repository layer) so sync/auth could be added later.
- Prefer boring, readable code over clever code; this will be graded and presented.
