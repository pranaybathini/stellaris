// Relay stations at true scale (metres): Kestrel Relay and, from the same kit, Amber Gate Station.
// Station frame: origin at the centre of the hangar bay, bay mouth facing -Z (the ship's forward), +Y up.
// The player's ship starts on the hangar pad at the origin (Kestrel sits on the SOLARIS launch point).
import { THREE } from '../engine/three.js';
import { G, box, cyl, deckText, lamp, metreGroup, palette, part, boxCollider } from './world-kit.js';

// Hangar bay interior (metres): wide and tall enough for a Titan (42 x 20.5 x 11 m) to hover out under 10 m/s.
export const BAY = { halfW: 50, halfH: 25, halfD: 60, wall: 6 };

/**
 * Build a relay station. variant: { name, code, rings (1 or 2), windows ('warm'|'amber'), seed }.
 * Returns { group (render units, scaled from metres), colliders, ports, lanes, bound, update(t, dt, shipLocal) }.
 */
export function buildRelayStation(variant = {}) {
  const V = { name: 'KESTREL RELAY', code: 'R01', rings: 1, windows: 'warm', ...variant };
  const P = palette(), g = metreGroup(), colliders = [], anim = [];
  const solid = (c, h, o) => colliders.push(boxCollider(c, h, o));
  const win = V.windows === 'amber' ? lamp(0xffb050, 0.45) : P.windowWarm;
  const { halfW: W, halfH: H, halfD: D, wall: T } = BAY;

  // ---- hangar module: five walls around the bay (each wall is also a collider) ----
  const walls = [
    [[0, -H - T / 2, 0], [W + T, T / 2, D]], [[0, H + T / 2, 0], [W + T, T / 2, D]],
    [[-W - T / 2, 0, 0], [T / 2, H, D]], [[W + T / 2, 0, 0], [T / 2, H, D]], [[0, 0, D + T / 2], [W + T, H + T, T / 2]],
  ];
  for (const [c, h] of walls) { box(g, P.primer, c, h[0] * 2, h[1] * 2, h[2] * 2); solid(c, h); }
  // exterior ribs and a white casing band so the module reads as a pressure hull, not a crate
  for (const z of [-D + 4, -20, 20, D - 4]) {
    box(g, P.graphite, [0, H + T + 1.5, z], 2 * (W + T) + 4, 3, 5);
    box(g, P.graphite, [-W - T - 1.5, 0, z], 3, 2 * (H + T) + 4, 5);
    box(g, P.graphite, [W + T + 1.5, 0, z], 3, 2 * (H + T) + 4, 5);
  }
  box(g, P.hullWhite, [0, H + T + 0.6, 30], 2 * W, 1.2, 40);
  // deck markings: pad circle with a hazard border, bay number, tie-down rings
  const deckY = -H + 0.05;
  cyl(g, P.yellow, [0, deckY, 0], 19, 0.1, null, 32);
  cyl(g, P.composite, [0, deckY + 0.04, 0], 17.5, 0.1, null, 32);
  for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; box(g, i % 2 ? P.black : P.yellow, [Math.cos(a) * 18.2, deckY + 0.03, Math.sin(a) * 18.2], 1, 0.1, 3.6, [0, -a, 0]); }
  deckText(g, '04', P.paint, 0, deckY + 0.1, 12, 4, Math.PI);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) cyl(g, P.graphite, [sx * 12, deckY + 0.2, sz * 12], 0.6, 0.4);
  // overhead work lights (warm, 3200 K) and a gantry rail
  for (let i = 0; i < 6; i++) box(g, P.workLight, [(i % 2 ? 1 : -1) * 22, H - 0.4, -36 + Math.floor(i / 2) * 36], 10, 0.4, 3);
  for (const sx of [-1, 1]) box(g, P.graphite, [sx * 30, H - 2, 0], 1.6, 1.6, 2 * D - 4);
  box(g, P.yellow, [0, H - 3.5, 8], 62, 2, 3);
  // catwalks at 8 m on both side walls, wall consoles (the only cyan in the bay)
  for (const sx of [-1, 1]) {
    box(g, P.graphite, [sx * (W - 2), -H + 8, 10], 4, 0.4, 2 * D - 30);
    box(g, P.grey, [sx * (W - 4), -H + 9, 10], 0.2, 1.1, 2 * D - 30);
    box(g, P.screen, [sx * (W - 0.3), -H + 10.5, 30], 0.2, 2, 3.2);
  }
  // mouth frame: hazard stripes along the lip and the green/red side bars (green when the approach is aligned)
  for (let i = -12; i <= 12; i++) box(g, i % 2 ? P.black : P.yellow, [i * 4, -H + 0.08, -D + 1.5], 4, 0.12, 3);
  const barG = lamp(0x1fe07a, 2.2), barR = lamp(0xff2a1f, 2.2);
  const bars = [-1, 1].map((sx) => part(g, G.box(), barR, [sx * (W + T + 2), 0, -D - 1], [1.6, 2 * H, 1.6]));
  for (const sx of [-1, 1]) { box(g, P.flood, [sx * (W + 1), H - 2, -D + 2], 4, 1, 2); }

  // ---- rabbit lead-in: 5 white lights on a boom under the departure/arrival lane, travelling inward at 1 Hz ----
  const boomY = -H - T - 9;
  box(g, P.graphite, [0, boomY, -D - 100], 3, 3, 200); solid([0, boomY, -D - 100], [1.5, 1.5, 100]);
  box(g, P.graphite, [0, (boomY - H - T) / 2, -D - 3], 3, -boomY - H - T + 3, 3);
  const rabbit = [];
  for (let i = 0; i < 5; i++) {
    const z = -D - 190 + i * 40, m = lamp(0xffffff, 0.2);
    cyl(g, P.graphite, [0, boomY + 2.5, z], 0.4, 3);
    rabbit.push(part(g, G.sph(), m, [0, boomY + 4.5, z], [1.4, 1.4, 1.4]));
  }

  // ---- spine (hab and command) running aft from the hangar ----
  const spineL = 470, spineZ = D + T + spineL / 2;
  cyl(g, P.hullWhite, [0, 0, spineZ], 14, spineL, [Math.PI / 2, 0, 0], 20); solid([0, 0, spineZ], [12, 12, spineL / 2]);
  for (let z = D + 40; z < D + spineL; z += 60) cyl(g, P.graphite, [0, 0, z], 15.5, 4, [Math.PI / 2, 0, 0], 20);
  const cmdZ = D + 110; // command module with window bands
  cyl(g, P.hullWhite, [0, 0, cmdZ], 26, 50, [Math.PI / 2, 0, 0], 24); solid([0, 0, cmdZ], [24, 24, 25]);
  for (const dz of [-14, 0, 14]) cyl(g, win, [0, 0, cmdZ + dz], 26.3, 2.2, [Math.PI / 2, 0, 0], 24);
  // 3 comms dishes pointing coreward (-Z) on masts above the command module
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * 18, y = 26 + 14;
    cyl(g, P.grey, [x, 33, cmdZ], 1, 14);
    part(g, G.cone(20), P.hullWhite, [x, y, cmdZ - 3], [7, 3.5, 7], [Math.PI / 2, 0, 0]); // apex aft, bowl coreward
    cyl(g, P.graphite, [x, y, cmdZ - 6], 0.5, 6, [Math.PI / 2, 0, 0]);
  }
  solid([0, 38, cmdZ - 2], [28, 9, 6]);

  // ---- rotating hab ring(s): 1 rev / 75 s, window bands instead of coloured dots ----
  const ringR = 170, ringTube = 10, rings = [];
  const ringZs = V.rings === 2 ? [D + 220, D + 330] : [D + 250];
  for (const rz of ringZs) {
    const spin = new THREE.Group(); spin.position.set(0, 0, rz); g.add(spin);
    part(spin, G.torus(ringR, ringTube, 10, 72), P.hullWhite);
    for (const dz of [-ringTube + 0.3, ringTube - 0.3]) part(spin, G.torus(ringR, 1.1, 4, 72), win, [0, 0, dz]);
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2; box(spin, P.primer, [Math.cos(a) * ringR / 2, Math.sin(a) * ringR / 2, 0], ringR - 20, 5, 5, [0, 0, a]); }
    rings.push(spin);
    // the ring is symmetric about its axis, so static segment colliders stay valid while it turns
    const n = 28, seg = 2 * Math.PI * ringR / n;
    for (let k = 0; k < n; k++) { const a = (k + 0.5) / n * 2 * Math.PI; solid([Math.cos(a) * ringR, Math.sin(a) * ringR, rz], [seg / 2 + 1, ringTube, ringTube], { roll: a + Math.PI / 2 }); }
  }

  // ---- radiator wings (edge-on, white) and solar arrays ----
  const radZ = D + 380;
  for (const sx of [-1, 1]) {
    box(g, P.graphite, [sx * 70, 0, radZ], 112, 3, 3);
    box(g, P.radiator, [sx * 130, 0, radZ], 180, 1.2, 56); solid([sx * 130, 0, radZ], [90, 1.5, 28]);
  }
  const solZ = D + spineL - 20;
  for (const sy of [-1, 1]) {
    box(g, P.graphite, [0, sy * 50, solZ], 3, 76, 3);
    box(g, P.solar, [0, sy * 130, solZ], 46, 150, 1); solid([0, sy * 130, solZ], [23, 75, 1.5]);
  }

  // ---- fuel tank farm on a truss under the spine ----
  const tankZ = D + 60;
  box(g, P.graphite, [0, -30, tankZ + 30], 4, 4, 90);
  for (let i = 0; i < 6; i++) {
    const x = i % 2 ? 11 : -11, z = tankZ + Math.floor(i / 2) * 30;
    cyl(g, P.tank, [x, -40, z], 7, 26, [Math.PI / 2, 0, 0], 14);
  }
  solid([0, -40, tankZ + 30], [19, 8, 46]);

  // ---- docking arm with an alignment bay: two ports at the end of a boom on each side ----
  const ports = [];
  for (const [id, sx] of [['D1', 1], ['D2', -1]]) {
    const ax = sx * (W + T), armL = 120, cx = ax + sx * armL;
    box(g, P.primer, [ax + sx * armL / 2, 0, 0], armL, 8, 8); solid([ax + sx * armL / 2, 0, 0], [armL / 2, 4, 4]);
    cyl(g, P.hullWhite, [cx, 0, 0], 13, 34, [Math.PI / 2, 0, 0], 18); solid([cx, 0, 0], [13, 13, 17]);
    const collarM = lamp(0xffb020, 1.5);
    part(g, G.torus(9, 1.2, 6, 28), collarM, [cx, 0, -17.5]);
    cyl(g, P.composite, [cx, 0, -17.2], 8, 0.6, [Math.PI / 2, 0, 0], 18);
    const side = [-1, 1].map((s) => part(g, G.box(), barR, [cx + s * 16, 0, -17], [1.2, 14, 1.2]));
    ports.push({ id, collar: [cx, 0, -17.5], dock: [cx, 0, -60], clamp: [cx, 0, -27], facing: [0, 0, -1], collarM, side });
  }

  // ---- beacon, floodlit patches, painted name ----
  const beacon = lamp(0xff3020, 1);
  cyl(g, P.grey, [0, H + T + 6, -20], 0.6, 12);
  part(g, G.sph(), beacon, [0, H + T + 13, -20], [1.6, 1.6, 1.6]);
  box(g, P.flood, [0, H + T + 1, -D + 6], 40, 0.6, 2);
  deckText(g, V.code, P.paint, 0, H + T + 1.3, 0, 8, Math.PI); // 8 m registration on the roof, readable on approach

  // ---- traffic lanes: lit buoys (departure lane straight out of the bay, arrival lanes to each docking port) ----
  const lanes = [{ id: 'DEPART', from: [0, 0, -D], to: [0, 0, -D - 3000] }];
  for (const p of ports) lanes.push({ id: 'ARRIVE-' + p.id, from: p.dock, to: [p.dock[0], 0, -2600] });
  const buoyOut = lamp(0xddebff, 0.6), buoyIn = lamp(0xffb020, 0.6);
  for (const ln of lanes) {
    const out = ln.id === 'DEPART';
    for (let d = 300; d < 2600; d += 400) for (const s of [-1, 1]) {
      const z = ln.from[2] - d;
      part(g, G.sph(6), out ? buoyOut : buoyIn, [ln.from[0] + s * 45, ln.from[1], z], [1.5, 1.5, 1.5]);
    }
  }

  // ---- holding traffic: a freighter and two tugs on slow circuits clear of the lanes ----
  const traffic = [
    { mesh: freighter(P, 160), r: 2200, y: 650, w: 55 / 2200, a: 0.6 },
    { mesh: tug(P), r: 1400, y: -420, w: 70 / 1400, a: 2.4 },
    { mesh: tug(P), r: 1800, y: 380, w: -60 / 1800, a: 4.1 },
  ];
  for (const t of traffic) { g.add(t.mesh); t.mesh.position.set(0, t.y, 0); }

  let bound = 0;
  for (const c of colliders) bound = Math.max(bound, Math.hypot(...c.c) + Math.hypot(...c.h));

  function update(t, dt, shipLocal) {
    for (const s of rings) s.rotation.z = (t / 75) * Math.PI * 2;
    beacon.emissiveStrength = 0.4 + 2.6 * (0.5 + 0.5 * Math.sin(t * Math.PI * 2)); // 1 Hz fade, not a hard blink
    const k = Math.floor((t % 1) * 5);
    rabbit.forEach((m, i) => { m.material.emissiveStrength = i === k ? 4 : 0.15; });
    // approach aids go green when the ship is inside the 6° cone of the bay or the port axis
    const aligned = (o) => {
      if (!shipLocal) return false;
      const dx = shipLocal[0] - o[0], dy = shipLocal[1] - o[1], dz = o[2] - shipLocal[2];
      return dz > 5 && Math.hypot(dx, dy) < Math.tan(6 * Math.PI / 180) * dz + 4;
    };
    const bayOk = aligned([0, 0, -D]);
    for (const b of bars) b.material = bayOk ? barG : barR;
    for (const p of ports) {
      const ok = aligned(p.collar);
      for (const b of p.side) b.material = ok ? barG : barR;
      p.collarM.emissiveStrength = 0.6 + 1.2 * (0.5 + 0.5 * Math.sin(t * Math.PI)); // 0.5 Hz amber fade
    }
    for (const tr of traffic) {
      tr.a += tr.w * dt;
      tr.mesh.position.set(Math.cos(tr.a) * tr.r, tr.y, -900 + Math.sin(tr.a) * tr.r);
      tr.mesh.rotation.y = -tr.a + (tr.w > 0 ? Math.PI : 0);
    }
  }
  return { name: V.name, group: g, colliders, ports, lanes, bound, update, bay: { ...BAY, mouth: [0, 0, -D] } };
}

function freighter(P, L) {
  const g = new THREE.Group();
  box(g, P.grey, [0, 0, 0], 20, 16, L);
  box(g, P.hullWhite, [0, 12, -L / 2 + 14], 14, 10, 18);
  box(g, P.windowCool, [0, 15, -L / 2 + 4.8], 10, 2, 0.4);
  const cols = [P.rust, P.blue, P.grey, P.paint];
  for (let i = 0; i < 8; i++) box(g, cols[i % 4], [0, -12, -L / 2 + 20 + i * 16], 18, 8, 14);
  for (const s of [-1, 1]) cyl(g, P.graphite, [s * 6, 0, L / 2 + 3], 4, 8, [Math.PI / 2, 0, 0]);
  box(g, lamp(0xff2a1f, 3), [-10.5, 0, 0], 0.6, 0.6, 0.6); box(g, lamp(0x1fe07a, 3), [10.5, 0, 0], 0.6, 0.6, 0.6);
  return g;
}
function tug(P) {
  const g = new THREE.Group();
  box(g, P.hullWhite, [0, 0, 0], 8, 5, 18);
  box(g, P.yellow, [0, 2.8, -4], 6, 0.6, 6);
  box(g, P.windowCool, [0, 1.5, -9.1], 5, 1.4, 0.3);
  cyl(g, P.graphite, [0, 0, 10], 2, 4, [Math.PI / 2, 0, 0]);
  return g;
}
