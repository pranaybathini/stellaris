import { describe, it, expect } from 'vitest';
import { createShipSim, stepShipSim, updateShipSim } from '../../../public/js/sim/ship-sim.js';
import { buildSimBodies } from '../../../public/js/sim/systems.js';
import { SOLARIS } from './fixtures/systems.js';
import { qLookDir, quat } from '../../../public/js/sim/vec.js';

// Worst ordinary case for the player ship: inside Thalassa's atmosphere (drag, aero torque, heating, rotating frame),
// close enough for gear contact checks, Flight Assist on with gravity compensation, five bodies for gravity/cruise checks.
function scenario() {
  const bodies = buildSimBodies(SOLARIS), T = bodies[1];
  // level flight 1.5 km above the equator: nose along the surface (-z), belly toward the planet (+x is up here)
  const q = qLookDir(quat(), { x: 0, y: 0, z: -1 }, { x: 1, y: 0, z: 0 });
  const sim = createShipSim({ classId: 'NOVA', loadout: { cargoKg: 8000 }, bodies, pos: { x: T.pos.x + T.radius + 1500, y: T.pos.y, z: T.pos.z }, q });
  sim.input.throttle = 0.6; sim.input.yaw = 0.3;
  return sim;
}

describe('benchmark', () => {
  it('player-ship step costs well under 0.2 ms', () => {
    const sim = scenario();
    for (let i = 0; i < 20000; i++) stepShipSim(sim, 1 / 120); // warm up the JIT
    const N = 200000, t0 = performance.now();
    for (let i = 0; i < N; i++) {
      if ((i & 1023) === 0) { sim.input.yaw = -sim.input.yaw; sim.state.fuelKg = sim.params.fuelCapKg; } // endless fuel for the benchmark
      stepShipSim(sim, 1 / 120);
    }
    const perStepMs = (performance.now() - t0) / N;
    const t1 = performance.now();
    for (let i = 0; i < 20000; i++) { if ((i & 511) === 0) sim.state.fuelKg = sim.params.fuelCapKg; updateShipSim(sim, 1 / 60); } // 2 steps + frame read
    const perFrameMs = (performance.now() - t1) / 20000;
    console.log(`[sim bench] stepShipSim ${(perStepMs * 1000).toFixed(2)} µs/step, updateShipSim @60 fps ${(perFrameMs * 1000).toFixed(2)} µs/frame`);
    expect(Number.isFinite(sim.body.pos.x)).toBe(true);
    expect(sim.state.altitude).toBeGreaterThan(500); // still flying circles in the atmosphere, not on the ground
    expect(perStepMs).toBeLessThan(0.05); // target 0.2 ms; 4x headroom for slow CI machines
  });
});
