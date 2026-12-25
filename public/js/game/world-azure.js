// Azure Deep Port (Thalassa IV, Azure Expanse) at true scale, in the base frame (metres, see world-pads.js):
// four hexagonal pads on piles over the sea, lattice bridges to an island quay, container berths with two gantry
// cranes, a control tower with a rotating radar head and a steady red light, a moored freighter, a 4-light
// glide-slope indicator (9°) and sequenced approach strobes for the pad the tower assigns.
import { THREE } from '../engine/three.js';
import { G, box, cyl, deckText, lamp, palette, part } from './world-kit.js';
import { AZURE, papiLights } from './world-pads.js';

const QUAY = { x: 0, z: -330, r: 200, top: 3 };

/** Build into metre group `g`; returns update(t, shipLocal) for the moving and signal parts. */
export function buildAzure(g, b, pads, glideDeg) {
  const P = palette(), anim = { rot: [], papi: null, strobes: [] };
  // sea around the port (the planet's ocean is the backdrop) and the island quay
  cyl(g, P.water, [0, 0.4, -150], 2600, 0.4, null, 40);
  cyl(g, P.concrete, [QUAY.x, 0, QUAY.z], QUAY.r, QUAY.top * 2, null, 36);
  cyl(g, P.foam, [QUAY.x, 0.5, QUAY.z], QUAY.r + 3, 0.3, null, 36);
  box(g, P.deck, [0, QUAY.top + 0.05, QUAY.z + 40], 300, 0.1, 18); // quay road

  // ---- pads: hex platforms on piles ----
  const edge = lamp(0x9fd0ff, 1.4), red = lamp(0xff3020, 2.2);
  for (const pad of pads) {
    const y = pad.deck;
    part(g, G.hex(), P.yellow, [pad.x, y - 1.05, pad.z], [AZURE.hexR + 1, 2, AZURE.hexR + 1], [0, Math.PI / 6, 0]);
    part(g, G.hex(), P.composite, [pad.x, y - 1, pad.z], [AZURE.hexR, 2.04, AZURE.hexR], [0, Math.PI / 6, 0]);
    part(g, G.torus(12, 0.35, 4, 40), P.paint, [pad.x, y + 0.04, pad.z], null, [Math.PI / 2, 0, 0]); // touchdown circle
    box(g, P.paint, [pad.x - 4.5, y + 0.05, pad.z], 1.4, 0.08, 11); box(g, P.paint, [pad.x + 4.5, y + 0.05, pad.z], 1.4, 0.08, 11);
    box(g, P.paint, [pad.x, y + 0.05, pad.z], 9, 0.08, 1.4); // the H
    deckText(g, pad.id, P.paint, pad.x, y + 0.06, pad.z + 20, 4.2);
    for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; part(g, G.sph(6), edge, [pad.x + Math.cos(a) * 30, y + 0.4, pad.z + Math.sin(a) * 30], [0.5, 0.5, 0.5]); }
    for (let k = 0; k < 6; k++) { // truss legs with foam rings at the waterline
      const a = k * Math.PI / 3 + Math.PI / 6, px = pad.x + Math.cos(a) * 22, pz = pad.z + Math.sin(a) * 22;
      cyl(g, P.primer, [px, (y - 2 - 8) / 2, pz], 1.3, y - 2 + 8, null, 10);
      part(g, G.torus(2.4, 0.5, 4, 16), P.foam, [px, 0.7, pz], null, [Math.PI / 2, 0, 0]);
    }
    box(g, P.primer, [pad.x, 9, pad.z], 40, 1.2, 1.2); box(g, P.primer, [pad.x, 9, pad.z], 1.2, 1.2, 40);
    // lattice bridge to the quay
    const zEnd = QUAY.z + QUAY.r - 10, zStart = pad.z - 27, L = zStart - zEnd;
    box(g, P.grey, [pad.x, 10, (zStart + zEnd) / 2], 7, 1, L);
    for (const s of [-1, 1]) box(g, P.primer, [pad.x + s * 3.6, 11.4, (zStart + zEnd) / 2], 0.4, 1.8, L);
    for (let z = zStart - 20; z > zEnd; z -= 40) cyl(g, P.primer, [pad.x, 4, z], 0.9, 12, null, 8);
  }

  // ---- tower: shaft, glass cab, rotating radar head (5 s/rev), steady red light on top ----
  const tx = -150, tz = QUAY.z - 70, top = 64;
  cyl(g, P.concrete, [tx, QUAY.top + top / 2, tz], 5, top, null, 14);
  box(g, P.glass, [tx, QUAY.top + top + 4, tz], 16, 7, 16);
  box(g, P.graphite, [tx, QUAY.top + top + 8.2, tz], 18, 1.4, 18);
  cyl(g, P.grey, [tx, QUAY.top + top + 11, tz], 0.6, 5);
  const radar = new THREE.Group(); radar.position.set(tx, QUAY.top + top + 13.5, tz); g.add(radar);
  box(radar, P.hullWhite, [0, 0, 0], 9, 1.6, 1.2); anim.rot.push({ m: radar, w: Math.PI * 2 / 5 });
  cyl(g, P.grey, [tx + 6, QUAY.top + top + 14, tz], 0.3, 10);
  part(g, G.sph(), red, [tx + 6, QUAY.top + top + 19.5, tz], [1, 1, 1]);
  box(g, P.screen, [tx, QUAY.top + top + 4, tz + 8.05], 12, 1.5, 0.1);

  // ---- container berths, two gantry cranes, warehouse, moored freighter ----
  const cols = [P.rust, P.blue, P.grey, P.paint];
  for (let row = 0; row < 4; row++) for (let i = 0; i < 9; i++) {
    const h = 1 + ((row * 7 + i * 3) % 3);
    for (let k = 0; k < h; k++) box(g, cols[(row + i + k) % 4], [10 + i * 14, QUAY.top + 1.3 + k * 2.6, QUAY.z - 40 + row * 6], 12, 2.5, 2.5);
  }
  for (const cx of [30, 100]) {
    for (const s of [-1, 1]) box(g, P.yellow, [cx + s * 9, QUAY.top + 16, QUAY.z - 31], 1.4, 32, 1.4);
    for (const s of [-1, 1]) box(g, P.yellow, [cx + s * 9, QUAY.top + 16, QUAY.z - 49], 1.4, 32, 1.4);
    box(g, P.yellow, [cx, QUAY.top + 32, QUAY.z - 40], 20, 2, 24);
    box(g, P.graphite, [cx, QUAY.top + 30.4, QUAY.z - 40], 6, 1.4, 3);
  }
  box(g, P.grey, [-60, QUAY.top + 9, QUAY.z - 60], 70, 18, 40);
  box(g, P.windowCool, [-60, QUAY.top + 12, QUAY.z - 39.9], 60, 2, 0.2);
  const fz = QUAY.z - 30;
  box(g, P.grey, [QUAY.r + 22, 6, fz], 26, 14, 150);
  box(g, P.hullWhite, [QUAY.r + 22, 17, fz + 58], 18, 12, 20);
  for (let i = 0; i < 6; i++) box(g, cols[i % 4], [QUAY.r + 22, 15, fz - 55 + i * 18], 20, 6, 15);

  // ---- assigned pad aids: PAPI beside the touchdown point, strobes out to sea along the approach ----
  const atc = pads.find((p) => p.number === (b.atcPad || AZURE.atcPad)) || pads[0];
  const papi = [];
  for (let k = 0; k < 4; k++) {
    const m = lamp(0xff2a1f, 2.5);
    box(g, P.graphite, [atc.x - 23 + k * 3, atc.deck + 0.4, atc.z + 4], 1.6, 0.8, 1.2); // on the deck, pilot's left, outer light first
    papi.push(part(g, G.sph(6), m, [atc.x - 23 + k * 3, atc.deck + 1.1, atc.z + 4], [0.6, 0.6, 0.6]));
  }
  anim.papi = { lights: papi, x: atc.x - 18, y: atc.deck + 1.1, z: atc.z + 4 };
  for (let k = 0; k < 6; k++) {
    const z = atc.z + 60 + k * 60;
    cyl(g, P.primer, [atc.x, 2, z], 0.6, 6, null, 8);
    anim.strobes.push(part(g, G.sph(6), lamp(0xffffff, 0.1), [atc.x, 5.5, z], [0.9, 0.9, 0.9]));
  }

  const white = 0xffffff, redC = 0xff2a1f;
  return function update(t, shipLocal) {
    for (const r of anim.rot) r.m.rotation.y = t * r.w;
    if (shipLocal) { // PAPI colour depends on the eye's elevation above the touchdown point
      const pa = anim.papi, dz = shipLocal.z - pa.z, dx = shipLocal.x - pa.x;
      const elev = Math.atan2(shipLocal.y - pa.y, Math.max(1, Math.hypot(dx, dz))) * 180 / Math.PI;
      const on = papiLights(elev, glideDeg);
      pa.lights.forEach((m, i) => m.material.emissive.set(on[i] ? white : redC));
    }
    const k = Math.floor((t * 2 % 1) * 8); // sequenced strobes running toward the pad, 2 cycles per second
    anim.strobes.forEach((m, i) => { m.material.emissiveStrength = 5 - i === k ? 8 : 0.1; });
  };
}
