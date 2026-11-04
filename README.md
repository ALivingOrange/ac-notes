# AC Notes

Approachable Campaign Notes, or AC Notes, is a notes app for game masters running tabletop RPG campaigns. It is
built for finding things fast at the table: notes link to each other by name, maps zoom into other maps, and the
app files things for you in predictable ways instead of making you sort them. Everything stays in your browser and
works offline.

## CURRENTLY IN ACTIVE DEVELOPMENT

[Deployed here](https://ac-notes.vercel.app)

## What you can do

### Notes

- Create a note with **New note** (Ctrl+N or Alt+N) and pick a template: NPC, location, faction, item, session,
  lore, or blank (number keys pick one).
- Fill in the template's fields. Link fields (an NPC's location and faction, a location's parent location and
  region map, a faction's headquarters and leader, an item's owner and location) use a search picker, which can
  also create the note you typed.
- Write the body in Markdown, and switch between **Write** and **Preview**.
- Link to a note or map by typing `[[`, which suggests matches, or by writing `[[Title]]` or
  `[[Title|other text]]`. Links match titles and aliases, ignoring case.
- Give a note **aliases** (other names) so links and search find it under those too.
- Rename anything freely: links follow the note, and their text updates everywhere.
- Click a link to a note that doesn't exist yet to create it as a blank stub.
- Hover a link to see a preview of the note or map.
- See every note and map that links to the current note in its backlinks panel.
- See a note's location (its fields, maps, and text) in a side panel beside it.
- Change a note's template at any time, star it as a favorite, or delete it. Links to a deleted note show as
  broken; nothing else is deleted with it.
- Everything saves automatically as you type. There is no save button.

### Finding things

- Search notes by title, alias, or field value (Ctrl+K); press Enter on a new title to create that note.
- The sidebar lists favorites, recently opened notes, and all notes, grouped by template, by location, or (for
  NPCs) by faction, or not grouped at all.
- Notes still waiting for a template are collected under **Needs a template**.
- Hide or show the sidebar and side panels.

### Sessions

- Press **Start session** on a session note while you play. Every note you create until **End session** ends with
  "Introduced during [[that session]]", so you can see later what came up when.
- The sidebar shows which session is running and can end it.

### Maps

- Make a map from an image: drop it, paste it, or choose a file.
- Or draft one in the app (**Draft one**): rectangles, freehand areas, and lines (hold Shift for straight ones) and
  text labels, in fixed styles such as grass, forest, water, building, road, river, and wall. Optional grid to snap
  rectangles to, select and move, undo and redo. Edit the drawing later with **Edit drawing**; pins stay put.
- Pan by dragging and zoom with the scroll wheel.
- Add a pin by clicking the map and searching for a note or map, or by dragging a note or map from the sidebar
  onto the map.
- Drag pins to move them. Right-click a pin to give it a label, change what it points to, delete it, or stop
  scrolling from opening it.
- Hover a pin to preview its note; a pin to another map opens a round preview of that map.
- Click a pin to open its note over the map; close it (Esc) to go back to the map.
- Nest maps: zoom into a pinned map by scrolling in past the closest zoom (or scrolling on its preview), and zoom
  back out by scrolling out, pressing Esc, clicking the blurred parent map around the edge, or using the
  breadcrumbs. Choose which map a map zooms out to, or leave it automatic.
- Create a note from a pin, and its location is filled in from the map's location.
- When a location gets a region map while it's pinned on other maps, the app asks whether those pins should open
  the new map instead.
- A broken pin (its note or map was deleted) shows as broken; click it to fix it.

### Campaigns and backups

- Keep several campaigns, switch between them, rename them, and delete them.
- Export a campaign to a .zip file and import it again, here or in another browser.
- **Back up online** and **Restore** on another computer. The first online backup gives you a **backup key**:
  save it (or copy the link for another computer), because it's what gets your backups back, and nobody can
  recover it for you. Online backups are encrypted in your browser with that key before they're sent, so nobody
  else can read them, not even whoever runs the server. You can also use a different key, forget the key, or
  delete all your online backups.
- Import an Obsidian vault folder as a new campaign. Before importing, drag notes (or whole folders) to other
  templates, and arrange the imported maps into a tree.
- See how much storage the campaign uses. The app asks the browser to keep its data; if the browser refuses, the
  sidebar warns you to export backups.

### Tutorial

- On your first visit, three pop-ups point at New note, Search, and New map (or **Skip** them). After that, a tip
  points at each other button the first time it shows up. **Tutorial** in the sidebar footer shows them all again.

### Settings

- Change the keyboard shortcuts for New note, Search notes, and Close current note.
- Turn scroll-to-navigate on maps off, so scrolling only zooms.

### When something goes wrong

- If a page crashes, you get a screen with ways out instead of a blank page: reload, go to the home page, or save a
  copy of the campaign. It doesn't delete anything.
- **Report a bug** in the sidebar footer (also on the crash screen) writes a report for you to email or copy. You can
  read all of it first. It holds what you type and technical details about the error and your browser, not your notes.

### Offline

- After the first visit the app works with no connection, and it can be installed as an app. It only goes online
  when you press an online backup button.

## How it's built

A Vite + React + TypeScript app that keeps everything in the browser's IndexedDB, plus an optional small server
(Node, Hono, Postgres) that stores online backups. See [docs/architecture.md](docs/architecture.md) for the design,
[docs/development.md](docs/development.md) to run and test it, and [docs/deployment.md](docs/deployment.md) for
hosting, CI, and CD.
