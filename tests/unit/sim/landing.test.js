import { describe, it, expect } from 'vitest';
import { evaluateTouchdown, createLandingReport, LANDING_THRESHOLDS } from '../../../public/js/sim/landing.js';
import { createShipSim, stepShipSim, setPad, setGear } from '../../../public/js/sim/ship-sim.js';
import { makeBody, muFromSurfaceGravity } from '../../../public/js/sim/gravity.js';
import { withLoadout, G0 } from '../../../public/js/sim/ship-classes.js';
import { len } from '../../../public/js/sim/vec.js';

const DT = 1 / 120;
const R = 6.4e6;
// planet centred below the origin so the surface point (0,0,0) has normal +y
const world = (spinH = 0) => makeBody({ name: 'W', pos: { x: 0, y: -R, z: 0 }, radius: R, mu: muFromSurfaceGravity(G0, R), soi: 1e8, spin: spinH ? 2 * Math.PI / (spinH * 3600) : 0 });
const PAD = { pos: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 }, heading: { x: 0, y: 0, z: -1 }, radius: 25 };
const base = (o) => ({ verticalSpeed: 0.3, drift: 0.1, tiltRad: 0.01, headingErrRad: 0.02, centreDist: 1, padRadius: 25, gearDown: true, bottomed: false, massKg: 36000, ratedMassKg: 36000, ratedVs: 3.5, ...o });

describe('touchdown scoring', () => {
  it('grades a perfect landing S with no damage', () => {
    const r = evaluateTouchdown(createLandingReport(), base({}));
    expect(r.grade).toBe('S'); expect(r.outcome).toBe('PERFECT'); expect(r.damage).toBe(0);
  });

  it('applies vertical-speed thresholds relative to the gear rating', () => {
    const at = (vs) => evaluateTouchdown(createLandingReport(), base({ verticalSpeed: vs }));
    const firm = at(2.5);
    expect(firm.damage).toBe(0); expect(['A', 'B', 'C']).toContain(firm.grade);
    const hard = at(5);
    expect(hard.outcome).toBe('DAMAGED'); expect(hard.damage).toBeGreaterThan(0); expect(hard.damage).toBeLessThan(0.6);
    const crash = at(8);
    expect(crash.outcome).toBe('CRASH'); expect(crash.grade).toBe('F'); expect(crash.damage).toBeGreaterThanOrEqual(0.6);
    expect(at(3.5).damage).toBe(0); // damage starts above the rated sink speed
  });

  it('penalises drift, tilt, heading, centre accuracy and a gear-up landing', () => {
    const r = (o) => evaluateTouchdown(createLandingReport(), base(o));
    expect(r({ drift: 2 }).score).toBeLessThan(r({}).score);
    expect(r({ tiltRad: 30 * Math.PI / 180 }).outcome).toBe('CRASH');
    expect(r({ headingErrRad: 1 }).score).toBeLessThan(r({}).score);
    expect(r({ centreDist: 30 }).outcome).toBe('OFF_PAD');
    const belly = r({ gearDown: false });
    expect(belly.score).toBeLessThanOrEqual(40); expect(belly.damage).toBeGreaterThan(0.1); expect(['D', 'F']).toContain(belly.grade);
  });

  it('a heavier (cargo-laden) ship has a lower safe sink rate', () => {
    const empty = evaluateTouchdown(createLandingReport(), base({}));
    const laden = evaluateTouchdown(createLandingReport(), base({ massKg: 36000 * 1.5 }));
    expect(laden.verticalLimit).toBeLessThan(empty.verticalLimit);
    expect(laden.verticalLimit / empty.verticalLimit).toBeCloseTo(Math.sqrt(1 / 1.5), 9);
    expect(LANDING_THRESHOLDS.vertical.hard).toBe(1);
  });
});

describe('gear contact', () => {
  it('rests on its springs with the designed static compression', () => {
    const W = world(), p = withLoadout('NOVA');
    const sim = createShipSim({ classId: 'NOVA', bodies: [W], pos: { x: 0, y: 6, z: 0 } });
    setPad(sim, PAD); sim.input.flightAssist = false;
    for (let i = 0; i < 120 * 10; i++) stepShipSim(sim, DT);
    expect(sim.state.landed).toBe(true);
    const meanComp = sim.gear.legs.reduce((s, l) => s + l.compression, 0) / sim.gear.legs.length;
    expect(meanComp / (0.35 * p.gear.travel)).toBeCloseTo(1, 1);
    expect(len(sim.body.vel)).toBeLessThan(0.01);
  });

  it('captures and scores a gentle FA-off touchdown on a pad', () => {
    const W = world(), p = withLoadout('WRAITH');
    const h = p.cls.dims[1] / 2 + p.gear.legLength + 0.02;
    const sim = createShipSim({ classId: 'WRAITH', bodies: [W], pos: { x: 2, y: h, z: 0 }, vel: { x: 0, y: -1, z: 0 } });
    setPad(sim, PAD); sim.input.flightAssist = false;
    for (let i = 0; i < 120 * 8; i++) stepShipSim(sim, DT);
    expect(sim.state.touchdowns).toBe(1);
    const r = sim.landingReport;
    expect(r.verticalSpeed).toBeGreaterThan(1); expect(r.verticalSpeed).toBeLessThan(1.5);
    expect(['S', 'A']).toContain(r.grade); expect(r.damage).toBe(0);
    expect(r.centre).toBeCloseTo(2 / 25, 2);
    expect(sim.state.landed).toBe(true);
  });

  it('a belly landing with the gear up damages the hull', () => {
    const W = world();
    const sim = createShipSim({ classId: 'NOVA', bodies: [W], pos: { x: 0, y: 3.5, z: 0 }, vel: { x: 0, y: -2, z: 0 } });
    setPad(sim, PAD); setGear(sim, false); sim.input.flightAssist = false;
    for (let i = 0; i < 120 * 3; i++) stepShipSim(sim, DT);
    expect(sim.landingReport.gearDown).toBe(false);
    expect(sim.state.hull).toBeLessThan(sim.state.hullMax);
  });

  it('a high-speed crash wrecks the hull and the ship does not sink through the ground', () => {
    const W = world();
    const sim = createShipSim({ classId: 'NOVA', bodies: [W], pos: { x: 0, y: 40, z: 0 }, vel: { x: 30, y: -60, z: 0 } });
    sim.input.flightAssist = false; sim.input.roll = 1; // tumbling as it comes in
    for (let i = 0; i < 120 * 6; i++) stepShipSim(sim, DT);
    expect(sim.landingReport.outcome).toBe('CRASH');
    expect(sim.state.hull).toBeLessThan(sim.state.hullMax * 0.5);
    sim.input.roll = 0;
    for (let i = 0; i < 120 * 10; i++) stepShipSim(sim, DT);
    expect(sim.state.altitude).toBeGreaterThan(0); // resting on hull corners or gear, never below the surface
  });

  it('FA-on holds the rotating surface frame: precision descent onto a spinning world has no drift', () => {
    const W = world(6); // fast 6 h spin: equator speed ≈ 1.86 km/s
    const omega = W.spin, h = 40;
    // equator point (0,0,0) moves with v = ω × r = ω·ŷ × (0, R, 0) = 0, so put the ship on the equator along +x instead
    const pos = { x: R, y: -R, z: 0 }; // surface point on the equator, normal +x
    const sim = createShipSim({ classId: 'PHANTOM', bodies: [W], pos: { x: pos.x + h, y: pos.y, z: pos.z }, vel: { x: 0, y: 0, z: -omega * (R + h) } });
    // orient the ship so body +y points along +x (local up)
    sim.body.q.x = 0; sim.body.q.y = 0; sim.body.q.z = -Math.SQRT1_2; sim.body.q.w = Math.SQRT1_2;
    sim.input.precision = true; sim.input.strafeY = -0.08; // ≈1.2 m/s down
    let n = 0;
    while (sim.state.touchdowns === 0 && n < 120 * 90) { stepShipSim(sim, DT); n++; }
    expect(sim.state.touchdowns).toBe(1);
    expect(sim.landingReport.drift).toBeLessThan(0.3);
    expect(sim.landingReport.verticalSpeed).toBeLessThan(1.5);
    expect(sim.landingReport.damage).toBe(0);
  });
});
