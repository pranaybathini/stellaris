import { describe, it, expect } from 'vitest';
import * as V from '../../../public/js/sim/vec.js';

const close = (a, b, eps = 1e-9) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('vec3 / quaternion helpers', () => {
  it('rotates and inverse-rotates consistently, and body axes match rotation of unit vectors', () => {
    const q = V.qNormalize(V.quat(), V.quat(0.3, -0.5, 0.2, 0.8));
    const v = V.v3(1.5, -2, 0.25), r = V.qRotate(V.v3(), q, v), back = V.qRotateInv(V.v3(), q, r);
    close(back.x, v.x); close(back.y, v.y); close(back.z, v.z);
    const f = V.qForward(V.v3(), q), f2 = V.qRotate(V.v3(), q, V.v3(0, 0, -1));
    const u = V.qUp(V.v3(), q), u2 = V.qRotate(V.v3(), q, V.v3(0, 1, 0));
    const rt = V.qRight(V.v3(), q), r2 = V.qRotate(V.v3(), q, V.v3(1, 0, 0));
    for (const [a, b] of [[f, f2], [u, u2], [rt, r2]]) { close(a.x, b.x); close(a.y, b.y); close(a.z, b.z); }
  });

  it('is alias-safe for cross and qMul', () => {
    const a = V.v3(1, 2, 3); V.cross(a, a, V.v3(0, 0, 1));
    expect(a).toEqual({ x: 2, y: -1, z: 0 });
    const q = V.qFromAxisAngle(V.quat(), V.v3(0, 1, 0), 0.4);
    V.qMul(q, q, q);
    const ref = V.qFromAxisAngle(V.quat(), V.v3(0, 1, 0), 0.8);
    close(q.y, ref.y); close(q.w, ref.w);
  });

  it('qLookDir points the nose (-z) along the requested direction', () => {
    const dir = V.normalize(V.v3(), V.v3(0.3, 0.4, -0.86));
    const q = V.qLookDir(V.quat(), dir, V.v3(0, 1, 0)), f = V.qForward(V.v3(), q);
    close(f.x, dir.x, 1e-9); close(f.y, dir.y, 1e-9); close(f.z, dir.z, 1e-9);
  });

  it('keeps the quaternion normalised over a million integration steps', () => {
    const q = V.quat(), w = V.v3(0.7, -1.3, 2.1);
    for (let i = 0; i < 1e6; i++) V.qIntegrateBody(q, w, 1 / 120);
    close(V.qLen(q), 1, 1e-12);
  });

  it('integrating a constant body rate matches the axis-angle rotation', () => {
    const q = V.quat(), w = V.v3(0, 0.5, 0);
    for (let i = 0; i < 120; i++) V.qIntegrateBody(q, w, 1 / 120); // 0.5 rad
    const ref = V.qFromAxisAngle(V.quat(), V.v3(0, 1, 0), 0.5);
    close(q.y, ref.y, 1e-12); close(q.w, ref.w, 1e-12);
  });
});
