import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import '../../public/missions.js';

const L = globalThis.StellarisLogic;
const html = readFileSync(new URL('../../public/js/game/systems-data.js', import.meta.url), 'utf8');
const systemIds = [...html.matchAll(/^\s{4}id: '([A-Z]+)',$/gm)].map((m) => m[1]).filter((id) => !['WRAITH', 'PHANTOM', 'NOVA', 'TITAN', 'SPECTRE', 'VOYAGER'].includes(id));
const v = (x, y, z) => ({ x, y, z });

describe('mission data', () => {
  it('finds the eight star systems in the simulator', () => {
    expect(systemIds).toEqual(['SOLARIS', 'HELIOS', 'PROXIMA', 'CRONUS', 'TALVAN', 'CRYOS', 'VULCAN', 'AETHERIA']);
  });
  it('has nine missions with valid steps, systems and entities', () => {
    expect(L.MISSIONS).toHaveLength(9);
    expect(L.validate(L.MISSIONS, L.WORLD, systemIds)).toEqual([]);
    expect(new Set(L.MISSIONS.map((m) => m.id)).size).toBe(9);
  });
  it('only lets you shoot in the missions that call for it', () => {
    const combat = L.MISSIONS.filter((m) => m.steps.some((s) => s.do === 'fight' || s.do === 'escort')).map((m) => m.id);
    expect(combat).toEqual(['m5', 'm8']);
  });
  it('every speaker in the comms is in the cast', () => {
    for (const m of L.MISSIONS) {
      expect(L.CAST[m.giver]).toBeTruthy();
      for (const s of m.steps) for (const [who] of [...(s.say || []), ...(s.wave2 || []), ...((s.ambush && s.ambush.say) || [])]) expect(L.CAST[who], `${m.id} ${who}`).toBeTruthy();
    }
  });
  it('catches a broken mission', () => {
    const bad = [{ id: 'x', title: 'X', sys: 'NOWHERE', steps: [{ do: 'warp' }, { do: 'dock', at: 'ghost' }, { do: 'jump', to: 'MARS' }] }];
    expect(L.validate(bad, L.WORLD, systemIds)).toHaveLength(4);
  });
});

describe('flight logic', () => {
  it('detects passing through a ring in either direction, and misses outside it', () => {
    const c = v(0, 0, 0), n = v(0, 0, -1);
    expect(L.ringPassed(v(0, 1, 5), v(0, 1, -5), c, n, 10)).toBe(true);
    expect(L.ringPassed(v(0, 1, -5), v(0, 1, 5), c, n, 10)).toBe(true);
    expect(L.ringPassed(v(20, 0, 5), v(20, 0, -5), c, n, 10)).toBe(false);
    expect(L.ringPassed(v(0, 0, 50), v(0, 0, 40), c, n, 10)).toBe(false);
  });
  it('checks whether a target is inside the scanner cone', () => {
    expect(L.aligned(v(0, 0, -1), v(0, 0, 0), v(5, 0, -100), 9)).toBe(true);
    expect(L.aligned(v(0, 0, -1), v(0, 0, 0), v(60, 0, -100), 9)).toBe(false);
    expect(L.aligned(v(0, 0, -1), v(0, 0, 0), v(0, 0, 100), 9)).toBe(false);
  });
  it('hits a sphere with a fast bolt segment (no tunnelling)', () => {
    expect(L.segmentHitsSphere(v(0, 0, -50), v(0, 0, 50), v(0, 1, 0), 2)).toBe(true);
    expect(L.segmentHitsSphere(v(0, 0, -50), v(0, 0, 50), v(0, 5, 0), 2)).toBe(false);
  });
  it('leads a moving target so the bolt and target meet', () => {
    const shooter = v(0, 0, 0), target = v(0, 0, -100), tv = v(20, 0, 0), speed = 200;
    const aim = L.leadPoint(shooter, v(0, 0, 0), target, tv, speed);
    const t = Math.hypot(aim.x, aim.y, aim.z) / speed;
    expect(Math.abs(target.x + tv.x * t - aim.x)).toBeLessThan(1e-6);
    expect(aim.x).toBeGreaterThan(0);
  });
  it('walks a convoy route by fraction of its length', () => {
    const at = L.alongPath([[0, 0, 0], [10, 0, 0], [10, 0, 10]], 0.75);
    expect(at.total).toBe(20);
    expect(at.p).toEqual(v(10, 0, 5));
    expect(at.dir).toEqual(v(0, 0, 1));
  });
  it('turns a direction into yaw and pitch that point the nose along it', () => {
    const e = L.faceEuler(v(1, 0, 0));
    const f = v(-Math.cos(e.x) * Math.sin(e.y), Math.sin(e.x), -Math.cos(e.x) * Math.cos(e.y));
    expect(f.x).toBeCloseTo(1); expect(f.y).toBeCloseTo(0); expect(f.z).toBeCloseTo(0);
    expect(L.angleTo(3, -3)).toBeCloseTo(2 * Math.PI - 6);
  });
});

describe('campaign progress', () => {
  const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, s) => m.set(k, s) }; };
  it('saves completions, pays once and survives a reload', () => {
    const store = memory();
    const p = L.createProgress(store);
    expect(p.complete('m1', 500)).toBe(true);
    expect(p.complete('m1', 500)).toBe(false);
    expect(L.createProgress(store).data).toEqual({ done: ['m1'], credits: 500, seenCrawl: false });
  });
  it('ignores a corrupt save', () => {
    const p = L.createProgress({ getItem: () => '{oops', setItem: () => {} });
    expect(p.data.credits).toBe(0);
  });
  it('unlocks missions in order and ranks pilots by credits', () => {
    const done = new Set(['m1']), isDone = (id) => done.has(id);
    expect(L.nextMission(L.MISSIONS, isDone).id).toBe('m2');
    expect(L.unlocked(L.MISSIONS, isDone, 'm2')).toBe(true);
    expect(L.unlocked(L.MISSIONS, isDone, 'm3')).toBe(false);
    expect(L.rankFor(0)).toBe('CADET');
    expect(L.rankFor(3200)).toBe('CAPTAIN');
  });
});
