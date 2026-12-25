import { describe, it, expect } from 'vitest';
import {
  readControls, createControls, updateLever, applyControls, attitudeInputs, targetInfo, landingInfo, bodyInfo,
  updateGearAnim, createFlightState, renderToSim, simToRenderPos, GEAR_TIME,
} from '../../../public/js/game/flight.js';
import { createShipSim, updateShipSim, qFromAxisAngle, quat, v3 } from '../../../public/js/sim/index.js';
import { buildSimBodies } from '../../../public/js/sim/systems.js';
import { SOLARIS } from '../sim/fixtures/systems.js';

const fakeSim = (bodies, extra = {}) => ({
  bodies, cruise: { state: 'IDLE', targetIndex: -1, eta: Infinity }, gear: { deployed: false },
  state: { frameVel: v3(), dominant: -1, altitude: Infinity }, ...extra,
});

describe('input mapping', () => {
  it('maps the flight keys to axes', () => {
    const c = readControls(createControls(), { ArrowUp: true, KeyA: true, KeyQ: true, KeyX: true, KeyR: true, KeyB: true, ShiftLeft: true, KeyW: true });
    expect(c).toMatchObject({ pitch: 1, yaw: 1, roll: 1, strafeX: 1, strafeY: 1, brake: true, boost: true, throttleUp: true, throttleDown: false });
    const d = readControls(createControls(), { KeyK: true, KeyD: true, KeyE: true, KeyZ: true, KeyF: true, KeyS: true });
    expect(d).toMatchObject({ pitch: -1, yaw: -1, roll: -1, strafeX: -1, strafeY: -1, brake: false, boost: false, throttleDown: true });
  });
  it('mixes touch stick and mouse aim, clamps to ±1 and honours invert pitch', () => {
    const c = readControls(createControls(), {}, { touchStick: { active: true, x: 0.5, y: -0.5 }, mouseSteer: true, mouseNorm: { x: 1, y: 0 } });
    expect(c.yaw).toBe(-1); // −0.55 − 0.85, clamped
    expect(c.pitch).toBeCloseTo(0.55);
    const inv = readControls(createControls(), { ArrowUp: true }, { invertPitch: true });
    expect(inv.pitch).toBe(-1);
    expect(readControls(createControls(), {}, { touchBrake: true }).throttleDown).toBe(true);
  });
  it('moves the throttle lever at the legacy rates within −0.25..1', () => {
    const up = { ...createControls(), throttleUp: true }, down = { ...createControls(), throttleDown: true }, brake = { ...createControls(), brake: true };
    expect(updateLever(0, up, 1)).toBeCloseTo(0.45);
    expect(updateLever(0.9, up, 1)).toBe(1);
    expect(updateLever(0, down, 1)).toBe(-0.25);
    expect(updateLever(0.5, brake, 0.25)).toBeCloseTo(0.2);
    expect(updateLever(-0.2, brake, 1)).toBe(0); // the brake returns a reverse lever to neutral (legacy)
  });
  it('writes the sim input: reverse lever scales to a full reverse set-point', () => {
    const inp = {};
    applyControls(inp, { ...createControls(), pitch: 0.5, strafeX: -1, boost: true }, 0.6, true);
    expect(inp).toMatchObject({ throttle: 0.6, pitch: 0.5, strafeX: -1, boost: true, flightAssist: true, precision: false, brake: false });
    applyControls(inp, createControls(), -0.25, true);
    expect(inp.throttle).toBe(-1);
  });
  it('assist-off brake fires only while moving forward, and cuts thrust', () => {
    const inp = {}, c = { ...createControls(), brake: true };
    applyControls(inp, c, 0.5, false, 20);
    expect(inp.brake).toBe(true); expect(inp.throttle).toBe(0);
    applyControls(inp, c, 0.5, false, 0.1);
    expect(inp.brake).toBe(false); // stopped: no retro burn that would reverse the ship
    applyControls(inp, c, 0.5, true, -5);
    expect(inp.brake).toBe(true); // with assist the controller brakes to rest in any direction
  });
});

describe('autopilot attitude inputs', () => {
  const rate = [1, 1, 1];
  it('is zero when aligned', () => {
    const out = {}, q = quat();
    expect(attitudeInputs(out, q, q, rate)).toBeCloseTo(0);
    expect(Math.abs(out.pitch) + Math.abs(out.yaw) + Math.abs(out.roll)).toBeCloseTo(0);
  });
  it('commands the axis of the error rotation, with the right sign', () => {
    const out = {};
    const ang = attitudeInputs(out, quat(), qFromAxisAngle(quat(), { x: 1, y: 0, z: 0 }, 0.2), rate);
    expect(ang).toBeCloseTo(0.2);
    expect(out.pitch).toBeCloseTo(0.5); expect(out.yaw).toBeCloseTo(0); expect(out.roll).toBeCloseTo(0);
    attitudeInputs(out, quat(), qFromAxisAngle(quat(), { x: 0, y: 1, z: 0 }, -1), rate);
    expect(out.yaw).toBe(-1); // saturated
  });
  it('takes the short way round', () => {
    const out = {}, qt = qFromAxisAngle(quat(), { x: 0, y: 0, z: 1 }, 0.1);
    const neg = { x: -qt.x, y: -qt.y, z: -qt.z, w: -qt.w }; // same rotation, other hemisphere
    expect(attitudeInputs(out, quat(), neg, rate)).toBeCloseTo(0.1);
    expect(out.roll).toBeGreaterThan(0);
  });
});

describe('derived telemetry', () => {
  const body = { name: 'Rock', pos: v3(10000, 0, 0), radius: 1000 };
  it('target: distance to surface, closing speed, ETA and closest approach', () => {
    const d = createFlightState().derived, sim = fakeSim([body]);
    const t = targetInfo(d, sim, v3(0, 0, 0), v3(100, 0, 0), 0);
    expect(t.name).toBe('Rock');
    expect(t.distanceM).toBeCloseTo(9000);
    expect(t.closingSpeed).toBeCloseTo(100);
    expect(t.eta).toBeCloseTo(90);
    expect(t.closestApproachM).toBeCloseTo(-1000); // straight at the centre: a collision course
    expect(t.closestApproachT).toBeCloseTo(100);
    expect(t.bearing).toEqual([1, 0, 0]);
  });
  it('target: a passing course has a positive miss distance at the right time', () => {
    const d = createFlightState().derived, sim = fakeSim([body]);
    const t = targetInfo(d, sim, v3(0, 3000, 0), v3(50, 0, 0), 0); // passes 3 km from the centre, 2 km above the surface
    expect(t.closestApproachM).toBeCloseTo(2000);
    expect(t.closestApproachT).toBeCloseTo(200);
    const away = targetInfo(d, sim, v3(0, 0, 0), v3(-10, 0, 0), 0);
    expect(away.eta).toBe(Infinity);
  });
  it('target: uses the cruise drive ETA while cruising to it, and clears with no target', () => {
    const d = createFlightState().derived, sim = fakeSim([body], { cruise: { state: 'CRUISING', targetIndex: 0, eta: 42 } });
    expect(targetInfo(d, sim, v3(), v3(1, 0, 0), 0).eta).toBe(42);
    expect(targetInfo(d, sim, v3(), v3(), -1)).toBeNull();
    expect(d.target).toBeNull();
  });
  it('prograde is relative to the surface frame; the dominant body block is filled', () => {
    const d = createFlightState().derived;
    const sim = fakeSim([body], { state: { frameVel: v3(0, 0, -30), dominant: 0, altitude: 500 } });
    bodyInfo(d, sim, v3(40, 0, -30)); // moving with the surface plus 40 m/s east
    expect(d.prograde[0]).toBeCloseTo(1); expect(d.prograde[2]).toBeCloseTo(0);
    expect(d.retrograde[0]).toBeCloseTo(-1);
    expect(d.bodyName).toBe('Rock'); expect(d.bodyRadiusM).toBe(1000); expect(d.atmosphere).toBeNull();
  });
  it('atmosphere block from the real Thalassa model', () => {
    const bodies = buildSimBodies(SOLARIS), ti = bodies.findIndex((b) => b.atmosphere);
    const d = createFlightState().derived, sim = fakeSim(bodies, { state: { frameVel: v3(), dominant: ti, altitude: 0 } });
    bodyInfo(d, sim, v3(1, 0, 0));
    expect(d.atmosphere.rho).toBeGreaterThan(0.5);
    expect(d.atmosphere.top).toBeGreaterThan(10e3);
  });
  it('landing: height split into lateral offset, sink rate and heading error', () => {
    const d = createFlightState().derived, sim = fakeSim([]);
    const pad = { name: 'Pad A', pos: v3(0, 0, 0), normal: v3(0, 1, 0), heading: v3(0, 0, -1), velocity: v3(), radius: 30 };
    const yaw90 = qFromAxisAngle(quat(), { x: 0, y: 1, z: 0 }, Math.PI / 2); // nose to −x
    const L = landingInfo(d, sim, v3(3, 40, 4), v3(1, -2, 0), yaw90, pad, 'CLEARED');
    expect(L.padName).toBe('Pad A');
    expect(L.lateralM).toBeCloseTo(5);
    expect(L.distanceM).toBeCloseTo(Math.hypot(3, 40, 4));
    expect(L.verticalSpeed).toBeCloseTo(-2);
    expect(L.lateralSpeed).toBeCloseTo(1);
    expect(L.headingErrDeg).toBeCloseTo(90);
    expect(L.clearance).toBe('CLEARED');
    expect(landingInfo(d, sim, v3(), v3(), quat(), null)).toBeNull();
  });
  it('gear animation runs 0 -> 1 over GEAR_TIME and back', () => {
    const g = { deployed: false, t: 0 };
    updateGearAnim(g, true, GEAR_TIME / 2); expect(g.t).toBeCloseTo(0.5); expect(g.deployed).toBe(true);
    updateGearAnim(g, true, GEAR_TIME); expect(g.t).toBe(1);
    updateGearAnim(g, false, GEAR_TIME * 0.25); expect(g.t).toBeCloseTo(0.75);
  });
});

describe('render <-> sim coordinates', () => {
  it('round-trips through the floating origin at planetary distances without loss', () => {
    const shift = { x: 1.5e6, y: -2e5, z: 3.25e6 }, r = { x: 12.345, y: -0.5, z: 49.9 };
    const s = renderToSim(v3(), r, shift);
    expect(s.x).toBeCloseTo((r.x + shift.x) * 100, 6);
    const back = simToRenderPos(v3(), s, shift);
    expect(back.x).toBeCloseTo(r.x, 6); expect(back.y).toBeCloseTo(r.y, 6); expect(back.z).toBeCloseTo(r.z, 6);
  });
});

describe('sim integration through the mapping', () => {
  it('throttle via the lever accelerates the ship along its nose; FA-off coasts', () => {
    const sim = createShipSim({ classId: 'NOVA', bodies: [] }), c = createControls();
    applyControls(sim.input, c, 0.6, true);
    for (let i = 0; i < 120; i++) updateShipSim(sim, 1 / 60);
    const vz = sim.body.vel.z;
    expect(vz).toBeLessThan(-20); // −z is forward
    applyControls(sim.input, c, 0, false);
    for (let i = 0; i < 60; i++) updateShipSim(sim, 1 / 60);
    expect(sim.body.vel.z).toBeCloseTo(vz, 0); // Newtonian: no thrust, no drag in space
  });
});
