import { describe, it, expect } from 'vitest';
import { scoreLanding, cargoAfter, computeReward, contractFailure, worse, CONTRACT } from '../../../public/js/journey/scoring.js';
import { settle, loadRecord, STORAGE_KEY } from '../../../public/js/journey/persist.js';

const good = { vs: 0.6, lateral: 0.2, offset: 0.5, headingErr: 1, gear: true, onAssignedPad: true, cleared: true };

describe('landing score', () => {
  it('a soft, centred, aligned touchdown on pad 3 is an S', () => {
    const r = scoreLanding(good);
    expect(r.grade).toBe('S');
    expect(r.crashed).toBe(false);
    expect(r.metrics.map((m) => m.id)).toEqual(['vs', 'lateral', 'align', 'centre']);
    for (const m of r.metrics) expect(m.q).toBeGreaterThan(0.9);
  });

  it('each metric costs points: descent rate, drift, alignment and distance from the centre', () => {
    expect(scoreLanding({ ...good, vs: 2.0 }).grade).toBe('A');
    expect(scoreLanding({ ...good, vs: 3.2 }).grade).toBe('B');
    expect(scoreLanding({ ...good, lateral: 2.5 }).score).toBeLessThan(scoreLanding(good).score);
    expect(scoreLanding({ ...good, headingErr: 30 }).score).toBe(scoreLanding(good).score - 10);
    expect(scoreLanding({ ...good, offset: 20 }).score).toBeLessThan(85);
    expect(scoreLanding({ ...good, offset: 30 }).grade).toBe('D'); // off the pad
  });

  it('too hard or gear up is a crash', () => {
    expect(scoreLanding({ ...good, vs: 7 }).crashed).toBe(true);
    expect(scoreLanding({ ...good, vs: 2, gear: false }).crashed).toBe(true);
    expect(scoreLanding({ ...good, vs: 7 }).grade).toBe('F');
  });

  it('the wrong pad or no tower clearance caps the grade at C', () => {
    expect(scoreLanding({ ...good, onAssignedPad: false }).grade).toBe('C');
    expect(scoreLanding({ ...good, cleared: false }).grade).toBe('C');
    expect(scoreLanding({ ...good, vs: 4.5, cleared: false }).grade).toBe('C'); // already worse than C stays as it is
    expect(worse('A', 'C')).toBe('C');
    expect(worse('D', 'C')).toBe('D');
  });
});

describe('cargo integrity', () => {
  it('hull loss, hard touchdowns and crashes shake the buoy cores', () => {
    expect(cargoAfter(1, { hullLossPct: 10 })).toBeCloseTo(0.85);
    expect(cargoAfter(1, { touchdownVs: 1.5 })).toBe(1);
    expect(cargoAfter(1, { touchdownVs: 4 })).toBeCloseTo(0.84);
    expect(cargoAfter(1, { crash: true })).toBeCloseTo(0.7);
    expect(cargoAfter(0.1, { crash: true })).toBe(0);
  });

  it('the contract fails below 40% cargo or 20% hull', () => {
    expect(contractFailure({ cargo: 0.39, hullPct: 100 })).toMatch(/cargo/);
    expect(contractFailure({ cargo: 1, hullPct: 19 })).toMatch(/Hull/);
    expect(contractFailure({ cargo: 0.41, hullPct: 21 })).toBeNull();
  });
});

describe('reward', () => {
  it('pays 750 CR plus the grade bonus and the optional objectives', () => {
    const r = computeReward({ grade: 'S', cargo: 1, handFlown: true });
    expect(r.parts[0]).toMatchObject({ label: CONTRACT.title, credits: 750, xp: 210 });
    expect(r.parts[1].label).toBe('Landing grade S');
    expect(r.objectives).toEqual(['landing_grade_a', 'hand_flown', 'intact']);
    const bonus = r.parts[1].credits;
    expect(bonus).toBeGreaterThan(0);
    expect(r.credits).toBe(750 + bonus + 80 + 100 + 120);
    expect(r.rep).toEqual({ harbour: 6 });
  });

  it('a lower grade, damaged cargo or an autopilot pay less', () => {
    const s = computeReward({ grade: 'S', cargo: 1, handFlown: true });
    const c = computeReward({ grade: 'C', cargo: 0.9, handFlown: false });
    expect(c.objectives).toEqual([]);
    expect(c.credits).toBeLessThan(s.credits);
    expect(c.credits).toBeGreaterThanOrEqual(750);
    const half = computeReward({ grade: 'A', cargo: 0.5, handFlown: true }), full = computeReward({ grade: 'A', cargo: 1, handFlown: true });
    expect(half.parts[1].credits).toBeLessThan(full.parts[1].credits);
    expect(computeReward({ grade: 'F', cargo: 1, handFlown: true }).parts.some((p) => p.label.startsWith('Landing'))).toBe(false);
  });
});

function memStorage() { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; }

describe('settling a run', () => {
  it('without a career, the journey ledger pays each reward once', () => {
    const st = memStorage();
    const a = settle({ grade: 'A', cargo: 1, handFlown: true, timeS: 600 }, { storage: st });
    expect(a.paid.via).toBe('journey');
    expect(a.paid.credits).toBe(a.reward.credits);
    const b = settle({ grade: 'A', cargo: 1, handFlown: true, timeS: 550 }, { storage: st });
    expect(b.paid.credits).toBe(0);
    expect(b.paid.reason).toBe('already paid');
    // a better grade later pays only the new parts: the S landing key is the same, so nothing new
    const rec = loadRecord(st);
    expect(rec.credits).toBe(a.reward.credits);
    expect(rec.best).toEqual({ grade: 'A', timeS: 550 });
    expect(rec.completions).toBe(2);
    expect(JSON.parse(st.getItem(STORAGE_KEY)).v).toBe(1);
  });

  it('a practice run is scored but never paid, and does not set the best time', () => {
    const st = memStorage();
    const r = settle({ grade: 'S', cargo: 1, handFlown: true, timeS: 90, practice: true }, { storage: st });
    expect(r.paid).toMatchObject({ credits: 0, via: 'none', reason: 'practice' });
    expect(loadRecord(st).best).toEqual({ grade: 'S', timeS: null });
  });

  it('with a career, the payout goes through career.award with the grade, cargo and objectives', () => {
    const calls = [];
    const career = { award: (...a) => { calls.push(a); return { granted: true, credits: 1200, xp: 300 }; } };
    const r = settle({ grade: 'S', cargo: 0.97, handFlown: true, timeS: 500 }, { career, storage: memStorage() });
    expect(calls).toEqual([[CONTRACT.id, 'S', { cargoIntegrity: 0.97, objectives: ['landing_grade_a', 'hand_flown', 'intact'] }]]);
    expect(r.paid).toMatchObject({ credits: 1200, xp: 300, via: 'career' });
    const refused = settle({ grade: 'S', cargo: 1, handFlown: true, timeS: 500 }, { career: { award: () => ({ granted: false, reason: 'test-flight', credits: 0, xp: 0 }) } });
    expect(refused.paid).toMatchObject({ credits: 0, via: 'career', reason: 'test-flight' });
  });

  it('a broken or missing store does not break settling', () => {
    const bad = { getItem: () => '{not json', setItem: () => { throw new Error('full'); } };
    expect(settle({ grade: 'B', cargo: 1, handFlown: false, timeS: 700 }, { storage: bad }).paid.via).toBe('journey');
    expect(settle({ grade: 'B', cargo: 1, handFlown: false, timeS: 700 }, {}).paid.via).toBe('journey');
  });
});
