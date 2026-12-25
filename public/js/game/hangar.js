// Orbital hangar as an industrial workshop: dark composite deck with painted pad markings,
// primer-steel pillars and trusses, catwalk, gantry crane, blast door with a window to space, work lights, consoles.
// No glowing floor grid, pad rings, door slit or volumetric cones. Static parts are merged per material.
import { THREE } from '../engine/three.js';
import { box, merge, toGeometry } from './ship-geometry.js';
import { textGeometry } from './ship-glyphs.js';

export const HANGAR_DECK_Y = -1.4; // render units; ships stand on their gear at this height
// One presentation scale for every class (render units per metre), so relative size survives: the 42 m Titan spans
// the 11.6-unit pad at 10.5 units and the 14 m Wraith is a third of it. Pad and props are sized for this scale.
export const HANGAR_UNITS_PER_M = 0.25;
export const HANGAR_FOV = 52; // vertical degrees, the hangar camera's fov (loop.js)
const CEILING_Y = HANGAR_DECK_Y + 10.5; // highest camera that stays under the gantry crane (deck + 11.4)
let activeHangar = null;

// Screen rect (NDC) the ship must stay inside: clear of the top tabs and the bottom camera / launch bars at 960x540.
// The bars are fixed in CSS pixels, so the camera owner should pass safeRectFromPixels() for the live viewport.
export const SAFE_RECT = { left: -0.86, right: 0.86, bottom: -0.55, top: 0.76 };

/** NDC safe rect from the viewport size and the free band between the UI bars, in CSS pixels (top-left origin). */
export function safeRectFromPixels({ width, height, top = 0, bottom = height, left = 0, right = width, margin = 12 }) {
  const nx = (px) => (2 * px) / width - 1, ny = (py) => 1 - (2 * py) / height;
  return { left: nx(left + margin), right: nx(right - margin), top: ny(top + margin), bottom: ny(bottom - margin) };
}

/**
 * Camera framing for a ship standing in the hangar. min/max = its standing bounding box in hangar world units.
 * Camera position = target + dist * (sin(yaw)cos(pitch), sin(pitch), cos(yaw)cos(pitch)), looking at target.
 * Presets: front (from ahead, the nose is at -z), rear, side (starboard), top, orbit (auto-rotate: the distance that
 * fits at every yaw). The target sits below the box centre so the ship centres in the safe rect, not the screen.
 */
export function computeHangarFraming(min, max, { aspect = 16 / 9, fov = HANGAR_FOV, safe = SAFE_RECT } = {}) {
  const centre = [0, 1, 2].map((k) => (min[k] + max[k]) / 2);
  const corners = [];
  for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) corners.push([x, y, z]);
  const tv = Math.tan((fov * Math.PI) / 360), th = tv * aspect, mid = (safe.top + safe.bottom) / 2;
  const radius = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2;
  const targetAt = (d) => [centre[0], centre[1] - mid * d * tv, centre[2]];
  const fits = (yaw, pitch, d) => {
    const t = targetAt(d), cp = Math.cos(pitch);
    const C = [t[0] + Math.sin(yaw) * cp * d, t[1] + Math.sin(pitch) * d, t[2] + Math.cos(yaw) * cp * d];
    const f = [t[0] - C[0], t[1] - C[1], t[2] - C[2]], fl = Math.hypot(...f);
    f[0] /= fl; f[1] /= fl; f[2] /= fl;
    let r = [-f[2], 0, f[0]]; const rl = Math.hypot(...r); r = r.map((q) => q / rl); // f x up
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    for (const p of corners) {
      const v = [p[0] - C[0], p[1] - C[1], p[2] - C[2]], z = v[0] * f[0] + v[1] * f[1] + v[2] * f[2];
      if (z <= 0.05) return false;
      const x = (v[0] * r[0] + v[1] * r[1] + v[2] * r[2]) / (z * th), y = (v[0] * u[0] + v[1] * u[1] + v[2] * u[2]) / (z * tv);
      if (x < safe.left || x > safe.right || y < safe.bottom || y > safe.top) return false;
    }
    return true;
  };
  const solve = (yaw, pitch) => {
    let lo = radius * 0.3, hi = radius * 40;
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (fits(yaw, pitch, m)) hi = m; else lo = m; }
    return hi;
  };
  // The dorsal view looks down from starboard so the ship's length runs across the wide axis of the screen.
  const views = { front: [Math.PI, 0.12], rear: [0, 0.18], side: [Math.PI / 2, 0.1], top: [Math.PI / 2, 1.28] };
  const presets = {};
  for (const [k, [yaw, p0]] of Object.entries(views)) {
    // stay under the gantry crane and roof trusses: flatten the view until the camera fits below the ceiling
    let pitch = p0, dist = solve(yaw, pitch);
    while (pitch > 0.3 && targetAt(dist)[1] + Math.sin(pitch) * dist > CEILING_Y) { pitch -= 0.05; dist = solve(yaw, pitch); }
    presets[k] = { yaw, pitch, dist, target: targetAt(dist) };
  }
  let orbit = 0;
  for (let i = 0; i < 24; i++) orbit = Math.max(orbit, solve((i / 24) * Math.PI * 2, 0.28));
  presets.orbit = { yaw: 2.55, pitch: 0.28, dist: orbit, target: targetAt(orbit) };
  return { target: targetAt(orbit), targetAt, distance: orbit, radius, presets, aspect };
}

/** True while the hangar group is in the scene and visible (hangar and systems modes). */
export function hangarActive() { return !!(activeHangar && activeHangar.visible && activeHangar.parent); }

const M = (opts) => new THREE.Material(opts);
function emissiveMat(hex, v) { const m = M({ color: hex, emissive: hex, emissiveIntensity: v, metalness: 0, roughness: 0.4 }); m.emissiveStrength = v; return m; }

// Flat annulus sector on the deck (y up).
function annulus(r0, r1, a0, a1, y, segs = 4) {
  const pos = [], nrm = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const a = a0 + (a1 - a0) * (i / segs), c = Math.cos(a), s = Math.sin(a);
    pos.push(r0 * c, y, r0 * s, r1 * c, y, r1 * s); nrm.push(0, 1, 0, 0, 1, 0);
  }
  for (let i = 0; i < segs; i++) { const o = i * 2; idx.push(o, o + 1, o + 3, o, o + 3, o + 2); }
  return toGeometry(pos, nrm, idx);
}

// A standing figure about 1.8 m tall, in metres around its feet; putM places it at the presentation scale.
function crewFigure(putM, at, yaw, m) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const P = (x, y, z) => [x * c + z * s, y, -x * s + z * c];
  const part = (mat, geo, x, y, z) => putM(mat, geo, at, { p: P(x, y, z), r: [0, yaw, 0] });
  for (const x of [-0.11, 0.11]) { part(m.coverall, box(0.15, 0.82, 0.18), x, 0.45, 0); part(m.boots, box(0.16, 0.1, 0.28), x, 0.05, -0.04); }
  part(m.coverall, box(0.42, 0.6, 0.24), 0, 1.15, 0);
  part(m.vest, box(0.44, 0.34, 0.26), 0, 1.22, 0);
  for (const x of [-0.27, 0.27]) part(m.coverall, box(0.1, 0.58, 0.12), x, 1.12, 0);
  part(m.skin, new THREE.SphereGeometry(0.11, 10, 8), 0, 1.6, 0);
  part(m.helmet, new THREE.SphereGeometry(0.125, 10, 6), 0, 1.66, 0);
}

export function buildHangarEnvironment() {
  const group = new THREE.Group();
  const D = HANGAR_DECK_Y;
  const mats = {
    deck: M({ color: 0x2c2f33, metalness: 0, roughness: 0.7 }),
    steel: M({ color: 0x5b6066, metalness: 0.2, roughness: 0.6 }),
    darkSteel: M({ color: 0x3a3e43, metalness: 0.3, roughness: 0.55 }),
    yellow: M({ color: 0xc9a227, metalness: 0, roughness: 0.5 }),
    black: M({ color: 0x141518, metalness: 0, roughness: 0.6 }),
    white: M({ color: 0xd8d5cc, metalness: 0, roughness: 0.55 }),
    housing: M({ color: 0x2e3135, metalness: 0.8, roughness: 0.38 }),
    rubber: M({ color: 0x1a1b1d, metalness: 0, roughness: 0.9 }),
    cart: M({ color: 0x8a3a24, metalness: 0, roughness: 0.55 }),
    amberLens: M({ color: 0x6a4a12, metalness: 0, roughness: 0.4 }), // beacons are dark until a launch countdown
    glass: M({ color: 0x05080c, metalness: 0.4, roughness: 0.05 }),
  };
  const lists = new Map();
  const put = (mat, geo, t) => { if (!lists.has(mat)) lists.set(mat, []); lists.get(mat).push([geo, t || {}]); };

  // Deck and painted markings: yellow pad circle with a hazard border, bay number, tie-down rings
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), mats.deck);
  deck.position.set(0, D, 0);
  group.add(deck);
  put(mats.yellow, annulus(5.55, 5.8, 0, Math.PI * 2, D + 0.006, 96));
  for (let i = 0; i < 48; i++) put(i % 2 ? mats.black : mats.yellow, annulus(5.85, 6.25, (i / 48) * Math.PI * 2, ((i + 1) / 48) * Math.PI * 2, D + 0.006, 3));
  put(mats.white, annulus(2.2, 2.32, 0, Math.PI * 2, D + 0.006, 64));
  const bay = textGeometry('B-04', { origin: [0, D, 7.4], right: [1, 0, 0], up: [0, 0, -1], normal: [0, 1, 0], height: 0.9, lift: 0.008 });
  put(mats.white, bay);
  for (const [x, z] of [[4.2, 4.2], [-4.2, 4.2], [4.2, -4.2], [-4.2, -4.2]]) put(mats.housing, new THREE.TorusGeometry(0.16, 0.035, 6, 16), { p: [x, D + 0.02, z], r: [Math.PI / 2, 0, 0] });
  // coolant drain grate
  put(mats.darkSteel, box(1.2, 0.02, 0.6), { p: [6.8, D + 0.01, -2.0] });

  // Primer-steel pillars with bolted base plates and stencilled numbers
  let n = 1;
  for (const z of [-20, -8, 4, 16]) {
    for (const s of [-1, 1]) {
      put(mats.steel, box(1.2, 16, 1.2), { p: [16 * s, D + 8, z] });
      put(mats.darkSteel, box(2.0, 0.2, 2.0), { p: [16 * s, D + 0.1, z] });
      const label = textGeometry(String(n++).padStart(2, '0'), { origin: [16 * s - 0.61 * s, D + 3.2, z], right: [0, 0, s], up: [0, 1, 0], normal: [-s, 0, 0], height: 0.55 });
      put(mats.white, label);
      put(mats.yellow, box(0.02, 0.5, 1.22), { p: [16 * s - 0.61 * s, D + 1.0, z] });
    }
    // overhead I-beam truss
    put(mats.steel, box(32, 0.12, 0.7), { p: [0, D + 14.5, z] });
    put(mats.steel, box(32, 1.0, 0.1), { p: [0, D + 13.95, z] });
    put(mats.steel, box(32, 0.12, 0.7), { p: [0, D + 13.4, z] });
  }
  // cable trays and ducting along the walls
  for (const s of [-1, 1]) put(mats.darkSteel, box(0.5, 0.12, 44), { p: [15.2 * s, D + 10.5, -2] });
  put(mats.housing, new THREE.CylinderGeometry(0.7, 0.7, 44, 14), { p: [13.0, D + 12.0, -2], r: [Math.PI / 2, 0, 0] });

  // Catwalk with railings along the port wall
  put(mats.darkSteel, box(3.0, 0.15, 42), { p: [-13.8, D + 6.0, -2] });
  for (const y of [0.14, 0.28]) put(mats.yellow, box(0.03, 0.03, 42), { p: [-12.35, D + 6.07 + y, -2] }); // 1.1 m rail
  for (let z = -22; z <= 18; z += 0.6) put(mats.yellow, box(0.025, 0.28, 0.025), { p: [-12.35, D + 6.21, z] });

  // Gantry crane on rails above the pad
  for (const s of [-1, 1]) put(mats.darkSteel, box(0.5, 0.5, 40), { p: [8.0 * s, D + 12.4, -2] });
  put(mats.yellow, box(16.8, 0.8, 0.9), { p: [0, D + 11.8, -1.0] });
  put(mats.housing, box(1.2, 0.8, 1.4), { p: [2.0, D + 11.1, -1.0] });
  put(mats.housing, new THREE.CylinderGeometry(0.025, 0.025, 3.0, 4), { p: [2.0, D + 9.2, -1.0] });
  put(mats.yellow, box(0.35, 0.4, 0.2), { p: [2.0, D + 7.6, -1.0] });

  // Back wall with a window to space above two hazard-striped blast door halves
  const WZ = -27;
  put(mats.darkSteel, box(34, 6.0, 1.0), { p: [0, D + 3.0, WZ] });        // below window (doors sit in front)
  put(mats.darkSteel, box(34, 5.0, 1.0), { p: [0, D + 14.5, WZ] });       // above window
  for (const s of [-1, 1]) put(mats.darkSteel, box(6.0, 6.0, 1.0), { p: [14 * s, D + 9.0, WZ] });
  for (const s of [-1, 1]) {
    put(mats.steel, box(10.8, 5.8, 0.6), { p: [5.45 * s, D + 2.95, WZ + 0.8] });
    for (let i = 0; i < 8; i++) put(i % 2 ? mats.black : mats.yellow, box(0.3, 0.72, 0.62), { p: [0.2 * s, D + 0.36 + i * 0.72, WZ + 0.81] });
  }
  put(mats.yellow, box(22, 0.3, 0.3), { p: [0, D + 6.05, WZ + 0.6] });
  // window frame mullions; space and a planet limb beyond
  for (const x of [-11, -5.5, 0, 5.5, 11]) put(mats.housing, box(0.3, 6.0, 0.4), { p: [x, D + 9.0, WZ] });
  const space = new THREE.Mesh(new THREE.PlaneGeometry(40, 20), M({ color: 0x000000, metalness: 0, roughness: 1 }));
  space.position.set(0, D + 9, WZ - 6); space.rotation.x = Math.PI / 2;
  group.add(space);
  const planet = new THREE.Mesh(new THREE.SphereGeometry(14, 40, 20), emissiveMat(0x4a6680, 0.22));
  planet.position.set(6, D - 5.5, WZ - 22);
  group.add(planet);

  // Floor props are authored in metres and placed at the ship presentation scale, so a crew figure, a cart or a
  // rack reads true against every class (the room's structure is big enough for the 42 m Titan).
  const K = HANGAR_UNITS_PER_M;
  const putM = (mat, geo, at, t = {}) => put(mat, geo, { p: [at[0] + (t.p ? t.p[0] : 0) * K, D + (t.p ? t.p[1] : 0) * K, at[1] + (t.p ? t.p[2] : 0) * K], r: t.r, s: K });
  // Wall consoles: the only cyan in the room
  const screen = emissiveMat(0x62d2e3, 0.4);
  for (const s of [-1, 1]) {
    const at = [15.1 * s, -4.0];
    putM(mats.housing, box(1.0, 1.2, 2.4), at, { p: [-0.5 * s, 0.6, 0] });
    putM(screen, box(0.05, 0.7, 1.9), at, { p: [-1.05 * s, 1.0, 0], r: [0, 0, 0.3 * s] });
  }
  // Tool cart with a parked maintenance drone
  {
    const at = [6.9, 4.4];
    putM(mats.cart, box(1.2, 0.8, 0.7), at, { p: [0, 0.5, 0] });
    for (const y of [0.25, 0.5, 0.88]) putM(mats.housing, box(1.22, 0.03, 0.72), at, { p: [0, y, 0] });
    for (const [x, z] of [[0.5, 0.28], [-0.5, 0.28], [0.5, -0.28], [-0.5, -0.28]]) putM(mats.rubber, new THREE.CylinderGeometry(0.08, 0.08, 0.06, 10), at, { p: [x, 0.08, z], r: [Math.PI / 2, 0, 0] });
    putM(mats.housing, box(0.3, 0.1, 0.3), at, { p: [0, 0.95, 0] });
    for (const [dx, dz] of [[0.2, 0.2], [-0.2, 0.2], [0.2, -0.2], [-0.2, -0.2]]) putM(mats.darkSteel, new THREE.CylinderGeometry(0.1, 0.1, 0.02, 10), at, { p: [dx, 1.01, dz] });
    putM(mats.housing, box(0.04, 0.9, 0.04), at, { p: [0.6, 1.05, 0], r: [0, 0, -0.3] }); // push handle
  }
  // Parts rack
  {
    const at = [-9.0, -9.0];
    for (const x of [-0.75, 0.75]) putM(mats.darkSteel, box(0.06, 2.4, 3.0), at, { p: [x, 1.2, 0] });
    for (const y of [0.3, 1.1, 1.9]) {
      putM(mats.darkSteel, box(1.5, 0.05, 3.0), at, { p: [0, y, 0] });
      putM(mats.yellow, box(0.7, 0.4, 0.6), at, { p: [0, y + 0.22, -0.8] });
      putM(mats.white, box(0.7, 0.34, 0.6), at, { p: [0, y + 0.19, 0.6] });
    }
  }
  // Service pedestal with fuel (yellow) and coolant (blue) umbilicals running toward the pad
  {
    const at = [-7.4, 2.0];
    putM(mats.housing, box(0.9, 1.2, 0.9), at, { p: [0, 0.6, 0] });
    putM(mats.yellow, new THREE.CylinderGeometry(0.07, 0.07, 6.0, 8), at, { p: [3.4, 0.07, 0.3], r: [0, 0, Math.PI / 2] });
    putM(new THREE.Material({ color: 0x2a5c9a, metalness: 0, roughness: 0.5 }), new THREE.CylinderGeometry(0.07, 0.07, 5.4, 8), at, { p: [3.1, 0.07, -0.3], r: [0, 0, Math.PI / 2] });
  }
  // Two deck crew in coveralls and hi-vis vests: the human-scale reference
  const coverall = M({ color: 0x3a4652, metalness: 0, roughness: 0.8 });
  const skin = M({ color: 0x8a6a52, metalness: 0, roughness: 0.7 });
  for (const [x, z, yaw] of [[5.9, 5.6, -0.6], [-6.6, 3.2, 0.9]]) crewFigure(putM, [x, z], yaw, { coverall, vest: mats.yellow, skin, boots: mats.rubber, helmet: mats.white });

  // Six overhead 3200 K work lights (lamp heads are the only bright emissives in the room)
  const lamps = [];
  for (const x of [-6, 6]) for (const z of [-8, 0, 8]) {
    put(mats.housing, new THREE.CylinderGeometry(0.55, 0.75, 0.5, 14), { p: [x, D + 12.9, z] });
    put(mats.housing, new THREE.CylinderGeometry(0.03, 0.03, 1.0, 4), { p: [x, D + 13.6, z] });
    lamps.push([new THREE.CylinderGeometry(0.62, 0.62, 0.04, 14), { p: [x, D + 12.63, z] }]);
  }
  const lampMesh = new THREE.Mesh(merge(lamps), emissiveMat(0xffc98a, 2.5));
  group.add(lampMesh);
  // amber beacons on the pillars (dark until a launch countdown)
  for (const s of [-1, 1]) for (const z of [-8, 4]) put(mats.amberLens, new THREE.CylinderGeometry(0.16, 0.16, 0.3, 10), { p: [15.3 * s, D + 4.0, z] });

  for (const [mat, parts] of lists) group.add(new THREE.Mesh(merge(parts), mat));

  group.userData.shafts = [lampMesh]; // "bay lights" toggles the work lights
  group.userData.warnMat = mats.amberLens;
  activeHangar = group;
  return group;
}
