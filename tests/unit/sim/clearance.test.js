import { describe, it, expect } from 'vitest';
import { createShipSim, stepShipSim, updateShipSim, setPad, restHeight } from '../../../public/js/sim/ship-sim.js';
import { makeBody, muFromSurfaceGravity } from '../../../public/js/sim/gravity.js';
import { G0 } from '../../../public/js/sim/ship-classes.js';

// Telemetry altitude is ground clearance: measured to the pad deck when a pad is the sim's ground, and to the
// ship's resting height, so a parked ship reads ~0 and no impact warning fires while landed or hovering.
const DT = 1 / 120, R = 6.4e6, DECK = 22; // pad deck 22 m above the sphere (an elevated sea platform)
const world = (spinH = 0) => makeBody({ name: 'W', pos: { x: 0, y: -R, z: 0 }, radius: R, mu: muFromSurfaceGravity(G0, R), soi: 1e8, atmosphere: null, spin: spinH ? 2 * Math.PI / (spinH * 3600) : 0 });
const PAD = { pos: { x: 0, y: DECK, z: 0 }, normal: { x: 0, y: 1, z: 0 }, heading: { x: 0, y: 0, z: -1 }, radius: 23 };

describe('ground clearance telemetry', () => {
  it('reads ~0 m parked on an elevated pad deck, and the sphere height separately', () => {
    const sim = createShipSim({ classId: 'NOVA', bodies: [world()], pos: { x: 0, y: DECK + restHeight(sim0()) + 0.3, z: 0 } });
    setPad(sim, PAD); sim.input.flightAssist = false;
    for (let i = 0; i < 120 * 8; i++) stepShipSim(sim, DT);
    const f = updateShipSim(sim, 0);
    expect(sim.state.landed).toBe(true);
    expect(f.telemetry.altitude).toBeLessThan(0.3);
    expect(f.telemetry.onPad).toBe(true);
    expect(f.telemetry.altitudeCentre).toBeGreaterThan(DECK); // still the sphere-based physics altitude
    expect(f.warnings.impact).toBe(false);
    expect(Number.isFinite(f.warnings.impactTime)).toBe(false);
  });

  it('hovering 50 m over the pad on a spinning world: clearance 50 m, no impact warning', () => {
    const W = world(6), h = 50;
    // pad on the equator along +x, normal +x; it moves with the surface at ω·R along -z
    const vSurf = -W.spin * (R + DECK);
    const pad = { pos: { x: R + DECK, y: -R, z: 0 }, normal: { x: 1, y: 0, z: 0 }, heading: { x: 0, y: 0, z: -1 }, radius: 23, velocity: { x: 0, y: 0, z: vSurf } };
    const sim = createShipSim({ classId: 'PHANTOM', bodies: [W], pos: { x: R + DECK + h, y: -R, z: 0 }, vel: { x: 0, y: 0, z: -W.spin * (R + DECK + h) } });
    sim.body.q.x = 0; sim.body.q.y = 0; sim.body.q.z = -Math.SQRT1_2; sim.body.q.w = Math.SQRT1_2; // body up along +x
    setPad(sim, pad); // the game re-places the pad every frame; over 1 s the static plane stays within 0.3 m
    let maxImpact = false;
    for (let i = 0; i < 120; i++) { const f = updateShipSim(sim, DT); maxImpact = maxImpact || f.warnings.impact; }
    const f = updateShipSim(sim, 0);
    expect(maxImpact).toBe(false);
    expect(Math.abs(f.telemetry.altitude - (h - restHeight(sim)))).toBeLessThan(3);
    expect(Math.abs(f.telemetry.verticalSpeed)).toBeLessThan(1); // relative to the moving deck, not inertial
  });

  it('warns about a fast descent toward the deck', () => {
    const sim = createShipSim({ classId: 'TITAN', bodies: [world()], pos: { x: 0, y: DECK + 300, z: 0 }, vel: { x: 0, y: -60, z: 0 } });
    setPad(sim, PAD); sim.input.flightAssist = false;
    const f = updateShipSim(sim, DT);
    expect(f.warnings.impact).toBe(true);
    expect(f.warnings.impactTime).toBeGreaterThan(4);
    expect(f.warnings.impactTime).toBeLessThan(5.5); // (300 − rest height) / 60
  });
});

function sim0() { return createShipSim({ classId: 'NOVA', bodies: [] }); }
