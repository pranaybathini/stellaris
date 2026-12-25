import { describe, it, expect } from 'vitest';
import * as Gr from '../../../public/js/sim/gravity.js';
import * as At from '../../../public/js/sim/atmosphere.js';
import * as Nav from '../../../public/js/sim/navigation.js';
import { createBody, integrate, clearForces, addAccelWorld } from '../../../public/js/sim/rigid-body.js';
import { createShipSim, stepShipSim, updateShipSim, predict } from '../../../public/js/sim/ship-sim.js';
import { buildSimBodies, playerFacing, luminosity } from '../../../public/js/sim/systems.js';
import { v3, len, qForward } from '../../../public/js/sim/vec.js';
import { SOLARIS, HELIOS } from './fixtures/systems.js';

const DT = 1 / 120;
const planet = () => Gr.makeBody({ name: 'P', pos: { x: 1e9, y: 0, z: 0 }, radius: 6.4e6, mu: Gr.muFromSurfaceGravity(9.2, 6.4e6), soi: 4e7 });

describe('gravity', () => {
  it('points at the body with inverse-square magnitude', () => {
    const P = planet(), a = v3();
    Gr.accelFromBody(a, P, { x: 1e9, y: 6.4e6, z: 0 });
    expect(a.y).toBeCloseTo(-9.2, 9); expect(a.x).toBeCloseTo(0, 12);
    Gr.accelFromBody(a, P, { x: 1e9, y: 0, z: 12.8e6 });
    expect(a.z).toBeCloseTo(-9.2 / 4, 9);
  });

  it('orbital and escape velocity', () => {
    const mu = 3.986e14, r = 6.771e6;
    expect(Gr.orbitalVelocity(mu, r)).toBeCloseTo(7672.6, 0);
    expect(Gr.escapeVelocity(mu, 6.371e6)).toBeCloseTo(11186, -1);
    expect(Gr.escapeVelocity(mu, r) / Gr.orbitalVelocity(mu, r)).toBeCloseTo(Math.SQRT2, 12);
  });

  it('holds a circular orbit for several orbits (symplectic integrator)', () => {
    const P = planet(), bodies = [P], r = P.radius + 300e3, v = Gr.orbitalVelocity(P.mu, r), T = Gr.orbitalPeriod(P.mu, r);
    const b = createBody({ mass: 1, inertia: [1, 1, 1], pos: { x: P.pos.x + r, y: 0, z: 0 }, vel: { x: 0, y: 0, z: v } });
    const g = v3(); let rMin = Infinity, rMax = 0;
    const n = Math.round(3 * T / DT);
    for (let i = 0; i < n; i++) {
      clearForces(b); Gr.gravityAccel(g, bodies, b.pos); addAccelWorld(b, g); integrate(b, DT);
      const d = Math.hypot(b.pos.x - P.pos.x, b.pos.y, b.pos.z); if (d < rMin) rMin = d; if (d > rMax) rMax = d;
    }
    expect((rMax - rMin) / r).toBeLessThan(1e-3);
    expect(Math.hypot(b.pos.x - P.pos.x - r, b.pos.y, b.pos.z) / r).toBeLessThan(0.01); // back near the start after 3 orbits
  });

  it('bends an FA-off trajectory: a coasting ship falls', () => {
    const P = planet();
    const sim = createShipSim({ classId: 'NOVA', bodies: [P], pos: { x: P.pos.x, y: P.radius + 50e3, z: 0 }, vel: { x: 0, y: 0, z: -300 } });
    sim.input.flightAssist = false;
    for (let i = 0; i < 120 * 10; i++) stepShipSim(sim, DT);
    expect(sim.body.vel.y).toBeLessThan(-80); // ~9 m/s² for 10 s
    expect(sim.body.vel.z).toBeCloseTo(-300, 0); // only the slowly turning radial direction changes it
  });

  it('picks the smallest containing sphere of influence (patched conics)', () => {
    const bodies = buildSimBodies(SOLARIS);
    expect(bodies.map((b) => b.kind)).toEqual(['STAR', 'PLANET', 'PLANET', 'PLANET']);
    const [star, thal, ves] = bodies;
    expect(Gr.dominantBody(bodies, { x: thal.pos.x, y: thal.pos.y + thal.radius + 1000, z: thal.pos.z })).toBe(1);
    expect(Gr.dominantBody(bodies, { x: ves.pos.x + ves.radius + 10, y: ves.pos.y, z: ves.pos.z })).toBe(2);
    expect(ves.parent).toBe(1); // the cratered moon is Thalassa's
    expect(Gr.dominantBody(bodies, { x: star.pos.x * 0.5, y: 0, z: 0 })).toBe(0);
  });

  it('predicts an impact for a ship falling straight down', () => {
    const P = planet();
    const sim = createShipSim({ classId: 'NOVA', bodies: [P], pos: { x: P.pos.x, y: P.radius + 10e3, z: 0 } });
    const pr = predict(sim, 1, 300);
    expect(pr.impact).toBe(true);
    expect(pr.impactTime).toBeGreaterThan(40); expect(pr.impactTime).toBeLessThan(55); // √(2·10 km / 9.2) ≈ 47 s
  });
});

describe('scale model and astronomy', () => {
  it('player-facing stellar data is self-consistent (Stefan-Boltzmann)', () => {
    const s = playerFacing(SOLARIS.stars[0]);
    expect(s.label).toMatch(/hypergiant/i);
    expect(s.radiusSun).toBeGreaterThan(20);                  // a hypergiant is tens of solar radii, not 6,800 km
    expect(s.luminositySun).toBeCloseTo(luminosity(s.radiusSun, s.teffK), 6);
    expect(s.luminositySun).toBeGreaterThan(1e5);
    const a = playerFacing(HELIOS.stars[0]);
    expect(a.luminositySun).toBeGreaterThan(0.9); expect(a.luminositySun).toBeLessThan(1.3);
  });

  it('planet radius shown equals the radius rendered and simulated', () => {
    const bodies = buildSimBodies(SOLARIS);
    SOLARIS.planets.forEach((p, i) => expect(playerFacing(p).radiusKm * 1000).toBe(bodies[i + 1].radius));
    expect(playerFacing(SOLARIS.planets[0]).radiusKm).toBe(6400);
    expect(Gr.surfaceGravity(bodies[1].mu, bodies[1].radius)).toBeCloseTo(9.2, 9);
  });
});

describe('atmosphere', () => {
  const atm = At.createAtmosphere({ rho0: 1.25, scaleHeight: 10e3, top: 100e3 });
  it('density falls exponentially and is zero above the top', () => {
    expect(At.density(atm, 0)).toBeCloseTo(1.25, 12);
    expect(At.density(atm, 10e3) / At.density(atm, 0)).toBeCloseTo(Math.exp(-1), 12);
    expect(At.density(atm, 100e3)).toBe(0); expect(At.density(atm, 2e5)).toBe(0);
  });

  it('drag opposes the airflow and is quadratic in speed', () => {
    const f = v3();
    At.dragBody(f, { x: 0, y: 0, z: -100 }, 1.2, [10, 10, 2]);
    expect(f.z).toBeCloseTo(0.5 * 1.2 * 100 * 100 * 2, 6);
    const f2 = v3(); At.dragBody(f2, { x: 0, y: 0, z: -200 }, 1.2, [10, 10, 2]);
    expect(f2.z / f.z).toBeCloseTo(4, 12);
  });

  it('heating scales with v³ and √ρ', () => {
    expect(At.heatFlux(1e-3, 2000, 1) / At.heatFlux(1e-3, 1000, 1)).toBeCloseTo(8, 12);
    expect(At.heatFlux(4e-3, 1000, 1) / At.heatFlux(1e-3, 1000, 1)).toBeCloseTo(2, 12);
    expect(At.heatFlux(0, 7000, 1)).toBe(0);
  });

  it('a falling ship reaches terminal velocity and a fast entry heats the hull', () => {
    const P = Gr.makeBody({ name: 'A', pos: { x: 0, y: 0, z: 0 }, radius: 6.4e6, mu: Gr.muFromSurfaceGravity(9.2, 6.4e6), soi: 4e7, atmosphere: atm });
    const sim = createShipSim({ classId: 'NOVA', bodies: [P], pos: { x: 6.4e6 + 15e3, y: 0, z: 0 } });
    sim.input.flightAssist = false; // released broadside: the weathervane torque swings the nose into the airflow
    for (let i = 0; i < 120 * 52; i++) stepShipSim(sim, DT);
    const drag = len(sim.state.drag), weight = sim.body.mass * len(sim.state.gravity);
    expect(drag / weight).toBeGreaterThan(0.85); expect(drag / weight).toBeLessThan(1.2); // terminal: drag ≈ weight
    expect(sim.state.altitude).toBeGreaterThan(3000);
    expect(-qForward(v3(), sim.body.q).x).toBeGreaterThan(0.8); // nose down, into the airflow
    const hot = createShipSim({ classId: 'NOVA', bodies: [P], pos: { x: 6.4e6 + 60e3, y: 0, z: 0 }, vel: { x: 0, y: 0, z: -6000 } });
    hot.input.flightAssist = false;
    for (let i = 0; i < 120 * 4; i++) stepShipSim(hot, DT);
    expect(hot.state.heatFlux).toBeGreaterThan(1e5);
    expect(hot.state.heat).toBeGreaterThan(5);
    expect(updateShipSim(hot, 0).warnings.entryHeat).toBe(true);
  });
});

describe('navigation', () => {
  it('braking distance, safe speed and profile time', () => {
    expect(Nav.brakingDistance(300, 30)).toBe(1500);
    expect(Nav.safeApproachSpeed(1500, 30)).toBeCloseTo(300, 9);
    expect(Nav.timeToArrivalProfile(1000, 10, 1e9)).toBeCloseTo(2 * Math.sqrt(1000 / 10), 9); // bang-bang
    expect(Nav.timeToArrivalProfile(10000, 10, 50)).toBeCloseTo(50 / 10 + 10000 / 50, 9);     // cruise segment
  });
  it('closest approach and closing speed of two linear trajectories', () => {
    const ca = Nav.closestApproach({}, { x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 100, y: 5, z: 0 }, { x: 0, y: 0, z: 0 });
    expect(ca.time).toBeCloseTo(10, 12); expect(ca.distance).toBeCloseTo(5, 12);
    expect(Nav.closingSpeed({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }, { x: -5, y: 0, z: 0 })).toBeCloseTo(15, 12);
    const away = Nav.closestApproach({}, { x: 0, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
    expect(away.time).toBe(0); expect(away.distance).toBe(10);
  });
  it('prograde / retrograde relative to a frame', () => {
    const p = Nav.prograde(v3(), { x: 3, y: 4, z: 0 }, { x: 0, y: 0, z: 0 }), r = Nav.retrograde(v3(), { x: 3, y: 4, z: 0 });
    expect(p).toEqual({ x: 0.6, y: 0.8, z: 0 }); expect(r).toEqual({ x: -0.6, y: -0.8, z: -0 });
    expect(len(Nav.prograde(v3(), { x: 5, y: 0, z: 0 }, { x: 5, y: 0, z: 0 }))).toBe(0);
  });
});
