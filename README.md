# AC Notes

## Overview

Approachable Campaign Notes, or AC Notes, is a sofftware for managing your TTRPG campaign notes.

## CURRENT STATUS: VERY WIP

## Trying it out

Open **Campaigns & backups** (the link at the bottom of the sidebar) and choose **Add the sample campaign**. It has
three nested maps (region, town, tavern) and linked notes of every template. From the same page you can export a
campaign to a .zip file and import it again.

The app works offline once it has loaded. Build it and serve it with `npm run build` and `npm run preview`, open it
once, then stop the server and reload.

## Development

Requires Node.js 22.12 or newer.

```sh
npm install
npm run dev        # start the dev server
npm run typecheck  # TypeScript, strict mode
npm test           # run the Vitest suite once (npm run test:watch to keep it running)
npm run build      # type-check, then build the offline-ready PWA into dist/
npm run preview    # serve the production build locally
```
