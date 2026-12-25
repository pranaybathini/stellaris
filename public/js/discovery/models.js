// Site models, original geometry at true scale (metres). Each builder fills a metre group and returns
// { scanPoint, colliders: [{ p, r }], bodyColliders?, body?, anim(t, dt) } in the site frame (+y up, x east / along the long axis).
import { THREE } from '../engine/three.js';
import { G, lamp, palette } from '../game/world-kit.js';
import { mulberry32, rockGeo } from '../game/universe.js';
import { Batch, hollowRock } from './kit.js';

const M = (color, metalness = 0.2, roughness = 0.8, extra = {}) => new THREE.Material({ color, metalness, roughness, ...extra });
const TAU = Math.PI * 2;

/** Rock lumps as in universe.js rockGeo, for the hermit's shell: deterministic, gentle at the mouth. */
function lumpFn(seed) {
  const r = mulberry32(seed), ph = [0, 1, 2, 3].map(() => r() * TAU);
  const cr = [0, 1, 2, 3, 4].map(() => { const v = [r() - 0.5, r() - 0.5, r() - 0.5], l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l, 0.3 + r() * 0.3]; });
  return ([x, y, z]) => {
    let d = 1 + 0.14 * Math.sin(x * 2.1 + ph[0]) * Math.cos(y * 2.7 + ph[1]) + 0.08 * Math.sin(z * 4.3 + x * 3.1 + ph[2]) + 0.035 * Math.sin(x * 9 + y * 7 + z * 8 + ph[3]);
    for (const c of cr) { const a = Math.acos(Math.max(-1, Math.min(1, x * c[0] + y * c[1] + z * c[2]))); if (a < c[3]) { const q = 1 - a / c[3]; d -= 0.08 * q * q; } }
    return d * (1 + 0.12 * y * y) * (1 - 0.1 * x * x);
  };
}

/** Ring debris: rocks of radius rMin..rMax in a slab, kept out of a clear sphere and the approach lane along +z. */
function debris(b, mats, seed, n, half, thick, rMin, rMax, clear, cols) {
  const rnd = mulberry32(seed), shapes = [3, 7, 13, 19, 29].map((k) => rockGeo(seed + k));
  for (let i = 0, tries = 0; i < n && tries < n * 20; tries++) {
    const x = (rnd() * 2 - 1) * half, y = (rnd() * 2 - 1) * thick, z = (rnd() * 2 - 1) * half;
    const r = rMin + Math.pow(rnd(), 2.4) * (rMax - rMin);
    if (Math.hypot(x, y, z) < clear + r || (z > 0 && Math.abs(x) < 260 + r && Math.abs(y) < 200 + r)) continue;
    const geo = shapes[Math.floor(rnd() * shapes.length)], s = r / geo.meanR;
    b.add(geo, mats[Math.floor(rnd() * mats.length)], [x, y, z], [s * (0.8 + rnd() * 0.4), s * (0.7 + rnd() * 0.4), s], [rnd() * 3, rnd() * 3, rnd() * 3]);
    if (cols && r > 18) cols.push({ p: [x, y, z], r: r * 1.05 });
    i++;
  }
}

/** Blink pattern: returns 0/1 for time t over a looping list of [on, off] seconds. */
function pattern(steps) {
  const total = steps.reduce((a, s) => a + s[0] + s[1], 0);
  return (t) => { let u = ((t % total) + total) % total; for (const [on, off] of steps) { if (u < on) return 1; u -= on + off; if (u < 0) return 0; } return 0; };
}

// ------------------------------------------------------------------ The Ring Hermit: hollow boulder with a beacon
// Mouth toward +z (the approach side). The beacon flashes the tune's rhythm; the docking light breathes.
export const SONG = [ // a children's tune (traditional): [semitones above C5, beats]
  [0, 1], [0, 1], [7, 1], [7, 1], [9, 1], [9, 1], [7, 2], [5, 1], [5, 1], [4, 1], [4, 1], [2, 1], [2, 1], [0, 2],
];
export const SONG_BEAT = 0.42; // s
const SONG_REST = 3.5;

export function buildHermit(m) {
  const P = palette(), b = new Batch();
  const ice = M(0x9d978c, 0.02, 0.85), sil = M(0x77736c, 0.05, 0.9), dark = M(0x4f4c48, 0.05, 0.95);
  const R = 62, lump = lumpFn(4711);
  const shell = new THREE.Mesh(hollowRock(R, 34, 0.84, lump), M(0x7d776d, 0.04, 0.92));
  m.add(shell);
  const on = (d, out = 0) => { const l = Math.hypot(...d), u = [d[0] / l, d[1] / l, d[2] / l], r = R * lump(u) + out; return [u[0] * r, u[1] * r, u[2] * r]; };
  const inner = (d) => on(d, 0).map((v) => v * 0.84 * 0.97); // just short of the cavity wall
  // cabin inside the cavity: habitat drum on struts, docking collar toward the mouth
  b.add(G.cyl(20), P.hullWhite, [0, -4, -12], [6.5, 20, 6.5], [0, 0, Math.PI / 2]);
  b.add(G.cyl(20), P.graphite, [0, -4, -12], [6.8, 1.2, 6.8], [0, 0, Math.PI / 2]);
  b.add(G.cyl(16), P.primer, [0, -4, -0.5], [3.2, 9, 3.2], [Math.PI / 2, 0, 0]);
  b.add(G.torus(3.4, 0.45, 6, 24), P.yellow, [0, -4, 4], [1, 1, 1]);
  for (const d of [[-0.3, 1, -0.2], [0.3, 1, -0.2], [-0.3, -1, -0.2], [0.3, -1, -0.2], [0, -0.05, -1], [-1, -0.05, -0.2], [1, -0.05, -0.2]]) {
    const a = [Math.sign(d[0]) * 6, -4 + Math.sign(d[1]) * 4, -12 + (d[2] < -0.5 ? -4 : 0)];
    b.beam(G.cyl(6), P.primer, a, inner(d), 0.45);
  }
  b.add(G.box(), P.windowWarm, [0, -0.6, -12], [16, 1.2, 13.4]);
  b.add(G.sph(10), P.tank, [-14, -16, 6], [3.4, 3.4, 3.4]); b.add(G.sph(10), P.tank, [-7, -18, 9], [2.8, 2.8, 2.8]);
  // outside: solar panels, the storm watcher's telescope at the lip, dish and beacon mast on the crown
  for (const [d, ry] of [[[0.55, 0.75, 0.37], 0.6], [[-0.6, 0.7, 0.39], -0.7]]) b.add(G.box(), P.solar, on(d, 1.2), [14, 0.25, 5], [0.35, ry, 0]);
  const lipD = [0.28, 0.48, 0.83], lp = on(lipD, 0);
  b.add(G.cyl(8), P.graphite, lp, [0.6, 6, 0.6]);
  b.beam(G.cyl(12), P.hullWhite, [lp[0], lp[1] + 3, lp[2]], [lp[0] + 5, lp[1] + 11, lp[2] + 9], 1.6);
  const crown = on([0, 1, -0.15], -1), mast = on([-0.2, 1, -0.35], -1);
  b.add(G.cyl(6), P.grey, [crown[0], crown[1] + 9, crown[2]], [0.35, 18, 0.35]);
  b.add(G.cone(16), P.paint, [crown[0], crown[1] + 18, crown[2]], [6, 1.6, 6], [Math.PI, 0, 0.3]);
  b.add(G.cyl(6), P.grey, [mast[0], mast[1] + 14, mast[2]], [0.3, 28, 0.3]);
  const beaconAt = [mast[0], mast[1] + 28.6, mast[2]];
  b.build(m);
  const beacon = lamp(0xff5040, 0), dock = lamp(0xffd9a8, 2), string = lamp(0xffc98a, 1.2);
  const lb = new Batch();
  lb.add(G.sph(10), beacon, beaconAt, [1.3, 1.3, 1.3]);
  lb.build(m);
  const db = new Batch();
  db.add(G.torus(3.4, 0.25, 6, 24), dock, [0, -4, 4.6], [1, 1, 1]); db.add(G.sph(8), dock, [0, 3.5, 3.8], [0.7, 0.7, 0.7]);
  db.build(m);
  const sb = new Batch(); // a string of work lights out of the mouth (someone's way home)
  for (let i = 0; i < 9; i++) { const u = i / 8; sb.add(G.sph(6), string, [Math.sin(u * 3) * 6, -10 - u * 14 + Math.sin(u * 5) * 3, 6 + u * 60], [0.45, 0.45, 0.45]); }
  sb.build(m);
  // the ring around it
  const deb = new Batch(), cols = [{ p: [0, 0, 0], r: 66 }];
  debris(deb, [ice, sil, dark], 9001, 46, 2600, 140, 2, 38, 220, cols);
  debris(deb, [sil, dark], 9101, 4, 2200, 90, 55, 95, 900, cols);
  deb.build(m);
  const steps = []; for (const [, beats] of SONG) steps.push([beats * SONG_BEAT * 0.55, beats * SONG_BEAT * 0.45]);
  steps[steps.length - 1][1] += SONG_REST;
  const flash = pattern(steps);
  return {
    scanPoint: [0, 0, 0], colliders: cols,
    anim(t) { beacon.emissiveStrength = flash(t) ? 6 : 0.05; dock.emissiveStrength = 1.4 + 1.1 * (0.5 + 0.5 * Math.sin(t * 1.3)); },
    songLength: steps.reduce((a, s) => a + s[0] + s[1], 0),
  };
}

// ------------------------------------------------------------------ The Vespera Scar: buried runway in a crater
// Origin on the crater floor (true radius), runway along x, bunker on its south side (+z).
export const RUNWAY = { length: 6000, width: 60, bunker: [700, 0, 210] };
export function craterHeight(x, z) {
  const s = Math.hypot(x, z), a = Math.atan2(z, x);
  const rimK = 1 + 0.22 * Math.sin(3 * a + 1) + 0.1 * Math.sin(7 * a + 2);
  let h = 0;
  if (s > 7000 && s <= 9500) h = 240 * rimK * Math.pow((s - 7000) / 2500, 1.6);
  else if (s > 9500) h = 240 * rimK * Math.max(0, 1 - (s - 9500) / 7000) ** 2;
  if (s > 4200) h += 6 * Math.sin(x * 0.0021 + 1) * Math.sin(z * 0.0017) * Math.min(1, (s - 4200) / 1500); // floor ripples beyond the runway
  return h;
}

export function buildRunway(m) {
  const P = palette(), b = new Batch(), rnd = mulberry32(3301);
  const basalt = M(0x2e3033, 0.05, 0.92), worn = M(0x45474a, 0.05, 0.95), regolith = M(0x6e737a, 0.0, 1.0), paint = M(0xa9a79f, 0.02, 0.9);
  const conc = M(0x7e838a, 0.05, 0.95);
  const { length: L, width: W } = RUNWAY, seg = 150;
  for (let x = -L / 2 + seg / 2; x < L / 2; x += seg) { // slabs, a little settled and skewed
    b.add(G.box(), rnd() < 0.3 ? worn : basalt, [x, -0.45 + (rnd() - 0.5) * 0.25, (rnd() - 0.5) * 0.8], [seg - 1.5, 1.5, W], [0, (rnd() - 0.5) * 0.004, (rnd() - 0.5) * 0.002]);
  }
  for (let x = -L / 2 + 120; x < L / 2 - 120; x += 60) if (rnd() < 0.62) b.add(G.box(), paint, [x, 0.33, 0], [30, 0.06, 1.0]);
  for (const sx of [-1, 1]) for (let i = 0; i < 8; i++) b.add(G.box(), paint, [sx * (L / 2 - 40), 0.33, -24.5 + i * 7], [50, 0.06, 1.8]);
  for (const sx of [-1, 1]) for (const z of [-11, 11]) b.add(G.box(), paint, [sx * (L / 2 - 420), 0.33, z], [80, 0.06, 6]);
  // regolith drifts over most of the slabs: only the spine shows from orbit
  for (let i = 0; i < 34; i++) {
    const x = (rnd() * 2 - 1) * (L / 2 - 80), z = (rnd() < 0.5 ? -1 : 1) * (14 + rnd() * 30), len = 60 + rnd() * 260;
    b.add(G.sph(14), regolith, [x, 0, z], [len / 2, 0.8 + rnd() * 2.6, 16 + rnd() * 26], [0, (rnd() - 0.5) * 0.3, 0]);
  }
  for (let i = 0; i < 9; i++) { const x = (rnd() * 2 - 1) * (L / 2 - 200); b.add(G.sph(14), regolith, [x, 0, (rnd() - 0.5) * 8], [40 + rnd() * 120, 1.2 + rnd() * 1.6, 34 + rnd() * 10]); }
  // edge light stubs; a few still glow
  const ember = lamp(0xff3a22, 1.2), eb = new Batch();
  for (let x = -L / 2; x <= L / 2; x += 120) for (const z of [-W / 2 - 2, W / 2 + 2]) {
    b.add(G.box(), P.graphite, [x, 0.3, z], [0.5, 0.6, 0.5]);
    if (rnd() < 0.18) eb.add(G.box(), ember, [x, 0.7, z], [0.35, 0.2, 0.35]);
  }
  // control bunker: half buried, earth bermed, one lit slit
  const [bx, , bz] = RUNWAY.bunker;
  b.add(G.box(), conc, [bx, 1.0, bz], [38, 10, 24]);
  b.add(G.box(), conc, [bx, 6.4, bz], [42, 1.0, 28]);
  for (const sx of [-1, 1]) b.add(G.box(), regolith, [bx + sx * 26, -2, bz], [22, 12, 30], [0, 0, sx * 0.55]);
  b.add(G.box(), regolith, [bx, -2, bz + 20], [46, 9, 16], [0.6, 0, 0]);
  b.add(G.box(), P.black, [bx, 3.2, bz - 12.05], [22, 1.1, 0.3]);
  b.add(G.box(), P.graphite, [bx - 13, 1.4, bz - 12.1], [4.2, 5.2, 0.4]);
  b.add(G.cyl(8), P.grey, [bx + 10, 21, bz + 4], [0.4, 30, 0.4]); b.add(G.box(), P.grey, [bx + 10, 33, bz + 4], [9, 0.3, 0.3]);
  b.add(G.cone(16), P.paint, [bx - 40, 3, bz + 32], [9, 2.4, 9], [1.25, 0.4, 0]); b.add(G.cyl(8), P.grey, [bx - 36, 1.2, bz + 29], [0.5, 7, 0.5], [1.4, 0, 0.3]);
  b.add(G.box(), P.rust, [bx + 30, 1.0, bz - 30], [6, 2, 2.5], [0, 0.3, 0]); b.add(G.box(), P.rust, [bx + 34, 0.9, bz - 26], [3, 1.8, 2.5], [0, 1.0, 0]);
  b.build(m); eb.build(m);
  const slit = lamp(0x9fd7ff, 0.6), sl = new Batch();
  sl.add(G.box(), slit, [bx, 3.2, bz - 12.25], [21, 0.5, 0.1]); sl.build(m);
  return {
    scanPoint: [bx, 3, bz], colliders: [],
    anim(t) { ember.emissiveStrength = 0.9 + 0.4 * Math.sin(t * 0.7); slit.emissiveStrength = 0.5 + 0.08 * Math.sin(t * 11.3) * Math.sin(t * 2.1); },
  };
}

// ------------------------------------------------------------------ The Hyperion Chime: balloon weather probe
// Origin at the gondola; +y up. The chime light flashes four beats and a rest.
export function buildProbe(m) {
  const P = palette(), b = new Batch(), rnd = mulberry32(5150);
  const skin = M(0xcfc9bb, 0.05, 0.75), patch = M(0xb9b09d, 0.05, 0.85), seamM = M(0x8c877c, 0.2, 0.6);
  const ER = 17, EY = 36;
  b.add(G.sph(24), skin, [0, EY, 0], [ER, ER * 0.93, ER]);
  for (let i = 0; i < 6; i++) b.add(G.torus(1, 0.012, 4, 48), seamM, [0, EY, 0], [ER * 1.002, ER * 0.932, ER * 1.002], [0, i * Math.PI / 6, 0]);
  b.add(G.torus(1, 0.02, 4, 48), seamM, [0, EY, 0], [ER * 1.004, ER * 1.004, ER * 1.004], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 9; i++) { // repair patches, tangent to the envelope
    const th = 0.6 + rnd() * 1.6, ph = rnd() * TAU, n = [Math.sin(th) * Math.cos(ph), Math.cos(th) * 0.93, Math.sin(th) * Math.sin(ph)], l = Math.hypot(...n);
    const d = [n[0] / l, n[1] / l, n[2] / l];
    b.add(G.box(), patch, [d[0] * ER * 1.004, EY + d[1] * ER * 0.935, d[2] * ER * 1.004], [3 + rnd() * 3, 0.06, 2 + rnd() * 3], quatY(d));
  }
  b.add(G.torus(3.2, 0.35, 6, 24), P.graphite, [0, EY - ER * 0.93 - 0.6, 0], [1, 1, 1], [Math.PI / 2, 0, 0]);
  const ringY = EY - ER * 0.93 - 0.6;
  for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) b.beam(G.cyl(4), P.grey, [x * 2.3, ringY, z * 2.3], [x * 1.4, 3.4, z * 1.4], 0.06);
  b.add(G.hex(), P.hullWhite, [0, 1.6, 0], [2.3, 3.2, 2.3]);
  b.add(G.hex(), P.solar, [0, 1.6, 0], [2.36, 1.6, 2.36]);
  b.add(G.cyl(12), P.graphite, [0, 3.35, 0], [1.6, 0.3, 1.6]);
  b.add(G.box(), P.graphite, [4.5, 1.2, 0], [7, 0.25, 0.25]); b.add(G.box(), P.paint, [8.2, 1.2, 0], [0.8, 0.8, 0.8]);
  b.add(G.box(), P.graphite, [-3.5, 2.2, 0.8], [5, 0.2, 0.2], [0, 0.4, 0.3]);
  b.add(G.cone(16), P.paint, [0, -0.6, 1.8], [1.4, 0.5, 1.4], [2.4, 0, 0]);
  b.beam(G.cyl(4), P.grey, [0, 0, 0], [0, -9, 0], 0.05); b.add(G.sph(8), P.graphite, [0, -9.6, 0], [0.8, 0.8, 0.8]);
  b.beam(G.cyl(6), P.yellow, [1.4, 3.2, 1.4], [5, 12, 4], 0.18); b.beam(G.cyl(6), P.yellow, [5, 12, 4], [6.5, 20.5, 5], 0.15);
  b.add(G.cyl(6), P.grey, [-1.2, 5.2, -1.2], [0.08, 3.6, 0.08]);
  b.build(m);
  const cups = new THREE.Group(); cups.position.set(-1.2, 7, -1.2); m.add(cups);
  const cb = new Batch(); for (let i = 0; i < 3; i++) { const a = i * TAU / 3; cb.add(G.box(), P.grey, [Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5], [1, 0.05, 0.05], [0, -a, 0]); cb.add(G.sph(6), P.paint, [Math.cos(a) * 1, 0, Math.sin(a) * 1], [0.22, 0.22, 0.22]); }
  cb.build(cups);
  const chime = lamp(0xddebff, 0), lb = new Batch();
  lb.add(G.sph(8), chime, [0, 3.7, 0], [0.45, 0.45, 0.45]); lb.add(G.sph(8), chime, [0, EY + ER * 0.93 + 0.5, 0], [0.6, 0.6, 0.6]);
  lb.build(m);
  const flash = pattern([[0.18, 0.37], [0.18, 0.37], [0.18, 0.37], [0.18, 0.37], [0, 1.1]]);
  return {
    scanPoint: [0, 12, 0], colliders: [{ p: [0, EY, 0], r: ER + 1 }, { p: [0, 1.5, 0], r: 6 }],
    anim(t, dt) { chime.emissiveStrength = flash(t) ? 5 : 0.05; cups.rotation.y += dt * 4.5; },
  };
}
function quatY(d) { // tangent patch: local +y onto d
  const q = new THREE.Quaternion(), ax = [d[2], 0, -d[0]], l = Math.hypot(ax[0], ax[2]);
  if (l < 1e-9) return q;
  return q.setFromAxisAngle(new THREE.Vector3(ax[0] / l, 0, ax[2] / l), Math.acos(Math.max(-1, Math.min(1, d[1]))));
}

// ------------------------------------------------------------------ The Meridian Eye: aurora observatory
export function observatoryHeight(x, z) { // a low swell the observatory stands on, gentle elsewhere
  const s = Math.hypot(x, z);
  return 18 * Math.exp(-(s * s) / (2 * 900 * 900)) + (s > 1500 ? 10 * Math.sin(x * 0.0013 + 0.5) * Math.sin(z * 0.0011 + 1.1) * Math.min(1, (s - 1500) / 2000) : 0);
}
export function buildObservatory(m) {
  const P = palette(), b = new Batch(), rnd = mulberry32(7717);
  const shell = M(0xd4d1c8, 0.15, 0.5), base = M(0x5b6066, 0.3, 0.7), gnd = M(0x2a2630, 0.02, 0.95);
  const y0 = observatoryHeight(0, 0);
  b.add(G.cyl(20), gnd, [0, y0 - 0.6, 0], [70, 1.2, 70]);
  b.add(G.cyl(28), base, [0, y0 + 3, 0], [13, 6, 13]);
  b.add(G.sph(28), shell, [0, y0 + 6, 0], [13, 13, 13]);
  b.add(G.box(), P.black, [0, y0 + 13.5, 0], [3.2, 10, 26.8], [0, 0, 0.62]);
  b.add(G.box(), P.concrete, [-32, y0 + 3, 6], [24, 6, 12]);
  b.add(G.box(), P.graphite, [-32, y0 + 6.3, 6], [25, 0.6, 13]);
  for (let i = 0; i < 6; i++) for (let j = 0; j < 5; j++) { // antenna field to the east, wired in rows
    const x = 40 + i * 24, z = -48 + j * 24, h = 13 + (i + j) % 3;
    b.add(G.cyl(6), P.grey, [x, y0 + h / 2, z], [0.22, h, 0.22]);
    b.add(G.box(), P.grey, [x, y0 + h - 0.5, z], [5, 0.15, 0.15]);
    if (i < 5) b.add(G.box(), P.graphite, [x + 12, y0 + h - 1.5, z], [24, 0.05, 0.05]);
  }
  b.add(G.cyl(10), P.tank, [-70, y0 + 1.5, -40], [1.6, 3, 1.6]);
  for (let k = 0; k < 6; k++) b.add(G.box(), P.graphite, [-70, y0 + 1.5, -40], [4.6, 2.6, 0.12], [0, k * Math.PI / 6, 0]);
  b.add(G.cyl(6), P.grey, [-50, y0 + 20, 30], [0.4, 40, 0.4]);
  for (let i = 0; i < 14; i++) { const a = rnd() * TAU, d = 120 + rnd() * 500, s = 2 + rnd() * 9; b.add(rockGeo(71 + i % 5), M(0x3a3440, 0.05, 0.95), [Math.cos(a) * d, y0 - s * 0.3, Math.sin(a) * d], [s, s * 0.6, s * 0.9], [rnd(), rnd() * 3, rnd()]); }
  b.build(m);
  const win = lamp(0xffd9a8, 3.2), beacon = lamp(0xff4030, 0), flood = lamp(0xfff1dc, 4), lb = new Batch();
  for (let i = 0; i < 7; i++) lb.add(G.box(), win, [-42 + i * 3.3, y0 + 3.4, 12.1], [1.8, 1.4, 0.12]);
  lb.add(G.box(), win, [-0.4, y0 + 12, 0], [0.8, 8, 22], [0, 0, 0.62]);
  lb.build(m);
  const bb = new Batch(); bb.add(G.sph(8), beacon, [-50, y0 + 40.8, 30], [0.9, 0.9, 0.9]); bb.build(m);
  const fb = new Batch(); for (const [x, z] of [[-18, 20], [18, 20], [-18, -20], [18, -20]]) { fb.add(G.box(), flood, [x, y0 + 0.6, z], [1, 0.5, 1]); } fb.build(m);
  return {
    scanPoint: [0, y0 + 10, 0], colliders: [],
    anim(t) { beacon.emissiveStrength = (t % 2.4) < 0.25 ? 6 : 0.05; },
  };
}

// ------------------------------------------------------------------ The Cronus Ferryman: derelict Concord ark
// Long axis z (bow toward -z), slowly tumbling. The one open hold is lit.
export function buildArk(m) {
  const P = palette(), b = new Batch(), rnd = mulberry32(6061);
  const hull = M(0x8d8f8c, 0.5, 0.62), plate = M(0x6f716f, 0.55, 0.6), scorch = M(0x2f2c2a, 0.3, 0.9), white = M(0xbab6ac, 0.2, 0.7);
  const body = new THREE.Group(); m.add(body);
  b.add(G.cyl(24), hull, [0, 0, 0], [9, 330, 9], [Math.PI / 2, 0, 0]);
  b.add(G.cyl(24), white, [0, 0, -190], [15, 40, 15], [Math.PI / 2, 0, 0]);
  b.add(G.cone(24), white, [0, 0, -225], [15, 30, 15], [-Math.PI / 2, 0, 0]);
  b.add(G.box(), P.windowCool, [0, 9, -205], [10, 1.2, 4]);
  for (let i = 0; i < 24; i++) { // habitat ring, broken: four segments gone, two knocked askew
    if (i === 5 || i === 6 || i === 15 || i === 16) continue;
    const a = i * TAU / 24, k = i === 7 || i === 14 ? 1 : 0;
    b.add(G.box(), i % 4 === 0 ? white : hull, [Math.cos(a) * (62 + k * 4), Math.sin(a) * (62 + k * 4), -110 + k * 3], [15.5, 11, 10], [k * 0.2, 0, a + Math.PI / 2 + k * 0.15]);
  }
  for (let k = 0; k < 4; k++) { const a = k * TAU / 4 + 0.13; b.beam(G.cyl(8), plate, [Math.cos(a) * 8, Math.sin(a) * 8, -110], [Math.cos(a) * 56, Math.sin(a) * 56, -110], 1.6); }
  const holds = [-60, 10, 80];
  holds.forEach((z, hi) => {
    for (let k = 0; k < 4; k++) {
      const a = k * TAU / 4, x = Math.cos(a) * 21, y = Math.sin(a) * 21;
      if (hi === 1 && k === 0) { // the open hold: a frame with no outer wall
        for (const [dx, dy, sx, sy] of [[0, 11, 22, 1], [0, -11, 22, 1], [-10.5, 0, 1, 22]]) b.add(G.box(), plate, [x + dx, y + dy, z], [sx, sy, 40]);
        b.add(G.box(), plate, [x, y, z - 20], [22, 22, 1]); b.add(G.box(), plate, [x, y, z + 20], [22, 22, 1]);
        for (let c = 0; c < 6; c++) b.add(G.box(), c % 2 ? P.rust : P.blue, [x - 4 + (c % 2) * 6, y - 7 + Math.floor(c / 2) * 0, z - 14 + c * 5.5], [5, 6, 4.5]);
        continue;
      }
      b.add(G.box(), (k + hi) % 3 ? hull : plate, [x, y, z], [22, 22, 40]);
    }
  });
  for (let i = 0; i < 26; i++) { const a = rnd() * TAU, z = -150 + rnd() * 300; b.add(G.box(), rnd() < 0.2 ? scorch : plate, [Math.cos(a) * 9.4, Math.sin(a) * 9.4, z], [3 + rnd() * 3, 0.5, 8 + rnd() * 14], [0, 0, a + Math.PI / 2]); }
  b.add(G.cyl(24), plate, [0, 0, 178], [21, 30, 21], [Math.PI / 2, 0, 0]);
  b.add(G.cyl(24), scorch, [0, 0, 193.2], [19, 0.6, 19], [Math.PI / 2, 0, 0]);
  for (const a of [0, TAU / 3, 2 * TAU / 3]) b.add(G.cone(20), scorch, [Math.cos(a) * 9, Math.sin(a) * 9, 203], [8, 18, 8], [-Math.PI / 2, 0, 0]);
  for (let k = 0; k < 4; k++) { const a = k * TAU / 4 + Math.PI / 4; b.add(G.box(), P.radiator, [Math.cos(a) * 40, Math.sin(a) * 40, 150], [1.5, 46, 36], [0, 0, a + Math.PI / 2]); }
  for (const s of [-1, 1]) { b.add(G.box(), plate, [s * 17, -10, -160], [1.2, 9, 22]); b.add(G.box(), plate, [s * 17, -14, -160], [8, 1.2, 22]); }
  b.build(body);
  const holdLight = lamp(0xffc98a, 2.6), amber = lamp(0xf2b544, 0), lb = new Batch();
  for (let i = 0; i < 4; i++) lb.add(G.box(), holdLight, [21 - 3, 9.6, 10 - 15 + i * 10], [3, 0.4, 1.2]);
  lb.add(G.box(), holdLight, [21, 0, 10], [0.4, 18, 0.4]);
  lb.build(body);
  const ab = new Batch(); ab.add(G.sph(8), amber, [0, 15.6, -190], [0.9, 0.9, 0.9]); ab.build(body);
  const deb = new Batch(), cols = [];
  debris(deb, [M(0xe2e8f0, 0.02, 0.6), M(0x94a3b8, 0.05, 0.85), M(0x64748b, 0.1, 0.9)], 4401, 40, 3000, 160, 2, 30, 420, cols);
  deb.build(m);
  body.rotation.set(0.21, 0.4, 0.08);
  return {
    scanPoint: [0, 0, 0], colliders: cols, body, // bodyColliders turn with the tumbling hull
    bodyColliders: [{ p: [0, 0, -150], r: 72 }, { p: [0, 0, -40], r: 40 }, { p: [0, 0, 60], r: 40 }, { p: [0, 0, 170], r: 52 }],
    anim(t, dt) { body.rotation.x += dt * 0.0026; body.rotation.z += dt * 0.0011; amber.emissiveStrength = (t % 3.1) < 0.4 ? 2.2 : 0.05; },
  };
}

export const BUILDERS = { hermit: buildHermit, runway: buildRunway, probe: buildProbe, observatory: buildObservatory, ark: buildArk };
