// Civilian ship meshes, true size in metres, built from world-kit's shared unit geometry and palette.
// Every hull faces -Z with its origin at the hull centre; landers' gear feet sit `gearM` below the origin.
// Silhouettes are distinct on purpose: the bulk hauler is a 460 m spine of container stacks (it sets the scale),
// the freighter carries tank pods, the liner is a smooth white tube with window rows, the miner is a rust hopper with
// drill booms, the science ship is a dish on a spine, the patrol cutter is a dark wedge, landers are VTOL boxes.
import { THREE } from '../engine/three.js';
import { G, box, cyl, lamp, palette, part } from '../game/world-kit.js';

const RX = [Math.PI / 2, 0, 0]; // lay a cylinder along Z
let M = null;
/** Shared light materials, animated once per frame for every ship (nav lights never allocate per ship). */
export function lights() {
  if (M) return M;
  M = {
    red: lamp(0xff2a1f, 2.6), green: lamp(0x1fe07a, 2.6),
    strobe: [lamp(0xffffff, 0), lamp(0xffffff, 0), lamp(0xffffff, 0)],
    patrolA: lamp(0x3b82ff, 0), patrolB: lamp(0xff3030, 0),
    engineOn: lamp(0x9fd8ff, 3.2), engineIdle: lamp(0x2a4050, 0.25),
    work: lamp(0xffc98a, 1.8),
    racer: new THREE.Material({ color: 0xd4a017, metalness: 0.3, roughness: 0.35 }),
    patrolHull: new THREE.Material({ color: 0x23324a, metalness: 0.45, roughness: 0.45 }),
    minerHull: new THREE.Material({ color: 0x8c5a2b, metalness: 0.35, roughness: 0.7 }),
    linerStripe: new THREE.Material({ color: 0x1d6e8c, metalness: 0.2, roughness: 0.5 }),
  };
  return M;
}

/** Blink the shared nav lights: strobes 1 Hz staggered in three phases, patrol beacons alternating. */
export function animateLights(t) {
  const L = lights();
  for (let i = 0; i < 3; i++) { const ph = (t + i / 3) % 1; L.strobe[i].emissiveStrength = ph < 0.08 ? 9 : 0; }
  const pp = (t * 2) % 1;
  L.patrolA.emissiveStrength = pp < 0.25 ? 6 : 0.2; L.patrolB.emissiveStrength = pp > 0.5 && pp < 0.75 ? 6 : 0.2;
}

function navLights(g, L, halfW, y, z, strobeY, strobeZ, k) {
  part(g, G.sph(6), L.red, [-halfW, y, z], [0.7, 0.7, 0.7]);   // port (left) red
  part(g, G.sph(6), L.green, [halfW, y, z], [0.7, 0.7, 0.7]);  // starboard (right) green
  part(g, G.sph(6), L.strobe[k % 3], [0, strobeY, strobeZ], [0.9, 0.9, 0.9]);
}
function nozzle(g, P, L, x, y, z, r, len, out) {
  cyl(g, P.graphite, [x, y, z], r, len, RX, 12);
  out.push(cyl(g, L.engineIdle, [x, y, z + len / 2 + 0.2], r * 0.8, 0.4, RX, 12));
}

const BUILD = {
  bulk(g, P, L, noz, k) {
    box(g, P.graphite, [0, 0, 5], 12, 12, 400);                           // spine truss
    for (let z = -170; z <= 150; z += 40) box(g, P.primer, [0, 0, z], 16, 16, 3); // frames
    const cols = [P.rust, P.blue, P.grey, P.paint, P.yellow];
    for (let b = 0; b < 8; b++) {                                          // container stacks around the spine
      const z = -160 + b * 40;
      box(g, cols[(b + k) % 5], [0, 16, z], 22, 18, 36);
      box(g, cols[(b + k + 2) % 5], [0, -16, z], 22, 18, 36);
      if (b % 3 !== 1) box(g, cols[(b + k + 1) % 5], [-17, 0, z], 12, 30, 36);
      if (b % 4 !== 2) box(g, cols[(b + k + 3) % 5], [17, 0, z], 12, 30, 36);
    }
    box(g, P.hullWhite, [0, 10, -205], 34, 40, 26);                        // bow and bridge tower
    box(g, P.hullWhite, [0, 36, -200], 24, 12, 16);
    box(g, P.windowCool, [0, 37, -208.2], 20, 2.4, 0.4);
    box(g, P.windowWarm, [0, 18, -218.2], 26, 1.2, 0.4);
    cyl(g, P.grey, [0, 46, -198], 0.6, 10);
    box(g, P.hullWhite, [0, 0, 205], 50, 40, 46);                          // drive section
    box(g, P.graphite, [0, 0, 180], 56, 44, 4);
    for (const s of [-1, 1]) box(g, P.radiator, [s * 55, 0, 150], 60, 1.2, 46); // radiators, edge-on
    for (const [x, y] of [[-12, -10], [12, -10], [-12, 10], [12, 10]]) nozzle(g, P, L, x, y, 234, 8, 12, noz);
    navLights(g, L, 17.5, 10, -205, 52, -198, k);
    part(g, G.sph(6), L.strobe[(k + 1) % 3], [0, 21, 228], [1.2, 1.2, 1.2]);
  },
  freighter(g, P, L, noz, k) {
    box(g, P.grey, [0, 0, 0], 16, 14, 84);
    box(g, P.hullWhite, [0, 4, -50], 14, 10, 18);
    box(g, P.windowCool, [0, 6, -59.2], 11, 1.6, 0.4);
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
      cyl(g, P.tank, [s * 14, -1, -26 + i * 27], 6.5, 24, RX, 14);
      cyl(g, P.graphite, [s * 14, -1, -26 + i * 27 - 12.4], 6.6, 1, RX, 14);
    }
    box(g, P.graphite, [0, 0, 48], 20, 16, 14);
    box(g, [P.rust, P.blue, P.yellow][k % 3], [0, 7.2, -10], 15, 0.4, 50); // company stripe on the roof
    for (const s of [-1, 1]) nozzle(g, P, L, s * 5, 0, 57, 4, 6, noz);
    navLights(g, L, 21, -1, 0, 10, -48, k);
  },
  liner(g, P, L, noz, k) {
    cyl(g, P.hullWhite, [0, 0, 4], 9, 72, RX, 20);
    part(g, G.cone(20), P.hullWhite, [0, 0, -41], [9, 18, 9], [-Math.PI / 2, 0, 0]);
    part(g, G.cone(16), P.glass, [0, 2.4, -42], [4, 8, 3], [-Math.PI / 2 - 0.25, 0, 0]);
    for (const s of [-1, 1]) {
      box(g, P.windowWarm, [s * 8.9, 2, 2], 0.6, 1.3, 60);
      box(g, P.windowWarm, [s * 8.2, 5, 2], 0.6, 1.0, 54);
      box(g, L.linerStripe, [s * 8.95, -1.6, 2], 0.5, 1.6, 66);
    }
    box(g, P.hullWhite, [0, 10, 32], 1.4, 14, 14, [0.4, 0, 0]);          // tail fin
    for (const s of [-1, 1]) box(g, P.hullWhite, [s * 12, -2, 30], 12, 1.2, 12, [0, s * 0.4, 0]);
    part(g, G.torus(8, 1.4, 6, 24), P.graphite, [0, 0, 40]);
    for (const [x, y] of [[-4, 0], [4, 0], [0, 4], [0, -4]]) nozzle(g, P, L, x, y, 42, 2.6, 4, noz);
    navLights(g, L, 18, -2, 30, 17, 32, k);
  },
  miner(g, P, L, noz, k) {
    box(g, L.minerHull, [0, 0, 4], 20, 14, 38);
    for (const s of [-1, 1]) box(g, P.yellow, [s * 10.5, 9, 4], 1.4, 6, 36);  // hopper walls
    box(g, P.yellow, [0, 9, -13.5], 20, 6, 1.4); box(g, P.yellow, [0, 9, 21.5], 20, 6, 1.4);
    box(g, P.rust, [0, 7.5, 4], 18, 1, 33);                                // ore in the hopper
    box(g, P.hullWhite, [-6, 4, -20], 8, 6, 8);                            // cab, offset left
    box(g, P.windowWarm, [-6, 5, -24.2], 6, 1.4, 0.3);
    for (const s of [-1, 1]) {                                             // drill booms
      cyl(g, P.graphite, [s * 7, -3, -26], 1.4, 18, [Math.PI / 2 - 0.15, 0, s * 0.1], 8);
      part(g, G.cone(10), P.grey, [s * 7.6, -4.4, -36], [2.6, 5, 2.6], [-Math.PI / 2, 0, 0]);
    }
    box(g, P.flood, [6, 4, -16.2], 4, 1, 0.4);
    box(g, P.graphite, [0, 0, 26], 16, 12, 6);
    for (const s of [-1, 1]) nozzle(g, P, L, s * 4.5, 0, 31, 3, 4, noz);
    navLights(g, L, 10.8, 0, 0, 13, 20, k);
  },
  science(g, P, L, noz, k) {
    box(g, P.hullWhite, [0, 0, 0], 4, 4, 52);
    cyl(g, P.hullWhite, [0, 0, -12], 6, 18, RX, 16);
    box(g, P.windowCool, [0, 0, -21.2], 6, 1.4, 0.4);
    cyl(g, P.grey, [0, 6, 4], 0.7, 8);
    part(g, G.cone(24), P.hullWhite, [0, 13, 4], [11, 3.2, 11], [Math.PI, 0, 0]); // dish, bowl up
    cyl(g, P.graphite, [0, 15, 4], 0.4, 6);
    for (const s of [-1, 1]) {
      box(g, P.graphite, [s * 18, 0, 6], 36, 0.8, 0.8);                    // sensor booms
      part(g, G.sph(8), P.screen, [s * 36, 0, 6], [1.2, 1.2, 1.2]);
      box(g, P.solar, [s * 10, 0, 18], 14, 0.4, 7);
    }
    box(g, P.graphite, [0, 0, 26], 8, 8, 4);
    nozzle(g, P, L, 0, 0, 29, 2.8, 3, noz);
    navLights(g, L, 6.5, 0, -12, 20, 4, k);
  },
  patrol(g, P, L, noz, k) {
    box(g, L.patrolHull, [0, 0, 2], 9, 4.2, 26);
    part(g, G.cone(4), L.patrolHull, [0, 0, -15], [4.6, 8, 2.4], [-Math.PI / 2, Math.PI / 4, 0]);
    box(g, P.glass, [0, 2.4, -6], 3.6, 1.2, 6);
    for (const s of [-1, 1]) {
      box(g, L.patrolHull, [s * 8, -0.6, 8], 10, 0.8, 9, [0, s * 0.35, 0]);
      box(g, P.paint, [s * 4.6, 0, 2], 0.3, 1.0, 24);                     // white side stripe
    }
    box(g, L.patrolHull, [0, 3.6, 10], 0.8, 4, 7, [0.3, 0, 0]);
    part(g, G.sph(6), L.patrolA, [-1.2, 4.2, -2], [0.7, 0.5, 0.7]);
    part(g, G.sph(6), L.patrolB, [1.2, 4.2, -2], [0.7, 0.5, 0.7]);
    for (const s of [-1, 1]) nozzle(g, P, L, s * 2.6, 0, 16, 1.6, 3, noz);
    navLights(g, L, 13, -0.6, 10, 2.8, 14, k);
  },
  drone(g, P, L, noz) {
    box(g, P.yellow, [0, 0, 0], 2, 1.4, 2.6);
    box(g, P.graphite, [0, -0.9, 0], 1.4, 0.4, 2);
    for (const s of [-1, 1]) box(g, P.grey, [s * 1.4, -0.4, -1.4], 0.25, 0.25, 1.6, [0.4, 0, 0]);
    part(g, G.sph(6), L.work, [0, 0.2, -1.4], [0.35, 0.35, 0.2]);
    part(g, G.sph(6), L.red, [0, 0.8, 0.6], [0.2, 0.2, 0.2]);
    noz.push(box(g, L.engineIdle, [0, 0, 1.35], 1, 0.6, 0.1));
  },
  lander(g, P, L, noz, k) {
    box(g, P.hullWhite, [0, 0, 0], 9, 4.8, 22);
    box(g, P.glass, [0, 1.2, -11.2], 6.5, 2.2, 0.6);
    box(g, [P.blue, P.rust, P.yellow][k % 3], [0, 2.45, 0], 9.1, 0.2, 20);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      cyl(g, P.graphite, [sx * 7, -0.4, sz * 7], 2, 2.6, null, 12);       // lift fans
      noz.push(cyl(g, L.engineIdle, [sx * 7, -1.8, sz * 7], 1.6, 0.3, null, 12));
      box(g, P.graphite, [sx * 3.6, -2.9, sz * 7.5], 0.4, 1.2, 0.4);     // gear legs
      box(g, P.black, [sx * 3.6, -3.45, sz * 7.5], 1.2, 0.1, 1.2);       // feet at -gearM (3.4 m)
    }
    navLights(g, L, 4.7, 0, -6, 2.6, 6, k);
  },
  hopper(g, P, L, noz, k) {
    for (const s of [-1, 1]) box(g, P.yellow, [s * 7, 1, 0], 1.6, 2.4, 40);   // lifting frame
    box(g, P.yellow, [0, 1, -19], 15.6, 2.4, 1.6); box(g, P.yellow, [0, 1, 19], 15.6, 2.4, 1.6);
    box(g, P.hullWhite, [0, 3.4, -16], 9, 4, 6);
    box(g, P.windowCool, [0, 3.8, -19.1], 7, 1.4, 0.3);
    box(g, [P.rust, P.blue, P.grey][k % 3], [0, -1.6, 2], 7.6, 4.4, 26);     // slung container
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      part(g, G.torus(3.6, 0.5, 6, 18), P.graphite, [sx * 10, 1, sz * 15], null, [Math.PI / 2, 0, 0]);
      noz.push(cyl(g, L.engineIdle, [sx * 10, 0.6, sz * 15], 3, 0.3, null, 12));
      box(g, P.graphite, [sx * 7, -2.2, sz * 17], 0.5, 4.4, 0.5);         // gear legs to -gearM (4.6 m)
      box(g, P.black, [sx * 7, -4.55, sz * 17], 1.4, 0.1, 1.4);
    }
    navLights(g, L, 8, 1, 0, 5.6, -16, k);
  },
  racer(g, P, L, noz, k) {
    box(g, L.racer, [0, 0, 0], 3, 1.8, 13);
    part(g, G.cone(8), L.racer, [0, 0, -9], [1.6, 5, 1], [-Math.PI / 2, 0, 0]);
    box(g, P.glass, [0, 1, -3], 1.6, 0.8, 3);
    for (const s of [-1, 1]) box(g, P.black, [s * 3, -0.2, 3], 4, 0.3, 4, [0, s * 0.5, 0]);
    nozzle(g, P, L, 0, 0, 7.5, 1.3, 2, noz);
    navLights(g, L, 4.6, -0.2, 3, 1.2, 5, k);
  },
};

/** Build the mesh for a vessel of class `cls` (k varies colours and strobe phase). Returns a group. */
export function buildVesselMesh(cls, k = 0) {
  const P = palette(), L = lights(), g = new THREE.Group(), noz = [];
  (BUILD[cls] || BUILD.freighter)(g, P, L, noz, k);
  g.userData.nozzles = noz;
  g.userData.engines = false;
  return g;
}

/** Light or dim a ship's drives (swaps the shared material; no allocation). */
export function setEngines(g, on) {
  if (g.userData.engines === on) return;
  g.userData.engines = on;
  const L = lights(), m = on ? L.engineOn : L.engineIdle, n = g.userData.nozzles;
  for (let i = 0; i < n.length; i++) n[i].material = m;
}

// ---- event props: distress beacon, cargo pod, race gate (metres) ----
export function buildBeacon() {
  const P = palette(), g = new THREE.Group(), light = lamp(0xff3a2a, 4);
  box(g, P.hullWhite, [0, 0, 0], 4, 3, 7); box(g, P.glass, [0, 1, -3.6], 3, 1, 0.3);
  part(g, G.sph(8), light, [0, 2.2, 0], [0.8, 0.8, 0.8]);
  g.userData.light = light;
  return g;
}
export function buildPod() {
  const P = palette(), g = new THREE.Group(), light = lamp(0xffb020, 4);
  cyl(g, P.tank, [0, 0, 0], 2.2, 7, RX, 12); cyl(g, P.yellow, [0, 0, -3.6], 2.3, 0.5, RX, 12); cyl(g, P.yellow, [0, 0, 3.6], 2.3, 0.5, RX, 12);
  part(g, G.sph(8), light, [0, 2.4, 0], [0.5, 0.5, 0.5]);
  g.userData.light = light;
  return g;
}
export function buildGate(radius = 40) {
  const g = new THREE.Group(), ring = lamp(0xffd23f, 1.6);
  part(g, G.torus(radius, 1.6, 6, 40), ring);
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; part(g, G.sph(6), ring, [Math.cos(a) * radius, Math.sin(a) * radius, 0], [3, 3, 3]); }
  g.userData.ring = ring;
  return g;
}
/** Storm cell for the base frame: a dark anvil of cloud with lightning bolts that flicker. */
export function buildStorm() {
  const g = new THREE.Group(), cloud = new THREE.Material({ color: 0x343a44, metalness: 0, roughness: 1 }), bolt = lamp(0xe8f0ff, 0);
  part(g, G.sph(16), cloud, [0, 7000, 0], [5200, 1800, 4200]);
  part(g, G.sph(14), cloud, [2600, 8600, 900], [3000, 1300, 2600]);
  part(g, G.sph(14), cloud, [-2900, 6500, -600], [2800, 1200, 2400]);
  part(g, G.sph(12), cloud, [800, 5200, -1800], [3600, 900, 2600]);
  const bolts = [];
  for (let i = 0; i < 3; i++) bolts.push(box(g, bolt, [(i - 1) * 1700, 2600, (i % 2) * 900 - 400], 30, 5200, 30, [0, 0, (i - 1) * 0.08]));
  g.userData.bolt = bolt; g.userData.bolts = bolts;
  return g;
}
