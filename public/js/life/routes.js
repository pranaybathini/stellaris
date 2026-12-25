// Route plans for civilian traffic, in each site's local frame (metres). Pure: builds plain leg lists.
//
// Station frame (Kestrel Relay, Amber Gate; world-station.js): origin at the hangar bay centre, bay mouth toward -Z,
// docking ports D1 (+X) and D2 (-X) at the end of 120 m arms, collars facing -Z, amber arrival lanes straight out
// along -Z from each port, the white departure lane (the player's) straight out of the bay along x = 0.
// Base frame (Azure Deep Port; world-pads.js): origin on the sea surface, +Y up, ships approach from +Z, pads AZ-1..4
// at x = -105, -35, 35, 105 on 18 m decks. Pad 3 is the tower's pad for the player, so traffic uses 1, 2 and 4.
//
// A plan is a list of legs: 'path' (polyline with a linear speed profile v0 -> v1 over its length), 'hold' (loiter
// on a circle until a slot is free), 'wait' (stationary) and 'end'. Legs carry a phase and an activity line.
import { CLASSES } from './fleet.js';

export const STATION = { portX: 176, collarZ: -17.5, laneEndZ: -2600, mouthZ: -60 };
export const AZURE_PADS = [{ n: 1, x: -105 }, { n: 2, x: -35 }, { n: 4, x: 105 }];
export const AZURE_DECK = 18;
export const ANCHORAGES = [[-4200, -1500, -7000], [4600, 1800, -8200], [-1500, 2800, -10800]];

/** Path leg through points [[x,y,z],...]. opts: { phase, activity, avoid (0|1), reverse, level, release, fromHere } */
export function pathLeg(points, v0, v1, opts = {}) {
  const n = points.length, pts = new Float64Array(n * 3), cum = new Float64Array(n);
  for (let i = 0; i < n; i++) { pts[i * 3] = points[i][0]; pts[i * 3 + 1] = points[i][1]; pts[i * 3 + 2] = points[i][2]; }
  const leg = { kind: 'path', n, pts, cum, len: 0, v0, v1, phase: opts.phase || 'TRANSIT', activity: opts.activity || '',
    avoid: opts.avoid === undefined ? 1 : opts.avoid, reverse: !!opts.reverse, level: !!opts.level,
    release: opts.release || null, fromHere: opts.fromHere !== false };
  measure(leg);
  return leg;
}
/** Recompute cumulative lengths (after pts[0] was moved to the vessel's position). */
export function measure(leg) {
  const p = leg.pts; leg.cum[0] = 0;
  for (let i = 1; i < leg.n; i++) {
    const dx = p[i * 3] - p[i * 3 - 3], dy = p[i * 3 + 1] - p[i * 3 - 2], dz = p[i * 3 + 2] - p[i * 3 - 1];
    leg.cum[i] = leg.cum[i - 1] + Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  leg.len = leg.cum[leg.n - 1];
  return leg;
}
export const holdLeg = (c, r, dir, minT, slot, activity) => ({ kind: 'hold', cx: c[0], cy: c[1], cz: c[2], r, dir, minT, slot, phase: 'HOLD', activity });
export const waitLeg = (dur, phase, activity, release = null) => ({ kind: 'wait', dur, phase, activity, release });
export const endLeg = () => ({ kind: 'end' });

const PORTS = { D1: 1, D2: -1 };

/** Inbound from far away, hold for a port, dock nose-first at the collar, wait, back out and leave. */
export function stationDockingPlan(rng, cls, site, port, holdIndex, ident) {
  const C = CLASSES[cls], sx = PORTS[port], px = sx * STATION.portX, half = C.lengthM / 2;
  const dockZ = STATION.collarZ - half - 3;
  const v = C.speed, stationName = site === 'amber' ? 'Amber Gate' : 'Kestrel';
  const far = [sx * rng.float(4000, 9000), rng.float(-3000, 3000), -rng.float(42000, 50000)];
  const hold = [sx * 1900, 500 + holdIndex * 160, -5600];
  const exit = [sx * rng.float(7000, 12000), -rng.float(1500, 4000), -rng.float(40000, 48000)];
  const slot = `${site}:${port}`;
  return [
    waitLeg(rng.float(0, 360), 'SPAWN', ''),
    pathLeg([far, [hold[0] - sx * 600, hold[1], hold[2] - 900]], v, 45, { phase: 'APPROACH', activity: `Inbound from ${ident.origin}` }),
    holdLeg(hold, 520, sx, rng.float(25, 60), slot, `Holding for port ${port}`),
    pathLeg([[0, 0, 0], [px, 0, STATION.laneEndZ], [px, 0, -900]], 45, 22, { phase: 'APPROACH', activity: `Cleared for port ${port}` }),
    pathLeg([[px, 0, -900], [px, 0, dockZ]], 22, 0.3, { phase: 'DOCKING', activity: `Docking at port ${port}`, avoid: 0, fromHere: false }),
    waitLeg(rng.float(90, 260), 'DOCKED', `Docked at ${stationName} port ${port}, ${cls === 'liner' ? 'boarding passengers' : cls === 'science' ? 'swapping crews' : 'unloading'}`),
    pathLeg([[px, 0, dockZ], [px, 0, -360]], 0.3, 9, { phase: 'UNDOCKING', activity: `Backing out of port ${port}`, avoid: 0, reverse: true, fromHere: false }),
    pathLeg([[px, 0, -360], [px + sx * 520, -380, -1500], exit], 9, v, { phase: 'DEPARTING', activity: `Departing for ${ident.destination}`, release: slot, fromHere: false }),
    endLeg(),
  ];
}

/** Bulk freighters do not fit a port: they come to an anchorage, sit while tugs work, and leave. */
export function anchoragePlan(rng, cls, site, k, ident) {
  const C = CLASSES[cls], a = ANCHORAGES[k % ANCHORAGES.length], s = Math.sign(a[0]) || 1;
  const far = [a[0] + s * rng.float(9000, 15000), a[1] + rng.float(-4000, 4000), -rng.float(50000, 58000)];
  const exit = [a[0] - s * rng.float(20000, 30000), a[1] + rng.float(-5000, 5000), -rng.float(50000, 60000)];
  const slot = `${site}:A${k % ANCHORAGES.length + 1}`;
  return [
    waitLeg(rng.float(0, 600), 'SPAWN', ''),
    pathLeg([far, [a[0] + s * 400, a[1], a[2] - 3000]], C.speed, 25, { phase: 'APPROACH', activity: `Inbound from ${ident.origin}` }),
    holdLeg([a[0] + s * 3000, a[1] + 1200, a[2] - 6000], 1600, s, 10, slot, 'Holding for the anchorage'),
    pathLeg([[0, 0, 0], [a[0], a[1], a[2] - 1600], a], 25, 0.3, { phase: 'ANCHORING', activity: `Taking anchorage A${k % ANCHORAGES.length + 1}` }),
    waitLeg(rng.float(300, 720), 'ANCHORED', `At anchor, tugs transferring cargo to ${site === 'amber' ? 'Amber Gate' : 'Kestrel'}`),
    pathLeg([a, [a[0], a[1], a[2] - 2500], exit], 0.3, C.speed, { phase: 'DEPARTING', activity: `Departing for ${ident.destination}`, release: slot, fromHere: false }),
    endLeg(),
  ];
}

/** Patrol cutter: in from far, three laps round the station well outside the lanes, out again. */
export function patrolPlan(rng, cls, site, centre, radius, alt, laps) {
  const C = CLASSES[cls], pts = [];
  for (let i = 0; i <= 12; i++) { const a = i / 12 * Math.PI * 2; pts.push([centre[0] + Math.cos(a) * radius, alt + Math.sin(a * 2) * radius * 0.12, centre[2] + Math.sin(a) * radius]); }
  const lap = pathLeg(pts, C.speed, C.speed, { phase: 'PATROL', activity: 'Patrolling the approaches', fromHere: false });
  const far = [centre[0] + radius * 6, alt + 2000, centre[2] - radius * 5];
  const plan = [waitLeg(rng.float(0, 200), 'SPAWN', ''), pathLeg([far, pts[0]], C.speed * 1.6, C.speed, { phase: 'APPROACH', activity: 'Joining the patrol circuit' })];
  for (let i = 0; i < laps; i++) plan.push(lap);
  plan.push(pathLeg([pts[pts.length - 1], [centre[0] - radius * 6, alt - 2000, centre[2] - radius * 5]], C.speed, C.speed * 1.6, { phase: 'DEPARTING', activity: 'Leaving the circuit', fromHere: false }), endLeg());
  return plan;
}

/**
 * Repair drone: a closed loop around the spine (r 60 m, clear of the tanks, dishes and the hab ring), with stops.
 * It ends where it starts, so recycling it is seamless.
 */
export function dronePlan(rng, cls, site, k) {
  const C = CLASSES[cls], r = 60 + k * 8, a0 = rng.float(0, Math.PI * 2), plan = [];
  const zlo = 90 + (k % 3) * 58, zhi = zlo + 50; // each drone works its own band of the spine
  const at = (a, z) => [Math.cos(a) * r, Math.sin(a) * r, z];
  let a = a0, z = rng.float(zlo, zhi);
  const start = at(a, z);
  for (let i = 0; i < 4; i++) {
    const last = i === 3;
    const a1 = last ? a0 : a + rng.float(0.8, 1.8) * (k % 2 ? -1 : 1), z1 = last ? start[2] : rng.float(zlo, zhi);
    const pts = [];
    for (let j = 0; j <= 6; j++) { const t = j / 6; pts.push(at(a + (a1 - a) * t, z + (z1 - z) * t)); }
    plan.push(pathLeg(pts, C.speed, C.speed * 0.5, { phase: 'WORKING', activity: 'Moving along the spine', fromHere: false }));
    plan.push(waitLeg(rng.float(15, 50), 'WORKING', rng.pick(['Inspecting hull plates', 'Re-sealing a seam', 'Checking a radiator joint', 'Replacing a marker lamp'])));
    a = a1; z = z1;
  }
  plan.push(endLeg());
  return plan;
}

/** Azure lander: in from the south-east sky, hold for a pad, final from +Z, land vertically, wait, lift, leave north. */
export function azureLandingPlan(rng, cls, pad, holdIndex, ident) {
  const C = CLASSES[cls], x = pad.x, deck = AZURE_DECK, hg = C.gearM || 3, sx = x >= 0 ? 1 : -1;
  const far = [x * 2 + sx * rng.float(2000, 6000), rng.float(3500, 6500), rng.float(17000, 22000)];
  const hold = [x + sx * 1900, 800 + holdIndex * 170, 6200];
  const exit = [x * 3 + sx * rng.float(3000, 8000), rng.float(7000, 9000), -rng.float(24000, 28000)];
  const slot = `azure:${pad.n}`;
  return [
    waitLeg(rng.float(0, 90), 'SPAWN', ''),
    pathLeg([far, [hold[0], hold[1] + 300, hold[2] + 2000]], C.speed, 60, { phase: 'APPROACH', activity: `Inbound from ${ident.origin}` }),
    holdLeg(hold, 620, -sx, rng.float(20, 50), slot, `Holding for pad AZ-${pad.n}`),
    pathLeg([[0, 0, 0], [x, 380, 2300], [x, 95, 520]], 60, 14, { phase: 'APPROACH', activity: `Cleared to land, pad AZ-${pad.n}` }),
    pathLeg([[x, 95, 520], [x, deck + 30, 0]], 14, 3, { phase: 'LANDING', activity: `Landing on pad AZ-${pad.n}`, avoid: 0, level: true, fromHere: false }),
    pathLeg([[x, deck + 30, 0], [x, deck + hg, 0]], 3, 0.3, { phase: 'LANDING', activity: `Touching down on pad AZ-${pad.n}`, avoid: 0, level: true, fromHere: false }),
    waitLeg(rng.float(200, 480), 'LANDED', `On pad AZ-${pad.n}, ${cls === 'hopper' ? 'loading containers' : 'boarding'}`),
    pathLeg([[x, deck + hg, 0], [x, deck + 85, 0]], 0.3, 8, { phase: 'LIFTOFF', activity: `Lifting off pad AZ-${pad.n}`, avoid: 0, level: true, fromHere: false }),
    pathLeg([[x, deck + 85, 0], [x * 1.3, 420, -900], [x * 2 + sx * 1500, 2600, -9000], exit], 8, C.speed, { phase: 'DEPARTING', activity: `Departing for ${ident.destination}`, release: slot, fromHere: false }),
    endLeg(),
  ];
}

/** Air patrol or survey circuit over the archipelago (base frame). */
export function azureCircuitPlan(rng, cls, radius, alt, laps, activity) {
  const C = CLASSES[cls], pts = [], cz = -200;
  for (let i = 0; i <= 16; i++) { const a = i / 16 * Math.PI * 2; pts.push([Math.cos(a) * radius, alt + Math.sin(a * 3) * 120, cz + Math.sin(a) * radius]); }
  const lap = pathLeg(pts, C.speed, C.speed, { phase: 'PATROL', activity, fromHere: false });
  const plan = [waitLeg(rng.float(0, 240), 'SPAWN', ''), pathLeg([[radius * 4, alt + 6000, 20000], pts[0]], C.speed * 1.5, C.speed, { phase: 'APPROACH', activity: 'Descending to the circuit' })];
  for (let i = 0; i < laps; i++) plan.push(lap);
  plan.push(pathLeg([pts[pts.length - 1], [-radius * 4, alt + 7000, -22000]], C.speed, C.speed * 1.5, { phase: 'DEPARTING', activity: 'Climbing out', fromHere: false }), endLeg());
  return plan;
}

/** One-off transit (events): from -> to at `speed`, optionally through `via`. */
export function transitPlan(from, to, speed, activity, via = null) {
  return [pathLeg(via ? [from, via, to] : [from, to], speed, speed, { phase: 'TRANSIT', activity, fromHere: false }), endLeg()];
}

/** The standing population per site: [class, plan kind, extra]. */
export const POPULATION = {
  kestrel: [
    ['bulk', 'anchor', 0], ['bulk', 'anchor', 1], ['freighter', 'dock'], ['freighter', 'dock'], ['freighter', 'dock'],
    ['liner', 'dock'], ['miner', 'dock'], ['miner', 'dock'], ['science', 'dock'], ['patrol', 'patrol'],
    ['drone', 'drone', 0], ['drone', 'drone', 1], ['drone', 'drone', 2],
  ],
  amber: [['bulk', 'anchor', 2], ['freighter', 'dock'], ['freighter', 'dock'], ['liner', 'dock'], ['patrol', 'patrol'], ['drone', 'drone', 0], ['drone', 'drone', 1]],
  azure: [['lander', 'pad'], ['lander', 'pad'], ['lander', 'pad'], ['hopper', 'pad'], ['hopper', 'pad'], ['patrol', 'airPatrol'], ['science', 'survey']],
};

/** Build the next plan for a vessel record ({ cls, site, kind, extra, id }). */
export function planFor(rng, v, ident) {
  const hi = v.stack | 0;
  switch (v.kind) {
    case 'dock': return stationDockingPlan(rng, v.cls, v.site, rng.chance(0.5) ? 'D1' : 'D2', hi, ident);
    case 'anchor': return anchoragePlan(rng, v.cls, v.site, v.extra | 0, ident);
    case 'patrol': return patrolPlan(rng, v.cls, v.site, [0, 0, -1800], 4200, rng.chance(0.5) ? 700 : -700, 3);
    case 'drone': return dronePlan(rng, v.cls, v.site, v.extra | 0);
    case 'pad': return azureLandingPlan(rng, v.cls, rng.pick(AZURE_PADS), hi, ident);
    case 'airPatrol': return azureCircuitPlan(rng, v.cls, 5200, 1700, 3, 'Harbour patrol over the archipelago');
    case 'survey': return azureCircuitPlan(rng, v.cls, 9000, 650, 2, 'Surveying the sea floor');
    default: return [waitLeg(60, 'SPAWN', ''), endLeg()];
  }
}
