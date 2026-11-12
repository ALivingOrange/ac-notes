// Map images for the sample campaign, drawn as SVG so the demo needs no image
// files. The maps nest world → continent → country → region → town → tavern →
// cellar.
// Places that get a pin are listed in PLACES (as percentages, like pins), and
// the drawings put their landmarks at the same spots. Those landmarks aren't
// labeled in the drawing, because their pins show the name.

import type { Point } from '../lib/mapView';

export const PLACES = {
  world: {
    aldmere: { x: 36, y: 42 },
    sarrakai: { x: 70, y: 74 },
    hollowIsles: { x: 83, y: 25 },
  },
  continent: {
    calder: { x: 28, y: 62 },
    vharrow: { x: 52, y: 22 },
    freeCities: { x: 70, y: 64 },
  },
  country: {
    emberreach: { x: 30, y: 66 },
    highmoor: { x: 62, y: 44 },
    thornwood: { x: 66, y: 76 },
  },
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
  cellar: {
    breach: { x: 78, y: 76 },
    tunnel: { x: 92, y: 78 },
    sigil: { x: 32, y: 66 },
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

/** A compass rose with its N above it. */
function compass(x: number, y: number): string {
  return [
    `<g transform="translate(${x} ${y})" stroke="${INK}" stroke-width="3"><circle r="50"/><path d="M0 -70 L12 0 L0 70 L-12 0 Z" fill="${INK}"/></g>`,
    label(x, y - 90, 'N', 26),
  ].join('');
}

/** The world: three landmasses in a wide sea. */
export function worldMapSvg(): string {
  const width = 1600;
  const height = 900;
  const isles = at(PLACES.world.hollowIsles, width, height);
  const islands = [
    { dx: 0, dy: 0, rx: 60, ry: 32 },
    { dx: -90, dy: -45, rx: 40, ry: 24 },
    { dx: 85, dy: -55, rx: 30, ry: 20 },
    { dx: -40, dy: 70, rx: 26, ry: 16 },
  ]
    .map(
      ({ dx, dy, rx, ry }) =>
        `<ellipse cx="${isles.x + dx}" cy="${isles.y + dy}" rx="${rx}" ry="${ry}" fill="${PARCHMENT}" stroke="${INK}" stroke-width="3"/>`,
    )
    .join('');
  // Faint lines of latitude.
  const latitudes = [180, 360, 540, 720]
    .map((y) => `<path d="M0 ${y} H${width}" stroke="#86afc1" stroke-width="2" stroke-dasharray="4 12"/>`)
    .join('');

  return svg(
    width,
    height,
    [
      `<rect width="${width}" height="${height}" fill="${SEA}"/>`,
      latitudes,
      // Aldmere.
      `<path d="M330 260 C380 170 520 140 640 170 C760 200 860 180 880 280 C900 380 820 430 800 520 C780 610 650 640 560 600 C470 560 420 620 360 560 C300 500 340 430 310 380 C285 330 300 300 330 260 Z" fill="${PARCHMENT}" stroke="${INK}" stroke-width="4"/>`,
      // Sarrakai, sandier.
      `<path d="M940 560 C1020 500 1180 520 1290 560 C1380 600 1370 700 1300 760 C1220 820 1080 830 1000 790 C920 750 880 620 940 560 Z" fill="#e6cf9a" stroke="${INK}" stroke-width="4"/>`,
      islands,
      label(1010, 420, 'The Sundering Sea', 30, 'font-style="italic"'),
      label(560, 760, 'The Pale Ocean', 30, 'font-style="italic"'),
      label(200, 90, 'Ystra', 52, 'font-weight="bold"'),
      label(200, 130, 'the known world', 24, 'font-style="italic"'),
      compass(1500, 810),
    ].join(''),
  );
}

/** Aldmere: a continent split between three realms. */
export function continentMapSvg(): string {
  const width = 1600;
  const height = 1000;
  const calder = at(PLACES.continent.calder, width, height);

  const peaks: Point[] = [
    { x: 880, y: 330 },
    { x: 950, y: 270 },
    { x: 1020, y: 220 },
    { x: 1090, y: 170 },
  ];
  const mountains = peaks
    .map(
      ({ x, y }) =>
        `<path d="M${x - 40} ${y + 40} L${x} ${y - 30} L${x + 40} ${y + 40}" fill="#c9b48c" stroke="${INK}" stroke-width="3"/>`,
    )
    .join('');

  return svg(
    width,
    height,
    [
      `<rect width="${width}" height="${height}" fill="${SEA}"/>`,
      `<path d="M260 200 C320 90 560 60 760 90 C960 120 1200 80 1380 160 C1520 220 1540 380 1480 500 C1420 620 1460 760 1340 840 C1220 920 1000 880 860 900 C700 920 560 880 460 800 C380 740 300 760 260 660 C220 560 300 500 250 420 C210 350 220 270 260 200 Z" fill="${PARCHMENT}" stroke="${INK}" stroke-width="4"/>`,
      // Borders: Calder (west), Vharrow (north), the Free Cities (east).
      `<path d="M245 400 C380 360 560 430 720 400 M720 400 C850 380 1000 300 1120 95 M720 400 C760 560 660 720 720 905" stroke="${INK}" stroke-width="4" stroke-dasharray="16 10"/>`,
      mountains,
      // Calder's ash-grey coast.
      `<ellipse cx="${calder.x - 95}" cy="${calder.y + 50}" rx="45" ry="40" fill="#cfc6b8" stroke="none"/>`,
      label(150, 80, 'Aldmere', 48, 'font-weight="bold"'),
      label(160, 900, 'The Pale Ocean', 28, 'font-style="italic"'),
      compass(120, 560),
    ].join(''),
  );
}

/** Calder: a kingdom on Aldmere's west coast, with the Ashen Coast in its southwest. */
export function countryMapSvg(): string {
  const width = 1400;
  const height = 1000;
  const coast = at(PLACES.country.emberreach, width, height);
  const capital = at(PLACES.country.highmoor, width, height);
  const wood = at(PLACES.country.thornwood, width, height);

  const volcanoes: Point[] = [
    { x: coast.x + 30, y: coast.y - 60 },
    { x: coast.x + 90, y: coast.y - 20 },
  ];
  const ashPeaks = volcanoes
    .map(
      ({ x, y }) =>
        `<path d="M${x - 30} ${y + 30} L${x - 8} ${y - 25} H${x + 8} L${x + 30} ${y + 30}" fill="#a39684" stroke="${INK}" stroke-width="3"/>`,
    )
    .join('');
  const treeSpots: Point[] = [
    { x: -60, y: -30 },
    { x: 0, y: -50 },
    { x: 60, y: -30 },
    { x: -90, y: 30 },
    { x: -30, y: 40 },
    { x: 30, y: 40 },
    { x: 90, y: 30 },
    { x: 0, y: 100 },
  ];
  const trees = treeSpots
    .map(
      ({ x, y }) =>
        `<circle cx="${wood.x + x}" cy="${wood.y + y}" r="24" fill="#9db37a" stroke="${INK}" stroke-width="2"/>`,
    )
    .join('');

  return svg(
    width,
    height,
    [
      `<rect width="${width}" height="${height}" fill="${SEA}"/>`,
      `<path d="M380 0 C340 150 420 260 360 380 C300 500 280 600 330 720 C380 820 300 920 340 1000 L1400 1000 L1400 0 Z" fill="${PARCHMENT}" stroke="${INK}" stroke-width="4"/>`,
      // Borders with Vharrow (north) and the Free Cities (east).
      `<path d="M372 130 C600 100 900 160 1260 120 M1260 120 C1220 400 1300 700 1240 1000" stroke="${INK}" stroke-width="4" stroke-dasharray="16 10"/>`,
      label(820, 70, 'Vharrow', 28, 'font-style="italic"'),
      label(1330, 560, 'Free Cities', 22, 'font-style="italic"'),
      // The Ashen Coast: ash-grey land around two volcanoes.
      `<ellipse cx="${coast.x + 40}" cy="${coast.y - 10}" rx="130" ry="120" fill="#cfc6b8" stroke="none"/>`,
      ashPeaks,
      label(coast.x + 50, coast.y + 150, 'The Ashen Coast', 24, 'font-style="italic"'),
      // The king's road from the coast to the capital.
      `<path d="M${coast.x + 130} ${coast.y - 10} C 640 600 700 480 ${capital.x - 40} ${capital.y + 10}" stroke="${INK}" stroke-width="4" stroke-dasharray="14 10"/>`,
      // Highmoor: a walled city.
      `<circle cx="${capital.x}" cy="${capital.y}" r="36" fill="#d9c49a" stroke="${INK}" stroke-width="5"/>`,
      `<rect x="${capital.x - 12}" y="${capital.y - 12}" width="24" height="24" fill="${INK}"/>`,
      trees,
      label(170, 80, 'Kingdom of', 24, 'font-style="italic"'),
      label(170, 130, 'Calder', 48, 'font-weight="bold"'),
      compass(150, 880),
    ].join(''),
  );
}

/** The region: a volcanic coast with the port town and the ruins inland. */
export function regionMapSvg(): string {
  const width = 1600;
  const height = 1000;
  const port = at(PLACES.region.portVell, width, height);
  const ruins = at(PLACES.region.ashfallRuins, width, height);

  const peaks: Point[] = [
    { x: 1020, y: 230 },
    { x: 1110, y: 170 },
    { x: 1200, y: 240 },
    { x: 1290, y: 160 },
    { x: 1380, y: 230 },
    { x: 1150, y: 330 },
    { x: 1260, y: 320 },
    { x: 1350, y: 330 },
  ];
  const mountains = peaks
    .map(
      ({ x, y }) =>
        `<path d="M${x - 55} ${y + 60} L${x} ${y - 40} L${x + 55} ${y + 60}" fill="#c9b48c" stroke="${INK}" stroke-width="3"/>`,
    )
    .join('');
  const treeSpots: Point[] = [
    { x: 900, y: 760 },
    { x: 950, y: 800 },
    { x: 1010, y: 770 },
    { x: 1060, y: 820 },
    { x: 960, y: 860 },
    { x: 1030, y: 880 },
    { x: 1110, y: 790 },
    { x: 1150, y: 860 },
    { x: 880, y: 840 },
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
      compass(160, 860),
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
    .map(
      (i) =>
        `<rect x="${docks.x - 150 + i * 90}" y="${docks.y + 20}" width="22" height="130" fill="#b08d5e" stroke="${INK}" stroke-width="2"/>`,
    )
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
    .map(
      (i) =>
        `<line x1="${stairs.x - 60}" y1="${stairs.y - 60 + i * 24}" x2="${stairs.x + 60}" y2="${stairs.y - 60 + i * 24}" stroke="${INK}" stroke-width="3"/>`,
    )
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

/** The Drowned Lantern's cellar: a small dungeon whose lower vault is flooded. */
export function cellarMapSvg(): string {
  const width = 1200;
  const height = 900;
  const breach = at(PLACES.cellar.breach, width, height);
  const sigil = at(PLACES.cellar.sigil, width, height);
  const STONE = '#b9ab8f';

  // Rooms and the passages between them, as [x, y, width, height].
  const vault = [300, 520, 640, 300];
  const floors = [
    [80, 80, 240, 220], // stairs room
    [320, 160, 100, 60], // passage
    [420, 80, 400, 360], // barrel store
    [820, 160, 60, 60], // passage
    [880, 80, 240, 220], // storeroom
    [580, 440, 80, 80], // steps down
    vault,
  ];
  const rect = ([x, y, w, h]: number[], attributes: string) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${attributes}/>`;
  // The tunnel the cultists dug, running from the vault off the east edge.
  const tunnel = `M${breach.x - 10} ${breach.y} C1000 690 1040 640 1100 700 S1170 760 1220 730`;

  const barrels: string[] = [];
  for (let row = 0; row < 2; row++) {
    for (let column = 0; column < 5; column++) {
      barrels.push(
        `<circle cx="${470 + column * 75}" cy="${130 + row * 70}" r="26" fill="#9c7a4c" stroke="${INK}" stroke-width="3"/>`,
      );
    }
  }
  const crateSpots: Point[] = [
    { x: 910, y: 110 },
    { x: 970, y: 110 },
    { x: 910, y: 170 },
    { x: 1050, y: 110 },
  ];
  const crates = crateSpots
    .map(
      ({ x, y }) => `<rect x="${x}" y="${y}" width="46" height="46" fill="#a88a5c" stroke="${INK}" stroke-width="3"/>`,
    )
    .join('');
  const stairs = [0, 1, 2, 3, 4, 5]
    .map((i) => `<line x1="${110 + i * 30}" y1="110" x2="${110 + i * 30}" y2="200" stroke="${INK}" stroke-width="3"/>`)
    .join('');
  const stepsDown = [0, 1, 2]
    .map((i) => `<line x1="580" y1="${455 + i * 22}" x2="660" y2="${455 + i * 22}" stroke="${INK}" stroke-width="3"/>`)
    .join('');
  const waveSpots: Point[] = [
    { x: 380, y: 700 },
    { x: 520, y: 580 },
    { x: 640, y: 760 },
    { x: 780, y: 620 },
    { x: 860, y: 760 },
    { x: 1150, y: 745 },
  ];
  const waves = waveSpots
    .map(({ x, y }) => `<path d="M${x - 30} ${y} q15 -12 30 0 t30 0" stroke="#e8f2f6" stroke-width="3"/>`)
    .join('');
  // Stones knocked out of the vault wall, as offsets from the breach.
  const stones: Point[] = [
    { x: -20, y: -40 },
    { x: 5, y: 38 },
    { x: 25, y: -30 },
    { x: -10, y: 30 },
  ];
  const rubble = stones
    .map(
      ({ x, y }) =>
        `<circle cx="${breach.x + x}" cy="${breach.y + y}" r="9" fill="#8a7f6c" stroke="${INK}" stroke-width="2"/>`,
    )
    .join('');

  return svg(
    width,
    height,
    [
      // A 5-foot grid, drawn over the floors.
      '<defs><pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">',
      '<path d="M40 0 H0 V40" stroke="#9c8e72" stroke-width="1"/></pattern></defs>',
      `<rect width="${width}" height="${height}" fill="#2b2620"/>`,
      // Walls first, then floors on top, so joined rooms have no wall between them.
      floors.map((floor) => rect(floor, `stroke="${INK}" stroke-width="16"`)).join(''),
      `<path d="${tunnel}" stroke="${INK}" stroke-width="70"/>`,
      floors.map((floor) => rect(floor, `fill="${STONE}"`)).join(''),
      `<path d="${tunnel}" stroke="${STONE}" stroke-width="54"/>`,
      floors.map((floor) => rect(floor, 'fill="url(#grid)"')).join(''),
      stairs,
      stepsDown,
      barrels.join(''),
      crates,
      // The Ashen Hand's sigil, chalked on the vault floor.
      `<g stroke="#a8432c" stroke-width="4"><circle cx="${sigil.x}" cy="${sigil.y}" r="34"/>`,
      `<path d="M${sigil.x} ${sigil.y - 26} L${sigil.x + 23} ${sigil.y + 14} H${sigil.x - 23} Z"/></g>`,
      rubble,
      // The water: the whole vault and the tunnel.
      rect(vault, `fill="${SEA}" opacity="0.7"`),
      `<path d="${tunnel}" stroke="${SEA}" stroke-width="54" opacity="0.7"/>`,
      waves,
      label(200, 270, 'Stairs up', 22),
      label(620, 400, 'Barrel store', 26, 'font-style="italic"'),
      label(1000, 280, 'Storeroom', 22),
      label(620, 800, 'The old vault (flooded)', 26, 'font-style="italic"'),
      label(600, 52, 'The Flooded Cellar', 30, 'font-weight="bold"', PARCHMENT),
    ].join(''),
  );
}
