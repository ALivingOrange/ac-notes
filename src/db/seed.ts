// The sample campaign, for demos: a region map with a town inside it and a
// tavern inside the town, plus notes of every template that link to each
// other. Everything is created through the repository functions, so it is
// stored and indexed exactly like data the user typed in.

import { createCampaign, setFavoriteNote } from './campaigns';
import { createMap } from './maps';
import { createNote, updateNote } from './notes';
import { createPin } from './pins';
import { cityMapSvg, PLACES, regionMapSvg, tavernMapSvg } from './sampleMaps';
import type { Campaign, LinkRef, Note, TemplateType } from './schema';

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

  // Maps: region → town → tavern.
  const regionMap = await createMap({ campaignId, title: 'The Emberreach', image: svgBlob(regionMapSvg()) });
  const cityMap = await createMap({ campaignId, title: 'Port Vell', image: svgBlob(cityMapSvg()) });
  const tavernMap = await createMap({ campaignId, title: 'The Drowned Lantern', image: svgBlob(tavernMapSvg()) });

  // Notes are created first and filled in after, because they link to each other.
  const note = (title: string, template: TemplateType, aliases: string[] = []) =>
    createNote({ campaignId, title, template, aliases });
  const emberreach = await note('The Emberreach', 'location', ['Emberreach']);
  const portVell = await note('Port Vell', 'location', ['Vell']);
  const lantern = await note('The Drowned Lantern', 'location', ['the Lantern']);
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

  await updateNote(emberreach.id, {
    fields: { regionMap: { kind: 'map', id: regionMap.id } },
    body:
      'A volcanic coast where ash falls like snow at the end of summer.\n\n' +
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
    body: `A tavern built from the hull of a wrecked galleon, run by ${link(mira)}. The cellar floods at high tide.`,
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
      `- Cultists of ${link(ashenHand)} broke into the Lantern’s cellar at high tide\n` +
      `- ${link(mira, 'Mira')} drove them off; the ${link(relic)} was nearly stolen\n` +
      // Not a note yet: it shows as a broken link, and clicking it creates a stub.
      '- A fleeing cultist shouted about [[The Sunken Bell]]\n' +
      '- Next time: follow the tunnel under the cellar',
  });

  // Pins. Map pins lead into the next map down; the others open notes.
  const { region, city, tavern } = PLACES;
  await createPin({ mapId: regionMap.id, ...region.portVell, target: { kind: 'map', id: cityMap.id } });
  await createPin({ mapId: regionMap.id, ...region.ashfallRuins, target: ref(ruins) });
  await createPin({ mapId: cityMap.id, ...city.drownedLantern, target: { kind: 'map', id: tavernMap.id } });
  await createPin({ mapId: cityMap.id, ...city.tidewatchFort, target: ref(tidewatch) });
  await createPin({ mapId: cityMap.id, ...city.docks, target: ref(oren) });
  await createPin({ mapId: tavernMap.id, ...tavern.bar, target: ref(mira) });
  await createPin({ mapId: tavernMap.id, ...tavern.cornerTable, target: ref(tobin) });
  await createPin({ mapId: tavernMap.id, ...tavern.hearth, target: ref(relic) });
  await createPin({
    mapId: tavernMap.id,
    ...tavern.cellarStairs,
    target: ref(session2),
    label: 'Cellar (flooded)',
  });

  await setFavoriteNote(campaignId, portVell.id, true);
  await setFavoriteNote(campaignId, mira.id, true);
  return campaign;
}
