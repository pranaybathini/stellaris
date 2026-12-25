import { describe, it, expect } from 'vitest';
import { AZURE, PAD_RADIUS, atcPadIndex, padLayout, padRelative, padToSim, papiLights } from '../../../public/js/game/world-pads.js';
import { BASES, baseQuat } from '../../../public/js/game/universe.js';
import { createShipSim, stepShipSim, updateShipSim, restHeight } from '../../../public/js/sim/ship-sim.js';
import { makeBody, muFromSurfaceGravity, surfaceVelocity } from '../../../public/js/sim/gravity.js';
import { G0 } from '../../../public/js/sim/ship-classes.js';
import { FL, setPadTarget } from '../../../public/js/game/flight.js';

const v3 = () => ({ x: 0, y: 0, z: 0 });
const simPad = () => ({ name: '', pos: v3(), normal: v3(), heading: v3(), right: v3(), velocity: v3(), radius: 0 });

describe('numbered pads (true scale)', () => {
  it('Azure Deep Port has pads AZ-1..AZ-4 on 18 m decks, 70 m apart, and the tower assigns AZ-3', () => {
    const b = BASES.find((x) => x.id === 'azure');
    expect(b.pads.map((p) => p.id)).toEqual(['AZ-1', 'AZ-2', 'AZ-3', 'AZ-4']);
    expect(b.pads.every((p) => p.deck === AZURE.deck && p.radius === PAD_RADIUS)).toBe(true);
    expect(b.pads[1].x - b.pads[0].x).toBe(70);
    expect(b.atcPad).toBe(3);
    expect(b.pads[atcPadIndex(b)].id).toBe('AZ-3');
    // hexagonal decks 62 m across: a 42 m Titan fits, and neighbouring decks do not overlap
    expect(2 * AZURE.hexR).toBeGreaterThan(42);
    expect(AZURE.spacing).toBeGreaterThan(2 * AZURE.hexR);
  });
  it('every base has numbered pads in metres that a 42 m ship fits on, apart from each other', () => {
    for (const b of BASES) {
      expect(b.pads.length).toBeGreaterThanOrEqual(2);
      expect(b.pads.map((p) => p.number)).toEqual(b.pads.map((_, i) => i + 1));
      expect(b.pads.find((p) => p.number === b.atcPad)).toBeTruthy();
      if (b.id === 'azure') continue;
      const [pw, pl] = b.pad;
      expect(Math.max(pw, pl)).toBeGreaterThanOrEqual(42); // pads are 40-90 m slabs, not kilometres
      expect(Math.max(pw, pl)).toBeLessThan(100);
      expect(Math.abs(b.pads[1].x - b.pads[0].x)).toBeGreaterThan(pw); // slabs side by side, no overlap
      expect(b.pads[0].deck).toBe(1);
    }
  });
  it('padToSim puts the deck centre deck metres along the base normal and keeps heading/right in the deck plane', () => {
    const R = 6.4e6, b = BASES[3], la = b.lat * Math.PI / 180, lo = b.lon * Math.PI / 180;
    const n = [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
    const q = baseQuat(n, b.hdg), base = { pos: { x: n[0] * R, y: n[1] * R, z: n[2] * R }, q };
    const p = padToSim(simPad(), base, b.pads[2]);
    expect(p.normal.x).toBeCloseTo(n[0], 9); expect(p.normal.y).toBeCloseTo(n[1], 9); expect(p.normal.z).toBeCloseTo(n[2], 9);
    const r = Math.hypot(p.pos.x, p.pos.y, p.pos.z);
    expect(r - R).toBeCloseTo(18, 2); // 35 m off-centre on a 6400 km sphere: deck height within 1 cm
    expect(p.heading.x * n[0] + p.heading.y * n[1] + p.heading.z * n[2]).toBeCloseTo(0, 9);
    expect(p.right.x * n[0] + p.right.y * n[1] + p.right.z * n[2]).toBeCloseTo(0, 9);
    expect(p.id).toBe('AZ-3'); expect(p.number).toBe(3);
    // pad 3 sits 35 m to the right of the base origin
    const rel = padRelative(p, base.pos);
    expect(rel.lateral).toBeCloseTo(35, 1); expect(rel.h).toBeCloseTo(-18, 1);
  });
  it('registered with the sim (setPadTarget), a ship parked on AZ-3 reads ALT ~0 m and no impact warning', () => {
    const R = 6.4e6, spin = 2 * Math.PI / (31 * 3600);
    const body = makeBody({ name: 'Thalassa IV', pos: { x: 0, y: 0, z: 0 }, radius: R, mu: muFromSurfaceGravity(9.2, R), soi: 1e9, atmosphere: null, spin });
    const b = BASES.find((x) => x.id === 'azure'), n = [0, 1, 0];
    const base = { pos: { x: 0, y: R, z: 0 }, q: baseQuat(n, b.hdg) };
    const pad = padToSim(simPad(), base, b.pads[2]);
    surfaceVelocity(pad.velocity, body, pad.pos);
    const probe = createShipSim({ classId: 'NOVA', bodies: [body], pos: { x: 0, y: R + 100, z: 0 } });
    const h = restHeight(probe) + 0.5, v = pad.velocity;
    const sim = createShipSim({ classId: 'NOVA', bodies: [body], pos: { x: pad.pos.x, y: pad.pos.y + h, z: pad.pos.z }, vel: { x: v.x, y: v.y, z: v.z } });
    sim.gear.deployed = true; sim.input.flightAssist = false;
    FL.sim = sim;
    setPadTarget(pad);
    expect(FL.padContact).toBe(true);
    expect(sim.groundOverride).toBeTruthy();
    for (let i = 0; i < 120 * 6; i++) stepShipSim(sim, 1 / 120);
    const f = updateShipSim(sim, 0), T = f.telemetry;
    expect(sim.state.landed).toBe(true);
    expect(T.altitude).toBeLessThan(0.5);
    expect(T.groundHeight).toBeGreaterThan(0);
    expect(T.altitudeCentre).toBeGreaterThan(18); // the sphere is 18 m further down than the deck
    expect(f.warnings.impact).toBe(false);
    FL.sim = null;
  });
});

describe('PAPI', () => {
  it('shows two white over two red on the 9 degree slope, all white high and all red low', () => {
    expect(papiLights(9, 9)).toEqual([true, true, false, false]);
    expect(papiLights(12, 9)).toEqual([true, true, true, true]);
    expect(papiLights(6, 9)).toEqual([false, false, false, false]);
  });
});
