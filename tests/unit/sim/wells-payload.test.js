// Finite gravity wells (no unexplained speed loss between the worlds) and payload mass.
import { describe, it, expect } from 'vitest';
import { createShipSim, updateShipSim, stepShipSim, setPayload, payloadKg } from '../../../public/js/sim/ship-sim.js';
import { buildSimBodies, STAR_WELL_FACTOR } from '../../../public/js/sim/systems.js';
import { gravityAccel, gravitySource, wellFactor, makeBody, WELL_FADE_START } from '../../../public/js/sim/gravity.js';
import { evaluateTouchdown, createLandingReport } from '../../../public/js/sim/landing.js';
import { v3, len } from '../../../public/js/sim/vec.js';
import { SOLARIS, HELIOS } from './fixtures/systems.js';

const DT = 1 / 120;
const RATES = [30, 60, 120, 144];
const kineticPerKg = (v) => 0.5 * (v.x * v.x + v.y * v.y + v.z * v.z);

/** Coast with Flight Assist off and no input for `seconds`, stepped by render frames of 1/hz s. */
function coast(sim, hz, seconds) {
  sim.input.flightAssist = false;
  const frames = Math.round(seconds * hz);
  for (let i = 0; i < frames; i++) updateShipSim(sim, 1 / hz);
  return sim;
}

describe('gravity wells are finite', () => {
  it('Kestrel Relay (the SOLARIS launch point) is in free space: no pull, no source', () => {
    const B = buildSimBodies(SOLARIS), g = v3();
    const dom = gravityAccel(g, B, { x: 0, y: 0, z: 0 });
    expect(len(g)).toBe(0);
    expect(B[dom].name).toBe('Solaris A'); // still the HUD's reference body
    expect(gravitySource()).toBe(-1);
  });

  it('a star keeps 40 m/s² at its hazard edge and its well ends at 4 hazard radii, before any planet', () => {
    for (const sys of [SOLARIS, HELIOS]) {
      const B = buildSimBodies(sys), star = B[0], g = v3();
      gravityAccel(g, B, { x: star.pos.x - star.hazardRadius, y: star.pos.y, z: star.pos.z }); // the side away from the Helios companion
      expect(len(g)).toBeGreaterThan(39); // (a binary companion adds a little)
      expect(star.wellRadius).toBeLessThanOrEqual(STAR_WELL_FACTOR * star.hazardRadius + 1e-6);
      for (const p of B.filter((b) => b.kind !== 'STAR')) {
        for (const s of B.filter((b) => b.kind === 'STAR')) {
          const d = Math.hypot(p.pos.x - s.pos.x, p.pos.y - s.pos.y, p.pos.z - s.pos.z);
          expect(d - p.soi).toBeGreaterThanOrEqual(s.wellRadius - 1e-6); // no planet's sphere reaches a star's well
        }
      }
    }
  });

  it('the pull fades smoothly to zero at the well edge (continuous, central, r only)', () => {
    const b = makeBody({ name: 'X', pos: { x: 0, y: 0, z: 0 }, radius: 1e6, mu: 1e14, soi: 1e8 });
    expect(wellFactor(b, WELL_FADE_START * 1e8)).toBe(1);
    expect(wellFactor(b, 1e8)).toBe(0);
    let prev = 1;
    for (let r = WELL_FADE_START * 1e8; r <= 1e8; r += 1e6) { const w = wellFactor(b, r); expect(w).toBeLessThanOrEqual(prev + 1e-12); prev = w; }
  });

  it('the telemetry names the body when gravity acts, and nothing in free space', () => {
    const B = buildSimBodies(SOLARIS), th = B[1];
    const near = createShipSim({ classId: 'NOVA', bodies: B, pos: { x: th.pos.x, y: th.pos.y + th.radius + 200e3, z: th.pos.z } });
    const f1 = updateShipSim(near, 1 / 60);
    expect(f1.telemetry.gravity).toBeGreaterThan(8);
    expect(f1.telemetry.gravitySource).toMatch(/^Thalassa/);
    const free = createShipSim({ classId: 'NOVA', bodies: B, pos: { x: 0, y: 0, z: 0 } });
    const f2 = updateShipSim(free, 1 / 60);
    expect(f2.telemetry.gravity).toBe(0);
    expect(f2.telemetry.gravitySource).toBe('');
  });

  it('crossing a well and coming out conserves energy (speed in = speed out)', () => {
    const P = makeBody({ name: 'P', pos: { x: 0, y: 0, z: 0 }, radius: 3e6, mu: 9.81 * 3e6 * 3e6, soi: 6e7 });
    const sim = createShipSim({ classId: 'NOVA', bodies: [P], pos: { x: -7e7, y: 2e7, z: 0 }, vel: { x: 4000, y: 0, z: 0 } });
    sim.input.flightAssist = false;
    const e0 = kineticPerKg(sim.body.vel);
    for (let i = 0; i < 120 * 40; i++) stepShipSim(sim, DT); // in through the fade, past the planet, out again
    expect(Math.hypot(sim.body.pos.x, sim.body.pos.y, sim.body.pos.z)).toBeGreaterThan(6e7);
    expect(Math.abs(kineticPerKg(sim.body.vel) - e0) / e0).toBeLessThan(2e-4);
  });
});

describe('momentum is conserved coasting in empty space, FA off, at any render rate', () => {
  for (const hz of RATES) {
    it(`${hz} Hz for 60 s: no bodies`, () => {
      const v0 = { x: 140, y: -25, z: -380 };
      const sim = coast(createShipSim({ classId: 'NOVA', vel: v0, w: { x: 0.02, y: 0.1, z: 0 } }), hz, 60);
      const m = sim.body.mass, p = sim.body.vel;
      expect(m * p.x).toBe(m * v0.x); expect(m * p.y).toBe(m * v0.y); expect(m * p.z).toBe(m * v0.z);
      expect(sim.state.fuelKg).toBe(sim.params.fuelCapKg);
    });
    it(`${hz} Hz for 60 s: beside Kestrel Relay in SOLARIS`, () => {
      const v0 = { x: 0, y: 0, z: -200 }; // the departure lane heading, flown from the bay
      const sim = coast(createShipSim({ classId: 'NOVA', bodies: buildSimBodies(SOLARIS), pos: { x: 0, y: 0, z: 0 }, vel: v0 }), hz, 60);
      expect(sim.body.vel.x).toBe(0); expect(sim.body.vel.y).toBe(0); expect(sim.body.vel.z).toBe(-200);
      expect(sim.body.pos.z).toBeCloseTo(-200 * 60, 6);
      expect(sim.frame.telemetry.gravity).toBe(0);
    });
  }
});

describe('payload mass changes the handling', () => {
  const ships = () => {
    const empty = createShipSim({ classId: 'NOVA' }), loaded = createShipSim({ classId: 'NOVA' });
    expect(setPayload(loaded, 16000)).toBe(16000);
    return { empty, loaded };
  };

  it('setPayload changes mass and inertia, keeps fuel, clamps to the hold and unloads to zero', () => {
    const s = createShipSim({ classId: 'NOVA' }), m0 = s.body.mass, I0 = s.body.inertia.y, fuel = s.state.fuelKg;
    setPayload(s, 5000);
    expect(s.body.mass).toBeCloseTo(m0 + 5000, 6);
    expect(s.body.inertia.y).toBeGreaterThan(I0);
    expect(s.state.fuelKg).toBe(fuel);
    expect(payloadKg(s)).toBe(5000);
    expect(setPayload(s, 1e9)).toBe(s.params.cargoCapKg);
    expect(setPayload(s, 0)).toBe(0);
    expect(s.body.mass).toBeCloseTo(m0, 6);
    expect(s.body.inertia.y).toBeCloseTo(I0, 6);
  });

  it('a loaded Nova accelerates less (a = F/m)', () => {
    const { empty, loaded } = ships();
    for (const s of [empty, loaded]) { s.input.flightAssist = false; s.input.throttle = 1; for (let i = 0; i < 120; i++) stepShipSim(s, DT); }
    const ratio = loaded.body.vel.z / empty.body.vel.z;
    expect(ratio).toBeLessThan(0.85);
    expect(ratio).toBeCloseTo((66000) / (66000 + 16000), 1); // the reference mass is dry + full fuel
  });

  it('a loaded Nova needs a longer braking distance, d = v²/2a', () => {
    const { empty, loaded } = ships(), v0 = 200, dist = {};
    for (const [k, s] of Object.entries({ empty, loaded })) {
      s.body.vel.z = -v0; s.input.flightAssist = false; s.input.brake = true;
      let steps = 0; while (s.body.vel.z < 0 && steps < 120 * 60) { stepShipSim(s, DT); steps++; }
      dist[k] = -s.body.pos.z;
      const a = s.params.thrustN.retro / s.body.mass;
      expect(dist[k]).toBeCloseTo(v0 * v0 / (2 * a), -1); // within ~5 m of the closed form
    }
    expect(dist.loaded / dist.empty).toBeGreaterThan(1.2);
    const f = updateShipSim(loaded, 0); // telemetry braking distance follows the loaded mass too
    expect(f.telemetry.massKg).toBeCloseTo(loaded.body.mass, 6);
  });

  it('a loaded Nova turns slower (α = τ/I)', () => {
    const { empty, loaded } = ships();
    for (const s of [empty, loaded]) { s.input.flightAssist = false; s.input.yaw = 1; for (let i = 0; i < 60; i++) stepShipSim(s, DT); }
    expect(loaded.body.w.y).toBeLessThan(empty.body.w.y * 0.97);
  });

  it('a loaded Nova burns more fuel for the same change of speed', () => {
    const { empty, loaded } = ships(), used = {};
    for (const [k, s] of Object.entries({ empty, loaded })) {
      const f0 = s.state.fuelKg; s.input.flightAssist = false; s.input.throttle = 1;
      while (-s.body.vel.z < 100) stepShipSim(s, DT);
      used[k] = f0 - s.state.fuelKg;
    }
    expect(used.loaded / used.empty).toBeGreaterThan(1.15);
  });

  it('a loaded Nova must touch down softer', () => {
    const { empty, loaded } = ships(), g = empty.params.gear;
    const sample = (m) => ({ verticalSpeed: 0.9 * g.ratedVs, drift: 0.2, tiltRad: 0.01, headingErrRad: 0, centreDist: 1, padRadius: 23, gearDown: true, bottomed: false, massKg: m, ratedMassKg: g.ratedMassKg, ratedVs: g.ratedVs });
    const rE = evaluateTouchdown(createLandingReport(), sample(empty.body.mass)), rL = evaluateTouchdown(createLandingReport(), sample(loaded.body.mass));
    expect(rL.score).toBeLessThan(rE.score);
  });
});
