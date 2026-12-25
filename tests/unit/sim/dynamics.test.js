import { describe, it, expect } from 'vitest';
import { createShipSim, stepShipSim, updateShipSim, setLoadout } from '../../../public/js/sim/ship-sim.js';
import { createBody, integrate, clearForces, addForceWorld, addTorqueBody, angularMomentumWorld } from '../../../public/js/sim/rigid-body.js';
import { withLoadout, performance, SHIP_CLASSES, CLASS_IDS } from '../../../public/js/sim/ship-classes.js';
import { brakingDistance } from '../../../public/js/sim/navigation.js';
import { v3, len, qLen, qForward } from '../../../public/js/sim/vec.js';

const DT = 1 / 120;
const run = (sim, seconds) => { const n = Math.round(seconds / DT); for (let i = 0; i < n; i++) stepShipSim(sim, DT); };

describe('rigid body', () => {
  it('a = F/m exactly for a constant force', () => {
    const b = createBody({ mass: 50000, inertia: [1, 1, 1] });
    for (let i = 0; i < 120; i++) { clearForces(b); addForceWorld(b, { x: 1e5, y: 0, z: 0 }); integrate(b, DT); }
    expect(b.vel.x).toBeCloseTo(1e5 / 50000 * 1, 9); // 2 m/s after 1 s
  });

  it('conserves world angular momentum while tumbling torque-free (asymmetric inertia)', () => {
    const b = createBody({ mass: 1, inertia: [3, 5, 7], w: { x: 0.4, y: 0.05, z: 0.3 } });
    const L0 = angularMomentumWorld(v3(), b);
    for (let i = 0; i < 120 * 60; i++) { clearForces(b); integrate(b, DT); }
    const L1 = angularMomentumWorld(v3(), b);
    expect(Math.hypot(L1.x - L0.x, L1.y - L0.y, L1.z - L0.z) / len(L0)).toBeLessThan(0.01);
    expect(Math.abs(qLen(b.q) - 1)).toBeLessThan(1e-12);
  });

  it('quaternion stays normalised over a long run with torque pulses', () => {
    const b = createBody({ mass: 1, inertia: [2, 3, 4] });
    for (let i = 0; i < 500000; i++) { clearForces(b); addTorqueBody(b, { x: Math.sin(i * 0.001), y: Math.cos(i * 0.0013), z: 0.2 * Math.sin(i * 0.0007) }); integrate(b, DT); }
    expect(Math.abs(qLen(b.q) - 1)).toBeLessThan(1e-12);
    expect(len(b.w)).toBeLessThanOrEqual(b.maxAngVel + 1e-9);
  });
});

describe('Flight Assist OFF: inertial flight', () => {
  it('conserves momentum with no input and no gravity (no speed decay in vacuum)', () => {
    const sim = createShipSim({ classId: 'WRAITH', vel: { x: 120, y: -30, z: -400 }, w: { x: 0, y: 0.3, z: 0 } });
    sim.input.flightAssist = false;
    const p0 = sim.body.mass * 120;
    run(sim, 60);
    expect(sim.body.vel.x).toBe(120); expect(sim.body.vel.y).toBe(-30); expect(sim.body.vel.z).toBe(-400);
    expect(sim.body.mass * sim.body.vel.x).toBe(p0);
    expect(sim.body.w.y).toBeCloseTo(0.3, 12); // rotation persists, independent of travel direction
    expect(sim.state.fuelKg).toBe(sim.params.fuelCapKg);
  });

  it('keeps velocity after thrust is cut, and lateral velocity persists while the nose turns', () => {
    const sim = createShipSim({ classId: 'NOVA' });
    sim.input.flightAssist = false;
    sim.input.strafeX = 1; run(sim, 2); sim.input.strafeX = 0;
    const vx = sim.body.vel.x;
    expect(vx).toBeGreaterThan(30);
    sim.input.yaw = 1; run(sim, 1.5); sim.input.yaw = 0; // spin the nose; travel is unchanged
    run(sim, 10);
    expect(sim.body.vel.x).toBeCloseTo(vx, 9);
    expect(Math.abs(sim.body.w.y)).toBeGreaterThan(0.5); // still rotating: needs counter-torque
  });

  it('initial acceleration equals main thrust / mass', () => {
    const sim = createShipSim({ classId: 'TITAN' });
    sim.input.flightAssist = false; sim.input.throttle = 1;
    stepShipSim(sim, DT);
    const a = len(sim.body.vel) / DT;
    expect(a).toBeCloseTo(sim.params.thrustN.main / withLoadout('TITAN').massKg, 2);
  });

  it('simulated stop matches braking distance d = v²/(2a)', () => {
    for (const id of ['WRAITH', 'TITAN']) {
      const v0 = 300, sim = createShipSim({ classId: id, vel: { x: 0, y: 0, z: -v0 } });
      sim.input.flightAssist = false; sim.input.brake = true;
      const a = sim.params.thrustN.retro / sim.body.mass, expected = brakingDistance(v0, a);
      let d = 0;
      while (-sim.body.vel.z > 0) { const z0 = sim.body.pos.z; stepShipSim(sim, DT); d += z0 - sim.body.pos.z; }
      // fuel burn lightens the ship slightly, so the real stop is a little shorter
      expect(d / expected).toBeGreaterThan(0.985); expect(d / expected).toBeLessThan(1.01);
    }
  });
});

describe('Flight Assist ON', () => {
  it('reaches the commanded speed and stops the ship when input is released', () => {
    const sim = createShipSim({ classId: 'NOVA' });
    sim.input.throttle = 1; run(sim, 20);
    expect(len(sim.body.vel)).toBeCloseTo(sim.params.localMaxSpeed, 1);
    sim.input.throttle = 0;
    const tStop = sim.params.localMaxSpeed / (sim.params.thrustN.retro / sim.body.mass);
    run(sim, tStop + 2.5);
    expect(len(sim.body.vel)).toBeLessThan(0.1);
  });

  it('damps rotation when the stick is released', () => {
    const sim = createShipSim({ classId: 'PHANTOM' });
    sim.input.yaw = 1; sim.input.roll = -1; run(sim, 2);
    expect(sim.body.w.y).toBeCloseTo(sim.params.maxRate[1], 3);
    sim.input.yaw = 0; sim.input.roll = 0; run(sim, 2);
    expect(len(sim.body.w)).toBeLessThan(1e-3);
  });

  it('precision mode caps speed at 50 m/s', () => {
    const sim = createShipSim({ classId: 'WRAITH' });
    sim.input.precision = true; sim.input.throttle = 1; run(sim, 10);
    expect(len(sim.body.vel)).toBeCloseTo(50, 2);
  });

  it('reports thruster activations from the applied forces', () => {
    const sim = createShipSim({ classId: 'NOVA' });
    sim.input.throttle = 1; stepShipSim(sim, DT);
    expect(sim.ctrl.thrusters.main).toBeCloseTo(1, 6); expect(sim.ctrl.thrusters.retro).toBe(0);
    run(sim, 20); sim.input.throttle = 0; stepShipSim(sim, DT);
    expect(sim.ctrl.thrusters.retro).toBeCloseTo(1, 6); expect(sim.ctrl.thrusters.main).toBe(0);
    sim.input.yaw = -1; stepShipSim(sim, DT);
    expect(sim.ctrl.thrusters.yawRight).toBeGreaterThan(0.5); expect(sim.ctrl.thrusters.yawLeft).toBe(0);
  });
});

describe('ship classes and cargo', () => {
  it('six classes differ mechanically', () => {
    expect(CLASS_IDS).toEqual(['WRAITH', 'PHANTOM', 'NOVA', 'TITAN', 'SPECTRE', 'VOYAGER']);
    const perf = Object.fromEntries(CLASS_IDS.map((id) => [id, performance(withLoadout(id))]));
    const maxBy = (f) => CLASS_IDS.reduce((a, b) => (f(b) > f(a) ? b : a));
    const minBy = (f) => CLASS_IDS.reduce((a, b) => (f(b) < f(a) ? b : a));
    expect(maxBy((id) => perf[id].accelMain)).toBe('SPECTRE');
    expect(maxBy((id) => perf[id].angAccel[1])).toBe('WRAITH');
    expect(minBy((id) => perf[id].angAccel[1])).toBe('TITAN');
    expect(maxBy((id) => SHIP_CLASSES[id].hull)).toBe('TITAN');
    expect(minBy((id) => SHIP_CLASSES[id].signature)).toBe('PHANTOM');
    expect(maxBy((id) => SHIP_CLASSES[id].boostHeatPerSec)).toBe('SPECTRE');
    expect(maxBy((id) => perf[id].deltaV)).toBe('VOYAGER');
    expect(maxBy((id) => SHIP_CLASSES[id].sensorRangeM)).toBe('VOYAGER');
    expect(maxBy((id) => SHIP_CLASSES[id].cargoCapKg)).toBe('TITAN');
  });

  it('cargo lowers acceleration and angular response, lengthens braking, raises fuel per delta-v', () => {
    const empty = withLoadout('NOVA'), full = withLoadout('NOVA', { cargoKg: 16000 });
    const pe = performance(empty), pf = performance(full);
    expect(pf.accelMain).toBeLessThan(pe.accelMain * 0.85);
    expect(pf.angAccel[0]).toBeLessThan(pe.angAccel[0]);
    expect(pf.brakingDistance(300)).toBeGreaterThan(pe.brakingDistance(300) * 1.15);
    expect(pf.deltaV).toBeLessThan(pe.deltaV);
    // same delta-v through the sim costs more fuel when loaded
    const burn = (loadout) => {
      const sim = createShipSim({ classId: 'NOVA', loadout }); sim.input.flightAssist = false; sim.input.throttle = 1;
      while (len(sim.body.vel) < 200) stepShipSim(sim, DT);
      return sim.params.fuelCapKg - sim.state.fuelKg;
    };
    expect(burn({ cargoKg: 16000 })).toBeGreaterThan(burn({}) * 1.15);
  });

  it('clamps cargo to capacity and modules change derived numbers', () => {
    const p = withLoadout('WRAITH', { cargoKg: 1e6, modules: ['armor_plating', 'cargo_rack'] });
    expect(p.cargoClamped).toBe(true); expect(p.cargoKg).toBeCloseTo(4000 * 1.6, 6);
    expect(p.hull).toBeCloseTo(70 * 1.35, 6);
    const sim = createShipSim({ classId: 'WRAITH' });
    const m0 = sim.body.mass; setLoadout(sim, { cargoKg: 2000 });
    expect(sim.body.mass).toBeCloseTo(m0 + 2000, 6);
  });

  it('fuel burn makes the ship lighter', () => {
    const sim = createShipSim({ classId: 'SPECTRE' }); sim.input.flightAssist = false; sim.input.throttle = 1;
    const m0 = sim.body.mass; run(sim, 10);
    expect(sim.body.mass).toBeLessThan(m0);
    expect(sim.body.mass).toBeCloseTo(sim.params.dryKg + sim.state.fuelKg, 6);
  });

  it('boost heats the ship; Spectre overheats fastest and loses boost until it cools', () => {
    const time = (id) => {
      const sim = createShipSim({ classId: id }); sim.input.flightAssist = false; sim.input.throttle = 1; sim.input.boost = true;
      let t = 0; while (!sim.state.overheated && t < 120) { stepShipSim(sim, DT); t += DT; }
      return [t, sim];
    };
    const [tSpectre, s] = time('SPECTRE'), [tNova] = time('NOVA');
    expect(tSpectre).toBeLessThan(8); expect(tNova).toBeGreaterThan(tSpectre * 3);
    stepShipSim(s, DT); expect(s.ctrl.boosting).toBe(false);
    s.input.boost = false; run(s, 10); expect(s.state.overheated).toBe(false);
    expect(qForward(v3(), s.body.q).z).toBeCloseTo(-1, 9);
  });
});

describe('telemetry', () => {
  it('reports braking distance and regime', () => {
    const sim = createShipSim({ classId: 'NOVA', vel: { x: 0, y: 0, z: -40 } });
    sim.input.flightAssist = false;
    let f = updateShipSim(sim, 1 / 60);
    expect(f.telemetry.regime).toBe('PRECISION');
    sim.body.vel.z = -200; f = updateShipSim(sim, 1 / 60);
    expect(f.telemetry.regime).toBe('LOCAL');
    expect(f.telemetry.brakingDistance).toBeCloseTo(200 * 200 / (2 * sim.params.thrustN.retro / sim.body.mass), 6);
  });
});
