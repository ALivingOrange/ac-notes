// Map images for the sample campaign, drawn as SVG so the demo needs no image
// files. Places that get a pin are listed in PLACES (as percentages, like
// pins), and the drawings put their landmarks at the same spots. Those
// landmarks aren't labeled in the drawing, because their pins show the name.

import type { Point } from '../lib/mapView';

export const PLACES = {
  region: {
    portVell: { x: 30, y: 58 },
    ashfallRuins: { x: 56, y: 32 },
  },
  city: {
    drownedLantern: { x: 52, y: 54 },
    tidewatchFort: { x: 16, y: 66 },
    docks: { x: 37, y: 82 },
  },
  tavern: {
    bar: { x: 64, y: 42 },
    cornerTable: { x: 16, y: 76 },
    hearth: { x: 13, y: 18 },
    cellarStairs: { x: 84, y: 80 },
  },
} satisfies Record<string, Record<string, Point>>;

const INK = '#4a3b28';
const PARCHMENT = '#ecdfbd';
const SEA = '#9fc4d4';

function svg(width: number, height: number, body: string): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"`,
    ` font-family="Georgia, 'Times New Roman', serif" fill="none" stroke-linejoin="round">`,
    body,
    '</svg>',
  ].join('');
}

/** Centered text. `style` adds attributes such as font-style="italic". */
function label(x: number, y: number, text: string, size = 22, style = '', color = INK): string {
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" stroke="none" text-anchor="middle" ${style}>${text}</text>`;
}

/** Converts a place (percentages) to pixels on an image of the given size. */
function at(place: Point, width: number, height: number): Point {
  return { x: (place.x / 100) * width, y: (place.y / 100) * height };
}

/** The region: a volcanic coast with the port town and the ruins inland. */
export function regionMapSvg(): string {
  const width = 1600;
  const height = 1000;
  const port = at(PLACES.region.portVell, width, height);
  const ruins = at(PLACES.region.ashfallRuins, width, height);

  const peaks: Point[] = [
    { x: 1020, y: 230 }, { x: 1110, y: 170 }, { x: 1200, y: 240 }, { x: 1290, y: 160 },
    { x: 1380, y: 230 }, { x: 1150, y: 330 }, { x: 1260, y: 320 }, { x: 1350, y: 330 },
  ];
  const mountains = peaks
    .map(({ x, y }) => `<path d="M${x - 55} ${y + 60} L${x} ${y - 40} L${x + 55} ${y + 60}" fill="#c9b48c" stroke="${INK}" stroke-width="3"/>`)
    .join('');
  const treeSpots: Point[] = [
    { x: 900, y: 760 }, { x: 950, y: 800 }, { x: 1010, y: 770 }, { x: 1060, y: 820 }, { x: 960, y: 860 },
    { x: 1030, y: 880 }, { x: 1110, y: 790 }, { x: 1150, y: 860 }, { x: 880, y: 840 },
  ];
  const trees = treeSpots
    .map(({ x, y }) => `<circle cx="${x}" cy="${y}" r="26" fill="#9db37a" stroke="${INK}" stroke-width="2"/>`)
    .join('');

  return svg(
    width,
    height,
    [
      `<rect width="${width}" height="${height}" fill="${SEA}"/>`,
      // The coast: land fills the right of the map.
      `<path d="M420 0 C380 120 470 200 400 300 C330 400 300 470 360 560 C420 650 330 760 380 860 C410 930 470 960 460 1000 L1600 1000 L1600 0 Z" fill="${PARCHMENT}" stroke="${INK}" stroke-width="4"/>`,
      // The road from the port to the ruins.
      `<path d="M${port.x + 34} ${port.y - 10} C 600 520 700 400 ${ruins.x - 45} ${ruins.y + 5}" stroke="${INK}" stroke-width="4" stroke-dasharray="14 10"/>`,
      mountains,
      label(1200, 430, 'The Cinder Peaks', 30, 'font-style="italic"'),
      trees,
      label(1010, 950, 'Mirefen', 30, 'font-style="italic"'),
      // Port Vell: a walled town on the shore.
      `<circle cx="${port.x}" cy="${port.y}" r="34" fill="#d9c49a" stroke="${INK}" stroke-width="5"/>`,
      `<circle cx="${port.x}" cy="${port.y}" r="12" fill="${INK}"/>`,
      // Ashfall Ruins: broken walls.
      `<path d="M${ruins.x - 30} ${ruins.y + 20} v-40 h20 v15 h20 v-25 h20 v50 Z" fill="#b59f7a" stroke="${INK}" stroke-width="4"/>`,
      label(200, 100, 'The Emberreach', 44, 'font-weight="bold"'),
      label(200, 140, 'and the Ashen Coast', 24, 'font-style="italic"'),
      // Compass.
      `<g transform="translate(160 860)" stroke="${INK}" stroke-width="3"><circle r="50"/><path d="M0 -70 L12 0 L0 70 L-12 0 Z" fill="${INK}"/></g>`,
      label(160, 770, 'N', 26),
    ].join(''),
  );
}

/** Port Vell: a walled harbor town. */
export function cityMapSvg(): string {
  const width = 1400;
  const height = 1000;
  const tavern = at(PLACES.city.drownedLantern, width, height);
  const fort = at(PLACES.city.tidewatchFort, width, height);
  const docks = at(PLACES.city.docks, width, height);

  // Rows of houses, skipping every few to leave lanes.
  const houses: string[] = [];
  for (let row = 0; row < 6; row++) {
    for (let column = 0; column < 9; column++) {
      if ((row * 9 + column) % 4 === 3) continue;
      const x = 420 + column * 90 + (row % 2) * 30;
      const y = 180 + row * 85;
      // Leave room around the tavern and its name.
      const nearTavern = Math.abs(x + 29 - tavern.x) < 140 && y + 44 > tavern.y - 60 && y < tavern.y + 90;
      if (nearTavern) continue;
      houses.push(`<rect x="${x}" y="${y}" width="58" height="44" fill="#d6c29b" stroke="${INK}" stroke-width="2"/>`);
    }
  }
  const piers = [0, 1, 2, 3]
    .map((i) => `<rect x="${docks.x - 150 + i * 90}" y="${docks.y + 20}" width="22" height="130" fill="#b08d5e" stroke="${INK}" stroke-width="2"/>`)
    .join('');

  return svg(
    width,
    height,
    [
      `<rect width="${width}" height="${height}" fill="${PARCHMENT}"/>`,
      `<path d="M0 760 C200 720 420 760 640 820 C820 870 1000 880 1400 860 L1400 1000 L0 1000 Z" fill="${SEA}" stroke="${INK}" stroke-width="4"/>`,
      // The town wall.
      `<path d="M330 130 L1240 110 L1290 700 L900 800 L330 760 Z" stroke="${INK}" stroke-width="10"/>`,
      `<path d="M330 450 H1270 M780 120 V790" stroke="#bfa77c" stroke-width="26"/>`,
      houses.join(''),
      // Market square.
      `<rect x="${720}" y="${390}" width="120" height="120" fill="#e6d6ad" stroke="${INK}" stroke-width="3"/>`,
      label(780, 460, 'Market', 20),
      // The Drowned Lantern, picked out in amber.
      `<rect x="${tavern.x - 50}" y="${tavern.y - 34}" width="100" height="68" fill="#e8a33d" stroke="${INK}" stroke-width="4"/>`,
      // The Tidewatch fort by the harbor.
      `<rect x="${fort.x - 60}" y="${fort.y - 60}" width="120" height="120" fill="#c8b38a" stroke="${INK}" stroke-width="6"/>`,
      `<rect x="${fort.x - 20}" y="${fort.y - 20}" width="40" height="40" fill="${INK}"/>`,
      label(fort.x, fort.y - 76, 'Tidewatch Fort', 22),
      piers,
      label(docks.x + 260, docks.y + 110, 'The Docks', 24, 'font-style="italic"'),
      label(1060, 960, 'Harbor of Vell', 30, 'font-style="italic"'),
      label(240, 70, 'Port Vell', 52, 'font-weight="bold"'),
    ].join(''),
  );
}

/** The Drowned Lantern: a floor plan of the tavern. */
export function tavernMapSvg(): string {
  const width = 1200;
  const height = 900;
  const bar = at(PLACES.tavern.bar, width, height);
  const corner = at(PLACES.tavern.cornerTable, width, height);
  const hearth = at(PLACES.tavern.hearth, width, height);
  const stairs = at(PLACES.tavern.cellarStairs, width, height);

  const tableSpots: Point[] = [{ x: 300, y: 380 }, { x: 460, y: 300 }, { x: 460, y: 520 }, { x: 300, y: 600 }, corner];
  const tables = tableSpots
    .map(({ x, y }) => `<circle cx="${x}" cy="${y}" r="42" fill="#c9a46c" stroke="${INK}" stroke-width="3"/>`)
    .join('');
  const steps = [0, 1, 2, 3, 4, 5]
    .map((i) => `<line x1="${stairs.x - 60}" y1="${stairs.y - 60 + i * 24}" x2="${stairs.x + 60}" y2="${stairs.y - 60 + i * 24}" stroke="${INK}" stroke-width="3"/>`)
    .join('');

  return svg(
    width,
    height,
    [
      `<rect width="${width}" height="${height}" fill="#3b3227"/>`,
      `<rect x="60" y="60" width="1080" height="780" fill="#e2cfa6" stroke="${INK}" stroke-width="16"/>`,
      // Inner walls: kitchen top right, cellar stairs bottom right.
      `<path d="M820 60 V330 M820 400 V560 H1140 M820 640 V840" stroke="${INK}" stroke-width="12"/>`,
      label(980, 200, 'Kitchen', 34),
      // The bar counter.
      `<path d="M${bar.x - 60} ${bar.y - 160} V${bar.y + 160}" stroke="#7b5a34" stroke-width="36" stroke-linecap="round"/>`,
      label(bar.x - 4, bar.y - 120, 'Bar', 30),
      // The hearth on the north wall.
      `<rect x="${hearth.x - 70}" y="${hearth.y - 35}" width="140" height="70" fill="#a8432c" stroke="${INK}" stroke-width="4"/>`,
      label(hearth.x, hearth.y + 75, 'Hearth', 24),
      tables,
      label(380, 460, 'Common Room', 36, 'font-style="italic"'),
      steps,
      label(stairs.x - 2, stairs.y + 110, 'Cellar stairs', 24),
      label(600, 42, 'The Drowned Lantern', 30, 'font-weight="bold"', PARCHMENT),
    ].join(''),
  );
}
