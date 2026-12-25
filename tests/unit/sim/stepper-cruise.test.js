import { describe, it, expect } from 'vitest';
import { createStepper, advance } from '../../../public/js/sim/stepper.js';
import { createShipSim, updateShipSim, stepShipSim, engageCruise, cancelCruise, emergencyDrop } from '../../../public/js/sim/ship-sim.js';
import { CRUISE, cruiseEta, lockDistance, approachAltitude } from '../../../public/js/sim/cruise.js';
import { makeBody, muFromSurfaceGravity, altitude } from '../../../public/js/sim/gravity.js';
import { buildSimBodies } from '../../../public/js/sim/systems.js';
import { qLookDir, quat, v3, len, normalize, sub } from '../../../public/js/sim/vec.js';
import { SOLARIS } from './fixtures/systems.js';

describe('fixed-timestep stepper', () => {
  it('takes whole steps, reports alpha, clamps long gaps and caps substeps', () => {
    const st = createStepper({ dt: 0.01, maxSubsteps: 5, maxFrameTime: 0.25 });
    let calls = 0; const step = () => { calls++; };
    expect(advance(st, 0.025, step)).toBe(2); expect(st.alpha).toBeCloseTo(0.5, 9);
    expect(advance(st, 10, step)).toBe(5);    // tab came back after 10 s: clamped, capped, no spiral
    expect(st.dropped).toBeGreaterThan(9.7); expect(st.alpha).toBeLessThan(1);
    expect(advance(st, NaN, step)).toBe(0); expect(advance(st, -1, step)).toBe(0);
    expect(calls).toBe(7);
  });

  it('gives the same trajectory at 30, 60 and 144 fps render rates', () => {
    const P = makeBody({ name: 'P', pos: { x: 0, y: -7e6, z: 0 }, radius: 6.4e6, mu: muFromSurfaceGravity(9.2, 6.4e6), soi: 1e8 });
    const runAt = (fps) => {
      const sim = createShipSim({ classId: 'NOVA', bodies: [P], vel: { x: 50, y: 0, z: -120 } });
      sim.input.flightAssist = false;
      const frames = fps * 10;
      for (let k = 0; k < frames; k++) {
        const t = k / fps; // inputs change at t = 2 s, 5 s, 7 s: frame boundaries at every rate
        sim.input.throttle = t < 2 ? 1 : t < 5 ? 0 : 0.4;
        sim.input.yaw = t >= 2 && t < 5 ? 0.6 : 0;
        sim.input.pitch = t >= 7 ? -0.3 : 0;
        sim.input.flightAssist = t < 7 ? false : true;
        updateShipSim(sim, 1 / fps);
      }
      return sim.frame;
    };
    const a = runAt(30), b = runAt(60), c = runAt(144);
    for (const f of [b, c]) {
      expect(Math.hypot(f.pos.x - a.pos.x, f.pos.y - a.pos.y, f.pos.z - a.pos.z)).toBeLessThan(1e-6);
      expect(Math.abs(f.q.x - a.q.x) + Math.abs(f.q.y - a.q.y) + Math.abs(f.q.z - a.q.z) + Math.abs(f.q.w - a.q.w)).toBeLessThan(1e-9);
    }
    expect(len(a.vel)).toBeGreaterThan(100); // the scenario actually moved
  });
});

// ---- cruise ----
function shipNear(bodies, fromIdx, toIdx, altM, classId = 'NOVA', aim = true) {
  const A = bodies[fromIdx], B = bodies[toIdx], dir = normalize(v3(), sub(v3(), B.pos, A.pos));
  const pos = { x: A.pos.x + dir.x * (A.radius + altM), y: A.pos.y + dir.y * (A.radius + altM), z: A.pos.z + dir.z * (A.radius + altM) };
  const q = qLookDir(quat(), aim ? dir : { x: -dir.y, y: dir.x, z: 0 }, { x: 0, y: 1, z: 0 });
  return createShipSim({ classId, bodies, pos, q });
}
function runCruise(sim, maxS = 400) {
  const seen = [], dt = 1 / 120; let t = 0, last = '';
  while (t < maxS) {
    stepShipSim(sim, dt); t += dt;
    if (sim.cruise.state !== last) { last = sim.cruise.state; seen.push(last); }
    if (sim.state.cruiseExits > 0 && sim.cruise.state === CRUISE.IDLE) break;
  }
  return { seen, t };
}

describe('system cruise', () => {
  const bodies = buildSimBodies(SOLARIS); // 0 Solaris A, 1 Thalassa, 2 Vespera, 3 Hyperion

  it('runs ALIGNING -> SPOOLING -> CRUISING -> DECELERATING -> EXIT and arrives in tens of seconds', () => {
    const sim = shipNear(bodies, 1, 3, 30e3, 'NOVA', false); // starts pointing 90° off: must align
    expect(engageCruise(sim, 3)).toBe(true);
    const { seen, t } = runCruise(sim);
    expect(seen).toEqual(['ALIGNING', 'SPOOLING', 'CRUISING', 'DECELERATING', 'IDLE']);
    expect(sim.state.lastExitReason).toBe('ARRIVED');
    expect(t).toBeGreaterThan(20); expect(t).toBeLessThan(240);
    const alt = altitude(bodies[3], sim.body.pos);
    expect(alt).toBeLessThan(sim.cruise.approachAlt * 1.05); expect(alt).toBeGreaterThan(sim.cruise.approachAlt * 0.8);
    // Hyperion has an atmosphere: the hand-back point is where ½ρv² at exit speed is at most 5 kPa
    const H = bodies[3].atmosphere, rho = H.rho0 * Math.exp(-sim.cruise.approachAlt / H.scaleHeight);
    expect(0.5 * rho * sim.cruise.exitSpeed ** 2).toBeLessThanOrEqual(5e3 + 1e-6);
    expect(approachAltitude(bodies[3], undefined, sim.cruise.exitSpeed)).toBe(sim.cruise.approachAlt);
    expect(len(sim.body.vel)).toBeLessThanOrEqual(sim.params.localMaxSpeed); // handed back at local speed
  });

  it('every class reaches Hyperion from Thalassa within a few minutes; faster classes arrive sooner', () => {
    const times = {};
    for (const id of ['SPECTRE', 'TITAN']) { const sim = shipNear(bodies, 1, 3, 30e3, id); engageCruise(sim, 3); times[id] = runCruise(sim).t; }
    expect(times.SPECTRE).toBeLessThan(times.TITAN);
    expect(times.TITAN).toBeLessThan(180);
  });

  it('refuses to engage when mass-locked', () => {
    const sim = shipNear(bodies, 1, 3, 5e3);
    expect(lockDistance(bodies[1])).toBeGreaterThan(5e3);
    expect(engageCruise(sim, 3)).toBe(false);
    expect(sim.cruise.reason).toBe('MASS_LOCKED');
    expect(updateShipSim(sim, 1 / 60).warnings.massLocked).toBe(true);
  });

  it('manual cancel decelerates to local speed; emergency drop exits at once with a heat spike', () => {
    const a = shipNear(bodies, 1, 3, 30e3);
    engageCruise(a, 3);
    while (a.cruise.state !== CRUISE.CRUISING || a.cruise.speed < 1e6) stepShipSim(a, 1 / 120);
    cancelCruise(a);
    expect(a.cruise.state).toBe(CRUISE.DECELERATING);
    const r = runCruise(a, 30);
    expect(a.state.lastExitReason).toBe('CANCELLED'); expect(r.t).toBeLessThan(10);
    expect(len(a.body.vel)).toBeLessThanOrEqual(a.params.localMaxSpeed);

    const b = shipNear(bodies, 1, 3, 30e3);
    engageCruise(b, 3);
    while (b.cruise.state !== CRUISE.CRUISING || b.cruise.speed < 1e6) stepShipSim(b, 1 / 120);
    const h0 = b.state.heat;
    emergencyDrop(b); stepShipSim(b, 1 / 120);
    expect(b.state.lastExitReason).toBe('EMERGENCY_DROP'); expect(b.cruise.state).toBe(CRUISE.IDLE);
    expect(b.state.heat).toBeGreaterThan(h0 + 30); expect(b.state.hull).toBeLessThan(b.state.hullMax);
  });

  it('terminates safely when the path drops into a foreign gravity well, and warns first', () => {
    const mk = (name, x, r) => makeBody({ name, pos: { x, y: 0, z: 0 }, radius: r, mu: muFromSurfaceGravity(9, r), soi: r * 4 });
    const line = [mk('Start', 0, 5e6), mk('Rock', 60e6, 3e6), mk('Goal', 150e6, 5e6)];
    const sim = createShipSim({ classId: 'NOVA', bodies: line, pos: { x: 5e6 + 30e3, y: 0, z: 0 }, q: qLookDir(quat(), { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }) });
    expect(engageCruise(sim, 2)).toBe(true);
    let warned = false, t = 0;
    while (t < 200 && sim.state.cruiseExits === 0) { stepShipSim(sim, 1 / 120); t += 1 / 120; warned ||= sim.cruise.warn.obstruction; }
    expect(warned).toBe(true);
    expect(sim.state.lastExitReason).toBe('MASS_LOCK');
    expect(altitude(line[1], sim.body.pos)).toBeGreaterThan(0); // stopped short of the rock
    expect(len(sim.body.vel)).toBeLessThanOrEqual(sim.params.localMaxSpeed);
  });

  it('warns about overshoot when flying past the destination or too fast without auto-decel', () => {
    const sim = shipNear(bodies, 1, 3, 30e3);
    engageCruise(sim, 3);
    while (sim.cruise.state !== CRUISE.CRUISING || sim.cruise.timeInState < 3) stepShipSim(sim, 1 / 120);
    sim.cruise.autoDecel = false; // manual: no destination profile, no auto-steer
    let warned = false;
    for (let i = 0; i < 120 * 40 && !warned; i++) { stepShipSim(sim, 1 / 120); warned = sim.cruise.warn.overshoot; }
    expect(warned).toBe(true);
  });

  it('ETA estimate matches the closed-form profile limits', () => {
    expect(cruiseEta(0, 3e6, 300, 0.5)).toBe(0);
    const k = 0.5, e = 300, vmax = 3e6, x1 = (vmax - e) / k;
    expect(cruiseEta(x1, vmax, e, k)).toBeCloseTo(Math.log(vmax / e) / k, 6);
    expect(cruiseEta(x1 + 3e7, vmax, e, k)).toBeCloseTo(10 + Math.log(vmax / e) / k, 6);
  });
});
