// Class hulls: WRAITH (forward-swept arrowhead), PHANTOM (faceted lambda), SPECTRE (needle through a ring).
// Metres, body frame +x right, +y up, -z forward.
import { THREE } from '../engine/three.js';
import { textGeometry, sideText } from './ship-glyphs.js';
import {
  box, canopyFrame, checkerTargets, finGeometry, finText, hullContext, instrumentPanel, lathe, loft, merge, pod, prism,
  ribs, stationHull, wingBand, wingPanel,
} from './ship-parts.js';

const PI = Math.PI;

// ------------------------------------------------------------------ WRAITH  14 / 11 / 3.2
// Slim needle fuselage with hard chines, bubble canopy well forward, forward-swept wings with canards, two nozzles touching.
export function buildWraith(mats, cfg, reg) {
  const c = hullContext(mats, cfg, 'WRAITH');
  c.add(stationHull([
    [-7.0, 0.04, 0.02, -0.02, 0.3], [-5.9, 0.3, 0.16, -0.18, 0.55], [-4.5, 0.56, 0.36, -0.36, 0.5],
    [-2.9, 0.74, 0.52, -0.48, 0.45], [-0.8, 0.86, 0.58, -0.54, 0.4], [1.8, 0.94, 0.56, -0.54, 0.35],
    [4.3, 1.0, 0.5, -0.52, 0.35], [5.9, 0.96, 0.46, -0.5, 0.35],
  ]), mats.primary);
  // graphite belly plate (two-tone livery)
  c.add(prism([[0.3, -5.0, -0.36, -0.4], [0.6, -2.0, -0.53, -0.56], [0.68, 4.5, -0.53, -0.56], [-0.68, 4.5, -0.53, -0.56], [-0.6, -2.0, -0.53, -0.56], [-0.3, -5.0, -0.36, -0.4]]), mats.graphite);
  // teardrop bubble canopy, mullions and the instrument coaming inside
  const glass = c.add(new THREE.SphereGeometry(1, 22, 14), mats.glass, { p: [0, 0.6, -3.0], s: [0.5, 0.46, 1.6] });
  c.hide.push(glass);
  c.add(canopyFrame(0, 0.6, -3.0, 0.5, 0.46, 1.6, [0.55], { spine: false, sills: true, sillY: 0.05 }), mats.anodised);
  c.eye = [0, 0.86, -2.85];
  instrumentPanel(c, c.eye, { width: 0.6, drop: 0.24 });
  c.add(new THREE.SphereGeometry(0.24, 12, 8), mats.graphite, { p: [0, -0.4, -4.7], s: [1, 0.55, 1.7] }); // chin sensor blister

  // thin forward-swept wings (tips well ahead of the roots), canards, survey-orange tip bands
  const wing = [[0.9, 1.4], [5.5, -1.0], [5.5, -0.1], [0.9, 4.4]];
  const canard = [[0.7, -4.4], [2.2, -3.7], [2.2, -3.3], [0.7, -3.25]];
  for (const m of [false, true]) {
    c.add(wingPanel(wing, 0.2, 0.06, -0.16, m), mats.primaryPlain);
    c.add(wingPanel(canard, 0.09, 0.04, 0.02, m), mats.primaryPlain);
    const s = m ? -1 : 1;
    c.add(wingBand([[4.6 * s, -0.53], [5.5 * s, -1.0], [5.5 * s, -0.1], [4.6 * s, 0.37]], -0.16 + 0.035), mats.accent);
  }
  // short swept twin tails, canted out hard, with registration and squadron chevron
  const fin = [[0, 4.4], [2.15, 5.9], [2.15, 6.75], [0, 6.6]], cant = 0.45;
  for (const s of [-1, 1]) {
    const a = s > 0 ? PI / 2 - cant : PI / 2 + cant, root = [0.72 * s, 0.42];
    c.add(finGeometry(fin, root, a, 0.13, 0.05), mats.secondary);
    const t = finText(reg.short, root, a, 0.9, 5.75, s, 0.27, 0.055);
    if (t) c.add(t, mats.white);
    const chev = finText('-', root, a, 1.5, 6.1, s, 0.45, 0.05);
    if (chev) c.add(chev, mats.accent);
  }
  // cooling louvre boxes where intakes used to be
  if (cfg.hullDetail !== 'smooth_ceramic') {
    for (const s of [-1, 1]) {
      c.add(box(0.3, 0.42, 2.6), mats.graphite, { p: [0.98 * s, -0.2, 0.4] });
      c.add(ribs(7, [0.05, 0.32, 0.08], [1.14 * s, -0.2, -0.65], [0, 0, 0.35]), mats.louvre);
    }
  }
  if (cfg.hullDetail === 'ribbed') c.add(ribs(5, [0.9, 0.05, 0.1], [0, 0.62, -0.6], [0, -0.01, 0.9]), mats.secondary);
  if (cfg.wingtipStyle === 'laser_pods') {
    for (const s of [-1, 1]) {
      c.add(pod(0.12, 2.3), mats.anodised, { p: [5.55 * s, -0.16, -0.7] });
      c.add(new THREE.CylinderGeometry(0.035, 0.035, 0.6, 6), mats.bareTi, { p: [5.55 * s, -0.16, -2.1], r: [PI / 2, 0, 0] });
    }
  }
  if (cfg.equipStyle === 'drop_tanks') for (const s of [-1, 1]) c.add(pod(0.24, 2.4), mats.secondary, { p: [2.8 * s, -0.52, 1.6] });
  // fuel / coolant ports, antennas, name
  c.add(box(0.12, 0.02, 0.12), mats.fuelPort, { p: [0.45, 0.55, 2.4] });
  c.add(box(0.12, 0.02, 0.12), mats.coolPort, { p: [-0.45, 0.55, 2.4] });
  c.add(box(0.03, 0.38, 0.03), mats.anodised, { p: [0.0, 0.76, 1.4] });
  c.add(box(0.02, 0.16, 0.3), mats.anodised, { p: [0.0, -0.62, 0.8] });
  for (const t of sideText(cfg.shipName || '', { x: 0.78, y: 0.05, z: -2.0, height: 0.1 })) c.add(t, mats.secondary);

  for (const x of [-0.5, 0.5]) c.engines.push({ pos: [x, -0.02, 7.0], radius: 0.47, len: 1.3, shape: 'petal', plumeLen: 4.5 });
  c.rcs = { quads: [
    { pos: [0.5, 0.05, -4.5], side: 1, front: true }, { pos: [-0.5, 0.05, -4.5], side: -1, front: true },
    { pos: [1.05, 0.12, 5.0], side: 1, front: false }, { pos: [-1.05, 0.12, 5.0], side: -1, front: false },
  ], k: 0.65 };
  c.nav = { port: [-5.55, -0.16, -0.75], starboard: [5.55, -0.16, -0.75], tail: [0, 0.48, 6.0], strobes: [[-5.5, -0.16, -0.15], [5.5, -0.16, -0.15]] };
  c.navK = 0.8;
  c.gear = { legs: [
    { p: [0, -0.32, -4.0], belly: -0.46, len: 1.6, fold: -1, pad: 0.15 },
    { p: [0.62, -0.42, 2.0], belly: -0.56, len: 1.6, fold: 1, pad: 0.2, main: true },
    { p: [-0.62, -0.42, 2.0], belly: -0.56, len: 1.6, fold: 1, pad: 0.2, main: true },
  ], k: 0.8 };
  return c;
}

// ------------------------------------------------------------------ PHANTOM  15 / 13 / 2.2
// Low-observable, but blended rather than faceted: a smooth lens body with a knife-edge chine and a long beak, a
// cranked double-delta wing with a W trailing edge, a dorsal spine hump, a slit canopy and slot exhausts buried behind it.
// Tailless by default; the optional fins are small and canted inward.
export function buildPhantom(mats, cfg, reg) {
  const c = hullContext(mats, cfg, 'PHANTOM');
  c.add(loft([
    lensRing(-7.5, 0.05, 0.03, 0.03), lensRing(-6.2, 0.5, 0.24, 0.14), lensRing(-4.5, 1.1, 0.5, 0.3),
    lensRing(-2.4, 1.65, 0.8, 0.46), lensRing(0.0, 2.05, 1.0, 0.58), lensRing(2.6, 2.25, 1.0, 0.6),
    lensRing(4.8, 2.15, 0.84, 0.48), lensRing(6.6, 1.55, 0.48, 0.28), lensRing(7.4, 0.9, 0.22, 0.12),
  ], { smooth: true }), mats.primary);
  // cranked double delta: steep strake, 48 deg outer leading edge, tip cut parallel to the flow, W trailing edge
  const wing = [[1.0, -4.6], [2.6, -0.4], [6.5, 3.8], [6.5, 4.45], [4.3, 3.35], [2.5, 5.6], [1.3, 5.1]];
  const droop = (x) => -0.13 * Math.max(0, Math.abs(x) - 2.6); // manta anhedral outboard of the crank
  for (const m of [false, true]) c.add(wingPanel(wing, 0.34, 0.06, droop, m), mats.primary);
  // W-notched beavertail between the exhausts
  c.add(prism([[-1.7, 5.5, 0.1, -0.08], [1.7, 5.5, 0.1, -0.08], [1.25, 7.5, 0.04, -0.04], [0, 6.85, 0.06, -0.06], [-1.25, 7.5, 0.04, -0.04]]), mats.primary);
  // dorsal spine hump running back from the canopy
  c.add(lathe([[0.02, -1.2], [0.5, 0.0], [0.72, 1.8], [0.66, 3.6], [0.3, 5.0], [0.02, 5.4]], 16), mats.primary, { p: [0, 0.92, 0], s: [1, 0.82, 1] });
  // slit canopy: long, low and narrow with a gold thin-film tint, and its frame
  const glass = c.add(new THREE.SphereGeometry(1, 20, 12), mats.glass, { p: [0, 0.8, -2.75], s: [0.42, 0.36, 1.75] });
  c.hide.push(glass);
  c.add(canopyFrame(0, 0.8, -2.75, 0.42, 0.36, 1.75, [0.5], { spine: false, sills: true, sillY: 0.0 }), mats.charcoal);
  c.eye = [0, 1.0, -2.6];
  instrumentPanel(c, c.eye, { width: 0.55, drop: 0.24 });
  // optional fins: small, canted inward from the wing crank
  if (cfg.finStyle !== 'tailless') {
    const fin = [[0, 3.4], [0.9, 4.3], [0.9, 4.9], [0, 4.9]], cant = 0.55;
    for (const s of [-1, 1]) {
      const a = s > 0 ? PI / 2 + cant : PI / 2 - cant, root = [3.0 * s, 0.1 + droop(3.0)];
      c.add(finGeometry(fin, root, a, 0.1, 0.04), mats.primary);
      const t = finText(reg.short, root, a, 0.42, 4.35, -s, 0.1, 0.04);
      if (t) c.add(t, mats.lowVis);
    }
  }
  // registration on the wing tops, low-visibility grey
  for (const s of [-1, 1]) { const t = textGeometry(reg.short, { origin: [4.0 * s, 0.11 + droop(4.0), 2.4], right: [0, 0, -1], up: [-s, 0, 0], normal: [0, 1, 0], height: 0.16 }); if (t) c.add(t, mats.lowVis); }
  // sawtooth bay outlines and seams in low-visibility grey
  const saw = [];
  for (let i = 0; i < 6; i++) saw.push([box(0.035, 0.02, 0.42), { p: [-0.9 + i * 0.36, 0.62 - Math.abs(i - 2.5) * 0.02, -0.6], r: [0, 0.6 * (i % 2 ? 1 : -1), 0] }]);
  for (const s of [-1, 1]) saw.push([box(0.03, 0.02, 2.6), { p: [1.25 * s, 0.86, 2.2], r: [0, 0.12 * s, 0] }]);
  c.add(merge(saw), mats.lowVis);
  for (const t of sideText(cfg.shipName || '', { x: 1.62, y: 0.3, z: -2.2, height: 0.07 })) c.add(t, mats.lowVis);
  // buried slot exhausts recessed into the top deck behind the hump, under a lip
  for (const x of [-0.85, 0.85]) {
    c.engines.push({ pos: [x, 0.66, 5.5], radius: 0.3, len: 0.9, shape: 'slot', slotW: 1.05, slotH: 0.2, tilt: 0.12, plumeLen: 3.2 });
  }
  c.add(box(2.9, 0.1, 0.22), mats.charcoal, { p: [0, 0.62, 5.7] }); // lip
  c.rcs = { quads: [
    { pos: [0.85, 0.02, -4.4], side: 1, front: true }, { pos: [-0.85, 0.02, -4.4], side: -1, front: true },
    { pos: [1.9, 0.12, 5.4], side: 1, front: false }, { pos: [-1.9, 0.12, 5.4], side: -1, front: false },
  ], k: 0.6 };
  c.nav = { port: [-6.52, droop(6.5), 4.1], starboard: [6.52, droop(6.5), 4.1], tail: [0, 0.1, 7.3], strobes: [[-6.47, droop(6.5), 4.35], [6.47, droop(6.5), 4.35]] };
  c.navK = 0.7;
  c.gear = { legs: [
    { p: [0, -0.25, -3.4], belly: -0.38, len: 1.7, fold: -1, pad: 0.15 },
    { p: [1.2, -0.32, 2.2], belly: -0.46, len: 1.7, fold: 1, pad: 0.21, main: true },
    { p: [-1.2, -0.32, 2.2], belly: -0.46, len: 1.7, fold: 1, pad: 0.21, main: true },
  ], k: 0.8 };
  return c;
}

/** Lens section with a knife-edge chine at mid-height: top and bottom arcs meet at x = +/-w (y = 0). */
function lensRing(z, w, top, bot, n = 9) {
  const pts = [], f = (u) => Math.pow(Math.max(0, 1 - u * u), 0.7);
  for (let i = 0; i < n; i++) { const u = 1 - (2 * i) / (n - 1); pts.push([w * u, top * f(u), z]); }
  for (let i = 1; i < n - 1; i++) { const u = -1 + (2 * i) / (n - 1); pts.push([w * u, -bot * f(u), z]); }
  return pts;
}

// ------------------------------------------------------------------ SPECTRE  22 / 9 / 9
export function buildSpectre(mats, cfg, reg) {
  const c = hullContext(mats, cfg, 'SPECTRE');
  // polished titanium nose spike and pitot boom
  c.add(lathe([[0.03, -9.9], [0.25, -8.6], [0.48, -6.6], [0.62, -5.95]], 18), mats.bareTi);
  c.add(new THREE.CylinderGeometry(0.035, 0.05, 1.3, 6), mats.bareTi, { p: [0, 0, -10.5], r: [PI / 2, 0, 0] });
  c.add(new THREE.CylinderGeometry(0.07, 0.07, 0.12, 8), mats.anodised, { p: [0, 0, -10.0], r: [PI / 2, 0, 0] });
  // white fuselage
  const fus = c.add(lathe([[0.62, -6.0], [0.86, -4.0], [0.95, -1.0], [0.95, 4.0], [0.86, 7.6], [0.74, 9.7]], 22), mats.primary);
  fus.scale.set(1, 0.88, 1);
  // calibration bands
  for (const z of [8.3, 8.75]) c.add(lathe([[0.84, z], [0.83, z + 0.22]], 22), mats.hazardK, { s: [1.012, 0.89, 1] });
  // canopy
  c.hide.push(c.add(new THREE.SphereGeometry(1, 20, 12), mats.glass, { p: [0, 0.72, -2.8], s: [0.44, 0.46, 1.5] }));
  c.add(canopyFrame(0, 0.72, -2.8, 0.44, 0.46, 1.5, [0.55], { spine: false, sills: true, sillY: 0.1 }), mats.anodised);
  c.eye = [0, 1.04, -2.65];
  instrumentPanel(c, c.eye, { width: 0.5, drop: 0.22 });
  // twin forward rails with the energy core recessed between them (dim conduit)
  for (const s of [-1, 1]) {
    c.add(prism([[0.44 * s, -8.6, 0.12, -0.14], [0.66 * s, -8.0, 0.16, -0.18], [0.66 * s, -2.6, 0.16, -0.18], [0.44 * s, -2.6, 0.16, -0.18]]), mats.secondary);
  }
  const core = cfg.hullDetail === 'dorsal_spine' ? mats.conduit : mats.anodised;
  c.add(new THREE.CylinderGeometry(0.13, 0.13, 4.8, 10), core, { p: [0, -0.02, -5.4], r: [PI / 2, 0, 0] });
  if (core === mats.conduit) c.extras.conduit = mats.conduit;
  // single tall dorsal fin with registration
  const fin = [[0, 3.5], [3.55, 6.8], [3.55, 7.9], [0, 9.0]], froot = [0, 0.75];
  c.add(finGeometry(fin, froot, PI / 2, 0.2, 0.08), mats.primaryPlain);
  for (const s of [-1, 1]) {
    const t = finText(reg.short, froot, PI / 2, 1.0, 7.3, s, 0.34, 0.1);
    if (t) c.add(t, mats.hazardK);
  }
  // delta winglets
  const wl = [[0.8, 2.6], [2.5, 5.6], [2.5, 6.4], [0.8, 6.9]];
  for (const m of [false, true]) {
    c.add(wingPanel(wl, 0.18, 0.06, -0.15, m), mats.primary);
    if (cfg.wingtipStyle === 'vortex_fins') {
      const s = m ? -1 : 1;
      c.add(finGeometry([[0, 5.5], [0.55, 6.0], [0.55, 6.4], [0, 6.4]], [2.5 * s, -0.15], s > 0 ? PI / 2 - 0.4 : PI / 2 + 0.4, 0.06, 0.03), mats.secondary);
      c.add(finGeometry([[0, 5.5], [0.45, 6.0], [0.45, 6.4], [0, 6.4]], [2.5 * s, -0.15], s > 0 ? -PI / 2 + 0.4 : -PI / 2 - 0.4, 0.06, 0.03), mats.secondary);
    }
  }
  // ring cowl (diameter 40 % of length) on four struts; gold foil on the inner face
  const rz = 6.0;
  // thin aerofoil-section cowl: outer skin in white, gold foil on the inner face
  c.add(lathe([[4.2, rz - 0.85], [4.42, rz - 0.7], [4.5, rz + 0.1], [4.42, rz + 0.9], [4.2, rz + 0.8]], 48), mats.primaryPlain);
  c.add(lathe([[4.2, rz - 0.85], [4.12, rz], [4.2, rz + 0.8]], 48, { inward: true }), mats.ringInner);
  c.extras.ringInner = mats.ringInner;
  const struts = [];
  for (const a of [PI / 4, 3 * PI / 4, 5 * PI / 4, 7 * PI / 4]) {
    struts.push([box(3.3, 0.14, 0.9), { p: [Math.cos(a) * 2.5, Math.sin(a) * 2.5, rz + 0.05], r: [0, 0, a] }]);
  }
  c.add(merge(struts), mats.bareTi);
  // photogrammetry targets on the ring and fin
  const targets = [];
  for (const a of [0, PI / 2, PI, 1.5 * PI]) {
    const n = [Math.cos(a), Math.sin(a), 0];
    targets.push({ origin: [n[0] * 4.49, n[1] * 4.49, rz - 0.35], right: [-Math.sin(a), Math.cos(a), 0], up: [0, 0, 1], normal: n, size: 0.5 });
  }
  for (const s of [-1, 1]) targets.push({ origin: [0.1 * s, 2.6, 6.4], right: [0, 0, -s], up: [0, 1, 0], normal: [s, 0, 0], size: 0.4 });
  const ck = checkerTargets(targets);
  c.add(ck.black, mats.hazardK); c.add(ck.white, mats.white);
  for (const t of sideText('EXPERIMENTAL', { x: 0.84, y: -0.15, z: 1.5, height: 0.12 })) c.add(t, mats.hazardK);
  for (const t of sideText(cfg.shipName || '', { x: 0.87, y: 0.28, z: -0.6, height: 0.1 })) c.add(t, mats.secondary);
  // keel fairing that stows the long nose leg
  c.add(prism([[0.25, -6.2, -0.7, -1.32], [0.3, -5.0, -0.7, -1.38], [0.3, 0.2, -0.7, -1.38], [-0.3, 0.2, -0.7, -1.38], [-0.3, -5.0, -0.7, -1.38], [-0.25, -6.2, -0.7, -1.32]]), mats.secondary);
  c.add(new THREE.CylinderGeometry(0.02, 0.02, 0.6, 5), mats.anodised, { p: [0, 0.98, 1.0] });

  c.engines.push({ pos: [0, 0, 11.0], radius: 0.7, len: 1.4, shape: 'bell', plumeLen: 6 });
  c.add(new THREE.CylinderGeometry(0.8, 0.74, 1.4, 20), mats.anodised, { p: [0, 0, 10.0], r: [PI / 2, 0, 0] });
  c.rcs = { quads: [
    { pos: [0.6, 0.3, -5.0], side: 1, front: true }, { pos: [-0.6, 0.3, -5.0], side: -1, front: true },
    { pos: [0.78, 0.3, 8.6], side: 1, front: false }, { pos: [-0.78, 0.3, 8.6], side: -1, front: false },
  ], k: 0.65 };
  c.nav = { port: [-4.52, 0, rz + 0.2], starboard: [4.52, 0, rz + 0.2], tail: [0, 4.3, 7.95], strobes: [[0, 4.53, rz + 0.2], [0, -4.53, rz + 0.2]] };
  c.navK = 0.9;
  // mains on the ring's lowest arc, long nose leg from the keel (the ring sets the ground clearance)
  c.gear = { legs: [
    { p: [0, -1.06, -4.6], belly: -1.38, len: 4.45, fold: -1, pad: 0.18 },
    { p: [1.2, -4.0, 6.65], belly: -4.29, len: 1.5, fold: 1, pad: 0.22, main: true },
    { p: [-1.2, -4.0, 6.65], belly: -4.29, len: 1.5, fold: 1, pad: 0.22, main: true },
  ], k: 0.8 };
  return c;
}
