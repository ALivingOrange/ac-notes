// The sample campaign, for demos: seven nested maps (world, continent, country,
// region, town, tavern, cellar), plus notes of every template except lore that
// link to each other. The places above the region are short stubs. Everything is created through the repository functions, so it is
// stored and indexed exactly like data the user typed in.

import { createCampaign, setFavoriteNote } from '../db/campaigns';
import { createMap } from '../db/maps';
import { createNote, updateNote } from '../db/notes';
import { createPin } from '../db/pins';
import type { Campaign, LinkRef, Note, TemplateType } from '../db/schema';
import {
  cellarMapSvg,
  cityMapSvg,
  continentMapSvg,
  countryMapSvg,
  PLACES,
  regionMapSvg,
  tavernMapSvg,
  worldMapSvg,
} from './sampleMaps';

export const SAMPLE_CAMPAIGN_NAME = 'Sample: The Emberreach';

function svgBlob(svg: string): Blob {
  return new Blob([svg], { type: 'image/svg+xml' });
}

/** A wikilink in stored form. */
function link(note: Note, display?: string): string {
  return display === undefined ? `[[id:${note.id}]]` : `[[id:${note.id}|${display}]]`;
}

/** A link to a note, for link fields and pins. */
function ref(note: Note): LinkRef {
  return { kind: 'note', id: note.id };
}

/** Creates the sample campaign and returns it. Each call makes a new, separate copy. */
export async function createSampleCampaign(): Promise<Campaign> {
  const campaign = await createCampaign(SAMPLE_CAMPAIGN_NAME);
  const campaignId = campaign.id;

  // Maps: world → continent → country → region → town → tavern → cellar.
  const worldMap = await createMap({ campaignId, title: 'Ystra', image: svgBlob(worldMapSvg()) });
  const continentMap = await createMap({ campaignId, title: 'Aldmere', image: svgBlob(continentMapSvg()) });
  const countryMap = await createMap({ campaignId, title: 'Calder', image: svgBlob(countryMapSvg()) });
  const regionMap = await createMap({ campaignId, title: 'The Emberreach', image: svgBlob(regionMapSvg()) });
  const cityMap = await createMap({ campaignId, title: 'Port Vell', image: svgBlob(cityMapSvg()) });
  const tavernMap = await createMap({ campaignId, title: 'The Drowned Lantern', image: svgBlob(tavernMapSvg()) });
  const cellarMap = await createMap({ campaignId, title: 'The Flooded Cellar', image: svgBlob(cellarMapSvg()) });

  // Notes are created first and filled in after, because they link to each other.
  const note = (title: string, template: TemplateType, aliases: string[] = []) =>
    createNote({ campaignId, title, template, aliases });
  const ystra = await note('Ystra', 'location', ['the known world']);
  const aldmere = await note('Aldmere', 'location');
  const sarrakai = await note('Sarrakai', 'location');
  const hollowIsles = await note('The Hollow Isles', 'location');
  const calder = await note('Calder', 'location', ['Kingdom of Calder']);
  const vharrow = await note('Vharrow', 'location');
  const freeCities = await note('The Free Cities', 'location');
  const highmoor = await note('Highmoor', 'location');
  const thornwood = await note('The Thornwood', 'location');
  const emberreach = await note('The Emberreach', 'location', ['Emberreach', 'the Ashen Coast']);
  const portVell = await note('Port Vell', 'location', ['Vell']);
  const lantern = await note('The Drowned Lantern', 'location', ['the Lantern']);
  const floodedCellar = await note('The Flooded Cellar', 'location', ['the cellar']);
  const tunnel = await note('The Cellar Tunnel', 'location');
  const ruins = await note('Ashfall Ruins', 'location');
  const mira = await note('Mira Holloway', 'npc', ['Mira']);
  const oren = await note('Captain Oren Vask', 'npc', ['Oren Vask', 'the Captain']);
  const calla = await note('Sister Calla', 'npc');
  const tobin = await note('Old Tobin', 'npc', ['Tobin']);
  const tidewatch = await note('The Tidewatch', 'faction', ['Tidewatch']);
  const ashenHand = await note('The Ashen Hand', 'faction', ['Ashen Hand']);
  const relic = await note('Lantern of Last Light', 'item');
  const session1 = await note('Session 1: The Ashfall Road', 'session');
  const session2 = await note('Session 2: The Flooded Cellar', 'session');
  // A stub, so the "Needs a template" list has something in it.
  const harborMaster = await note('Harbor Master', 'blank');

  // The places above the region: short stubs, for the DM to fill in later.
  await updateNote(ystra.id, {
    fields: { regionMap: { kind: 'map', id: worldMap.id } },
    body: `The world. The campaign so far stays on ${link(aldmere)}.`,
  });
  await updateNote(aldmere.id, {
    fields: { parentLocation: ref(ystra), regionMap: { kind: 'map', id: continentMap.id } },
    body: `A temperate continent shared by ${link(calder)}, ${link(vharrow)}, and ${link(freeCities)}.`,
  });
  await updateNote(sarrakai.id, {
    fields: { parentLocation: ref(ystra) },
    body: 'A desert continent across the Sundering Sea. Ash-glass sells for triple there.',
  });
  await updateNote(hollowIsles.id, {
    fields: { parentLocation: ref(ystra) },
    body: 'Islands in the far north. Sailors say they are hollow inside.',
  });
  await updateNote(calder.id, {
    fields: { parentLocation: ref(aldmere), regionMap: { kind: 'map', id: countryMap.id } },
    body: `A kingdom ruled from ${link(highmoor)}. ${link(emberreach)} is its poorest province.`,
  });
  await updateNote(vharrow.id, {
    fields: { parentLocation: ref(aldmere) },
    body: `An old empire to the north. It has wanted ${link(calder)}’s ports for a century.`,
  });
  await updateNote(freeCities.id, {
    fields: { parentLocation: ref(aldmere) },
    body: 'Merchant city-states in the east, bound by trade and quarrelling over everything else.',
  });
  await updateNote(highmoor.id, {
    fields: { parentLocation: ref(calder) },
    body: 'The capital of Calder, on a cold plateau. The king hasn’t been seen in public for a year.',
  });
  await updateNote(thornwood.id, {
    fields: { parentLocation: ref(calder) },
    body: 'A thick forest south of Highmoor. The king’s road goes around it, not through.',
  });

  await updateNote(emberreach.id, {
    fields: { parentLocation: ref(calder), regionMap: { kind: 'map', id: regionMap.id } },
    body:
      `A volcanic coast in the southwest of ${link(calder)}, where ash falls like snow at the end of summer.\n\n` +
      `Ships put in at ${link(portVell)}. Few travelers go inland as far as ${link(ruins)}.`,
  });
  await updateNote(portVell.id, {
    fields: { parentLocation: ref(emberreach), regionMap: { kind: 'map', id: cityMap.id } },
    body:
      '## Overview\n' +
      `A walled harbor town that lives on fishing and the ash-glass trade. ${link(tidewatch)} keeps order, mostly.\n\n` +
      '## Districts\n' +
      `- **The Docks**: fish, tar, and gossip. The ${link(harborMaster, 'harbor master')} takes bribes.\n` +
      '- **Market Square**: ash-glass sellers and fortune tellers\n' +
      `- **Lantern Row**: taverns, the best of them ${link(lantern)}`,
  });
  await updateNote(lantern.id, {
    fields: { parentLocation: ref(portVell), regionMap: { kind: 'map', id: tavernMap.id } },
    body: `A tavern built from the hull of a wrecked galleon, run by ${link(mira)}. ${link(floodedCellar, 'The cellar')} floods at high tide.`,
  });
  await updateNote(floodedCellar.id, {
    fields: { parentLocation: ref(lantern), regionMap: { kind: 'map', id: cellarMap.id } },
    body:
      'Barrels and stores up top; below them an old vault that is underwater most of the day.\n\n' +
      `${link(ashenHand)} cultists broke in through the vault wall in ${link(session2)}.`,
  });
  await updateNote(tunnel.id, {
    fields: { parentLocation: ref(floodedCellar) },
    body: 'A freshly dug tunnel, knee-deep in seawater, heading east under the town. Nobody has followed it yet.',
  });
  await updateNote(ruins.id, {
    fields: { parentLocation: ref(emberreach) },
    body: `A temple half-buried by old lava flows. ${link(ashenHand)} has been digging here for weeks.`,
  });

  await updateNote(mira.id, {
    fields: { location: ref(lantern), faction: ref(tidewatch), status: 'Alive' },
    body:
      `Innkeeper of the Lantern. A retired Tidewatch sergeant who still owes ${link(oren, 'the Captain')} a favor.\n\n` +
      '> “Pay first, drink second, fight outside.”',
  });
  await updateNote(oren.id, {
    fields: { location: ref(portVell), faction: ref(tidewatch), status: 'Alive' },
    body: `Commands the Tidewatch. Honest, tired, and short on soldiers. Suspects ${link(ashenHand)} of smuggling through the docks.`,
  });
  await updateNote(calla.id, {
    fields: { location: ref(ruins), faction: ref(ashenHand), status: 'Missing' },
    body: 'Leads the Ashen Hand. Last seen heading inland with a cart of digging tools.',
  });
  await updateNote(tobin.id, {
    fields: { location: ref(lantern), status: 'Alive' },
    body: `A fisherman who drinks at the corner table every night. Knows every rumor in ${link(portVell)} and makes up the rest.`,
  });

  await updateNote(tidewatch.id, {
    fields: { headquarters: ref(portVell), leader: ref(oren) },
    body: 'The harbor guard of Port Vell, about forty strong. Their fort watches the harbor mouth.',
  });
  await updateNote(ashenHand.id, {
    fields: { headquarters: ref(ruins), leader: ref(calla) },
    body: `A cult that believes the volcano is a sleeping god. They want the ${link(relic)}.`,
  });
  await updateNote(relic.id, {
    fields: { owner: ref(mira), location: ref(lantern) },
    body: 'A brass ship’s lantern that has never gone out. It hangs above the hearth.',
  });

  await updateNote(session1.id, {
    fields: { date: '2026-09-05' },
    body:
      `The party reached ${link(portVell)} on a fishing boat.\n\n` +
      `- Took rooms at ${link(lantern, 'the Lantern')}\n` +
      `- ${link(tobin)} warned them about lights near ${link(ruins)}\n` +
      `- ${link(oren)} offered 50 gp to find ${link(calla)}`,
  });
  await updateNote(session2.id, {
    fields: { date: '2026-09-19' },
    body:
      `- Cultists of ${link(ashenHand)} broke into ${link(floodedCellar, 'the Lantern’s cellar')} at high tide\n` +
      `- ${link(mira, 'Mira')} drove them off; the ${link(relic)} was nearly stolen\n` +
      // Not a note yet: it shows as a broken link, and clicking it creates a stub.
      '- A fleeing cultist shouted about [[The Sunken Bell]]\n' +
      `- Next time: follow ${link(tunnel, 'the tunnel')} under the cellar`,
  });

  // Pins. Map pins lead into the next map down; the others open notes.
  const { world, continent, country, region, city, tavern, cellar } = PLACES;
  await createPin({ mapId: worldMap.id, ...world.aldmere, target: { kind: 'map', id: continentMap.id } });
  await createPin({ mapId: worldMap.id, ...world.sarrakai, target: ref(sarrakai) });
  await createPin({ mapId: worldMap.id, ...world.hollowIsles, target: ref(hollowIsles) });
  await createPin({ mapId: continentMap.id, ...continent.calder, target: { kind: 'map', id: countryMap.id } });
  await createPin({ mapId: continentMap.id, ...continent.vharrow, target: ref(vharrow) });
  await createPin({ mapId: continentMap.id, ...continent.freeCities, target: ref(freeCities) });
  await createPin({ mapId: countryMap.id, ...country.emberreach, target: { kind: 'map', id: regionMap.id } });
  await createPin({ mapId: countryMap.id, ...country.highmoor, target: ref(highmoor) });
  await createPin({ mapId: countryMap.id, ...country.thornwood, target: ref(thornwood) });
  await createPin({ mapId: regionMap.id, ...region.portVell, target: { kind: 'map', id: cityMap.id } });
  await createPin({ mapId: regionMap.id, ...region.ashfallRuins, target: ref(ruins) });
  await createPin({ mapId: cityMap.id, ...city.drownedLantern, target: { kind: 'map', id: tavernMap.id } });
  await createPin({ mapId: cityMap.id, ...city.tidewatchFort, target: ref(tidewatch) });
  await createPin({ mapId: cityMap.id, ...city.docks, target: ref(oren) });
  await createPin({ mapId: tavernMap.id, ...tavern.bar, target: ref(mira) });
  await createPin({ mapId: tavernMap.id, ...tavern.cornerTable, target: ref(tobin) });
  await createPin({ mapId: tavernMap.id, ...tavern.hearth, target: ref(relic) });
  await createPin({ mapId: tavernMap.id, ...tavern.cellarStairs, target: { kind: 'map', id: cellarMap.id } });
  await createPin({
    mapId: cellarMap.id,
    ...cellar.breach,
    target: ref(session2),
    label: 'Where the cultists broke in',
  });
  await createPin({ mapId: cellarMap.id, ...cellar.tunnel, target: ref(tunnel) });
  await createPin({ mapId: cellarMap.id, ...cellar.sigil, target: ref(ashenHand), label: 'Ashen Hand sigil' });

  await setFavoriteNote(campaignId, portVell.id, true);
  await setFavoriteNote(campaignId, mira.id, true);
  return campaign;
}
