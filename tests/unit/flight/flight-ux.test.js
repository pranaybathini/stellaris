import { describe, it, expect } from 'vitest';
import { THREE } from '../../../public/js/engine/three.js';
import { createControls, updateLever, fullStopInputs, overlayOpen, readControls } from '../../../public/js/game/flight.js';
import { createCameraRig, normalizeMode, smoothDamp, updateCamera, CAMERA_MODES, clearEyeFrom, rayHit } from '../../../public/js/game/camera.js';
import { createShipSim, updateShipSim, v3 } from '../../../public/js/sim/index.js';

const ctl = (o = {}) => Object.assign(createControls(), o);

describe('throttle lever', () => {
  it('Backspace cuts the lever to zero', () => {
    expect(readControls(createControls(), { Backspace: true }).throttleCut).toBe(true);
    expect(updateLever(0.8, ctl({ throttleCut: true }), 0.016)).toBe(0);
  });
  it('with a detent, holding S stops at zero and needs a release before reverse', () => {
    const lv = { detent: false };
    let l = 0.05;
    for (let i = 0; i < 60; i++) l = updateLever(l, ctl({ throttleDown: true }), 1 / 60, lv);
    expect(l).toBe(0);
    expect(lv.detent).toBe(true);
    l = updateLever(l, ctl(), 1 / 60, lv); // release
    expect(lv.detent).toBe(false);
    for (let i = 0; i < 10; i++) l = updateLever(l, ctl({ throttleDown: true }), 1 / 60, lv);
    expect(l).toBeLessThan(0);
    // and back up through zero the same way
    for (let i = 0; i < 120; i++) l = updateLever(l, ctl({ throttleUp: true }), 1 / 60, lv);
    expect(l).toBe(0);
  });
  it('without a detent object the lever passes zero (legacy behaviour)', () => {
    let l = 0.02;
    for (let i = 0; i < 30; i++) l = updateLever(l, ctl({ throttleDown: true }), 1 / 60);
    expect(l).toBeLessThan(0);
  });
});

describe('FA-off full stop', () => {
  const run = (sim, seconds) => {
    for (let t = 0; t < seconds; t += 1 / 60) {
      sim.input.flightAssist = false;
      fullStopInputs(sim.input, sim);
      updateShipSim(sim, 1 / 60);
    }
  };
  it('cancels drift on every axis, not just along the nose', () => {
    const sim = createShipSim({ classId: 'NOVA', bodies: [], vel: v3(30, -12, 25) });
    run(sim, 20);
    const b = sim.body;
    expect(Math.hypot(b.vel.x, b.vel.y, b.vel.z)).toBeLessThan(0.5);
  });
  it('cancels rotation', () => {
    const sim = createShipSim({ classId: 'NOVA', bodies: [], w: v3(0.8, -0.6, 1.2) });
    run(sim, 15);
    const w = sim.body.w;
    expect(Math.hypot(w.x, w.y, w.z)).toBeLessThan(0.02);
  });
  it('clears brake and boost so the retro alone does not fire', () => {
    const sim = createShipSim({ classId: 'NOVA', bodies: [] });
    sim.input.brake = true; sim.input.boost = true;
    fullStopInputs(sim.input, sim);
    expect(sim.input.brake).toBe(false);
    expect(sim.input.boost).toBe(false);
    expect(sim.input.throttle).toBe(0);
  });
});

describe('flight keys while an overlay is open', () => {
  const doc = (modal, menu) => ({
    querySelector: (s) => (s === '.modal.open' && modal ? {} : null),
    documentElement: { classList: { contains: (c) => c === 'menu-open' && menu } },
  });
  it('detects an open modal or command menu', () => {
    expect(overlayOpen(doc(false, false))).toBe(false);
    expect(overlayOpen(doc(true, false))).toBe(true);
    expect(overlayOpen(doc(false, true))).toBe(true);
    expect(overlayOpen(null)).toBe(false);
  });
});

// Two triangles forming a wall across x (-w..w) and y (y0..y1) at depth z.
const wall = (z, y0, y1, w = 5) => [-w, y0, z, w, y0, z, w, y1, z, -w, y0, z, w, y1, z, -w, y1, z];

describe('clear cockpit eye', () => {
  it('rayHit finds the nearest triangle along a ray', () => {
    const tris = Float32Array.from([...wall(-3, -1, 1), ...wall(-8, -1, 1)]);
    expect(rayHit(tris, 0, 0, 0, 0, 0, -1)).toBeCloseTo(3);
    expect(rayHit(tris, 0, 5, 0, 0, 0, -1)).toBe(Infinity);
  });
  it('keeps an eye whose forward view is already clear', () => {
    expect(clearEyeFrom([0, 1, 0], new Float32Array(0))).toEqual([0, 1.1, 0]);
  });
  it('rises over a low block in front (a view over the hull)', () => {
    const e = clearEyeFrom([0, 0, 0], Float32Array.from(wall(-4, -2, 0.8, 40)));
    expect(e[1]).toBeGreaterThan(0.8);
    expect(e[2]).toBe(0);
  });
  it('moves forward past a tall block it cannot see over', () => {
    const e = clearEyeFrom([0, 0, 0], Float32Array.from(wall(-4, -2, 20, 40)));
    expect(e[2]).toBeLessThan(-4);
  });
});

describe('camera modes', () => {
  it('normalizes legacy and unknown mode names', () => {
    expect(normalizeMode('FREE')).toBe('PHOTO');
    expect(normalizeMode('COCKPIT')).toBe('COCKPIT');
    expect(normalizeMode('nonsense')).toBe('CHASE');
    expect(normalizeMode(undefined)).toBe('CHASE');
    for (const m of CAMERA_MODES) expect(normalizeMode(m)).toBe(m);
  });
  it('smoothDamp converges without overshoot and stays stable for huge dt', () => {
    const cur = { x: 10, y: -4, z: 0 }, vel = { x: 0, y: 0, z: 0 }, tgt = { x: 0, y: 0, z: 2 };
    for (let i = 0; i < 300; i++) smoothDamp(cur, tgt, vel, 0.15, 1 / 60);
    expect(Math.abs(cur.x) + Math.abs(cur.y) + Math.abs(cur.z - 2)).toBeLessThan(1e-3);
    const c2 = { x: 5, y: 0, z: 0 }, v2 = { x: 0, y: 0, z: 0 };
    smoothDamp(c2, tgt, v2, 0.1, 10);
    expect(Number.isFinite(c2.x) && Math.abs(c2.x) < 5).toBe(true);
  });
  const ctx = (mode, extra = {}) => ({
    mode, ship: null, shipPos: new THREE.Vector3(0, 0, 0), shipQuat: new THREE.Quaternion(), R: 2, speedFrac: 0, boosting: false,
    cruising: false, hsStage: 0, hyperIntensity: 0, reducedMotion: true, orbitYaw: 0, orbitPitch: 0, orbitDist: 10, keys: {}, ...extra,
  });
  it('COCKPIT flags the rig; during a jump every mode falls back to the chase view', () => {
    const cam = new THREE.PerspectiveCamera(60, 1, 0.01, 1e5), rig = createCameraRig();
    updateCamera(cam, rig, ctx('COCKPIT'), 1 / 60);
    expect(rig.cockpit).toBe(true);
    expect(cam.position.length()).toBeLessThan(2); // inside the ship's radius, at the eye
    for (let i = 0; i < 90; i++) updateCamera(cam, rig, ctx('COCKPIT', { hsStage: 4 }), 1 / 60); // the spring eases out
    expect(rig.cockpit).toBe(false);
    expect(cam.position.z).toBeGreaterThan(2); // behind the ship
  });
  it('recovers from a NaN frame instead of keeping the camera at NaN forever', () => {
    const cam = new THREE.PerspectiveCamera(60, 1, 0.01, 1e5), rig = createCameraRig();
    updateCamera(cam, rig, ctx('CHASE'), NaN);
    rig.rel.x = NaN;
    updateCamera(cam, rig, ctx('CHASE'), 1 / 60);
    expect(Number.isFinite(cam.position.x + cam.position.y + cam.position.z)).toBe(true);
    expect(Number.isFinite(rig.fov)).toBe(true);
  });
  it('PHOTO never starts inside the hull and looks at the ship', () => {
    const cam = new THREE.PerspectiveCamera(60, 1, 0.01, 1e5), rig = createCameraRig();
    cam.position.set(0, 0.1, 0.2); // e.g. coming from the cockpit
    updateCamera(cam, rig, ctx('PHOTO'), 1 / 60);
    expect(cam.position.length()).toBeGreaterThanOrEqual(3 - 1e-6);
    const toShip = new THREE.Vector3().sub(cam.position).normalize();
    const fwd = new THREE.Vector3().copy(cam.target).sub(cam.position).normalize();
    expect(fwd.x * toShip.x + fwd.y * toShip.y + fwd.z * toShip.z).toBeGreaterThan(0.99);
  });
});
