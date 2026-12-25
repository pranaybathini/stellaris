import { describe, it, expect } from 'vitest';
import { SITES, chooseAzimuth, driftDirection, faceDirection, facetRadius, nightDirection, tangentFrame, norm } from '../../../public/js/discovery/sites.js';
import { DISCOVERIES } from '../../../public/js/gameplay/journal.js';
import { STAR_SYSTEMS } from '../../../public/js/game/systems-data.js';
import { buildSimBodies } from '../../../public/js/sim/systems.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const P = (b) => [b.pos.x, b.pos.y, b.pos.z];

describe('site data', () => {
  it('builds at least five discoveries, the Ring Hermit among them, each matching its journal entry', () => {
    expect(SITES.length).toBeGreaterThanOrEqual(5);
    expect(SITES.map((s) => s.id)).toContain('ring-hermit');
    for (const s of SITES) {
      const d = DISCOVERIES.find((x) => x.id === s.id);
      expect(d, s.id).toBeTruthy();
      expect(s.sys).toBe(d.sys);
      const sys = STAR_SYSTEMS.find((x) => x.id === s.sys);
      expect(sys.planets.some((p) => p.name.startsWith(s.body)), s.body).toBe(true);
      expect(s.findRange).toBeGreaterThan(s.scanRange); // you find it before you can scan it
      expect(s.signalRange).toBeGreaterThan(s.findRange);
      expect(s.clue.length).toBeGreaterThan(20); expect(s.story.length).toBeGreaterThanOrEqual(2);
      expect(d.needs).toBeUndefined(); // built sites are reachable without campaign prerequisites
    }
  });
  it('prefers systems the player reaches early', () => {
    const early = new Set(['SOLARIS', 'HELIOS', 'PROXIMA']);
    expect(SITES.filter((s) => early.has(s.sys)).length).toBeGreaterThanOrEqual(4);
  });
  it('puts ring sites inside the ring band and the probe inside the atmosphere', () => {
    for (const s of SITES.filter((x) => x.anchor.kind === 'ring')) {
      const pl = STAR_SYSTEMS.find((x) => x.id === s.sys).planets.find((p) => p.name.startsWith(s.body));
      const inner = pl.rings.inner * 200e3, outer = pl.rings.outer * 200e3; // data units -> metres (SCENE_K x 100)
      expect(s.anchor.r).toBeGreaterThan(inner); expect(s.anchor.r).toBeLessThan(outer);
    }
    const probe = SITES.find((s) => s.anchor.kind === 'drift');
    expect(probe.anchor.alt).toBeLessThan(600e3); // Hyperion VII atmosphere top (sim/systems.js PLANET_DATA)
  });
});

describe('placement', () => {
  const sol = STAR_SYSTEMS.find((s) => s.id === 'SOLARIS'), bodies = buildSimBodies(sol);
  const star = P(bodies[0]), ves = P(bodies.find((b) => b.name.startsWith('Vespera')));
  it('faces a surface site toward home and the sun', () => {
    const d = faceDirection({ home: 0.8, sun: 1 }, ves, [0, 0, 0], star);
    expect(Math.hypot(...d)).toBeCloseTo(1);
    expect(dot(d, norm([-ves[0], -ves[1], -ves[2]]))).toBeGreaterThan(0.3);
    expect(dot(d, norm([star[0] - ves[0], star[1] - ves[1], star[2] - ves[2]]))).toBeGreaterThan(0.6); // sun about 40 deg up
  });
  it('puts the night site past the terminator by the asked angle', () => {
    const prox = STAR_SYSTEMS.find((s) => s.id === 'PROXIMA'), pb = buildSimBodies(prox);
    const mer = P(pb.find((b) => b.name.startsWith('Meridian'))), st = P(pb[0]);
    const n = nightDirection(mer, [0, 0, 0], st, 18), sun = norm([st[0] - mer[0], st[1] - mer[1], st[2] - mer[2]]);
    expect(Math.acos(dot(n, sun)) * 180 / Math.PI).toBeCloseTo(108, 3);
  });
  it('chooses the ring azimuth nearest the wanted direction', () => {
    const az = chooseAzimuth((a) => [Math.cos(a), 0, Math.sin(a)], norm([0, 0.3, 1]));
    expect(az).toBeCloseTo(Math.PI / 2, 2);
  });
  it('drifts the probe around the pole at its speed', () => {
    const a = { radius: 7.6e6, alt: 55e3, colat: 0.06, speed: 60 };
    const d0 = driftDirection(a, 0, 0), d1 = driftDirection(a, 0, 100);
    const r = a.radius + a.alt, moved = Math.hypot(...[0, 1, 2].map((i) => (d1[i] - d0[i]) * r));
    expect(moved).toBeCloseTo(6000, -1); // 60 m/s for 100 s
    expect(Math.acos(d0[1])).toBeCloseTo(0.06);
  });
  it('builds a right-handed tangent frame', () => {
    const f = tangentFrame(norm([0.3, 0.5, -0.8]));
    expect(dot(f.east, f.up)).toBeCloseTo(0); expect(dot(f.north, f.up)).toBeCloseTo(0);
    const c = [f.east[1] * f.up[2] - f.east[2] * f.up[1], f.east[2] * f.up[0] - f.east[0] * f.up[2], f.east[0] * f.up[1] - f.east[1] * f.up[0]];
    expect(dot(c, f.north)).toBeCloseTo(-1); // east x up = south
  });
});

describe('facet radius (planet mesh vs the true sphere)', () => {
  const R = 28000, W = 128, H = 96;
  const vert = (i, j) => { const t = j / H * Math.PI, p = i / W * Math.PI * 2; return [-Math.cos(p) * Math.sin(t), Math.cos(t), Math.sin(p) * Math.sin(t)]; };
  it('meets the sphere at mesh vertices', () => {
    for (const [i, j] of [[10, 30], [64, 48], [100, 70]]) expect(facetRadius(vert(i, j), R, W, H)).toBeCloseTo(R, 3);
  });
  it('sits below the sphere between vertices, by at most the chord sagitta', () => {
    const sag = R * (1 - Math.cos(Math.PI / W));
    let worst = 0;
    for (let k = 0; k < 400; k++) {
      const d = norm([Math.sin(k * 1.3) * 2, Math.cos(k * 0.7), Math.sin(k * 2.1 + 1)]);
      const f = facetRadius(d, R, W, H);
      expect(f).toBeLessThanOrEqual(R + 1e-6);
      worst = Math.max(worst, R - f);
    }
    expect(worst).toBeGreaterThan(sag * 0.3);
    expect(worst).toBeLessThan(sag * 2.2);
  });
  it('lies on the triangle plane at a quad centre', () => {
    const a = vert(20, 40), b = vert(20, 41), c = vert(21, 40);
    const m = norm([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]);
    const centroidR = Math.hypot(...[0, 1, 2].map((i) => (a[i] + b[i] + c[i]) / 3 * R));
    expect(facetRadius(m, R, W, H)).toBeCloseTo(centroidR, 2);
  });
});
