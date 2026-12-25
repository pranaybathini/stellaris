import { describe, it, expect } from 'vitest';
import * as G from '../../../public/js/journey/geometry.js';
import { createCtx, checkpointPose, poseToWorld, applyPose, FINAL_LEAD } from '../../../public/js/journey/world.js';

function ctx() {
  const c = createCtx();
  c.kestrel = { pos: G.v(1000, 0, 0) };
  c.planet = { index: 3, pos: G.v(-3.2e10, -5e9, -8.4e10), radius: 6.4e6, spin: 5.63e-5, spinAxis: G.v(0, 1, 0) };
  const n = G.norm(G.v(0.3, -0.2, 0.93)), heading = G.norm(G.cross(n, G.v(0, 1, 0)));
  c.base = { pos: G.add(c.planet.pos, G.scale(n, c.planet.radius)), q: G.qLook(heading, n) };
  const ax = G.baseAxes(c.base);
  c.pad = { id: 'AZ-3', x: 35, z: 0, deck: 18, radius: 23, pos: G.toWorld(c.base, G.v(35, 18, 0)), normal: ax.up, heading: ax.heading, right: ax.right };
  return c;
}
const close = (a, b, eps) => expect(G.dist(a, b)).toBeLessThan(eps);

describe('geometry', () => {
  it('corridor points and coordinates are inverse; the glide slope and PAPI agree', () => {
    const c = ctx();
    const p = G.corridorPoint(c.base, c.planet, 20e3, 5e3, 120);
    const k = G.corridorCoords(c.base, c.planet, p);
    expect(k.along).toBeCloseTo(20e3, 0);
    expect(k.alt).toBeCloseTo(5e3, 0);
    expect(Math.abs(k.cross - 120)).toBeLessThan(2);
    const onSlope = G.add(c.pad.pos, G.add(G.scale(c.pad.normal, G.glideHeight(2000)), G.scale(c.pad.heading, -2000)));
    expect(G.glideElevation(c.pad, onSlope).elev).toBeCloseTo(G.GLIDE_DEG, 3);
    expect(G.papiWord(G.papi(G.GLIDE_DEG))).toBe('ON SLOPE');
    expect(G.papiWord(G.papi(G.GLIDE_DEG + 1))).toBe('HIGH');
    expect(G.papiWord(G.papi(G.GLIDE_DEG - 1))).toBe('LOW');
  });

  it('the cruise route clears the planet on both legs and ends at the entry interface', () => {
    const c = ctx();
    for (const start of [G.v(0, 0, -3060), G.v(-6.4e10, -1e10, -1.7e11), G.v(1e9, 2e8, -2e10)]) {
      const r = G.cruiseRoute(c.base, c.planet, start);
      expect(G.segmentDistance(start, r.cm1, c.planet.pos)).toBeGreaterThan(c.planet.radius + 3000e3);
      const e = G.corridorCoords(c.base, c.planet, r.entry);
      expect(e.alt).toBeCloseTo(G.ROUTE.entryAlt, 0);
      expect(e.along).toBeCloseTo(G.ROUTE.entryRange, 0);
      // the last leg comes down steeply enough for the cruise drive to arrive by itself (nose within 0.5 rad of centre)
      const leg = G.norm(G.sub(r.entry, r.cm1)), down = G.norm(G.sub(c.planet.pos, r.entry));
      expect(Math.acos(G.dot(leg, down))).toBeLessThan(0.4);
    }
  });

  it('qLook points the nose along the requested direction with the body up near the requested up', () => {
    const f = G.norm(G.v(1, -0.2, 0.3)), q = G.qLook(f, G.v(0, 1, 0));
    close(G.forwardOf(q), f, 1e-9);
    expect(G.qRot(q, G.v(0, 1, 0)).y).toBeGreaterThan(0.9);
  });
});

describe('checkpoint poses', () => {
  it('Kestrel poses are in the station frame at rest', () => {
    const c = ctx();
    const p = checkpointPose('departure', c), w = poseToWorld(p, c);
    close(w.pos, G.v(1000, 0, -3060), 1e-9);
    expect(G.len(w.vel)).toBe(0);
    close(G.forwardOf(w.q), G.v(0, 0, -1), 1e-9);
    expect(checkpointPose('start', c).gear).toBe(false);
  });

  it('the entry pose sits on the corridor, heading for the pad, moving with the surface', () => {
    const c = ctx();
    const p = checkpointPose('entry', c), w = poseToWorld(p, c);
    const k = G.corridorCoords(c.base, c.planet, w.pos);
    expect(k.along).toBeCloseTo(G.ROUTE.entryRange, -1);
    expect(k.alt).toBeCloseTo(25.5e3, -1);
    const rel = G.sub(w.vel, G.surfaceVel(c.planet, w.pos));
    expect(G.len(rel)).toBeCloseTo(250, 6);
    expect(G.dot(G.norm(rel), c.pad.heading)).toBeGreaterThan(0.95); // toward the pad
    expect(Math.abs(G.flightPathAngle(c.planet, w.pos, rel) + 15)).toBeLessThan(1); // 15° below the base horizon
    close(G.forwardOf(w.q), G.norm(rel), 1e-6); // nose along the flight path
    expect(G.len(G.surfaceVel(c.planet, w.pos))).toBeGreaterThan(300); // the surface really moves
  });

  it('the final pose is on the 9° glide slope just before gate F1, with the gear up', () => {
    const c = ctx();
    const p = checkpointPose('final', c), w = poseToWorld(p, c);
    const ge = G.glideElevation(c.pad, w.pos);
    expect(ge.elev).toBeCloseTo(G.GLIDE_DEG, 0);
    expect(ge.range).toBeCloseTo(G.FINAL_GATES[0].d + FINAL_LEAD, -2);
    expect(FINAL_LEAD).toBeGreaterThan(0);
    expect(p.gear).toBe(false);
    expect(p.speed).toBe(70);
  });

  it('a pose needs its world; an unknown checkpoint has none', () => {
    const c = createCtx();
    expect(checkpointPose('start', c)).toBeNull();
    expect(checkpointPose('entry', c)).toBeNull();
    expect(checkpointPose('nope', ctx())).toBeNull();
  });

  it('applyPose writes the legacy mirrors in render units, the gear, the lever and the hull', () => {
    const c = ctx(), set = (o) => ({ ...o, set(x, y, z, w) { this.x = x; this.y = y; this.z = z; if (w !== undefined) this.w = w; } });
    const calls = [];
    const S = {
      state: { shipPos: set({}), shipVel: set({}), shipQuat: set({}), throttle: 0.5, flight: { gear: { deployed: true, t: 1 } } },
      originShift: { x: 10, y: 0, z: -5 }, sim: { params: { localMaxSpeed: 350 } }, hull: 60,
      setGear: (d) => calls.push(['gear', d]), repair: () => calls.push(['repair']), damage: (n) => calls.push(['damage', n]),
    };
    expect(applyPose(S, checkpointPose('final', c), c, 80)).toBe(true);
    const w = poseToWorld(checkpointPose('final', c), c);
    expect(S.state.shipPos.x).toBeCloseTo(w.pos.x / 100 - 10, 6);
    expect(S.state.shipPos.z).toBeCloseTo(w.pos.z / 100 + 5, 6);
    expect(S.state.shipVel.y).toBeCloseTo(w.vel.y / 100, 9);
    expect(S.state.shipQuat.w).toBeCloseTo(w.q.w, 9);
    expect(S.state.throttle).toBeCloseTo(70 / 350, 9);
    expect(S.state.flight.gear.deployed).toBe(false);
    expect(calls).toEqual([['gear', false], ['repair'], ['damage', 20]]);
  });
});
