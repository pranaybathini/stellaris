import { describe, it, expect } from 'vitest';
import '../../../public/missions.js';
import { buildRelayStation } from '../../../public/js/game/world-station.js';
import { sweepStructures } from '../../../public/js/game/world-collide.js';
import { STATIONS } from '../../../public/js/game/world.js';

// mission checks in metres and m/s (render units are 100 m).
const L = globalThis.StellarisLogic;

describe('mission units', () => {
  it('docking captures within 40 m below 5 m/s relative to the station', () => {
    expect(L.M_PER_U).toBe(100);
    expect(L.dockReady(39, 4.9)).toBe(true);
    expect(L.dockReady(41, 1)).toBe(false);
    expect(L.dockReady(10, 6)).toBe(false);
    // 8 render units/s (the old "slow" threshold area) is 800 m/s: far too fast
    expect(L.relSpeedMS({ x: 0, y: 0, z: 8 })).toBe(800);
    expect(L.dockReady(0, L.relSpeedMS({ x: 0, y: 0, z: 0.04 }))).toBe(true); // 4 m/s
    expect(L.relSpeedMS({ x: 1, y: 0, z: 0 }, { x: 1, y: 0, z: 0.03 })).toBeCloseTo(3, 9); // relative, not inertial
  });
  it('the relay stations are the world stations (true scale), at their world positions', () => {
    for (const k of ['kestrel', 'amber']) {
      expect(L.WORLD[k].world).toBe(k);
      expect(L.WORLD[k].sys).toBe(STATIONS[k].sys);
      expect(L.WORLD[k].pos).toEqual(STATIONS[k].home);
    }
  });
  it('First Light rings fit a 42 m ship, start outside the hangar and are clear of the relay structure', () => {
    const step = L.MISSIONS.find((m) => m.id === 'm1').steps[0], st = buildRelayStation();
    const S = [{ name: 'K', pos: { x: 0, y: 0, z: 0 }, q: { x: 0, y: 0, z: 0, w: 1 }, colliders: st.colliders, bound: st.bound }];
    expect(step.radius * L.M_PER_U).toBeGreaterThanOrEqual(30);  // 60 m+ across: a Titan (42 m) threads it
    expect(step.radius * L.M_PER_U).toBeLessThanOrEqual(100);
    let prev = { x: 0, y: 0, z: 0 };
    for (const r of step.rings) {
      const c = { x: r[0] * 100, y: r[1] * 100, z: r[2] * 100 };
      expect(Math.hypot(c.x, c.y, c.z)).toBeGreaterThan(500);               // outside the bay and the rabbit lights
      expect(Math.hypot(c.x - prev.x, c.y - prev.y, c.z - prev.z)).toBeLessThan(1500); // a few seconds apart
      expect(sweepStructures(S, prev, c, 10)).toBeNull();                    // the straight line between rings is open
      prev = c;
    }
  });
  it('the ice run gates are reachable with boost: each leg and the whole course need under 300 m/s', () => {
    const step = L.MISSIONS.find((m) => m.id === 'm6').steps.find((s) => s.do === 'rings');
    const pts = step.rings.map((r) => r.map((x) => x * L.M_PER_U));
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
      expect(d / step.timer.bonus).toBeLessThan(300); // every class's boost reaches 340 m/s
      total += d;
    }
    expect(total / (step.timer.start + step.timer.bonus * (pts.length - 2))).toBeLessThan(300);
    expect(step.radius * L.M_PER_U).toBe(60);
  });
});
