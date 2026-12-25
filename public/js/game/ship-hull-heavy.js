// Class hulls: NOVA (lifting-body wedge), TITAN (armoured brick), VOYAGER (sensor disc with solar wings).
// Metres, body frame +x right, +y up, -z forward.
import { THREE } from '../engine/three.js';
import { sideText } from './ship-glyphs.js';
import {
  beam, box, finGeometry, finText, glassCab, hatchOutline, hazardFrame, hullContext, instrumentPanel, lathe, merge,
  paneFrame, pod, prism, ribs, stationHull, wingBand, wingPanel,
} from './ship-parts.js';

const PI = Math.PI;

// ------------------------------------------------------------------ NOVA  18 / 14 / 4.0
// Chunky flat-sided lifting-body wedge: blunt shovel nose, flat belly, high aft deck, a faceted truck-cab windscreen,
// short low wings ending in engine nacelles that carry the fins, a dorsal docking collar and sensor dome.
export function buildNova(mats, cfg, reg) {
  const c = hullContext(mats, cfg, 'NOVA');
  const ST = [
    [-9.0, 1.15, -0.3, -0.75, 0.25], [-8.2, 1.65, 0.2, -1.0, 0.25], [-6.6, 2.1, 0.8, -1.15, 0.28],
    [-4.4, 2.4, 1.25, -1.2, 0.3], [-1.0, 2.55, 1.5, -1.2, 0.3], [4.0, 2.6, 1.62, -1.15, 0.3],
    [7.0, 2.5, 1.68, -1.1, 0.28], [7.8, 2.4, 1.62, -1.02, 0.28],
  ];
  c.add(stationHull(ST), mats.primary);
  // graphite lower hull: the belly flat between the chines
  const belly = ST.map(([z, w, , bot, ch]) => [w * (1 - ch) * 0.98, z, bot - 0.004, bot - 0.03]);
  c.add(prism([...belly.map(([x, z, a, b]) => [x, z, a, b]), ...belly.slice().reverse().map(([x, z, a, b]) => [-x, z, a, b])]), mats.graphite);
  // faceted truck-cab windscreen on the sloped foredeck, mullions on every facet edge, coaming inside
  const cab = glassCab([[-7.5, 1.25, 0.6, 0.25, 0.45], [-6.1, 1.6, 1.55, 0.55, 0.42], [-4.4, 1.55, 1.85, 1.0, 0.4], [-3.7, 1.35, 1.75, 1.2, 0.4]]);
  c.hide.push(c.add(cab.geo, mats.glass));
  c.add(paneFrame(cab.rings, { lines: [1, 2, 3, 4], hoops: [1, 2], skip: [5, 6, 7], w: 0.07 }), mats.anodised);
  c.eye = [0, 1.42, -5.0];
  instrumentPanel(c, c.eye, { width: 1.2, drop: 0.28 });
  // short low wings with root radiator panels, ending in the nacelles
  const wing = [[2.3, -1.4], [5.4, 2.4], [5.4, 5.6], [2.3, 6.3]];
  for (const m of [false, true]) {
    const s = m ? -1 : 1;
    c.add(wingPanel(wing, 0.5, 0.3, -0.75, m), mats.primary);
    c.add(box(1.3, 0.05, 2.4), mats.radiator, { p: [3.4 * s, -0.48, 3.9], r: [0, -0.2 * s, 0] });
    c.add(ribs(8, [1.2, 0.06, 0.05], [3.4 * s, -0.44, 2.85], [0, 0, 0.3]), mats.louvre);
  }
  // wingtip nacelles with intake lips and nozzle lips; a painted band on each
  const NX = 5.85, NY = -0.62;
  for (const s of [-1, 1]) {
    c.add(lathe([[0.5, 0.7], [0.66, 1.0], [0.74, 1.8], [0.74, 7.4], [0.66, 8.1]], 18, { capStart: true }), mats.secondary, { p: [NX * s, NY, 0] });
    c.add(lathe([[0.75, 3.0], [0.76, 3.35]], 18), mats.accent, { p: [NX * s, NY, 0] });
    c.add(lathe([[0.36, 0.72], [0.4, 0.9]], 18), mats.throat, { p: [NX * s, NY, 0] });
    if (cfg.wingtipStyle === 'winglets') {
      c.add(finGeometry([[0, 5.0], [0.8, 5.7], [0.8, 6.4], [0, 6.5]], [NX * s + 0.45 * s, NY - 0.55], s > 0 ? -0.6 : PI + 0.6, 0.1, 0.05), mats.secondary);
    }
  }
  for (const s of [-1, 1]) c.engines.push({ pos: [NX * s, NY, 9.0], radius: 0.6, len: 1.0, shape: 'petal', plumeLen: 5.5 });
  // fins: twin fins standing on the nacelles (default) or a single dorsal fin on the aft deck
  if (cfg.finStyle === 'single_dorsal') {
    const root = [0, 1.55];
    c.add(finGeometry([[0, 3.6], [1.05, 5.4], [1.05, 7.3], [0, 7.7]], root, PI / 2, 0.18, 0.08), mats.secondary);
    for (const s of [-1, 1]) { const t = finText(reg.short, root, PI / 2, 0.55, 6.3, s, 0.26, 0.09); if (t) c.add(t, mats.white); }
  } else {
    for (const s of [-1, 1]) {
      const a = s > 0 ? PI / 2 - 0.22 : PI / 2 + 0.22, root = [NX * s, NY + 0.66];
      c.add(finGeometry([[0, 4.4], [1.55, 6.0], [1.55, 7.5], [0, 8.0]], root, a, 0.16, 0.08), mats.secondary);
      const t = finText(reg.short, root, a, 0.75, 6.5, s, 0.28, 0.08);
      if (t) c.add(t, mats.white);
    }
  }
  // dorsal docking collar ring, ventral cargo hatch, aft cargo door, rescue arrow, ports, antennas
  c.add(new THREE.TorusGeometry(0.75, 0.13, 8, 28), mats.anodised, { p: [0, 1.56, -1.2], r: [PI / 2, 0, 0] });
  c.add(new THREE.CylinderGeometry(0.62, 0.62, 0.04, 24), mats.graphite, { p: [0, 1.57, -1.2] });
  c.add(hatchOutline(0, -1.24, 1.0, 2.2, 3.2), mats.graphite);
  c.add(box(2.6, 1.6, 0.04), mats.graphite, { p: [0, 0.3, 7.82] });
  c.add(hatchOutline(0, 0, 0, 2.3, 1.3, 0.05), mats.anodised, { p: [0, 0.3, 7.86], r: [PI / 2, 0, 0] });
  for (const s of [-1, 1]) {
    c.add(prism([[0, -0.25, 0.01, -0.01], [0.3, 0.25, 0.01, -0.01], [-0.3, 0.25, 0.01, -0.01]]), mats.hazardY, { p: [2.61 * s, -0.3, 1.2], r: [0, 0, PI / 2] });
    for (const t of sideText(cfg.shipName || '', { x: 2.47, y: 0.15, z: -3.2, height: 0.16, single: s })) c.add(t, mats.secondary);
  }
  c.add(box(0.18, 0.02, 0.18), mats.fuelPort, { p: [1.1, 1.53, 3.2] });
  c.add(box(0.18, 0.02, 0.18), mats.coolPort, { p: [-1.1, 1.53, 3.2] });
  c.add(box(0.03, 0.55, 0.03), mats.anodised, { p: [-0.7, 1.8, 5.0] });
  c.add(box(0.025, 0.22, 0.4), mats.anodised, { p: [0, -1.35, -2.4] });
  if (cfg.hullDetail === 'ribbed') c.add(ribs(4, [2.4, 0.06, 0.16], [0, 1.56, 1.2], [0, -0.005, 1.0]), mats.secondary);
  if (cfg.hullDetail === 'dorsal_spine') c.add(box(0.32, 0.22, 4.8), mats.secondary, { p: [0, 1.6, 3.0] });
  // equipment
  if (cfg.equipStyle === 'sensor_array') {
    c.add(new THREE.CylinderGeometry(0.08, 0.12, 0.5, 8), mats.anodised, { p: [0, 1.8, 2.2] });
    c.add(new THREE.SphereGeometry(0.5, 16, 10), mats.ceramic, { p: [0, 2.12, 2.2], s: [1, 0.62, 1] });
  } else if (cfg.equipStyle === 'drop_tanks') {
    for (const s of [-1, 1]) c.add(pod(0.32, 2.8), mats.secondary, { p: [3.9 * s, -1.25, 2.8] });
  } else if (cfg.equipStyle === 'shield_pylons') {
    for (const s of [-1, 1]) {
      c.add(box(0.26, 0.34, 2.0), mats.secondary, { p: [2.75 * s, 0.9, 4.4] });
      c.add(box(0.28, 0.06, 1.8), mats.accent, { p: [2.75 * s, 1.09, 4.4] });
    }
  }
  c.rcs = { quads: [
    { pos: [1.75, 0.1, -7.4], side: 1, front: true }, { pos: [-1.75, 0.1, -7.4], side: -1, front: true },
    { pos: [2.5, 0.5, 6.6], side: 1, front: false }, { pos: [-2.5, 0.5, 6.6], side: -1, front: false },
  ], k: 0.9 };
  c.nav = { port: [-NX - 0.62, NY, 2.0], starboard: [NX + 0.62, NY, 2.0], tail: [0, 1.62, 7.85], strobes: [[-NX, NY + 0.1, 8.15], [NX, NY + 0.1, 8.15]] };
  c.gear = { legs: [
    { p: [1.2, -1.05, -5.6], belly: -1.2, len: 2.0, fold: -1, pad: 0.34 },
    { p: [-1.2, -1.05, -5.6], belly: -1.2, len: 2.0, fold: -1, pad: 0.34 },
    { p: [1.75, -1.0, 3.4], belly: -1.16, len: 2.0, fold: 1, pad: 0.34, main: true },
    { p: [-1.75, -1.0, 3.4], belly: -1.16, len: 2.0, fold: 1, pad: 0.34, main: true },
  ], k: 1 };
  return c;
}

// ------------------------------------------------------------------ TITAN  42 / 20 / 10
export function buildTitan(mats, cfg, reg) {
  const c = hullContext(mats, cfg, 'TITAN');
  c.add(stationHull([
    [-21.0, 2.6, 0.6, -1.9, 0.5], [-19.5, 4.2, 1.3, -2.4, 0.45], [-17.0, 5.2, 1.7, -2.6, 0.35],
    [-10.0, 5.5, 1.8, -2.6, 0.3], [12.0, 5.5, 1.8, -2.6, 0.3], [15.2, 5.0, 1.6, -2.4, 0.3],
  ]), mats.primary);
  // bolted armour plates on the prow with fastener rows
  for (const s of [-1, 1]) {
    c.add(box(0.12, 2.6, 6.0), mats.secondary, { p: [5.55 * s, -0.5, -13.5] });
    const bolts = [];
    for (let i = 0; i < 24; i++) for (const y of [0.7, -1.7]) bolts.push([box(0.06, 0.08, 0.08), { p: [5.63 * s, y, -16.3 + i * 0.25] }]);
    c.add(merge(bolts), mats.anodised);
  }
  // stepped decks rising to the aft-dorsal bridge with a slit visor
  c.add(stationHull([[-8.0, 3.4, 2.2, 1.6, 0.2], [-6.0, 4.0, 2.8, 1.6, 0.2], [12.0, 4.0, 2.8, 1.6, 0.2]]), mats.primaryPlain);
  // The bridge block encloses the eye, so the cockpit view hides it and its visor and keeps the visor frame.
  const bridge = c.add(stationHull([[4.0, 2.6, 3.5, 2.6, 0.25], [5.0, 3.0, 3.85, 2.6, 0.2], [11.5, 3.0, 3.85, 2.6, 0.2]]), mats.secondary);
  const visor = c.add(box(4.6, 0.3, 0.06), mats.glass, { p: [0, 3.4, 4.47], r: [-0.62, 0, 0] });
  c.hide.push(bridge, visor);
  const vf = [];
  for (const x of [-2.3, -1.25, 1.25, 2.3]) vf.push([beam([x, 3.25, 4.25], [x, 3.6, 4.7], 0.09), {}]);
  vf.push([beam([-2.35, 3.25, 4.24], [2.35, 3.25, 4.24], 0.1), {}], [beam([-2.35, 3.62, 4.72], [2.35, 3.62, 4.72], 0.1), {}]);
  c.add(merge(vf), mats.anodised);
  c.eye = [0, 3.42, 5.05];
  instrumentPanel(c, c.eye, { width: 3.0, drop: 0.22 });
  c.add(new THREE.CylinderGeometry(0.06, 0.1, 0.7, 6), mats.anodised, { p: [0, 4.2, 9.5] });
  for (const t of sideText(cfg.shipName || '', { x: 3.02, y: 3.25, z: 8.0, height: 0.42 })) c.add(t, mats.hazardK);
  // two fanned dorsal radiator arrays, set edge-on
  for (const s of [-1, 1]) {
    const panels = [];
    for (const a of [0.12, 0.42, 0.72]) {
      const ang = s > 0 ? PI / 2 - a : PI / 2 + a;
      panels.push([box(1.15, 0.07, 8.0), { p: [2.2 * s + Math.cos(ang) * 0.58, 2.85 + Math.sin(ang) * 0.58, 1.0], r: [0, 0, ang] }]);
    }
    c.add(merge(panels), mats.radiator);
    c.add(box(0.4, 0.2, 8.4), mats.anodised, { p: [2.2 * s, 2.88, 1.0] });
  }
  // engine block with 2x2 bells and hazard chevrons
  c.add(box(9.0, 6.4, 3.6), mats.secondary, { p: [0, -0.4, 16.7] });
  const hz = hazardFrame(0, -0.4, 18.55, 9.0, 6.4, 0.12, 0.9);
  c.add(hz.yellow, mats.hazardY); c.add(hz.black, mats.hazardK);
  for (const [x, y] of [[-2.05, 1.2], [2.05, 1.2], [-2.05, -2.0], [2.05, -2.0]]) {
    c.engines.push({ pos: [x, y, 21.0], radius: 1.35, len: 2.5, shape: 'bell', plumeLen: 9 });
  }
  if (cfg.finStyle === 'x_fins') {
    const fins = [];
    for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const ang = Math.atan2(sy, sx);
      fins.push([finGeometry([[0, 15.4], [2.4, 16.6], [2.4, 18.0], [0, 18.4]], [4.4 * sx, -0.4 + 3.1 * sy], ang, 0.3, 0.14), {}]);
    }
    c.add(merge(fins), mats.primaryPlain);
  }
  // ventral spine with three standard containers and clamps
  c.add(box(2.0, 0.6, 24.0), mats.anodised, { p: [0, -2.9, 0] });
  [['#7A4A32', -9.0], ['#3A5068', -1.5], ['#6E7378', 6.0]].forEach(([col, z]) => {
    const m = new THREE.Material({ color: col, metalness: 0, roughness: 0.7 });
    c.add(box(2.6, 2.6, 6.0), m, { p: [0, -4.5, z] });
    c.add(ribs(9, [2.66, 2.4, 0.06], [0, -4.5, z - 2.6], [0, 0, 0.65]), m);
    c.add(box(2.9, 0.3, 0.4), mats.hazardY, { p: [0, -3.15, z - 2.6] });
    c.add(box(2.9, 0.3, 0.4), mats.hazardY, { p: [0, -3.15, z + 2.6] });
  });
  if (cfg.equipStyle === 'drop_tanks') for (const s of [-1, 1]) c.add(pod(0.9, 7.0), mats.ceramic, { p: [3.6 * s, -3.4, 2.0] });
  // stub delta wings
  for (const m of [false, true]) c.add(wingPanel([[5.4, -3.0], [10.0, 6.5], [10.0, 8.5], [5.4, 10.0]], 0.7, 0.25, -1.2, m), mats.primaryPlain);
  // docking ports port and starboard, with hazard collars and amber lights
  for (const s of [-1, 1]) {
    c.add(new THREE.CylinderGeometry(1.1, 1.1, 0.6, 20), mats.anodised, { p: [5.75 * s, -0.3, -4.0], r: [0, 0, PI / 2] });
    c.add(new THREE.TorusGeometry(1.1, 0.1, 6, 20), mats.hazardY, { p: [6.06 * s, -0.3, -4.0], r: [0, PI / 2, 0] });
    c.add(new THREE.SphereGeometry(0.12, 8, 6), mats.amber, { p: [6.06 * s, 1.0, -4.0] });
    for (const t of sideText(reg.short, { x: 5.62, y: -0.5, z: -13.5, height: 0.95, single: s })) c.add(t, mats.white); // on the prow plates
  }
  // six floodlights aimed at the hull
  for (const [x, y, z] of [[5.3, 1.9, -15], [-5.3, 1.9, -15], [4.1, 2.9, -2], [-4.1, 2.9, -2], [4.1, 2.9, 11.5], [-4.1, 2.9, 11.5]]) {
    c.add(box(0.4, 0.3, 0.4), mats.anodised, { p: [x, y + 0.15, z] });
    c.add(box(0.3, 0.05, 0.3), mats.flood, { p: [x, y + 0.31, z] });
  }
  c.add(hatchOutline(0, 1.82, -13.0, 3.0, 2.4, 0.06), mats.graphite);
  c.add(box(0.3, 0.03, 0.3), mats.fuelPort, { p: [2.5, 1.82, -8.5] });
  c.add(box(0.3, 0.03, 0.3), mats.coolPort, { p: [-2.5, 1.82, -8.5] });
  c.rcs = { quads: [
    { pos: [4.7, 1.0, -18.0], side: 1, front: true }, { pos: [-4.7, 1.0, -18.0], side: -1, front: true },
    { pos: [5.3, 1.0, 13.5], side: 1, front: false }, { pos: [-5.3, 1.0, 13.5], side: -1, front: false },
  ], k: 2.0 };
  c.nav = { port: [-10.05, -1.2, 7.5], starboard: [10.05, -1.2, 7.5], tail: [0, 3.0, 18.6], strobes: [[-10.0, -1.2, 8.4], [10.0, -1.2, 8.4]], beacon: [0, 4.6, 9.5] };
  c.navK = 2.0;
  // six legs with large pads; long enough to clear the containers
  c.gear = { legs: [-12.5, 0.0, 10.5].flatMap((z) => [1, -1].map((s) => ({ p: [3.6 * s, -2.1, z], belly: -2.6, len: 4.1, fold: -1, pad: 0.9, main: true }))), k: 2.2 };
  return c;
}

// ------------------------------------------------------------------ VOYAGER  24 / 26 / 5
// Long-range survey tender: an angular crew pod at the front of a long open truss, an asymmetric instrument spine
// slung under the starboard side, two accordion-folded solar arrays, paired cargo pods, xenon tanks and one ion engine.
export function buildVoyager(mats, cfg, reg) {
  const c = hullContext(mats, cfg, 'VOYAGER');
  // crew pod: faceted octagonal module, survey-orange rim band, docking collar behind it
  c.add(stationHull([[-12.0, 0.75, 0.25, -0.75, 0.4], [-11.2, 1.3, 0.55, -1.05, 0.35], [-8.4, 1.35, 0.6, -1.05, 0.35], [-7.4, 1.05, 0.45, -0.85, 0.35]]), mats.primary);
  c.add(stationHull([[-9.2, 1.37, 0.62, -1.07, 0.35], [-8.8, 1.37, 0.62, -1.07, 0.35]], { caps: false }), mats.accent);
  const cab = glassCab([[-11.6, 0.85, 0.5, 0.35, 0.45], [-10.7, 1.05, 1.32, 0.5, 0.42], [-9.5, 1.0, 1.45, 0.55, 0.4], [-9.0, 0.85, 1.32, 0.56, 0.4]]);
  c.hide.push(c.add(cab.geo, mats.glass));
  c.add(paneFrame(cab.rings, { lines: [1, 2, 3, 4], hoops: [1, 2], skip: [5, 6, 7], w: 0.06 }), mats.anodised);
  c.eye = [0, 0.95, -10.2];
  instrumentPanel(c, c.eye, { width: 0.9, drop: 0.24 });
  c.add(new THREE.TorusGeometry(0.72, 0.12, 8, 24), mats.anodised, { p: [0, 0, -7.25] });
  // long open truss spine with gold-foil equipment bays
  const truss = [];
  for (const [x, y] of [[0.6, 0.6], [-0.6, 0.6], [0.6, -0.6], [-0.6, -0.6]]) truss.push([box(0.14, 0.14, 14.0), { p: [x, y, 0.0] }]);
  for (let z = -6.6; z <= 6.6; z += 1.65) {
    truss.push([box(1.34, 0.1, 0.1), { p: [0, 0.6, z] }], [box(1.34, 0.1, 0.1), { p: [0, -0.6, z] }]);
    truss.push([box(0.1, 1.34, 0.1), { p: [0.6, 0, z] }], [box(0.1, 1.34, 0.1), { p: [-0.6, 0, z] }]);
    if (z < 6.6) truss.push([beam([0.6, 0.6, z], [0.6, -0.6, z + 1.65], 0.06), {}], [beam([-0.6, -0.6, z], [-0.6, 0.6, z + 1.65], 0.06), {}]);
  }
  c.add(merge(truss), mats.bareTi);
  c.add(box(1.0, 1.0, 2.4), mats.gold, { p: [0, 0, -2.6] });
  c.add(box(1.0, 1.0, 1.8), mats.gold, { p: [0, 0, 4.2] });
  // asymmetric instrument spine: a boxed boom under the starboard side with a multi-aperture head and blisters
  c.add(box(0.62, 0.48, 11.0), mats.secondary, { p: [1.15, -1.22, -4.8] });
  c.add(stationHull([[-12.3, 0.4, -0.95, -1.75, 0.3], [-11.4, 0.62, -0.75, -1.95, 0.3], [-10.0, 0.62, -0.75, -1.95, 0.3], [-9.6, 0.4, -0.95, -1.6, 0.3]]), mats.primaryPlain, { p: [1.05, 0, 0] });
  const ap = [];
  for (const [x, y, r] of [[0.85, -1.18, 0.2], [1.3, -1.18, 0.14], [0.85, -1.55, 0.12], [1.3, -1.6, 0.18]]) ap.push([new THREE.CylinderGeometry(r, r, 0.08, 14), { p: [x, y, -12.32], r: [PI / 2, 0, 0] }]);
  c.add(merge(ap), mats.throat);
  for (const [z, r] of [[-7.6, 0.34], [-5.6, 0.22], [-3.9, 0.28], [-1.6, 0.2]]) c.add(new THREE.SphereGeometry(r, 12, 8), mats.ceramic, { p: [1.42, -0.98, z], s: [1, 0.8, 1] });
  for (const z of [-6.6, -3.3, 0.0]) c.add(beam([0.6, -0.6, z], [1.05, -1.0, z], 0.08), mats.anodised);
  // cargo pods: a pair down the port side and a pair on the dorsal rail (the starboard side carries the instruments)
  for (const z of [-4.6, 2.2]) for (const [x, y] of [[-1.2, 0.25], [0, 1.12]]) {
    c.add(pod(0.5, 2.6), mats.ceramic, { p: [x, y, z] });
    c.add(lathe([[0.51, -0.2], [0.51, 0.2]], 16), mats.accent, { p: [x, y, z] });
  }
  // two accordion-folded solar arrays on a cross mast: dark cells on top, white radiators below, orange tip bands
  c.add(box(3.4, 0.36, 0.5), mats.primaryPlain, { p: [0, 0.0, -0.45] }); // array cross mast
  const XS = [1.6, 4.45, 7.3, 10.15, 13.0], YS = [0.0, 0.85, 0.0, 0.85, 0.0];
  for (const m of [false, true]) {
    const s = m ? -1 : 1;
    for (let i = 0; i < 4; i++) {
      const x0 = XS[i] + 0.04, x1 = XS[i + 1] - 0.04, ya = YS[i], yb = YS[i + 1];
      const y = (x) => ya + (yb - ya) * (x - XS[i]) / (XS[i + 1] - XS[i]);
      const pl = [[x0, -1.9], [x1, -1.9], [x1, 1.0], [x0, 1.0]];
      c.add(wingPanel(pl, 0.05, 0.05, (x) => y(x) + 0.03, m), mats.solar);
      c.add(wingPanel(pl, 0.05, 0.05, (x) => y(x) - 0.03, m), mats.ceramic);
      const cells = [];
      for (let k = 1; k < 3; k++) { const xx = x0 + (x1 - x0) * k / 3; cells.push([box(0.03, 0.012, 2.8), { p: [xx * s, y(xx) + 0.058, -0.45] }]); }
      c.add(merge(cells), mats.radiator);
      if (i < 3) c.add(new THREE.CylinderGeometry(0.06, 0.06, 3.0, 6), mats.anodised, { p: [XS[i + 1] * s, YS[i + 1], -0.45], r: [PI / 2, 0, 0] });
      else c.add(wingPanel([[12.3, -1.92], [x1 + 0.02, -1.92], [x1 + 0.02, 1.02], [12.3, 1.02]], 0.07, 0.07, (x) => y(x) + 0.03, m), mats.accent);
    }
    if (cfg.wingtipStyle === 'winglets') c.add(finGeometry([[0, -1.2], [0.7, -0.8], [0.7, 0.4], [0, 0.7]], [13.0 * s, 0.0], s > 0 ? PI / 2 - 0.2 : PI / 2 + 0.2, 0.06, 0.03), mats.primaryPlain);
  }
  // xenon tanks, hexagonal engine module, the single large ion nozzle, a dorsal radiator fin
  for (const s of [-1, 1]) c.add(new THREE.SphereGeometry(0.85, 16, 10), mats.gold, { p: [0.92 * s, 0, 6.3] });
  c.add(stationHull([[7.2, 1.0, 0.9, -0.9, 0.42], [8.0, 1.25, 1.15, -1.15, 0.42], [10.4, 1.25, 1.15, -1.15, 0.42], [10.9, 1.0, 0.9, -0.9, 0.42]]), mats.primaryPlain);
  c.add(stationHull([[8.6, 1.27, 1.17, -1.17, 0.42], [9.0, 1.27, 1.17, -1.17, 0.42]], { caps: false }), mats.accent);
  c.engines.push({ pos: [0, 0, 12.0], radius: 0.95, len: 1.3, shape: 'bell', plumeLen: 7 });
  c.add(finGeometry([[0, 8.0], [1.45, 8.8], [1.45, 10.2], [0, 10.6]], [0, 1.12], PI / 2, 0.1, 0.05), mats.radiator);
  for (const s of [-1, 1]) {
    for (const t of sideText(reg.short, { x: 1.27, y: -0.1, z: 9.6, height: 0.3, single: s })) c.add(t, mats.hazardK);
    for (const t of sideText(cfg.shipName || '', { x: 1.37, y: -0.4, z: -10.0, height: 0.11, single: s })) c.add(t, mats.hazardK);
  }
  // high-gain dish on a gimballed mast, offset to starboard
  if (cfg.equipStyle !== 'none') {
    c.add(new THREE.CylinderGeometry(0.08, 0.11, 1.2, 8), mats.anodised, { p: [0.4, 1.2, 4.4] });
    c.add(new THREE.SphereGeometry(0.18, 10, 8), mats.anodised, { p: [0.4, 1.85, 4.4] });
    c.add(lathe([[0.06, 0.0], [0.6, 0.07], [1.05, 0.2], [1.4, 0.36]], 28, { axis: 'y', inward: true }), mats.ceramic, { p: [0.4, 1.95, 4.4], r: [-0.5, 0, 0.25] });
    c.add(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 6), mats.bareTi, { p: [0.4, 2.4, 4.15], r: [-0.5, 0, 0.25] });
  }
  // 6 m magnetometer boom off the port side
  const bd = [-0.9, 0.08, 0.42], bl = Math.hypot(...bd), u = bd.map((q) => q / bl), b0 = [-0.7, 0.3, 5.0];
  const boom = new THREE.Group();
  boom.position.set(...b0); boom.rotation.set(0, Math.atan2(u[0], u[2]), 0);
  const inner = new THREE.Group(); inner.rotation.x = -Math.asin(u[1]); boom.add(inner);
  const bm = (geo, mat, z) => { const m = new THREE.Mesh(geo, mat); m.position.z = z; m.rotation.x = PI / 2; inner.add(m); };
  bm(new THREE.CylinderGeometry(0.045, 0.06, 6.0, 6), mats.bareTi, 3.0);
  for (const z of [1.5, 3.0, 4.5]) bm(new THREE.CylinderGeometry(0.08, 0.08, 0.1, 8), mats.anodised, z);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), mats.white); bulb.position.z = 6.05; inner.add(bulb);
  c.g.add(boom);
  // gear pods under the array mast
  for (const s of [-1, 1]) c.add(box(0.62, 0.6, 2.9), mats.secondary, { p: [1.25 * s, -0.75, 1.0] });
  c.rcs = { quads: [
    { pos: [1.3, 0.2, -11.0], side: 1, front: true }, { pos: [-1.3, 0.2, -11.0], side: -1, front: true },
    { pos: [1.3, 0.0, 10.0], side: 1, front: false }, { pos: [-1.3, 0.0, 10.0], side: -1, front: false },
  ], k: 0.9 };
  c.nav = { port: [-13.05, 0.0, -0.2], starboard: [13.05, 0.0, -0.2], tail: [0, 2.62, 10.0], strobes: [[-13.0, 0.0, 0.5], [13.0, 0.0, 0.5]] };
  c.gear = { legs: [
    { p: [-0.9, -0.9, -10.4], belly: -1.05, len: 2.25, fold: -1, pad: 0.3 },
    { p: [1.05, -1.85, -10.8], belly: -1.95, len: 1.3, fold: -1, pad: 0.3 },
    { p: [1.25, -0.95, 1.6], belly: -1.05, len: 2.2, fold: 1, pad: 0.34, main: true },
    { p: [-1.25, -0.95, 1.6], belly: -1.05, len: 2.2, fold: 1, pad: 0.34, main: true },
  ], k: 1 };
  return c;
}
