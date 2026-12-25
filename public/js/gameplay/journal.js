// Exploration journal: systems and bodies visited, landings, discoveries, photos, stats and records.
// Pure model with versioned serialisation. Every update returns a new journal.

export const JOURNAL_KEY = 'stellaris.journal';
export const JOURNAL_VERSION = 2;

export function createJournal() {
  return {
    version: JOURNAL_VERSION,
    systems: {},       // SYS -> { first: t, visits }
    bodies: {},        // bodyId -> { sys, first: t, scanned: bool, closest: km }
    landings: [],      // { base, t, grade, score, vs, contractId|null, weather }
    discoveries: {},   // id -> { stage, found: t, completed: t|null, notes: [] }
    photos: [],        // { id, t, sys, body|null, subject, lat, lon, altKm, sunAngle, score, tags }
    stats: { distanceKm: 0, flightSeconds: 0, jumps: 0, landings: 0, docks: 0, contractsDone: 0, contractsFailed: 0, scans: 0 },
    records: {}        // name -> { value, t, better: 'higher'|'lower', context }
  };
}

const MAX_LANDINGS = 200, MAX_PHOTOS = 120;
const clone = (j) => ({ ...j, systems: { ...j.systems }, bodies: { ...j.bodies }, landings: j.landings.slice(), discoveries: { ...j.discoveries }, photos: j.photos.slice(), stats: { ...j.stats }, records: { ...j.records } });

export function visitSystem(j, sys, t) {
  const n = clone(j);
  const cur = n.systems[sys];
  n.systems[sys] = cur ? { ...cur, visits: cur.visits + 1 } : { first: t, visits: 1 };
  return n;
}

export function visitBody(j, bodyId, sys, t, { closestKm = null, scanned = false } = {}) {
  const n = clone(j);
  const cur = n.bodies[bodyId] || { sys, first: t, scanned: false, closest: null };
  n.bodies[bodyId] = {
    ...cur,
    scanned: cur.scanned || scanned,
    closest: closestKm == null ? cur.closest : cur.closest == null ? closestKm : Math.min(cur.closest, closestKm)
  };
  if (scanned && !cur.scanned) n.stats.scans++;
  return n;
}

export function recordLanding(j, landing) {
  const n = clone(j);
  n.landings.push({ contractId: null, weather: 'clear', ...landing });
  if (n.landings.length > MAX_LANDINGS) n.landings.splice(0, n.landings.length - MAX_LANDINGS);
  n.stats.landings++;
  return setRecord(n, 'bestLandingScore', landing.score, landing.t, 'higher', landing.base);
}

/** Advance a discovery chain. Stages only move forward; returns the same journal if nothing changed. */
export function recordDiscovery(j, id, stage, t, note) {
  const def = DISCOVERIES.find((d) => d.id === id);
  if (!def) throw new Error(`unknown discovery ${id}`);
  const cur = j.discoveries[id];
  if (cur && cur.stage >= stage) return j;
  const n = clone(j);
  const last = def.chain.length - 1;
  n.discoveries[id] = {
    stage: Math.min(stage, last),
    found: cur ? cur.found : t,
    completed: stage >= last ? t : null,
    notes: [...(cur ? cur.notes : []), note || def.chain[Math.min(stage, last)]]
  };
  return n;
}

export function addPhoto(j, photo) {
  const n = clone(j);
  n.photos.push({ body: null, tags: [], ...photo });
  if (n.photos.length > MAX_PHOTOS) n.photos.splice(0, n.photos.length - MAX_PHOTOS);
  return setRecord(n, 'bestPhotoScore', photo.score, photo.t, 'higher', photo.subject);
}

export function addStats(j, delta) {
  const n = clone(j);
  for (const [k, v] of Object.entries(delta)) n.stats[k] = (n.stats[k] || 0) + v;
  return n;
}

/** Keep a record only when it beats the old one. */
export function setRecord(j, name, value, t, better = 'higher', context = null) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return j;
  const cur = j.records[name];
  if (cur && (better === 'higher' ? value <= cur.value : value >= cur.value)) return j;
  const n = clone(j);
  n.records[name] = { value, t, better, context };
  return n;
}

/** Numbers the achievements and the journal page read. */
export function summary(j) {
  const grades = j.landings.map((l) => l.grade);
  const order = ['S', 'A', 'B', 'C', 'D', 'F'];
  const best = grades.length ? order.find((g) => grades.includes(g)) : null;
  return {
    systemsVisited: Object.keys(j.systems).length,
    bodiesVisited: Object.keys(j.bodies).length,
    bodiesScanned: Object.values(j.bodies).filter((b) => b.scanned).length,
    basesLanded: new Set(j.landings.filter((l) => l.grade !== 'F').map((l) => l.base)).size,
    bestGrade: best,
    stormLanding: j.landings.some((l) => l.weather === 'storm' && l.grade !== 'F'),
    discoveriesFound: Object.keys(j.discoveries).length,
    discoveriesComplete: Object.values(j.discoveries).filter((d) => d.completed != null).length,
    distanceKm: j.stats.distanceKm,
    contractsDone: j.stats.contractsDone,
    photos: j.photos.length
  };
}

// ------------------------------------------------------------------ serialisation

export function serializeJournal(j) {
  return JSON.stringify({ ...j, version: JOURNAL_VERSION });
}

/** Parse a stored journal. Unknown or corrupt data gives a fresh journal; older versions migrate. */
export function deserializeJournal(raw) {
  let d;
  try { d = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return createJournal(); }
  if (!d || typeof d !== 'object') return createJournal();
  if (d.version === 1) d = migrateV1(d);
  if (d.version !== JOURNAL_VERSION) return createJournal();
  const base = createJournal();
  return {
    version: JOURNAL_VERSION,
    systems: obj(d.systems), bodies: obj(d.bodies),
    landings: Array.isArray(d.landings) ? d.landings : [],
    discoveries: obj(d.discoveries),
    photos: Array.isArray(d.photos) ? d.photos : [],
    stats: { ...base.stats, ...obj(d.stats) },
    records: obj(d.records)
  };
}
const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});

// v1 (design draft) stored visited systems as an array and photos without metadata.
function migrateV1(d) {
  const systems = {};
  for (const s of Array.isArray(d.visited) ? d.visited : []) systems[s] = { first: 0, visits: 1 };
  return { ...d, version: 2, systems, photos: (d.photos || []).map((p, i) => ({ id: p.id || `p${i}`, t: p.t || 0, subject: p.subject || 'untitled', score: p.score || 0, tags: [] })) };
}

// ------------------------------------------------------------------ discoveries (handcrafted)
// chain[0] is the clue that starts it; the last entry completes it. `unlock` is the flag the payoff grants
// (discovery/logic.js). Discoveries built in the world live in discovery/sites.js; the rest are rumours until built.
// Rewards are claimed once each
// through economy.claimReward(`discovery:<id>:<stage>`).
export const DISCOVERIES = [
  { id: 'ring-hermit', title: 'The Ring Hermit', unlock: 'storm-forecast', sys: 'SOLARIS', at: 'thalassa-iv rings, outer edge', reward: { credits: 400, xp: 100 },
    chain: ['A looping beacon in the Thalassa rings plays a children\'s song.', 'A hollowed ring boulder with a docking light inside.', 'The hermit\'s logbook: forty years of storm tracks over Azure.'] },
  { id: 'vespera-scar', title: 'The Vespera Scar', sys: 'SOLARIS', at: 'vespera-minor, largest crater', reward: { credits: 350, xp: 90 },
    chain: ['Your scanner reads a straight line across a crater floor.', 'A buried Concord War runway, 6 km long.', 'Its control bunker\'s last order: "Hold the quiet route."'] },
  { id: 'hyperion-chime', title: 'The Hyperion Chime', unlock: 'relay-map', sys: 'SOLARIS', at: 'hyperion-vii, polar cloud tops', reward: { credits: 450, xp: 110 },
    chain: ['Radio static from Hyperion VII has a rhythm.', 'A Concord weather probe still riding the polar jet.', 'Its archive shows the corridor\'s first relay chain.'] },
  { id: 'twin-shadow', title: 'The Twin Shadow', unlock: 'named-view', sys: 'HELIOS', at: 'aurelia-iii, ring shadow at double eclipse', reward: { credits: 300, xp: 80 },
    chain: ['Amber Gate pilots talk about a shadow with two edges.', 'Photograph Aurelia III when both suns align behind its rings.', 'The photo lands in the Helios newsreel; Amber Gate names the view after you.'] },
  { id: 'marrow-cargo', title: "The Marrow's Fourth Pod", unlock: 'kelp-vault', sys: 'PROXIMA', at: 'sanguine-ii orbit', reward: { credits: 500, xp: 120 }, needs: 'm4',
    chain: ['The Marrow\'s recorder lists a fourth pod that was never found.', 'A pod transponder pinging from behind Sanguine II.', 'The pod: seed vaults for the Nerath kelp farms, still viable.'] },
  { id: 'meridian-eye', title: 'The Meridian Eye', unlock: 'flare-warning', sys: 'PROXIMA', at: 'meridian-prime terminator', reward: { credits: 400, xp: 100 },
    chain: ['A light on the night side of Meridian Prime where nobody lives.', 'An automated aurora observatory, still logging.', 'Its data predicts Proxima flares 10 minutes ahead: a HUD warning for every pilot.'] },
  { id: 'cronus-ferryman', title: 'The Cronus Ferryman', sys: 'CRONUS', at: 'cronus-vi ring plane gap', reward: { credits: 600, xp: 140 },
    chain: ['Rhea IX\'s orbit is off by a few metres a day.', 'Something massive in the ring gap is tugging it.', 'A derelict Concord ark, its hold lit, its crew long gone home.'] },
  { id: 'titanis-lights', title: 'The Titanis Lights', unlock: 'atlas-entry', sys: 'CRONUS', at: 'titanis haze, low altitude', reward: { credits: 350, xp: 90 },
    chain: ['Faint lights under the Titanis haze.', 'Lightning in the haze, photographed from below 30 km.', 'A new atmospheric phenomenon in the Sanctum atlas, credited to you.'] },
  { id: 'sereth-glass', title: 'The Sereth Glass', sys: 'TALVAN', at: 'sereth-prime dune sea', reward: { credits: 400, xp: 100 },
    chain: ['A mirror flash from the dune sea at dusk.', 'A plain of fused glass in the shape of a ship.', 'An old landing burn: someone crashed and walked out. The trail leads to Qadesh.'] },
  { id: 'ymir-plume', title: 'The Ymir Plume', unlock: 'ymir-claim', sys: 'CRYOS', at: 'ymir south pole', reward: { credits: 350, xp: 90 }, needs: 'm6',
    chain: ['The ice miners mention a geyser that never stops.', 'Fly through the Ymir plume below 5 km.', 'Plume samples show liquid water under Ymir; the Combine opens a new claim.'] },
  { id: 'forge-heart', title: 'The Forge Heart', unlock: 'crystal-route', sys: 'VULCAN', at: 'shattered-core-alpha, inner debris', reward: { credits: 550, xp: 130 }, needs: 'm8',
    chain: ['Relay crews say the core still glows on the inside.', 'A cavity in Shattered Core Alpha, lined with crystal.', 'Instrument crystals: the Sanctum\'s most wanted import, now a contract route.'] },
  { id: 'echo-voice', title: 'The Echo Voice', sys: 'AETHERIA', at: 'echo-station-moon', reward: { credits: 800, xp: 200 }, needs: 'm9',
    chain: ['Keeper Orra asks whether you have heard the moon speak.', 'Hold position over Echo Station Moon until the pulsar sweeps it.', 'The echo is the Concord\'s last broadcast, addressed to "whoever keeps the quiet".'] }
];
