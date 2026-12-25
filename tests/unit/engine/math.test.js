import { describe, it, expect } from 'vitest';
import { Matrix4, Quaternion, Vector3 } from '../../../public/js/engine/math.js';

const finite = (arr) => Array.from(arr).every(Number.isFinite);
const close = (a, b, eps = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) < eps);

describe('Vector3.normalize guards', () => {
  it('normalizes ordinary vectors exactly as before (multiply by 1/length)', () => {
    const v = new Vector3(3, 4, 12).normalize();
    const l = Math.hypot(3, 4, 12);
    expect([v.x, v.y, v.z]).toEqual([3 * (1 / l), 4 * (1 / l), 12 * (1 / l)]);
  });
  it('leaves the zero vector at zero instead of NaN', () => {
    const v = new Vector3(0, 0, 0).normalize();
    expect([v.x, v.y, v.z]).toEqual([0, 0, 0]);
  });
  it('maps NaN components to zero', () => {
    const v = new Vector3(NaN, 1, 0).normalize();
    expect([v.x, v.y, v.z]).toEqual([0, 0, 0]);
  });
  it('normalizes huge vectors whose length overflows', () => {
    const v = new Vector3(1e308, 1e308, 0).normalize();
    expect(close([v.x, v.y, v.z], [Math.SQRT1_2, Math.SQRT1_2, 0])).toBe(true);
  });
  it('normalizes subnormal vectors whose 1/length overflows', () => {
    const v = new Vector3(5e-324, 0, 0).normalize();
    expect([v.x, v.y, v.z]).toEqual([1, 0, 0]);
  });
  it('gives up on infinite components', () => {
    const v = new Vector3(Infinity, 1, 0).normalize();
    expect([v.x, v.y, v.z]).toEqual([0, 0, 0]);
  });
});

describe('Quaternion.normalize guards', () => {
  it('normalizes ordinary quaternions', () => {
    const q = new Quaternion(1, 2, 3, 4).normalize();
    expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 12);
  });
  it('turns zero and NaN quaternions into the identity', () => {
    for (const q of [new Quaternion(0, 0, 0, 0), new Quaternion(NaN, 0, 0, 1)]) {
      q.normalize();
      expect([q.x, q.y, q.z, q.w]).toEqual([0, 0, 0, 1]);
    }
  });
});

describe('Matrix4.lookAt guards', () => {
  it('matches the standard view matrix for ordinary input', () => {
    const m = new Matrix4().lookAt(new Vector3(0, 0, 10), new Vector3(0, 0, 0), new Vector3(0, 1, 0));
    expect(close(Array.from(m.elements), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -10, 1])).toBe(true);
  });
  it('stays orthonormal when up is parallel to the view direction', () => {
    for (const up of [new Vector3(0, 1, 0), new Vector3(0, -3, 0)]) {
      const m = new Matrix4().lookAt(new Vector3(0, 10, 0), new Vector3(0, 0, 0), up);
      const e = m.elements;
      expect(finite(e)).toBe(true);
      const x = [e[0], e[4], e[8]], y = [e[1], e[5], e[9]], z = [e[2], e[6], e[10]];
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      expect(dot(x, x)).toBeCloseTo(1, 9); expect(dot(y, y)).toBeCloseTo(1, 9); expect(dot(z, z)).toBeCloseTo(1, 9);
      expect(dot(x, y)).toBeCloseTo(0, 9); expect(dot(x, z)).toBeCloseTo(0, 9); expect(dot(y, z)).toBeCloseTo(0, 9);
    }
  });
  it('handles eye == target and a zero up vector', () => {
    const m = new Matrix4().lookAt(new Vector3(1, 2, 3), new Vector3(1, 2, 3), new Vector3(0, 0, 0));
    expect(finite(m.elements)).toBe(true);
  });
  it('keeps the previous matrix when eye is NaN', () => {
    const m = new Matrix4().lookAt(new Vector3(0, 0, 10), new Vector3(0, 0, 0), new Vector3(0, 1, 0));
    const before = Array.from(m.elements);
    m.lookAt(new Vector3(NaN, 0, 0), new Vector3(0, 0, 0), new Vector3(0, 1, 0));
    expect(Array.from(m.elements)).toEqual(before);
  });
});

describe('Matrix4.invert', () => {
  it('inverts a TRS matrix (M * M^-1 = I)', () => {
    const m = new Matrix4().compose(new Vector3(1, -2, 3), new Quaternion(0.1, 0.2, 0.3, 0.9).normalize(), new Vector3(2, 3, 0.5));
    const inv = new Matrix4().copy(m).invert();
    const p = new Matrix4().multiplyMatrices(m, inv);
    expect(close(Array.from(p.elements), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 1e-5)).toBe(true);
  });
  it('turns singular and non-finite matrices into the identity', () => {
    const singular = new Matrix4().compose(new Vector3(), new Quaternion(), new Vector3(1, 0, 1)).invert();
    expect(Array.from(singular.elements)).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const bad = new Matrix4(); bad.elements[5] = NaN; bad.invert();
    expect(Array.from(bad.elements)).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  });
});

describe('Matrix4.makePerspective guards', () => {
  it('matches the standard projection for ordinary input', () => {
    const e = new Matrix4().makePerspective(90, 2, 1, 101).elements;
    expect(e[0]).toBeCloseTo(0.5, 6); expect(e[5]).toBeCloseTo(1, 6); expect(e[10]).toBeCloseTo(-1.02, 6); expect(e[14]).toBeCloseTo(-2.02, 6); expect(e[11]).toBe(-1);
  });
  it('works with near 0.002 and far 8e6 (log-depth range)', () => {
    expect(finite(new Matrix4().makePerspective(60, 16 / 9, 0.002, 8e6).elements)).toBe(true);
  });
  it('never produces Infinity/NaN for degenerate aspect, fov or planes', () => {
    for (const args of [[60, 0, 0.5, 100], [60, NaN, 0.5, 100], [0, 1, 0.5, 100], [60, 1, 0, 100], [60, 1, 5, 5]]) {
      expect(finite(new Matrix4().makePerspective(...args).elements)).toBe(true);
    }
  });
});
