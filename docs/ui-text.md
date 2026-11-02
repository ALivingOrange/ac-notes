# User-facing text

Every string a user can see, grouped by where it appears. `{x}` marks a value filled in at runtime.
Line numbers are as of commit 3fef5bd; they drift as files change.

Conventions used now (worth deciding on before rewriting):
- Curly quotes and apostrophes everywhere (`“ ” ’`), `…` for ellipses.
- `Untitled` / `Untitled campaign` / `Untitled map` stand in for empty names in many places (listed once, in
  "Shared bits").
- Counts go through `plural()` in `src/lib/format.ts`, which only adds an "s" (`1 note`, `2 notes`).

---

## App shell

| Text | Context | Where |
|---|---|---|
| `AC Notes` | Browser tab title | `index.html:8` |
| `AC Notes` / `AC Notes` / `Offline-first campaign notes for game masters.` | PWA name, short name, description (shown when installing the app) | `vite.config.ts:15-17` |
| `Couldn’t open your notes` | Heading when IndexedDB fails to open | `src/App.tsx:61` |
| `The browser’s database isn’t available: {error}` | Body of the same page | `src/App.tsx:62` |
| `Loading…` | While the campaign or its notes load | `src/App.tsx:66`, `:158` |
| `My Campaign` | Name of the campaign created automatically on first launch | `src/db/campaigns.ts:36` |

### Home page (no note or map open)

| Text | Context | Where |
|---|---|---|
| `{campaign name}` / `Untitled campaign` | Heading | `src/App.tsx:240` |
| `No notes yet. To create your first one, {press Ctrl+N \| click New note}.` | Empty campaign | `src/App.tsx:243` |
| `Or add the sample campaign from Campaigns & backups to see how things fit together.` | Empty campaign, second line (link) | `src/App.tsx:245` |
| `{Press Ctrl+K to find a note, \| Search for a note,} pick one from the sidebar, or {press Ctrl+N \| click New note} to create one.` | Campaign with notes. The bracketed parts swap depending on whether a shortcut is set | `src/App.tsx:222-251` |
| `Shortcuts can be changed in Settings.` | Footer line (link) | `src/App.tsx:255` |
| ` (or {key}, {key})` | After the first shortcut when an action has several | `src/components/common/ShortcutKeys.tsx:12` |

---

## Sidebar (`src/components/layout/Sidebar.tsx`)

| Text | Context | Where |
|---|---|---|
| `AC Notes` | App name link at the top | `:80` |
| `{campaign name}` / `Untitled campaign` | Campaign link; tooltip `Switch campaigns, back up, or import` | `:82-83` |
| `Hide sidebar` | Tooltip/aria on the « button | `PanelToggle.tsx:20` (`Hide {label}`) |
| `Sidebar` / `Show Sidebar` | Rail shown when hidden; tooltip is `Show {label}` | `src/App.tsx:153`, `PanelToggle.tsx:36` |
| `The browser may delete these notes if the disk runs low. Export a backup now and then.` + `Dismiss` | Warning when persistent storage was denied | `:92`, `:97` |
| `New note` | Main button (shows first shortcut key) | `:109` |
| `Search` | Button | `:118` |
| `New map` | Button | `:121` |
| `Session in progress` + `{session title}` | Notice while a session is active | `:128` |
| `End` / tooltip `New notes stop linking to it` | Button in that notice | `:131-132` |
| `Favorites` | List heading | `:137` |
| `Recent` | List heading | `:138` |
| `Maps` + count | List heading | `:306` |
| `No maps yet.` | Empty map list | `:309` |
| `Needs a template` + count | List of blank notes | `:142` |
| `Notes` + count | All-notes heading | `:277` |
| `Group notes` | aria-label on the grouping dropdown | `:282` |
| `Campaigns & backups` | Footer link | `:153` |
| `Settings` | Footer link | `:155` |
| `Tutorial` | Footer button (replays tutorial) | `:157` |
| `{size} stored` | Footer storage usage | `:159` |
| `⚠ Storage isn’t persistent` / tooltip `The browser didn’t grant persistent storage.` | Footer warning | `:161-162` |

### Grouping (`src/lib/groups.ts`)

| Text | Context | Where |
|---|---|---|
| `All notes` / `By template` / `By location` / `By faction` | Dropdown options | `:20-23` |
| `NPCs, items, locations, and factions, by where they are` | Hint under the dropdown (By location) | `:30` |
| `NPCs, by faction` | Hint (By faction) | `:31` |
| `No notes yet.` | Empty (All / By template) | `:36-37` |
| `No NPCs, items, locations, or factions yet.` | Empty (By location) | `:38` |
| `No NPCs yet.` | Empty (By faction) | `:39` |
| `Deleted note` | Group heading for notes whose location/faction was deleted | `:107` |
| `No location` / `No faction` | Group heading for notes without one | `:127`, `:129` |

---

## Search palette (`src/components/layout/CommandPalette.tsx`)

| Text | Context | Where |
|---|---|---|
| `Search notes` | aria-label of dialog and input | `:132`, `:145` |
| `Search notes by title, alias, or field…` | Input placeholder | `:141` |
| `alias “{alias}”` | Result detail when matched by alias | `:82` |
| `{field}: {value}` | Result detail when matched by a field | `:84` |
| `New note “{title}”` / `Creates a blank note` | Last result when nothing matches | `:102` |
| `No notes yet. Type a title to create one.` | Empty campaign | `:167` |
| `↑ ↓ to choose, Enter to open (or create), Esc to close` | Key hint | `:170` |

Result details are joined with ` · `: template label, match reason, then the note summary.

## New note dialog (`src/components/layout/TemplatePicker.tsx`, `src/components/common/TemplateChoices.tsx`)

| Text | Context | Where |
|---|---|---|
| `New note` | Dialog heading | `TemplatePicker.tsx:37` |
| `↑ ↓ or 1–7 to choose, Enter to create, Esc to cancel` | Key hint | `TemplatePicker.tsx:40` |
| `{blurb} · {field names, lowercased}` / `no fields` | Each template's description line | `TemplateChoices.tsx:17` |
| `A person or creature` | NPC blurb | `TemplateChoices.tsx:5` |
| `A place` | Location blurb | `:6` |
| `A group or organization` | Faction blurb | `:7` |
| `A thing someone can own` | Item blurb | `:8` |
| `A log of one game session` | Session blurb | `:9` |
| `History, legends, or anything else` | Lore blurb | `:10` |
| `Just a title and text` | Blank blurb | `:11` |

## Templates and fields (`src/db/schema.ts`)

| Text | Context | Where |
|---|---|---|
| `NPC` `Location` `Faction` `Item` `Session` `Lore` `Blank` | Template names (picker, tags, dropdowns, import columns) | `:55-63` |
| `Location`, `Faction`, `Status` | NPC field labels | `:95-97` |
| `Parent location`, `Region map` | Location field labels | `:100-101` |
| `Headquarters`, `Leader` | Faction field labels | `:104-105` |
| `Owner`, `Location` | Item field labels | `:108-109` |
| `Date` | Session field label | `:111` |

---

## Note page

### Editor (`src/components/notes/NoteEditor.tsx`)

| Text | Context | Where |
|---|---|---|
| `Untitled` | Title placeholder; aria-label `Title` | `:165-166` |
| `Start session` / `End session` | Session-note button | `:185` |
| `While the session runs, every new note links back to it` / `Stop linking new notes to this session` | Its tooltip (off / on) | `:180-181` |
| `☆` / `★`, tooltip `Add to favorites` / `Remove from favorites`, aria `Favorite` | Favorite button | `:193-197` |
| `Delete` | Delete button | `:200` |
| `Delete “{title}”?` + broken-links warning | Delete confirm | `:118` |
| `Template` | Field label | `:207` |
| `Aliases` / `Other names, separated by commas` | Field label / placeholder | `:221`, `:226` |
| `Write` / `Preview` | Body tabs; aria `Body`, `Body view` | `:244` |
| `Write in markdown. Type [[ to link a note or map.` | Body placeholder | `BodyEditor.tsx:132` |
| `Link to new note “{text}”` / `The note is created when you click the link` | Last `[[` suggestion when nothing matches | `BodyEditor.tsx:62-63` |
| `Nothing written yet.` | Preview of an empty body (also in hover previews) | `MarkdownView.tsx:33`, `NotePreview.tsx:39` |
| `Introduced in [[{session}]].` | Appended to a note's body when created during a session | `src/lib/automation.ts:97` |

### Save status (`src/components/common/SaveStatusText.tsx`; also on maps and campaign name)

| Text | Context | Where |
|---|---|---|
| `Saved` / `Editing…` / `Saving…` | Autosave state | `:4-6` |
| `Couldn’t save. Will retry on the next edit.` | Autosave failed | `:7` |

### Link fields (`src/components/notes/LinkFieldInput.tsx`)

| Text | Context | Where |
|---|---|---|
| `Search notes…` / `Search maps…` | Placeholder (`Search {kind}s…`) | `:132` |
| `No maps yet` | Placeholder for Region map when there are none | `:132` |
| `New note “{text}”` / `Creates a blank note` | Last suggestion when nothing matches | `:41` |
| `Change` | Button next to a set link | `:90` |
| `×` / aria `Remove link` | Clear button | `:92-93` |
| `Missing note` / `Missing map`, tooltip `The linked record was deleted.` | Chip for a deleted target | `:100-101` |
| `Map` / `{Map} · alias “{alias}”` | Suggestion detail for maps / alias matches (also used in `[[`) | `src/lib/linkOptions.ts:24`, `:30` |

### Wikilinks in rendered markdown (`src/lib/markdown.ts`)

| Text | Context | Where |
|---|---|---|
| `deleted note` / `deleted map` | Link text when the target is gone and no display text was given | `:52`, `:61` |
| `The linked note was deleted.` / `The linked map was deleted.` | Tooltip on those | `:35` |
| `No note called “{name}” yet. Click to create it.` | Tooltip on an unknown `[[Thing]]` | `:46` |
| `deleted note` / `deleted map` | Same idea inside note summaries (field values) | `src/lib/noteSummary.ts:52` |

### Backlinks (`src/components/notes/BacklinksPanel.tsx`)

| Text | Context | Where |
|---|---|---|
| `Backlinks` + count | Heading | `:30` |
| `Nothing links here yet.` | Empty | `:33` |
| `Mentioned in` / `Linked from fields` / `Pinned on maps` | Group headings | `:8-10` |
| `Map` | Tag next to map sources | `:42` |

### Location side panel (`NotePage.tsx`, `LocationPanel.tsx`)

| Text | Context | Where |
|---|---|---|
| `Location` | Panel header; aria `Location` | `NotePage.tsx:148-150` |
| `Hide location` / rail `{location title}` | Hide button / rail when hidden | `NotePage.tsx:146`, `:151` |
| `Location: {title}` | aria-label of the panel | `LocationPanel.tsx:64` |
| `Open this note` | Tooltip on the panel's title | `LocationPanel.tsx:66` |
| `Missing note` / `Missing map` | Deleted link in a field | `LocationPanel.tsx:47` |

### Not-found pages

| Text | Context | Where |
|---|---|---|
| `Note not found` / `It may have been deleted. Links to it show up as broken.` | Opened a deleted note | `NotePage.tsx:92-93` |
| `This note is in another campaign` / `This map is in another campaign` | Link to another campaign's record | `src/components/common/OtherCampaignMessage.tsx:13` |
| `Open that campaign to see it.` / `Open its campaign` | Same page, text and button | `OtherCampaignMessage.tsx:14-16` |

### Replace pins dialog (`src/components/notes/ReplacePinsDialog.tsx`)

| Text | Context | Where |
|---|---|---|
| `Pin the map instead?` | Heading | `:85` |
| `“{location}” has {a pin \| N pins} on the map “{map}”. Point {it \| them} at the map “{new map}” instead?` | One map | `:88-89` |
| `“{location}” is pinned on these maps. Point the pins on the checked ones at the map “{new map}” instead?` | Several maps (checklist, ` ({n} pins)` after each) | `:94`, `:106` |
| `A pin to the map opens it, with this note beside it. Pins keep their place and label.` | Hint | `:114` |
| `No` / `Yes, pin the map` | Buttons (one map) | `:123`, `:126` |
| `Cancel` / `Pin the map` | Buttons (several maps) | `:123`, `:126` |
| `Couldn’t change the pins. Try again?` | Error | `:65` |

---

## Map page (`src/components/maps/MapPage.tsx`)

| Text | Context | Where |
|---|---|---|
| `Untitled` / aria `Map title` | Title placeholder | `:194-195` |
| aria `Maps above this one` | Breadcrumb nav | `:180` |
| `Edit drawing` | Button on drawn maps | `:210` |
| `Delete` | Button | `:214` |
| `Delete the map “{title}”?` + `Its pin will be deleted too. / Its {n} pins will be deleted too. The notes and maps they point at are kept.` + broken-links warning | Delete confirm | `:161-166` |
| `Map not found` / `It may have been deleted. Links and pins to it show up as broken.` | Deleted map | `:56-57` |
| `Can’t show this map` / `Its image is missing or the browser can’t display it.` | Broken image | `:232-233` |
| aria `Loading map` | Loading state | `:318` |
| `Location` | Details panel header; aria `Map details` | `:256-258` |
| `Hide map details` / rail `{location title}` or `Map details` | Hide button / rail | `:259`, `:296` |
| `None. Set this map as a location’s Region map to show that location here; notes created from pins here will start out there.` | Panel when no location has this as its Region map | `:265-266` |
| `Zoom out to` | Parent map dropdown label | `:270` |
| `Automatic` / `Automatic ({parent})` | First option | `:279` |
| `Missing map (deleted)` | Option when the chosen parent was deleted | `:287` |
| `Automatic uses the first map (by title) with a pin to this one.` | Hint | `:289` |

### Map viewer (`src/components/maps/MapViewer.tsx`)

| Text | Context | Where |
|---|---|---|
| `Click to add a pin, or drag a note or map here from the sidebar · Drag to pan · Scroll to zoom · Right-click a pin to edit it` | Hint under the map | `:679` |
| ` · Esc or click outside the map to zoom out` | Appended when there is a parent map | `:680` |
| `{label}, broken pin` / `{label}, note` / `{label}, map` / `{label}, web link` | Pin aria-labels | `:566` |
| `Click to fix` | Tooltip on a broken pin | `:567` |
| aria `New pin` / `Edit pin` | Popovers | `:624`, `:648` |
| `Missing note` / `Missing map` | Label of a pin whose target was deleted | `PinEditor.tsx:15` |
| `Image missing` | Map thumbnail placeholder (Region map field, location panel) | `MapThumbnail.tsx:19` |

### Pin target search (`src/components/maps/TargetSearch.tsx`)

| Text | Context | Where |
|---|---|---|
| `Search notes and maps…` / aria `Pin target` | Input | `:108`, `:112` |
| `New note “{name}”…` / `Asks for a template` | Suggestion | `:50` |
| `New map “{name}”…` / `Asks for an image` | Suggestion | `:51` |
| `Type a name to create a note or map.` | Empty | `:133` |
| `New note “{name}”` + `Back` | Template step heading and button | `:87-89` |
| `{field}: {map location}` | Template description in that step when the map has a location (else the blurb) | `:80` |

### Pin editor (`src/components/maps/PinEditor.tsx`)

| Text | Context | Where |
|---|---|---|
| `Note` / `Map` / `Web link` | Tag for the pin's target kind | `:74` |
| `Missing note (deleted)` / `Missing map (deleted)` | Target text when deleted | `:72` |
| `Label` | Field label; placeholder is the target's title or URL | `:101`, `:106` |
| `Ignore scroll wheel zoom` / tooltip `Scrolling in past the closest zoom won’t open this pin` | Checkbox | `:115`, `:125` |
| `Change target` | Button | `:130` |
| `Delete pin` | Button | `:133` |

### New map dialog (`src/components/maps/NewMapDialog.tsx`)

| Text | Context | Where |
|---|---|---|
| `New map` | Heading | `:138` |
| `Title` / placeholder `Untitled map` | Field | `:140`, `:146` |
| `Drop an image here, paste one with Ctrl+V, or click to choose a file` | Drop zone | `:172` |
| `Pasted image` | File name shown for a pasted image | `:186` |
| `No map yet?` + `Draft one` | Switch to drawing | `:188-190` |
| `Use an image instead` | Button while drawing | `:208` |
| `Cancel` / `Create map` | Buttons | `:212`, `:215` |
| `Throw away this drawing?` | Confirm on cancel with shapes drawn | `:114` |
| `That isn’t an image. Try a PNG, JPEG, WebP, GIF, or SVG file.` | Wrong file type | `:75` |
| `The browser can’t show that image. Try a PNG, JPEG, WebP, GIF, or SVG file.` | Image fails to decode | `:167` |
| `Couldn’t save the map. The browser may be out of storage space.` | Create failed | `:107` |
| `The browser can’t display this image.` | Thrown when an image won't decode | `src/hooks/useMapImage.ts:33` |

### Drawing editor (`src/components/maps/DrawingEditor.tsx`, `src/lib/drawing.ts`)

| Text | Context | Where |
|---|---|---|
| `Select` — `Click a shape to select it and drag to move it. Delete removes it; double-click a label to change it.` | Tool name and hint | `DrawingEditor.tsx:54-57` |
| `Rectangle` — `Drag to draw a room, building, or field.` | Tool | `:59` |
| `Area` — `Drag around a forest, lake, or island to fill it in.` | Tool | `:60` |
| `Line` — `Drag to draw a road, river, or wall. Hold Shift for a straight line.` | Tool | `:63-66` |
| `Label` — `Click where the text goes, type it, and press Enter.` | Tool | `:68` |
| `{tool} ({key})` / `{style} ({n})` | Tooltips on tool and style buttons | `:365`, `:383` |
| aria `Tools` / `Style` | Button groups | `:358`, `:373` |
| `Select a shape to change its style.` | Style row with Select tool and nothing selected | `:392` |
| `Background` / `Shape` / `Grid` | Settings controls | `:398`, `:414`, `:427` |
| `Undo` (tooltip `Ctrl+Z`) / `Redo` (tooltip `Ctrl+Shift+Z`) / `Delete` | Buttons | `:429-442` |
| `Label` / aria `Label text` | Label text input placeholder | `:497-498` |
| `Aa` | Label-size swatch text | `:620` |
| `Land` `Grass` `Forest` `Water` `Sand` `Paved` `Mountain` `Building` | Fill styles | `drawing.ts:117-124` |
| `Ink` `Road` `Trail` `River` `Wall` `Border` | Line styles | `drawing.ts:128-133` |
| `Small` `Medium` `Large` | Label sizes | `drawing.ts:140-142` |
| `Wide` `Square` `Tall` | Drawing shapes (sizes) | `drawing.ts:196-198` |
| `Edit drawing: {map title}` / `Done` | Edit-drawing dialog heading and button | `EditDrawingDialog.tsx:52`, `:63` |

---

## Campaigns & backups page (`src/components/campaigns/CampaignPage.tsx`)

| Text | Context | Where |
|---|---|---|
| placeholder `Untitled campaign` / aria `Campaign name` | Name input | `:188-189` |
| `{n} notes · {n} maps` | Under the name | `:199` |
| `Campaigns` | Section heading | `:205` |
| `Open now` / `Open` | Tag / button per campaign | `:211`, `:214` |
| `New campaign name` / `Create` | New campaign form | `:223-229` |
| `Add the sample campaign` + `Nested maps and linked notes to try things out with.` | Button + hint | `:234-236` |
| `Backup` | Section heading | `:241` |
| `Export saves this campaign as a .zip file: every note, map, pin, and map image. Import restores a campaign from such a file. If the campaign is already here, the backup replaces it.` | Section text | `:243-244` |
| `Export campaign` / `Import from .zip…` | Buttons | `:248`, `:251` |
| `Exported {n} notes and {n} maps to {file}.` | After export | `:124` |
| `Import from Obsidian` | Section heading | `:268` |
| `Makes a new campaign from a folder of Obsidian notes (a vault). Notes get a template from their folder, tags, or a type: property, and fields like location: are filled in; the rest become blank notes. You can drag notes to other templates before importing. Links between notes keep working. Images in a Maps folder or linked from a location note become maps, arranged in a tree by parent location, which you can rearrange before importing.` | Section text | `:270-274` |
| `Import Obsidian folder…` | Button | `:277` |
| `That folder has no markdown notes, so nothing was imported.` | Empty folder | `:146` |
| `Imported vault` | Campaign name if the folder has none | `:142` |
| `Storage` | Section heading | `:303` |
| `Using {used} of the {quota} this browser allows.` / aria `Storage used` | Usage line and meter | `:307-309` |
| `This browser doesn’t report how much storage is used.` | No usage API | `:312` |
| `Asking the browser for persistent storage…` | Persistence pending | `:331` |
| `✓ Storage is persistent: the browser won’t delete these notes to free up disk space.` | Granted | `:333` |
| `This browser can’t make storage persistent. Export a backup now and then.` | Unsupported | `:335` |
| `⚠ The browser didn’t grant persistent storage, so it may delete these notes if the disk runs low. Export a backup now and then. Installing the app or bookmarking it can help the browser say yes.` + `Ask again` | Denied | `:339-342` |
| `Delete campaign` | Section heading | `:318` |
| `Deletes this campaign with all of its notes, maps, and pins. Other campaigns aren’t affected.` | Section text | `:319` |
| `Delete “{name}”` | Button | `:321` |
| `Delete the campaign “{name}”? Its {n} notes and {n} maps will be deleted too. This can’t be undone, so export a backup first if you might want it back.` | Confirm | `:169-171` |
| `Something went wrong. Nothing was changed.` | Generic error (unexpected) | `:43` |
| `Replace “{name}” with the backup from {date}? The {n} notes and {n} maps here will be replaced by the {n} notes and {n} maps in the backup.` | Confirm before an import/restore replaces a campaign | `confirmImport.ts:11-13` |
| `an unknown date` | Fallback in dates | `src/lib/format.ts:21` |

### Obsidian import dialog (`VaultImportDialog.tsx`, `VaultMapTree.tsx`)

| Text | Context | Where |
|---|---|---|
| `Import “{vault name}”` + ` · Notes (1 of 2)` / ` · Maps (2 of 2)` | Heading (page part only when the vault has images) | `VaultImportDialog.tsx:154-155` |
| `Each note is in the column of the template it will get. Drag a note to another column, or drag a folder by its name to move all of its notes; fields are then filled in for that template. Notes left in Blank are listed under “Needs a template” after the import.` | Notes page intro | `:174-176` |
| `{n} {Template}` + count | Column headings | `:199` |
| `Drag to move all {n} notes in this folder` | Folder tooltip | `:206` |
| `Top level` | Folder name for the vault root | `:212` |
| `Moved here` | Note detail after moving it (also on maps page) | `:229`, `VaultMapTree.tsx:151` |
| `{reason}` + ` · {fields}` | Note detail: why it got its template (see below) | `:229-230` |
| `{n} links point to notes that don’t exist yet. Clicking one creates the note.` | Footer note | `:244` |
| `{n} files in template or hidden folders left out.` | Footer note | `:247` |
| `{n} images can become maps on the next page; other attachments aren’t imported.` / `The vault has no images, so no maps are made. Other attachments aren’t imported.` | Footer note | `:251-252` |
| `Drag to move, or focus a note with Tab and press 1–7. Esc to cancel.` | Notes page key hint | `:256` |
| `Ticked images become maps. A map under another zooms out to it and gets a pin on it, in the middle (several are spread in a circle) for you to drag into place later. The tree starts from the location notes: an image a location links to is its region map, under the map of its parent location. Drag a map onto another to put it under that one, or onto the empty space to move it to the top level.` | Maps page intro | `:160-163` |
| `Drag to move, or focus a map with Tab and press → to put it under the map above or ← to move it up a level. Esc to cancel.` | Maps page key hint | `:167-168` |
| `Undo {n} moves` / `Undo {n} changes` | Buttons | `:265`, `:270` |
| `Back to notes` / `Cancel` / `Next: maps` | Buttons | `:275-283` |
| `Import {n} notes` / `Import {n} notes and {n} maps` | Final button | `:143-144` |
| `Maps` + count / aria `Maps ({n})` | Left column | `VaultMapTree.tsx:163-171` |
| `No images are imported as maps. Tick some on the right.` | Left column empty | `VaultMapTree.tsx:174` |
| `Drop here to move a map to the top level.` | Drop area | `VaultMapTree.tsx:178` |
| `Not imported` + count | Right column | `VaultMapTree.tsx:181-183` |
| `Unticked` | Detail for a map the user unticked | `VaultMapTree.tsx:195` |
| aria `Import {map}` | Checkbox | `VaultMapTree.tsx:147` |
| `region map of {locations}` / `{n} pins` | Map details | `VaultMapTree.tsx:111-112` |

Template/map reasons shown in those details (`src/lib/obsidianImport/`):

| Text | Where |
|---|---|
| `property "{value}"` / `property "{value}" isn't a template` | `detectTemplate.ts:18-19` |
| `tag #{tag}` | `detectTemplate.ts:25` |
| `folder "{folder}"` / `folder "{folder}" isn't a template` | `detectTemplate.ts:31-32` |
| `file name` | `detectTemplate.ts:35` |
| `fields {a, b}` | `detectTemplate.ts:44` |
| `fields fit several templates` / `nothing matched` | `detectTemplate.ts:47` |
| `chosen on import` | `convertNote.ts:46` |
| `folder "{folder}"` / `linked from "{location}"` / `not in a Maps folder or a location note` | `maps.ts:110-113` |

These use straight quotes, unlike the rest of the app.

### Online backup section (`src/components/campaigns/OnlineBackupSection.tsx`)

Hidden unless `VITE_SYNC_URL` is set.

| Text | Context | Where |
|---|---|---|
| `Online backup` | Heading | `:219` |
| `Keep a copy of your campaigns online, so you can get them back on another computer or if this browser’s data is cleared. Nothing is sent until you press a button here.` | Intro | `:221-222` |
| `You’re offline. Online backup works again once you’re connected.` | Offline (also on the backup-key page) | `:225` |
| `Back up “{name}” online` | Main button | `:230` |
| `Last backed up {date}` / `Not backed up online yet` | Under the button | `:234` |
| `Connecting… The first time in a while can take up to a minute.` | While a request runs | `MessageText.tsx:45` |
| `Backed up {n} notes and {n} maps online ({size}).` | After backing up | `:49` (inner), `:98` |
| `Backed up. ` + `Save your backup key:` + `you need it to get your campaigns back on another computer or after clearing this browser. Nobody can recover it for you.` | First-key notice | `:241-242` |
| `I’ve saved it` | Button | `:250` |
| `Copy key` / `Copy link for another computer` | Buttons | `:184`, `:191` |
| `✓ Copied the key.` / `✓ Copied the link for another computer.` / `✓ Copied the current key.` | After copying (`Copied {what}.`) | `CopyResult.tsx:35`, `:183-189`, `BackupKeyPage.tsx:86` |
| `The browser didn’t allow copying. Copy this yourself (Ctrl+C):` | Copy fallback | `CopyResult.tsx:21` |
| `Your backup key` | Key panel heading | `:257` |
| `Show` / `Hide` | Toggles the masked key (`••••-…-XXXX`) | `:261` |
| `Using {used} of {quota}.` | Online quota | `:268` |
| `Anyone with this key can see and change your online backups.` | Hint | `:271` |
| `Use a different key…` / `Forget this key…` / `Delete all my online backups…` | Links | `:283-291` |
| `This browser will stop using the key ending in {XXXX}. Copy it first if you still need it.` | Shown above the key form when switching | `:275-276` |
| `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX` / aria `Backup key` | Key input placeholder | `:200-201` |
| `Use key` / `Cancel` | Key form buttons | `:209`, `:212` |
| `Now using that backup key ({n} campaigns backed up with it).` | After entering a key | `:146` |
| `Backed up on another computer? Use its backup key` | Link when no key yet | `:301` |
| `Show my online backups` / `Refresh the list` | Button | `:309` |
| `No campaigns are backed up online with this key yet.` | Empty list | `:315` |
| `{n} notes · {n} maps · {size} · backed up {date}` | Per-backup details | `:329-334` |
| `Restore` / `Delete backup` | Per-backup buttons | `:339`, `:347` |
| `Delete the online backup of “{name}”? Only the online copy is deleted. The campaign in this browser (if it is here) isn’t affected.` | Confirm | `:124-125` |
| `Deleted the online backup of “{name}”.` | After deleting | `:133` |
| `Forget the backup key in this browser? Your online backups stay online, but you’ll need the key to see them here again. The next backup from this browser makes a new key.` | Confirm | `:153-154` |
| `Delete all of your online backups, and this backup key? Every campaign backed up online with this key is deleted, and the key stops working on every computer. Campaigns in this browser aren’t affected.` | Confirm | `:163-164` |
| `Deleted your online backups and the backup key.` | After deleting all | `:171` |

### Backup key link page (`#/backup-key/…`, `src/components/campaigns/BackupKeyPage.tsx`)

| Text | Context | Where |
|---|---|---|
| `Online backup key` | Heading | `:68`, `:112` |
| `Use this backup key in this browser? You’ll be able to back up to it and restore the campaigns backed up with it.` | Question | `:73-74` |
| `This browser already uses another backup key (ending in {XXXX}). Copy it first if you still need it, or you won’t see its backups here.` + `Copy current key` | Warning | `:79-88` |
| `Use this key` / `Cancel` | Buttons | `:97`, `:100` |
| `Online backup isn’t available in this copy of the app.` | No server configured | `:57` |
| `This link doesn’t contain a valid backup key. Check that you copied all of it.` | Bad link | `:60` |
| `This browser already uses this backup key.` | Same key | `:63` |
| `Go to Campaigns & backups` | Button on those pages | `:116` |
| `Something went wrong. Nothing was changed.` | Generic error | `:16` |

---

## Settings (`src/components/settings/`, `src/lib/shortcuts.ts`)

| Text | Context | Where |
|---|---|---|
| `Settings` | Page heading | `SettingsPage.tsx:11` |
| `Keyboard shortcuts` | Section heading | `ShortcutsSection.tsx:51` |
| `Shortcuts without Ctrl or Alt don’t work while typing in a field. Some combinations, like Ctrl+W, belong to the browser and can’t be used.` | Section text | `ShortcutsSection.tsx:53-54` |
| `New note` — `Opens the template picker.` | Action name and hint | `shortcuts.ts:13`, `:19` |
| `Search notes` — `Find a note by title, alias, or field value.` | Action | `shortcuts.ts:14`, `:20` |
| `Close current note` — `Also zooms out of a map.` | Action | `shortcuts.ts:15`, `:21` |
| `×` / tooltip `Remove` / aria `Remove {key}` | Remove binding | `ShortcutsSection.tsx:72-76` |
| `None` | Action with no bindings | `ShortcutsSection.tsx:80` |
| `Add` / `Reset` / `Reset all shortcuts` | Buttons | `:100`, `:109`, `:126` |
| `Press keys…` + `(click to cancel)` | While recording a binding | `:163` |
| `{key} is used to move around the page. Hold Ctrl or Alt with it.` | Refused binding | `shortcuts.ts:167` |
| `{key} is already a shortcut for this.` / `{key} is already the shortcut for “{action}”.` | Refused binding | `shortcuts.ts:172-173` |
| `Ctrl` `Alt` `Shift` `Esc` `Space` `Backspace` `Delete` `Enter` `Tab` `Page Up` `Page Down` `Num {n}` | Key names in shortcut display | `shortcuts.ts:110-146` |
| `Maps` | Section heading | `MapsSection.tsx:16` |
| `Zoom Scrolling` | Checkbox label | `MapsSection.tsx:24` |
| `Scroll past the zoom limits to move between maps: out to the map above, in to the pin under the mouse. Scrolling past the end of a note opened from a pin returns to its map. Off: scrolling only zooms.` | Its tooltip | `MapsSection.tsx:9-10` |

---

## Tutorial (`src/lib/tutorial.ts`, `src/components/tutorial/Tutorial.tsx`)

Intro pages:

| Title | Text | Where |
|---|---|---|
| `New note` | `Make a note for an NPC, a place, a faction, an item, a session, or anything else. Pick a template and its fields are ready to fill in.` + ` Shortcut: {keys}.` | `tutorial.ts` intro, `newNote` |
| `Search` | `Find any note by its title, an alias, or a field. Press Enter on a new name to create it.` + ` Shortcut: {keys}.` | `search` |
| `New map` | `Drop in a map image, or draft one right here. Then click the map to pin notes to it.` | `newMap` |

Intro buttons: `Skip`, `Back`, `Next ({n}/3)`, `Done` (`Tutorial.tsx:39-52`).

Tips (in order):

| Title | Text |
|---|---|
| `Start session` | `Press it when you start playing. Every note you create until End session links back to this one.` |
| `Links` | `Type [[ in the body to link a note or map. Preview shows the links you can click.` |
| `Aliases` | `Other names for this note. Links and search find it under them too.` |
| `Favorite` | `Star a note to keep it at the top of the sidebar.` |
| `Backlinks` | `Every note and map that links here.` |
| `Pins` | `Click the map, or drag a note from the sidebar onto it, to add a pin. Right-click a pin to edit it. Scroll in on a pinned map to enter it, and scroll out (or press {keys}) to go back.` |
| `Edit drawing` | `Change a map you drafted. Pins stay where they are.` |
| `Quick drafts only` | `Drafting is for rough maps you need right now, like a room the players just walked into. It isn't meant for maps you'll keep using for a long time: for those, use a real map maker and upload the image.` (straight apostrophes) |
| `Needs a template` | `Notes made by clicking a link to nothing wait here until you give them a template.` |
| `Grouping` | `Group the notes by template, by location, or (for NPCs) by faction.` |
| `Campaigns & backups` | `Switch campaigns, export or import a backup, back up online, import an Obsidian folder, or add the sample campaign.` |

Tip buttons: `No more tips`, `Got it` (`Tutorial.tsx:70`, `:77`).

---

## Errors and warnings shown in the UI

### Generic

| Text | Context | Where |
|---|---|---|
| `Something went wrong, so that didn’t finish. Try again.` | Any failed button action (shown in red near it) | `src/hooks/useActionError.ts:10` |
| `Your last edit couldn’t be saved, so that was stopped. Try again.` | An action that first flushes a failed autosave | `src/hooks/useAutosave.ts:12` |
| `\n\n{n} other note or map links here. / {n} other notes or maps link here. Those links will show as broken.` | Appended to note/map delete confirms | `src/lib/format.ts:14-15` |

### Importing a backup file (`src/db/backup.ts`)

| Text | Where |
|---|---|
| `This file isn’t a zip file.` | `:285` |
| `This zip isn’t an AC Notes backup (it has no campaign.json).` | `:289` |
| `This zip isn’t an AC Notes backup.` | `:298` |
| `This backup was made by a newer version of AC Notes. Update the app, then try again.` | `:301` |
| `This backup is damaged: {what}.` with `{what}` one of: `the list of {notes\|maps\|pins\|images} is missing`, `{name} number {n} is not valid`, `two {name} have the same id`, `campaign.json can’t be read`, `the campaign is not valid`, `some notes or maps belong to a different campaign`, `some pins are on maps that aren’t in it`, `the image file {file} is missing` | `:259-323` |
| `Some records in this backup already belong to another campaign here, so importing it would overwrite them.` | `:364` |
| `{campaign-name}-{date}.zip` (`campaign` if the name is empty) | Export file name, `:137` |

### Online backup client (`src/db/cloudSync.ts`)

| Text | Where |
|---|---|
| `This backup key isn’t recognized.` | `:72` (401 without a server message) |
| `The backup server couldn’t do that (error {status}). Try again in a minute.` | `:73` |
| `Online backup isn’t available in this copy of the app.` | `:82` |
| `The backup server didn’t answer in time. Try again in a minute.` | `:91` |
| `Couldn’t connect. Check your internet connection and try again.` | `:93` |
| `Back up a campaign first, or use the backup key you have.` | `:102` |
| `The backup server’s answer couldn’t be read.` | `:118`, `:146` |
| `That doesn’t look like a backup key.` | `:164` |

### Online backup server (`server/src/`), passed through to the UI

| Text | Where |
|---|---|
| `This backup key isn’t recognized. Check it and try again.` | `app.ts:80` |
| `There is no online backup of this campaign.` | `app.ts:81` |
| `Too many people started online backups in the last hour. Try again later.` | `app.ts:133` |
| `This campaign is too large to back up (the limit is 50 MB).` | `app.ts:163` |
| `This backup is of a different campaign.` | `app.ts:176` |
| `Not found.` | `app.ts:197` |
| `Something went wrong on the server. Nothing was changed.` | `app.ts:202` |
| `This campaign is too large to back up (it unpacks to more than 100 MB).` | `backupFormat.ts:131` |
| `This file isn’t a zip file.` / `This zip isn’t an AC Notes backup (it has no campaign.json).` / `This zip isn’t an AC Notes backup.` | `backupFormat.ts:375-410` |
| `This backup was made by a newer version of AC Notes than the server knows.` | `backupFormat.ts:413` |
| `This backup is damaged: {what}.` (same reasons as the client, plus `it has two files named {file}`) | `backupFormat.ts:289-435` |
| `Some records in this backup already belong to another of your online backups, so saving it would overwrite them.` | `db.ts:46-47` |
| `Your online backups are full ({size}). Delete some backups to make room.` | `db.ts:56` |
| `The backup server is full right now. Your campaign is still safe in this browser.` | `db.ts:64` |

### Developer-only errors (users shouldn't normally see these; they'd surface as the generic message)

`Campaign not found: {id}`, `Map not found: {id}`, `Note not found: {id}`, `Pin not found: {id}`,
`A map cannot be its own parent`, `A stub note needs a title`, `Pin {x|y} must be a percentage from 0 to 100, got {v}`,
`Missing #root element in index.html` — in `src/db/*.ts` and `src/main.tsx`. Server startup errors
(`Set these environment variables: …`, `PORT is not a port: …`) are for whoever deploys it.

---

## Shared bits

| Text | Where it shows up |
|---|---|
| `Untitled` | Any note or map with an empty title (sidebar, search, links, panels, pins, backlinks, dialogs) |
| `Untitled campaign` | Empty campaign names (sidebar, home, campaign page, online backup list) |
| `Untitled map` | New map with no title |
| `Cancel`, `Back`, `Delete`, `Done` | Various dialogs, listed above |
| `·` | Separator in details lines and the map hint |

## Content, not UI

- **Sample campaign** (`src/sample/seed.ts`, `src/sample/sampleMaps.ts`): campaign name `Sample: The Emberreach`,
  7 maps, ~25 notes with titles, aliases, fields, and markdown bodies, plus labels drawn on the sample map
  images (`The Sundering Sea`, `the known world`, `Tidewatch Fort`, …). All of it was written for the app and is
  shown as-is to anyone who adds the sample.
- **README.md** and **docs/**: user/developer docs, not in the app.
- **`npm run import-obsidian`** (`scripts/import-obsidian.ts`): prints a per-note report to the terminal;
  developer-facing.
