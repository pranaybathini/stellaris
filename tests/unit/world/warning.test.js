import { describe, it, expect } from 'vitest';
import { planetImpactTime, sphereTimeToContact, warnFor } from '../../../public/js/game/world-warning.js';
import { createShipSim, stepShipSim, updateShipSim, setPad, restHeight } from '../../../public/js/sim/ship-sim.js';
import { makeBody, muFromSurfaceGravity, surfaceVelocity } from '../../../public/js/sim/gravity.js';

// the impact banner follows the sim's ground model (clearance to the deck, speed relative to the rotating
// surface or pad), never the inertial speed, and stays off while landed or hovering.
const R = 6.4e6, SPIN = 2 * Math.PI / (31 * 3600), DT = 1 / 120;
const world = () => makeBody({ name: 'Thalassa IV', pos: { x: 0, y: 0, z: 0 }, radius: R, mu: muFromSurfaceGravity(9.2, R), soi: 1e9, atmosphere: null, spin: SPIN });

describe('planet impact warning', () => {
  it('is off when landed, when the gear touches and while the autopilot lands', () => {
    const w = { impact: true, impactTime: 3 }, f = (t) => ({ telemetry: { landed: false, gearContact: false, ...t }, warnings: w });
    expect(planetImpactTime(f({}), false)).toBe(3);
    expect(planetImpactTime(f({ landed: true }), false)).toBe(Infinity);
    expect(planetImpactTime(f({ gearContact: true }), false)).toBe(Infinity);
    expect(planetImpactTime(f({}), true)).toBe(Infinity);
    expect(planetImpactTime(null, false)).toBe(Infinity);
  });
  it('a ship hovering over a pad on the spinning world (~465 m/s inertial) gets no warning', () => {
    const b = world(), pad = { pos: { x: 0, y: R + 18, z: 0 }, normal: { x: 0, y: 1, z: 0 }, heading: { x: 0, y: 0, z: -1 }, velocity: { x: 0, y: 0, z: 0 }, radius: 23 };
    surfaceVelocity(pad.velocity, b, pad.pos);
    const sim = createShipSim({ classId: 'NOVA', bodies: [b], pos: { x: R + 18 + 40, y: 0, z: 0 }, vel: { ...pad.velocity } });
    sim.gear.deployed = true; setPad(sim, pad);
    for (let i = 0; i < 120 * 2; i++) stepShipSim(sim, DT);
    const f = updateShipSim(sim, 0);
    expect(Math.hypot(sim.body.vel.x, sim.body.vel.y, sim.body.vel.z)).toBeGreaterThan(100); // inertially fast
    expect(planetImpactTime(f, false)).toBe(Infinity);
  });
  it('a ship parked on the pad gets no warning; one falling at 60 m/s from 300 m does', () => {
    const b = world(), pad = { pos: { x: 0, y: R + 1, z: 0 }, normal: { x: 0, y: 1, z: 0 }, heading: { x: 0, y: 0, z: -1 }, velocity: { x: 0, y: 0, z: 0 }, radius: 23 };
    surfaceVelocity(pad.velocity, b, pad.pos);
    const probe = createShipSim({ classId: 'NOVA', bodies: [b], pos: { x: R + 500, y: 0, z: 0 } });
    probe.gear.deployed = true;
    const sim = createShipSim({ classId: 'NOVA', bodies: [b], pos: { x: R + 1 + restHeight(probe) + 0.3, y: 0, z: 0 }, vel: { ...pad.velocity } });
    sim.gear.deployed = true; sim.input.flightAssist = false; setPad(sim, pad);
    for (let i = 0; i < 120 * 6; i++) stepShipSim(sim, DT);
    expect(planetImpactTime(updateShipSim(sim, 0), false)).toBe(Infinity);
    const fall = createShipSim({ classId: 'TITAN', bodies: [b], pos: { x: R + 300, y: 0, z: 0 }, vel: { x: -60, y: pad.velocity.y, z: pad.velocity.z } });
    fall.gear.deployed = true; fall.input.flightAssist = false;
    stepShipSim(fall, DT);
    const t = planetImpactTime(updateShipSim(fall, 0), false);
    expect(t).toBeGreaterThan(3); expect(t).toBeLessThan(6);
  });
});

describe('swept sphere warning', () => {
  it('time to contact in metres and m/s', () => {
    expect(sphereTimeToContact(0, 0, -1000, 0, 0, 100, 100)).toBeCloseTo(9, 9);
    expect(sphereTimeToContact(0, 0, -1000, 0, 0, -100, 100)).toBe(Infinity); // moving away
    expect(sphereTimeToContact(500, 0, -1000, 0, 0, 100, 100)).toBe(Infinity); // passes wide
    expect(sphereTimeToContact(0, 0, 50, 0, 0, 0, 100)).toBe(0); // inside
  });
  it('a rock drifting at a couple of m/s never raises the banner; a 100 m/s closure inside 5 s does', () => {
    expect(warnFor('ROCK', 3, 1.5)).toBe(false);
    expect(warnFor('ROCK', 3, 100)).toBe(true);
    expect(warnFor('ROCK', 8, 100)).toBe(false);
    expect(warnFor('STAR', 10, 3000)).toBe(true);
  });
});
