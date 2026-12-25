import { describe, it, expect } from 'vitest';
import { offAxisPoint, angleOffNose, crossingLine, distToLine, raceCourse, passedGate, holdTimer } from '../../../public/js/life/staging.js';
import { createRng } from '../../../public/js/gameplay/rng.js';

describe('event staging geometry', () => {
  it('places beacons and pods well off the nose at the asked distance', () => {
    const rng = createRng('off');
    for (let i = 0; i < 200; i++) {
      const o = [1000, -200, 5000], f = [Math.sin(i), 0.2, Math.cos(i)];
      const p = offAxisPoint(rng, o, f, 40000, 50);
      expect(Math.hypot(p[0] - o[0], p[1] - o[1], p[2] - o[2])).toBeCloseTo(40000, 3);
      expect(angleOffNose(o, f, p)).toBeGreaterThanOrEqual(50 - 1e-6);
    }
  });
  it('a passing freighter starts far away and misses the player by the asked distance', () => {
    const rng = createRng('fr');
    for (let i = 0; i < 50; i++) {
      const pl = [rng.float() * 4000 - 2000, 300, -3000 - rng.float() * 3000];
      const [a, b] = crossingLine(rng, pl, [rng.float() * 200 - 100, 0, -150], 3000, 25000);
      expect(Math.hypot(a[0] - pl[0], a[2] - pl[2])).toBeGreaterThan(20000);
      expect(distToLine(pl, a, b)).toBeGreaterThan(2600);
      expect(distToLine(pl, a, b)).toBeLessThan(3400);
    }
  });
  it('race gates stay west of the station lanes and form a course a few km long', () => {
    for (const s of ['a', 'b', 'c', 'd']) {
      const { gates, lengthM } = raceCourse(createRng(s), 6);
      expect(gates).toHaveLength(6);
      for (const g of gates) expect(g[0]).toBeLessThanOrEqual(-700);
      expect(lengthM).toBeGreaterThan(6000);
      expect(lengthM).toBeLessThan(20000);
    }
  });
  it('gate passage is detected along a fast frame step, not only at frame ends', () => {
    expect(passedGate([0, 0, -200], [0, 0, 200], [10, 0, 0], 40)).toBe(true);
    expect(passedGate([0, 0, -200], [0, 0, 200], [60, 0, 0], 40)).toBe(false);
    expect(passedGate([0, 0, 100], [0, 0, 200], [0, 0, 0], 40)).toBe(false);
  });
  it('rescue and salvage need the player to hold close and slow', () => {
    let t = 0;
    for (let i = 0; i < 10; i++) t = holdTimer(t, 0.5, 800, 12, 1000, 30);
    expect(t).toBe(5);
    expect(holdTimer(t, 0.5, 1200, 12, 1000, 30)).toBe(0);
    expect(holdTimer(t, 0.5, 500, 40, 1000, 30)).toBe(0);
  });
});
