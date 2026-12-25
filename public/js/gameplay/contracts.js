// Contract framework: schema, validation, seeded generation from world state,
// reward / risk / duration formulas. Pure: no DOM, no engine, no Math.random.
//
// A contract is plain JSON (see CONTRACT_SCHEMA_DOC). Boards are generated from
// (world.seed, world.day, origin), so the same day at the same station always
// shows the same work, and every contract names real places, goods and factions.

import { createRng, hashString } from './rng.js';
import { lyBetween } from './world-data.js';

export { createRng, hashString };

export const SCHEMA_VERSION = 1;

export const RISK_LEVELS = [[0.25, 'LOW'], [0.5, 'MODERATE'], [0.75, 'HIGH'], [Infinity, 'EXTREME']];
export const riskLevel = (score) => RISK_LEVELS.find(([max]) => score < max)[1];

export const MODULE_FAMILIES = ['hull', 'fuel', 'shield', 'sensors', 'engines', 'cooling', 'dampers'];

export const FAILURE_KINDS = ['deadline', 'cargo_integrity', 'hull', 'ship_destroyed', 'escort_lost', 'detected',
  'passenger_comfort', 'abandon', 'weapons_fired', 'left_area', 'patient_lost'];

// Per type: base reward (credits), base risk, activity minutes on site, whether it carries cargo,
// the minimum rank index, the campaign mission that must be done first (it teaches the mechanic),
// and which existing step handlers it reuses.
export const CONTRACT_TYPES = {
  cargo:                 { base: 340, risk: 0.05, activity: 1.0, cargo: true,  minRank: 0, needs: null, steps: ['dock|land'] },
  fragile_cargo:         { base: 400, risk: 0.12, activity: 1.0, cargo: true,  minRank: 0, needs: null, steps: ['dock|land'] },
  passengers:            { base: 380, risk: 0.08, activity: 1.0, cargo: false, minRank: 0, needs: null, steps: ['dock|land'] },
  search_and_rescue:     { base: 650, risk: 0.25, activity: 5.0, cargo: false, minRank: 1, needs: 'm4', steps: ['goto', 'scan', 'dock', 'dock|land'] },
  salvage:               { base: 560, risk: 0.2,  activity: 4.0, cargo: true,  minRank: 1, needs: 'm4', steps: ['goto', 'scan', 'dock'] },
  survey:                { base: 400, risk: 0.08, activity: 4.0, cargo: false, minRank: 0, needs: null, steps: ['goto', 'scan'] },
  planetary_photography: { base: 300, risk: 0.05, activity: 3.0, cargo: false, minRank: 0, needs: null, steps: ['goto', 'photo'] },
  asteroid_mining:       { base: 430, risk: 0.18, activity: 6.0, cargo: true,  minRank: 0, needs: null, steps: ['goto', 'scan', 'hold'] },
  reconnaissance:        { base: 900, risk: 0.45, activity: 5.0, cargo: false, minRank: 2, needs: 'm7', steps: ['jump', 'stealth'] },
  racing:                { base: 360, risk: 0.1,  activity: 3.0, cargo: false, minRank: 0, needs: 'm1', steps: ['rings'] },
  escort:                { base: 800, risk: 0.35, activity: 6.0, cargo: false, minRank: 2, needs: 'm5', steps: ['goto', 'escort'] },
  emergency_medicine:    { base: 700, risk: 0.15, activity: 1.0, cargo: true,  minRank: 1, needs: 'm2', steps: ['dock|land'] },
  satellite_repair:      { base: 420, risk: 0.1,  activity: 4.0, cargo: false, minRank: 0, needs: 'm1', steps: ['goto', 'hold', 'scan'] },
  exploration:           { base: 360, risk: 0.12, activity: 3.0, cargo: false, minRank: 0, needs: null, steps: ['jump?', 'goto', 'scan'] }
};
export const TYPE_IDS = Object.keys(CONTRACT_TYPES);

// Per-rank caps: highest risk score offered and longest jump (LY).
export const RANK_RISK_CAP = [0.3, 0.45, 0.6, 0.75, 0.9, 1.0];
export const RANK_JUMP_CAP = [20, 28, 40, 60, 60, 60];

export const CONTRACT_SCHEMA_DOC = {
  id: 'string, unique and deterministic',
  version: 'number (SCHEMA_VERSION)',
  type: 'one of TYPE_IDS',
  title: 'string',
  employer: '{ faction: faction id, name: person or desk }',
  origin: 'location ref { kind: station|base|body|field|point, id, sys, near? }',
  destination: 'location ref',
  description: 'string, built from world facts',
  reward: '{ credits: int, xp: int, rep: { [faction]: int } }',
  risk: '{ score: 0..1, level: LOW|MODERATE|HIGH|EXTREME, factors: string[] }',
  expectedMinutes: 'number, 3..60',
  deadlineMinutes: 'number | null',
  requiredEquipment: 'module family ids (must be fitted to accept)',
  recommendedEquipment: 'module family ids (advice only)',
  failureConditions: '[{ kind: FAILURE_KINDS, ...params }]',
  optionalObjectives: '[{ id, text, bonus: credits }]',
  cargo: '{ name, massT, fragility 0..1 } | null',
  passengers: 'int | null',
  params: 'type-specific data for the mission runtime (rings, scan targets, photo framing ...)'
};

// ------------------------------------------------------------------ locations

export function stationsOpen(world) {
  const done = (world.flags && world.flags.done) || [];
  return world.stations.filter((s) => !s.requires || done.includes(s.requires));
}

/** Every location the generator may name, as refs with display names. */
export function locations(world) {
  const out = [];
  for (const s of stationsOpen(world)) out.push({ kind: 'station', id: s.id, sys: s.sys, name: s.name, faction: s.faction, src: s });
  for (const b of world.bases) out.push({ kind: 'base', id: b.id, sys: b.sys, name: b.name, faction: b.faction, src: b });
  for (const sy of world.systems) {
    for (const bd of sy.bodies) out.push({ kind: 'body', id: bd.id, sys: sy.id, name: bd.name, src: bd });
    if (sy.asteroidCount >= 50) out.push({ kind: 'field', id: `${sy.id.toLowerCase()}-field`, sys: sy.id, name: `${sy.name} debris field`, src: sy });
  }
  return out;
}

/** Resolve a ref against the world. Points resolve through their `near` body. Returns null if unknown. */
export function resolveLocation(world, ref) {
  if (!ref || typeof ref !== 'object') return null;
  if (ref.kind === 'point') {
    const near = locations(world).find((l) => l.id === ref.near && l.sys === ref.sys);
    return near && typeof ref.id === 'string' && ref.id.length ? { ...ref, name: ref.name || near.name, nearLoc: near } : null;
  }
  return locations(world).find((l) => l.kind === ref.kind && l.id === ref.id && l.sys === ref.sys) || null;
}

const refOf = (loc) => ({ kind: loc.kind, id: loc.id, sys: loc.sys });
const sysById = (world, id) => world.systems.find((s) => s.id === id);

// ------------------------------------------------------------------ formulas

/** Legs and jumps between two locations, used by reward and duration. */
export function routeOf(world, from, to) {
  const a = sysById(world, from.sys), b = sysById(world, to.sys);
  const ly = lyBetween(a, b);
  const jumps = a && b && a.id !== b.id ? 1 : 0;
  const landings = (from.kind === 'base' ? 1 : 0) + (to.kind === 'base' ? 1 : 0);
  const legs = jumps ? 2 : (from.id === to.id ? 0 : 1);
  return { ly, jumps, landings, legs, chargeTime: b ? b.chargeTime : 4 };
}

/** Minutes a typical pilot needs: undock, cruise legs, jumps, atmospheric descents/climbs, the job itself, dock/land. */
export function estimateMinutes(route, type, opts = {}) {
  const t = CONTRACT_TYPES[type];
  const speed = opts.speedFactor || 1; // >1 = faster ship
  let m = 1.0;                                 // undock or lift-off and clear the pad
  m += (route.legs * 2.5) / speed;             // supercruise between bodies, auto-decel included
  m += route.jumps * (1.2 + route.chargeTime / 60 + route.ly * 0.012); // align, spool, tunnel, arrival
  m += route.landings * 4.0;                   // entry, approach corridor, landing or climb-out
  m += t ? t.activity : 2;
  m += 1.0;                                    // docking or touchdown and spool-down
  return Math.round(Math.min(60, Math.max(3, m)) * 10) / 10;
}

/** Risk score 0..1 and the factors that produced it (shown to the player, so they are words). */
export function computeRisk(world, type, route, dest, cargo) {
  const t = CONTRACT_TYPES[type];
  const destSys = sysById(world, dest.sys);
  const factors = [];
  let s = t.risk;
  if (destSys && destSys.hazard >= 0.3) { s += destSys.hazard * 0.5; factors.push(`${destSys.name} is a hazardous system`); }
  else if (destSys) s += destSys.hazard * 0.3;
  const raid = (world.conditions && world.conditions.raiderActivity) || 0;
  const truce = world.flags && world.flags.finale === 'truce';
  if (!truce && route.jumps && raid > 0.3) { s += (raid - 0.3) * 0.4; factors.push('Ashen Reach activity on the corridor'); }
  const w = world.conditions && world.conditions.weather && world.conditions.weather[dest.id];
  if (w === 'storm') { s += 0.12; factors.push(`storm over ${dest.name}`); }
  if (w === 'wind') { s += 0.06; factors.push(`high winds at ${dest.name}`); }
  if (cargo && cargo.fragility >= 0.6) { s += cargo.fragility * 0.12; factors.push('fragile cargo'); }
  if (route.landings) s += 0.03 * route.landings;
  if (type === 'reconnaissance') factors.push('patrols will be watching');
  if (type === 'escort') factors.push('raiders may attack the convoy');
  s = Math.min(1, Math.max(0, s));
  return { score: Math.round(s * 1000) / 1000, level: riskLevel(s), factors };
}

/** Bounds every generated reward must respect, for a type and rank. */
export function rewardBounds(type, rankIndex = 0) {
  const t = CONTRACT_TYPES[type];
  const rm = 1 + 0.12 * rankIndex;
  return { min: Math.round(t.base * 0.6 * rm / 10) * 10, max: Math.round(t.base * 4.5 * rm / 10) * 10 };
}

/**
 * Reward formula. `variance` is a 0..1 draw from the seeded RNG.
 * credits = base x route x risk x fragility x rank x reputation x (0.9..1.1), clamped to rewardBounds.
 */
export function computeReward({ type, route, risk, cargo, rankIndex = 0, rep = 0, variance = 0.5 }) {
  const t = CONTRACT_TYPES[type];
  const routeF = 1 + 0.15 * route.legs + 0.5 * route.jumps + 0.008 * route.ly + 0.1 * route.landings;
  const riskF = 1 + 1.2 * risk;
  const fragF = cargo ? 1 + 0.6 * cargo.fragility : 1;
  const rankF = 1 + 0.12 * rankIndex;
  const repF = 1 + Math.max(-100, Math.min(100, rep)) / 1000;
  const raw = t.base * routeF * riskF * fragF * rankF * repF * (0.9 + 0.2 * variance);
  const b = rewardBounds(type, rankIndex);
  const credits = Math.min(b.max, Math.max(b.min, Math.round(raw / 10) * 10));
  const xp = Math.round(credits * 0.25 + 20);
  const repGain = Math.min(10, Math.round(3 + credits / 200));
  return { credits, xp, repGain };
}

// ------------------------------------------------------------------ validation

const isInt = (n) => Number.isInteger(n);

/** Returns a list of problems; empty means valid. `world` enables location checks. */
export function validateContract(c, world) {
  const e = [];
  if (!c || typeof c !== 'object') return ['not an object'];
  if (typeof c.id !== 'string' || !c.id) e.push('id');
  if (c.version !== SCHEMA_VERSION) e.push('version');
  if (!CONTRACT_TYPES[c.type]) e.push(`type ${c.type}`);
  if (typeof c.title !== 'string' || c.title.length < 3) e.push('title');
  if (typeof c.description !== 'string' || c.description.length < 20) e.push('description');
  if (!c.employer || typeof c.employer.name !== 'string') e.push('employer');
  if (world && c.employer && !world.factions.some((f) => f.id === c.employer.faction)) e.push(`employer faction ${c.employer && c.employer.faction}`);
  for (const k of ['origin', 'destination']) {
    if (!c[k] || !c[k].kind || !c[k].id || !c[k].sys) e.push(k);
    else if (world && !resolveLocation(world, c[k])) e.push(`${k} unknown ${c[k].kind}:${c[k].id}`);
  }
  const r = c.reward;
  if (!r || !isInt(r.credits) || r.credits <= 0 || !isInt(r.xp) || r.xp <= 0 || typeof r.rep !== 'object') e.push('reward');
  else if (CONTRACT_TYPES[c.type] && !c.handcrafted) {
    const b = rewardBounds(c.type, c.rankIndex || 0);
    if (r.credits < b.min || r.credits > b.max) e.push(`reward ${r.credits} outside ${b.min}..${b.max}`);
  }
  if (!c.risk || typeof c.risk.score !== 'number' || c.risk.score < 0 || c.risk.score > 1 || c.risk.level !== riskLevel(c.risk.score)) e.push('risk');
  if (typeof c.expectedMinutes !== 'number' || c.expectedMinutes < 3 || c.expectedMinutes > 60) e.push('expectedMinutes');
  if (c.deadlineMinutes != null && !(c.deadlineMinutes > c.expectedMinutes)) e.push('deadline shorter than expected time');
  for (const k of ['requiredEquipment', 'recommendedEquipment']) {
    if (!Array.isArray(c[k]) || c[k].some((m) => !MODULE_FAMILIES.includes(m))) e.push(k);
  }
  if (!Array.isArray(c.failureConditions) || !c.failureConditions.length || c.failureConditions.some((f) => !FAILURE_KINDS.includes(f.kind))) e.push('failureConditions');
  if (!Array.isArray(c.optionalObjectives) || c.optionalObjectives.some((o) => !o.id || !o.text || !(o.bonus > 0))) e.push('optionalObjectives');
  const t = CONTRACT_TYPES[c.type];
  if (t && t.cargo) {
    if (!c.cargo || typeof c.cargo.name !== 'string' || !(c.cargo.massT > 0) || !(c.cargo.fragility >= 0 && c.cargo.fragility <= 1)) e.push('cargo');
  } else if (c.cargo != null) e.push('cargo on a non-cargo type');
  if (c.type === 'passengers' && !(isInt(c.passengers) && c.passengers > 0)) e.push('passengers');
  if (c.type === 'fragile_cargo' && c.cargo && c.cargo.fragility < 0.5) e.push('fragile cargo is not fragile');
  if (!c.params || typeof c.params !== 'object') e.push('params');
  return e;
}

// ------------------------------------------------------------------ generation

const FIRST = ['Mara', 'Joss', 'Ilian', 'Petra', 'Oshen', 'Rook', 'Talia', 'Dev', 'Saffi', 'Ondrej', 'Keel', 'Nadia', 'Bram', 'Wen', 'Celes', 'Arun', 'Hollis', 'Yara'];
const LAST = ['Okafor', 'Lindqvist', 'Tamsin', 'Vey', 'Moreau', 'Achterberg', 'Sato', 'Quill', 'Halloran', 'Ruiz', 'Dahl', 'Mbeki', 'Fen', 'Castellan'];
const PASSENGER_GROUPS = [
  ['a harbour engineering crew', 4, 6], ['a two-person survey team', 2, 2], ['off-shift miners heading home', 5, 8],
  ['a medical relief crew', 3, 5], ['Sanctum pilgrims', 2, 4], ['a corridor journalist', 1, 1], ['a family relocating', 3, 4]
];
const SURVEY_TOPICS = { ocean: 'current and salinity', giant: 'storm band and ring density', moon: 'crater and regolith', rocky: 'mineral and thermal' };
const PHOTO_SUBJECTS = {
  ocean: ['the terminator over open ocean', 'storm cells from orbit', 'the ring shadow on the water'],
  giant: ['the ring plane edge-on', 'the polar vortex', 'a moon transiting the bands'],
  moon: ['the largest crater rim at low sun', 'the moon against its parent planet'],
  rocky: ['the dune seas at dusk', 'the day-night line across the highlands', 'the rings over the horizon']
};

function personName(rng) { return `${rng.pick(FIRST)} ${rng.pick(LAST)}`; }
function factionName(world, id) { const f = world.factions.find((x) => x.id === id); return f ? f.name : id; }

function done(world, id) { return !id || ((world.flags && world.flags.done) || []).includes(id); }

/** Types the player may be offered right now (rank and taught mechanics). */
export function availableTypes(world) {
  const rank = (world.player && world.player.rank) || 0;
  return TYPE_IDS.filter((t) => CONTRACT_TYPES[t].minRank <= rank && done(world, CONTRACT_TYPES[t].needs));
}

function originLoc(world) {
  const at = world.player && world.player.location;
  const all = locations(world);
  return (at && all.find((l) => l.id === at.at && (l.kind === 'station' || l.kind === 'base'))) || all.find((l) => l.kind === 'station');
}

function withinJumpCap(world, origin, loc) {
  const rank = world.player.rank || 0;
  return lyBetween(sysById(world, origin.sys), sysById(world, loc.sys)) <= RANK_JUMP_CAP[rank];
}

// Each builder returns { destination, cargo?, passengers?, title, description, params, failure, optional, required, recommended } or null.
const BUILDERS = {
  cargo(ctx) { return deliveryJob(ctx, false); },
  fragile_cargo(ctx) { return deliveryJob(ctx, true); },
  emergency_medicine(ctx) {
    const { rng, origin, docks } = ctx;
    const needy = docks.filter((d) => d.id !== origin.id && (d.src.needs || []).includes('medical stock'));
    const dest = needy.length ? rng.pick(needy) : rng.pick(docks.filter((d) => d.id !== origin.id));
    if (!dest) return null;
    const cargo = { name: 'medical stock', massT: 2, fragility: 0.6 };
    const cause = rng.pick(['a decompression injury on shift', 'a fever outbreak in the crew quarters', 'a crane accident at the pad', 'a burn case from the furnace line']);
    return {
      destination: dest, cargo,
      title: `Medical run to ${dest.name}`,
      description: `${dest.name} has ${cause} and its clinic is out of trauma kits. Fly ${cargo.massT} t of medical stock from ${origin.name}. The payout falls the longer the run takes.`,
      params: { decayPerMinute: 0.03, floor: 0.5 },
      failure: [{ kind: 'patient_lost', afterMinutes: null }, { kind: 'cargo_integrity', min: 0.3 }],
      optional: [{ id: 'under_time', text: 'Deliver inside the expected time', bonus: 120 }],
      required: [], recommended: ['engines'], deadlineFactor: 1.8
    };
  },
  passengers(ctx) {
    const { rng, origin, docks } = ctx;
    const dest = rng.pick(docks.filter((d) => d.id !== origin.id));
    if (!dest) return null;
    const [who, lo, hi] = rng.pick(PASSENGER_GROUPS);
    const n = rng.int(lo, hi);
    return {
      destination: dest, passengers: n,
      title: `Passage for ${n} to ${dest.name}`,
      description: `${who[0].toUpperCase()}${who.slice(1)} (${n} aboard) need a ride from ${origin.name} to ${dest.name}. They are not pilots: keep the ride smooth and the landing gentle and they will tip.`,
      params: { maxG: 3.5, comfortG: 2.0 },
      failure: [{ kind: 'passenger_comfort', maxG: 6 }, { kind: 'hull', min: 40 }],
      optional: [{ id: 'quiet_ride', text: 'Never exceed 2 g', bonus: 90 }, { id: 'landing_grade_a', text: 'Touch down with grade A or better', bonus: 80 }],
      required: [], recommended: ['dampers']
    };
  },
  search_and_rescue(ctx) {
    const { rng, origin, bodies, docks } = ctx;
    const near = rng.pick(bodies);
    if (!near) return null;
    const home = docks.find((d) => d.sys === near.sys) || origin;
    const craft = rng.pick(['a prospector skiff', 'an ice hauler\'s lifeboat', 'a survey drone carrier', 'a racing yacht']);
    return {
      destination: { kind: 'point', id: `${near.id}:distress`, sys: near.sys, near: near.id, name: `distress beacon near ${near.name}` },
      title: `Find the beacon near ${near.name}`,
      description: `${craft[0].toUpperCase()}${craft.slice(1)} went quiet near ${near.name}. Its beacon is weak: sweep the search area with your scanner, match speed with the pod, take it aboard and bring the crew to ${home.name}.`,
      params: { searchRadius: 400, podCount: 1, returnTo: refOf(home), lifeSupportMinutes: 18 },
      failure: [{ kind: 'deadline', minutes: 18 }, { kind: 'hull', min: 25 }],
      optional: [{ id: 'full_scan', text: 'Recover the flight recorder too', bonus: 150 }],
      required: [], recommended: ['sensors']
    };
  },
  salvage(ctx) {
    const { rng, fields, bodies } = ctx;
    const site = rng.chance(0.6) && fields.length ? rng.pick(fields) : rng.pick(bodies);
    if (!site) return null;
    const what = rng.pick(['a Concord War supply tender', 'a scrapped ore barge', 'a lost relay pylon', 'a freighter that lost its pods']);
    const pods = rng.int(2, 4);
    return {
      destination: { kind: 'point', id: `${site.id}:wreck`, sys: site.sys, near: site.id, name: `wreck site near ${site.name}` },
      cargo: { name: 'salvaged components', massT: pods * 2.5, fragility: 0.3 },
      title: `Salvage at ${site.name}`,
      description: `The remains of ${what} drift near ${site.name}. Scan the wreck, then collect ${pods} intact pods by approaching each below 3 m/s. Every pod adds mass, so plan your braking.`,
      params: { pods, collectSpeed: 3 },
      failure: [{ kind: 'hull', min: 30 }, { kind: 'abandon' }],
      optional: [{ id: 'full_scan', text: 'Scan the wreck before touching it', bonus: 60 }, { id: 'no_damage', text: 'Take no hull damage', bonus: 90 }],
      required: [], recommended: ['sensors', 'hull']
    };
  },
  survey(ctx) {
    const { rng, bodies } = ctx;
    const b = rng.pick(bodies);
    if (!b) return null;
    const n = rng.int(3, 5);
    const topic = SURVEY_TOPICS[b.src.kind] || 'surface';
    return {
      destination: b,
      title: `${topic[0].toUpperCase()}${topic.slice(1)} survey of ${b.name}`,
      description: `${b.src.note || b.name}. The ${topic} maps are out of date. Hold ${n} survey points in your scanner for a few seconds each; low passes give cleaner data.`,
      params: { points: n, scanSeconds: 4, altitudeBand: 'low orbit' },
      failure: [{ kind: 'abandon' }],
      optional: [{ id: 'low_pass', text: 'Take every point below 40 km altitude', bonus: 80 }],
      required: [], recommended: ['sensors']
    };
  },
  planetary_photography(ctx) {
    const { rng, bodies } = ctx;
    const b = rng.pick(bodies);
    if (!b) return null;
    const subject = rng.pick(PHOTO_SUBJECTS[b.src.kind] || ['the full disc']);
    const client = rng.pick(['a Kestrel recruitment poster', 'the Sanctum star atlas', 'a corridor travel bureau', 'a Helios newsreel']);
    return {
      destination: b,
      title: `Photograph ${b.name}`,
      description: `${client[0].toUpperCase()}${client.slice(1)} wants ${subject} on ${b.name}. Open photo mode (P), frame it and take the shot. Composition and light are graded.`,
      params: { subject, minScore: 55, framing: 'subject inside centre third' },
      failure: [{ kind: 'abandon' }],
      optional: [{ id: 'photo_bonus', text: 'Score 85 or more', bonus: 100 }],
      required: [], recommended: []
    };
  },
  asteroid_mining(ctx) {
    const { rng, fields } = ctx;
    const f = rng.pick(fields);
    if (!f) return null;
    const ore = rng.pick(['nickel-iron', 'water ice', 'platinum-group ore', 'silicate glass sand']);
    const t = rng.int(4, 8);
    return {
      destination: f,
      cargo: { name: ore, massT: t, fragility: 0.02 },
      title: `Mine ${ore} in ${f.name}`,
      description: `The buyer at ${ctx.origin.name} pays for ${t} t of ${ore}. Scan rocks to find a rich one, hold within 30 m of it while the mining beam runs, and watch the heat gauge.`,
      params: { tonnes: t, holdRange: 30, heatPerSecond: 4 },
      failure: [{ kind: 'hull', min: 30 }, { kind: 'abandon' }],
      optional: [{ id: 'no_overheat', text: 'Never let the beam overheat', bonus: 70 }],
      required: [], recommended: ['cooling']
    };
  },
  reconnaissance(ctx) {
    const { rng, bodies, world } = ctx;
    const far = bodies.filter((b) => b.sys !== 'SOLARIS');
    const b = rng.pick(far.length ? far : bodies);
    if (!b) return null;
    const subject = world.flags.finale === 'truce' ? 'an unregistered smuggling depot' : 'an Ashen Reach staging point';
    return {
      destination: { kind: 'point', id: `${b.id}:outpost`, sys: b.sys, near: b.id, name: `outpost near ${b.name}` },
      title: `Quiet look at ${b.name}`,
      description: `Traders report ${subject} near ${b.name}. Scan its three modules from outside the patrol ring. If you are seen, leave. Do not fire.`,
      params: { modules: 3, patrols: 3, detect: 70 },
      failure: [{ kind: 'detected', seconds: 2.5 }, { kind: 'weapons_fired' }],
      optional: [{ id: 'stealth_perfect', text: 'Never let the detection meter pass 50%', bonus: 200 }],
      required: [], recommended: ['sensors', 'cooling']
    };
  },
  racing(ctx) {
    const { rng, origin } = ctx;
    const gates = rng.int(6, 10);
    const name = rng.pick(['Relay Sprint', 'Ring Runner', 'Harbour Dash', 'Corridor Cup heat']);
    const course = [];
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < gates; i++) { x += rng.float(-70, 70); y += rng.float(-15, 15); z -= rng.float(40, 80); course.push([Math.round(x), Math.round(y), Math.round(z)]); }
    return {
      destination: origin,
      title: `${name} at ${origin.name}`,
      description: `A ${gates}-gate course laid out off ${origin.name}. The clock starts at the first gate and every gate buys time. Boost helps on the straights, but miss a gate and you double back.`,
      params: { course, radius: 11, timer: { start: 25, bonus: 9 } },
      failure: [{ kind: 'deadline', minutes: null }, { kind: 'left_area' }],
      optional: [{ id: 'no_boost', text: 'Finish without boost', bonus: 90 }, { id: 'under_time', text: 'Beat the posted time', bonus: 110 }],
      required: [], recommended: ['engines']
    };
  },
  escort(ctx) {
    const { rng, origin, docks } = ctx;
    const dest = rng.pick(docks.filter((d) => d.id !== origin.id && d.kind === 'station')) || rng.pick(docks.filter((d) => d.id !== origin.id));
    if (!dest) return null;
    const ship = rng.pick(['the ore barge Patient Gull', 'the tanker Low Lantern', 'the liner Saint Ottoline', 'the freighter Copper Moth']);
    return {
      destination: dest,
      title: `Escort ${ship.replace(/^the /, '')} to ${dest.name}`,
      description: `${ship[0].toUpperCase()}${ship.slice(1)} is heading for ${dest.name} and wants a wing. Stay within 38 km until she jumps or docks. Weapons are cleared only if someone else fires first.`,
      params: { keep: 380, speed: 9, ambushChance: ctx.world.flags.finale === 'truce' ? 0.15 : 0.45 },
      failure: [{ kind: 'escort_lost' }, { kind: 'left_area', seconds: 12 }],
      optional: [{ id: 'no_damage', text: 'The convoy takes no damage', bonus: 160 }],
      required: [], recommended: ['shield', 'hull']
    };
  },
  satellite_repair(ctx) {
    const { rng, bodies } = ctx;
    const b = rng.pick(bodies);
    if (!b) return null;
    const sat = rng.pick(['weather satellite', 'relay repeater', 'traffic beacon', 'ring-density probe']);
    return {
      destination: { kind: 'point', id: `${b.id}:satellite`, sys: b.sys, near: b.id, name: `${sat} over ${b.name}` },
      title: `Repair the ${sat} over ${b.name}`,
      description: `The ${sat} over ${b.name} has stopped reporting. Match its orbit, hold within 15 m at under 2 m/s relative for six seconds while the repair arm works, then confirm with a scan.`,
      params: { holdRange: 15, maxRelSpeed: 2, holdSeconds: 6 },
      failure: [{ kind: 'hull', min: 40 }, { kind: 'abandon' }],
      optional: [{ id: 'one_approach', text: 'Complete the hold on the first approach', bonus: 80 }],
      required: [], recommended: []
    };
  },
  exploration(ctx) {
    const { rng, bodies, world } = ctx;
    const visited = (world.player && world.player.visited) || [];
    const fresh = bodies.filter((b) => !visited.includes(b.id));
    const b = rng.pick(fresh.length ? fresh : bodies);
    if (!b) return null;
    return {
      destination: b,
      title: `Chart ${b.name}`,
      description: `The ${factionName(world, 'sanctum')} archive has nothing recent on ${b.name}. Fly there, take a full scan from close orbit and log anything unusual. ${fresh.length ? 'Nobody on your board has been there yet.' : 'Fresh eyes are worth paying for.'}`,
      params: { scanSeconds: 6, journal: true },
      failure: [{ kind: 'abandon' }],
      optional: [{ id: 'photo_bonus', text: 'Add a journal photo scoring 70+', bonus: 70 }],
      required: [], recommended: ['sensors', 'fuel']
    };
  }
};

function deliveryJob(ctx, fragile) {
  const { world, rng, origin, docks } = ctx;
  const goods = world.goods;
  const produced = (origin.src.produces || []).filter((g) => goods[g]);
  const options = [];
  for (const d of docks) {
    if (d.id === origin.id) continue;
    for (const g of produced) {
      const needed = (d.src.needs || []).includes(g);
      if (fragile ? goods[g].fragility >= 0.5 : goods[g].fragility < 0.5) options.push({ d, g, w: needed ? 3 : 1 });
    }
    if (fragile) for (const g of d.src.needs || []) if (goods[g] && goods[g].fragility >= 0.5 && !produced.includes(g)) options.push({ d, g, w: 1 });
  }
  const pick = rng.weighted(options, (o) => o.w);
  if (!pick) return null;
  const { d, g } = pick;
  const loads = fragile ? 1 : rng.int(1, 2);
  const cargo = { name: g, massT: goods[g].massT * loads, fragility: goods[g].fragility };
  const needed = (d.src.needs || []).includes(g);
  const w = world.conditions.weather[d.id];
  const why = needed
    ? (w === 'storm' ? `before the storm closes the pads` : `for its ${rng.pick(['next shift', 'rebuild', 'outbound convoy', 'maintenance cycle'])}`)
    : `to stock its ${rng.pick(['warehouse', 'trade hall', 'outbound freight'])}`;
  return {
    destination: d, cargo,
    title: `${g[0].toUpperCase()}${g.slice(1)} to ${d.name}`,
    description: `${d.name} ${needed ? 'is short on' : 'is buying'} ${g} ${why}. Carry ${cargo.massT} t from ${origin.name}.${fragile ? ' The crates are rated for gentle handling only: hard boosts, collisions and rough touchdowns damage them.' : ''}`,
    params: { landing: d.kind === 'base' },
    failure: fragile ? [{ kind: 'cargo_integrity', min: 0.4 }, { kind: 'hull', min: 20 }] : [{ kind: 'hull', min: 20 }, { kind: 'abandon' }],
    optional: [
      d.kind === 'base' ? { id: 'landing_grade_a', text: 'Touch down with grade A or better', bonus: 80 } : { id: 'clean_dock', text: 'Dock under 30 m/s with no contact', bonus: 60 },
      ...(fragile ? [{ id: 'intact', text: 'Deliver with cargo above 95%', bonus: 120 }] : [])
    ],
    required: [], recommended: fragile ? ['dampers'] : []
  };
}

/**
 * Generate one contract of `type`. Returns null when the world offers no sensible job of that type
 * (for example no asteroid field within reach). Deterministic for (world, type, seed).
 */
export function generateContract(world, type, seed) {
  const rng = createRng(seed);
  const origin = originLoc(world);
  const all = locations(world).filter((l) => withinJumpCap(world, origin, l));
  const ctx = {
    world, rng, origin,
    docks: all.filter((l) => l.kind === 'station' || l.kind === 'base'),
    bodies: all.filter((l) => l.kind === 'body'),
    fields: all.filter((l) => l.kind === 'field')
  };
  const job = BUILDERS[type] && BUILDERS[type](ctx);
  if (!job) return null;
  const destRes = resolveLocation(world, job.destination.kind === 'point' ? job.destination : refOf(job.destination));
  if (!destRes) return null;
  const route = routeOf(world, origin, destRes.nearLoc ? { ...destRes.nearLoc, kind: 'body' } : destRes);
  const risk = computeRisk(world, type, route, destRes.nearLoc || destRes, job.cargo || null);
  const rank = world.player.rank || 0;
  if (risk.score > RANK_RISK_CAP[rank]) return null;
  // Employer: the destination's faction for deliveries, the origin's otherwise; a person or a desk.
  const facId = (CONTRACT_TYPES[type].cargo || type === 'passengers') && destRes.faction ? destRes.faction : (origin.faction || 'traders');
  const rep = (world.player.reputation || {})[facId] || 0;
  const rw = computeReward({ type, route, risk: risk.score, cargo: job.cargo, rankIndex: rank, rep, variance: rng.next() });
  const expectedMinutes = estimateMinutes(route, type);
  const deadlineMinutes = job.deadlineFactor ? Math.round(expectedMinutes * job.deadlineFactor) : null;
  const failure = job.failure.map((f) => (f.kind === 'deadline' && f.minutes == null && type !== 'racing' ? { ...f, minutes: deadlineMinutes || Math.round(expectedMinutes * 2) } : f));
  const destRef = job.destination.kind === 'point' ? { kind: 'point', id: job.destination.id, sys: job.destination.sys, near: job.destination.near } : refOf(destRes);
  const id = `C${world.day}-${origin.id}-${(hashString(`${seed}|${type}`) % 46656).toString(36).padStart(3, '0')}`;
  return {
    id, version: SCHEMA_VERSION, type, rankIndex: rank,
    title: job.title,
    employer: { faction: facId, name: rng.chance(0.65) ? personName(rng) : `${factionName(world, facId)} dispatch` },
    origin: refOf(origin),
    destination: destRef,
    destinationName: job.destination.name || destRes.name,
    description: job.description,
    reward: { credits: rw.credits, xp: rw.xp, rep: { [facId]: rw.repGain } },
    risk,
    expectedMinutes,
    deadlineMinutes,
    requiredEquipment: job.required,
    recommendedEquipment: job.recommended,
    failureConditions: failure,
    optionalObjectives: job.optional,
    cargo: job.cargo || null,
    passengers: job.passengers || null,
    params: job.params
  };
}

/**
 * A contract board for the player's current dock. Same (seed, day, location, rank, flags) -> same board.
 * Guarantees: at most 2 of one type, at least one short peaceful job (<= 10 min, LOW risk) when possible.
 */
export function generateBoard(world, { count = 6 } = {}) {
  const origin = originLoc(world);
  const flagsKey = `${((world.flags && world.flags.done) || []).length}:${(world.flags && world.flags.finale) || '-'}`;
  const seed = `${world.seed}|${world.day}|${origin.id}|${world.player.rank || 0}|${flagsKey}`;
  const rng = createRng(seed);
  const types = availableTypes(world);
  const board = [], perType = {};
  let attempts = 0;
  while (board.length < count && attempts < count * 12) {
    attempts++;
    const type = rng.weighted(types, (t) => (perType[t] || 0) >= 2 ? 0 : (t === 'cargo' || t === 'fragile_cargo' ? 1.6 : 1));
    if (!type) break;
    const c = generateContract(world, type, `${seed}#${attempts}`);
    if (!c || board.some((b) => b.id === c.id || (b.type === c.type && b.destination.id === c.destination.id))) continue;
    board.push(c);
    perType[type] = (perType[type] || 0) + 1;
  }
  if (!board.some((c) => c.risk.level === 'LOW' && c.expectedMinutes <= 10)) {
    for (let i = 0; i < 20; i++) {
      const c = generateContract(world, rng.pick(['cargo', 'planetary_photography', 'survey', 'passengers']), `${seed}#short${i}`);
      if (c && c.risk.level === 'LOW' && c.expectedMinutes <= 10 && !board.some((b) => b.id === c.id)) {
        if (board.length >= count) board.pop();
        board.unshift(c);
        break;
      }
    }
  }
  return board;
}

// ------------------------------------------------------------------ the flagship contract

/** "The Azure Approach": the handcrafted delivery that the flagship journey runs. */
export const AZURE_APPROACH_CONTRACT = {
  id: 'FLAGSHIP-AZURE-APPROACH',
  version: SCHEMA_VERSION,
  handcrafted: true,
  type: 'fragile_cargo',
  rankIndex: 0,
  title: 'Buoy cores to Azure Deep Port',
  employer: { faction: 'harbour', name: 'Neve Castellan, Azure harbourmaster' },
  origin: { kind: 'station', id: 'kestrel', sys: 'SOLARIS' },
  destination: { kind: 'base', id: 'azure', sys: 'SOLARIS' },
  destinationName: 'Azure Deep Port',
  description: 'A storm front is building over the Azure Expanse and the port has lost four channel buoys. Fly six replacement buoy cores, with their calibrated gyros, from Kestrel Relay down to Pad 3 at Azure Deep Port before the weather closes in. Gyros do not like hard landings.',
  reward: { credits: 750, xp: 210, rep: { harbour: 6 } },
  risk: { score: 0.2, level: 'LOW', factors: ['storm front over the Azure Expanse', 'calibrated gyros in the crates'] },
  expectedMinutes: 10,
  deadlineMinutes: null,
  requiredEquipment: [],
  recommendedEquipment: ['dampers'],
  failureConditions: [{ kind: 'cargo_integrity', min: 0.4 }, { kind: 'hull', min: 20 }],
  optionalObjectives: [
    { id: 'landing_grade_a', text: 'Touch down with grade A or better', bonus: 80 },
    { id: 'hand_flown', text: 'Fly the approach corridor without descent assist', bonus: 100 },
    { id: 'intact', text: 'Deliver the gyros above 95% integrity', bonus: 120 }
  ],
  cargo: { name: 'navigation buoy cores', massT: 5, fragility: 0.6 },
  passengers: null,
  params: { landing: true, pad: 3, padRadius: 23, storm: 'distant', flagship: true }
};
