import { describe, it, expect } from 'vitest';
import * as L from '../../../public/js/discovery/logic.js';
import { DISCOVERIES } from '../../../public/js/gameplay/journal.js';

const hermit = DISCOVERIES.find((d) => d.id === 'ring-hermit');
const marrow = DISCOVERIES.find((d) => d.id === 'marrow-cargo'); // needs m4
const none = () => false;

describe('discovery progress', () => {
  it('moves forward only, never skips a stage and times every stage', () => {
    let p = L.createProgress();
    let r = L.advance(p, hermit, 0, 10, none);
    expect(r.reached).toEqual([0]); p = r.progress;
    expect(L.stageOf(p, 'ring-hermit')).toBe(0);
    r = L.advance(p, hermit, 2, 30, none); // straight to the payoff fills the find
    expect(r.reached).toEqual([1, 2]); p = r.progress;
    expect(p.entries['ring-hermit']).toEqual({ stage: 2, at: [10, 30, 30] });
    expect(L.advance(p, hermit, 1, 40, none).reached).toEqual([]);
    expect(L.advance(p, hermit, 9, 40, none).reached).toEqual([]); // clamped to the last stage
  });
  it('does not mutate the input', () => {
    const p = L.createProgress(), snap = JSON.stringify(p);
    L.advance(p, hermit, 2, 1, none);
    expect(JSON.stringify(p)).toBe(snap);
  });
  it('honours campaign prerequisites', () => {
    const p = L.createProgress();
    expect(L.isAvailable(marrow, none)).toBe(false);
    const r = L.advance(p, marrow, 0, 1, none);
    expect(r.blocked).toBe('needs'); expect(r.reached).toEqual([]);
    expect(L.advance(p, marrow, 0, 1, (id) => id === 'm4').reached).toEqual([0]);
    expect(L.isAvailable(hermit, none)).toBe(true);
  });
  it('grants the unlock with the payoff, once', () => {
    let p = L.advance(L.createProgress(), hermit, 1, 1, none).progress;
    expect(p.unlocks).toEqual([]);
    p = L.advance(p, hermit, 2, 2, none).progress;
    expect(p.unlocks).toEqual(['storm-forecast']);
  });
});

describe('stage rewards', () => {
  it('splits the design reward: clue pays nothing, the find 20% of the XP, the payoff the rest', () => {
    expect(L.stagePayout(hermit, 0)).toBeNull();
    expect(L.stagePayout(hermit, 1)).toEqual({ credits: 0, xp: 20 });
    expect(L.stagePayout(hermit, 2)).toEqual({ credits: 400, xp: 80 });
    for (const d of DISCOVERIES) {
      let c = 0, x = 0;
      for (let s = 0; s < d.chain.length; s++) { const o = L.stagePayout(d, s); if (o) { c += o.credits; x += o.xp; } }
      expect({ c, x }).toEqual({ c: d.reward.credits, x: d.reward.xp });
    }
  });
  it('lists each reached stage key until it is marked paid, and never again', () => {
    let p = L.advance(L.createProgress(), hermit, 2, 5, none).progress;
    const pend = L.pendingClaims(p, DISCOVERIES);
    expect(pend.map((c) => c.key)).toEqual(['discovery:ring-hermit:1', 'discovery:ring-hermit:2']);
    for (const c of pend) p = L.markPaid(p, c.key, { granted: true, credits: c.payout.credits, xp: c.payout.xp }, 6);
    expect(L.pendingClaims(p, DISCOVERIES)).toEqual([]);
    // a ledger that had already paid (granted false) also settles the key
    let q = L.advance(L.createProgress(), hermit, 1, 5, none).progress;
    q = L.markPaid(q, 'discovery:ring-hermit:1', { granted: false, credits: 0, xp: 0 });
    expect(L.pendingClaims(q, DISCOVERIES)).toEqual([]);
  });
  it('keys rewards in the economy format', () => {
    expect(L.stageKey('vespera-scar', 2)).toBe('discovery:vespera-scar:2');
  });
});

describe('persistence', () => {
  it('round-trips', () => {
    let p = L.advance(L.createProgress(), hermit, 2, 7, none).progress;
    p = L.markPaid(p, 'discovery:ring-hermit:2', { granted: true, credits: 400, xp: 80 }, 8);
    const back = L.deserializeProgress(L.serializeProgress(p), DISCOVERIES);
    expect(back.corrupt).toBe(false); expect(back.repaired).toEqual([]);
    expect(back.progress).toEqual(p);
  });
  it('treats missing data as fresh and unreadable data as corrupt', () => {
    expect(L.deserializeProgress(null, DISCOVERIES)).toEqual({ progress: L.createProgress(), corrupt: false, repaired: [] });
    for (const bad of ['{not json', '[]', '42', JSON.stringify({ version: 99 })]) {
      const r = L.deserializeProgress(bad, DISCOVERIES);
      expect(r.corrupt).toBe(true); expect(r.progress).toEqual(L.createProgress());
    }
  });
  it('repairs bad fields and keeps the good ones', () => {
    const raw = JSON.stringify({
      version: 1,
      entries: { 'ring-hermit': { stage: 7, at: [1, 'x'] }, 'no-such': { stage: 0, at: [1] }, 'vespera-scar': { stage: -2 } },
      paid: { 'discovery:ring-hermit:2': { credits: 400, xp: 80, granted: true }, 'contract:x': {} },
      unlocks: 'oops',
    });
    const r = L.deserializeProgress(raw, DISCOVERIES);
    expect(r.corrupt).toBe(false);
    expect(r.progress.entries).toEqual({ 'ring-hermit': { stage: 2, at: [1, 0, 0] } });
    expect(Object.keys(r.progress.paid)).toEqual(['discovery:ring-hermit:2']);
    expect(r.progress.unlocks).toEqual(['storm-forecast']); // rebuilt from the completed entry
    expect(r.repaired.length).toBeGreaterThanOrEqual(4);
  });
});

describe('scan hold', () => {
  const base = { range: 2500, coneDeg: 10, seconds: 6, dt: 0.5 };
  it('fills in range and on target, drains at half rate off target, needs range', () => {
    let s = L.scanStep(0, { ...base, dist: 2000, cosOff: 1 });
    expect(s).toMatchObject({ inRange: true, onTarget: true }); expect(s.progress).toBeCloseTo(0.5 / 6);
    s = L.scanStep(0.5, { ...base, dist: 2000, cosOff: Math.cos(20 * Math.PI / 180) });
    expect(s.onTarget).toBe(false); expect(s.progress).toBeCloseTo(0.5 - 0.25 / 6);
    s = L.scanStep(0.5, { ...base, dist: 3000, cosOff: 1 });
    expect(s.inRange).toBe(false); expect(s.progress).toBeLessThan(0.5);
    let p = 0; for (let i = 0; i < 12; i++) p = L.scanStep(p, { ...base, dist: 100, cosOff: 1 }).progress;
    expect(p).toBe(1);
  });
  it('reads the nose direction from the sim quaternion (local -Z forward)', () => {
    const f0 = L.forwardOf({ x: 0, y: 0, z: 0, w: 1 });
    expect(f0.x + 0).toBe(0); expect(f0.y + 0).toBe(0); expect(f0.z).toBe(-1);
    const q = { x: 0, y: Math.sin(Math.PI / 4), z: 0, w: Math.cos(Math.PI / 4) }; // yaw +90 deg about +y: -Z turns to -X
    const f = L.forwardOf(q);
    expect(f.x).toBeCloseTo(-1); expect(f.z).toBeCloseTo(0);
    expect(L.cosToTarget({ x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -50 })).toBeCloseTo(1);
  });
});

describe('odometer', () => {
  it('adds real motion, skips teleports and time on the ground', () => {
    const o = L.createOdometer();
    expect(L.stepOdometer(o, { x: 0, y: 0, z: 0 }, 100, 0.1, true)).toBe(0); // first sample only sets the origin
    expect(L.stepOdometer(o, { x: 10, y: 0, z: 0 }, 100, 0.1, true)).toBeCloseTo(10);
    expect(L.stepOdometer(o, { x: 5e7, y: 0, z: 0 }, 100, 0.1, true)).toBe(0); // a system load / respawn
    expect(o.rejected).toBe(1);
    expect(L.stepOdometer(o, { x: 5e7 + 20, y: 0, z: 0 }, 200, 0.1, true, false)).toBe(0); // landed: the ground moves us
    expect(L.stepOdometer(o, { x: 5e7 + 30, y: 0, z: 0 }, 100, 0.1, true)).toBeCloseTo(10);
    expect(o.metres).toBeCloseTo(20); expect(o.seconds).toBeCloseTo(0.2);
    L.stepOdometer(o, { x: 0, y: 0, z: 0 }, 0, 0.1, false); // paused resets the reference, adds nothing
    expect(o.last).toBeNull();
  });
  it('accepts cruise-speed steps the sim reports', () => {
    const o = L.createOdometer();
    L.stepOdometer(o, { x: 0, y: 0, z: 0 }, 2e6, 0.05, true);
    expect(L.stepOdometer(o, { x: 1e5, y: 0, z: 0 }, 2e6, 0.05, true)).toBeCloseTo(1e5);
  });
});
