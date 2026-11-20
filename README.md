# AC Notes

Accessible Campaign Notes, or AC Notes, is a notes app for game masters running tabletop RPG campaigns. It is
built for finding things fast at the table: notes link to each other by name, maps zoom into other maps, and the
app files things for you in predictable ways instead of making you sort them. Everything stays in your browser and
works offline.

[Deployed here](https://ac-notes.vercel.app)

## What you can do

### Notes

- Create a note with **New note** (Ctrl+N or Alt+N) and pick a template: character, location, faction, item, session,
  lore, or blank (number keys pick one).
- Fill in the template's fields. Link fields (a character's location and faction, a location's parent location and
  region map, a faction's headquarters and leader, an item's owner and location) use a search picker, which can
  also create the note you typed.
- Write the body in Markdown, and switch between **Write** and **Preview** (Ctrl+E, even while typing).
- Put pictures in a note, such as a character's portrait: paste or drop them into the text, or press **Add image**.
- Link to a note or map by typing `[[`, which suggests matches, or by writing `[[Title]]` or
  `[[Title|other text]]`. Links match titles and aliases, ignoring case.
- Give a note **aliases** (other names) so links and search find it under those too.
- Rename anything freely: links follow the note, and their text updates everywhere.
- Click a link to a note that doesn't exist yet to create it as a blank stub.
- Hover a link to see a preview of the note or map.
- See every note and map that links to the current note in its backlinks panel.
- See a note's location (its fields, maps, and text) in a side panel beside it.
- Change a note's template at any time (fields the new template doesn't have are kept, and the note says where to
  find them), star it as a favorite, or delete it. Deleting takes you back to where you were. Links to a deleted
  note show as broken ("Deleted note"); nothing else is deleted with it.
- Everything saves automatically as you type. There is no save button.

### Finding things

- Search everything with Ctrl+K: note titles, aliases, field values, and the text of your notes, plus map titles.
  Remember a phrase but not where you wrote it? Type it, and each matching note shows the line it's in, with your
  words highlighted. Press Enter on a new title to create that note.
- The sidebar lists favorites, recently opened notes, and all notes, grouped by template, by location, or (for
  characters) by faction, or not grouped at all.
- Notes still waiting for a template are collected under **Needs a template**.
- Hide or show the sidebar and side panels.
- The browser tab shows the open note's or map's title, so tabs and the back button's history say where they lead.

### Sessions

- Press **Start session** on a session note while you play. Every note you create until **End session** ends with
  "Introduced during [[that session]]", so you can see later what came up when.
- The sidebar shows which session is running and can end it.

### Maps

- Make a map from an image: drop it, paste it, or choose a file. If the image is very large, the app offers to use a
  smaller copy (you see both sizes and can keep the original), so it takes less of your online backup space.
- Or draft one in the app (**Draft one**): rectangles, freehand areas, and lines (hold Shift for straight ones) and
  text labels, in fixed styles such as grass, forest, water, building, road, river, and wall. Optional grid to snap
  rectangles to, select and move, undo and redo. Edit the drawing later with **Edit drawing**; pins stay put.
- Zoom in on part of a drafted map with **New map from area**: drag a box over, say, an island, and a new map starts
  as a scaled-up copy of what is inside, pinned at that spot. Pins to notes inside the box can come along.
- Pan by dragging and zoom with the scroll wheel, or use the **+**, **−**, and **Fit to screen** buttons in the
  corner, or the keys + / − / 0 and the arrow keys.
- On a trackpad, choose **Pan (trackpad)** in Settings: two-finger scrolling moves the map and pinching zooms.
- Add a pin by clicking the map and searching for a note or map, or by dragging a note or map from the sidebar
  onto the map.
- Drag pins to move them. Right-click a pin to give it a label, change what it points to, delete it, or stop
  scrolling from opening it.
- Moved or deleted a pin by mistake? Click **Undo** in the message that appears, or press Ctrl+Z.
- Hover a pin to preview its note; a pin to another map opens a round preview of that map.
- Click a pin to open its note over the map; close it (Esc) to go back to the map.
- Nest maps: zoom into a pinned map by scrolling in past the closest zoom (or scrolling on its preview), and zoom
  back out by scrolling out, pressing Esc (or the key you chose in Settings; the hint under the map shows it),
  clicking the blurred parent map around the edge, or using the breadcrumbs. Choose which map a map zooms out to, or
  leave it automatic.
- Create a note from a pin, and its location is filled in from the map's location.
- When a location gets a region map while it's pinned on other maps, the app asks whether those pins should open
  the new map instead.
- A broken pin (its note or map was deleted) shows as broken; click it to fix it.

### Campaigns and backups

- Keep several campaigns, switch between them, rename them, and delete them.
- Export a campaign to a .zip file and import it again, here or in another browser.
- Make an account to **back up online** and **restore** on another computer. Online backups are encrypted in your
  browser before they're sent, so nobody else can read them, not even whoever runs the server. Your password never
  leaves your browser. **Online backup** in the sidebar footer takes you there, and on a new computer the home page
  points you to it to log in and restore your campaigns.
- After signing up, three numbered steps get you to your first backup: save your recovery code, confirm your email,
  back up.
- Before backing up, see about how much room the campaign takes and how much of your online storage is used. If it
  won't fit, or has more text than your online storage allows for text, the app says so before uploading anything.
- A free account holds 40 MB of online backups. When all the free spots are taken, new accounts wait in line until
  one opens up. To keep spots for people who use them, a free account with no online backups is removed after 30 days,
  and if an account goes unused for 6 months, you're emailed and its backups are deleted a month later unless you log in.
- Save your **recovery code** when you sign up: if you forget your password, it's the only way to keep your online
  backups. Without it, you can still get back into your account, but your online backups are locked and deleted after
  30 days, in case the code turns up. A paid account can back up again right away, with a new recovery code, while
  those older backups wait. You can make a new code at any time while you're logged in.
- Change your password, delete your online backups one by one, or delete your account with all of them.
- Import a folder of Markdown or plain-text notes (from Obsidian, Logseq, Notion, or just files) as a new campaign.
  Before importing, drag notes (or whole folders) to other templates, and arrange the imported maps into a tree.
  Export a campaign as a folder of Markdown files, which the importer reads back.
- The sidebar says when the campaign was last backed up, online or to a file ("Last backed up 12 days ago"), and
  stands out when it never was or it's been over a week.
- See how much storage the campaign uses. The app asks the browser to keep its data; if the browser refuses, the
  sidebar warns you to export backups.

### Tutorial

- On your first visit, three pop-ups point at New note, Search, and New map (or **Skip** them). After that, a tip
  points at each other button the first time it shows up. **Tutorial** in the sidebar footer shows them all again.

### Settings

- Change the keyboard shortcuts for New note, Search notes, Close current note, and Write / Preview.
- Turn scroll-to-navigate on maps off, so scrolling only zooms.

### When something goes wrong

- If a page crashes, you get a screen with ways out instead of a blank page: reload, go to the home page, or save a
  copy of the campaign. It doesn't delete anything.
- **Report a bug** in the sidebar footer (also on the crash screen) writes a report for you to email or copy. You can
  read all of it first. It holds what you type and technical details about the error and your browser, not your notes.

### Small screens

- AC Notes is built for desktop browsers. On a narrow window or a phone it says so once; **Continue anyway** to use
  it regardless.

### Offline

- After the first visit the app works with no connection, and it can be installed as an app. It only goes online
  when you press an online backup button.

## How it's built

A Vite + React + TypeScript app that keeps everything in the browser's IndexedDB, plus an optional small server
(Node, Hono, Postgres) that stores online backups. See [docs/architecture.md](docs/architecture.md) for the design,
[docs/development.md](docs/development.md) to run and test it, and [docs/deployment.md](docs/deployment.md) for
hosting, CI, and CD.

## License

Copyright (C) 2026 ALivingOrange

AC Notes is free software under the [GNU Affero General Public License, version 3](LICENSE) only (`AGPL-3.0-only`).
In short, you may use, change, and share it, but if you share it, or let people use a changed version over a network,
you must offer them its source code under the same license. It comes with no warranty. [LICENSE](LICENSE) has the
full terms.

Licenses for the third-party code bundled into the app ship with every build, as `third-party-licenses.md` and
`service-worker-licenses.md`.
