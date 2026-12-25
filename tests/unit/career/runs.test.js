import { describe, it, expect } from 'vitest';
import { careerBoard, careerWorld, isRunnable, startRun, stepRun, runPayout, cargoKgOf, contractDay, DOCK } from '../../../public/js/career/runs.js';
import { RANKS, rankForXp, rankProgress, claimReward, createProfile } from '../../../public/js/gameplay/economy.js';
import { validateContract } from '../../../public/js/gameplay/contracts.js';

const world = (o = {}) => careerWorld({ day: 7, rankIndex: 0, ...o });
const flying = (o = {}) => ({ sys: 'SOLARIS', mode: 'flight', flying: true, hullPct: 100, landed: false, onPad: false, padName: '', bodyName: '', altitudeM: 1e6, gLoad: 1, pos: { x: 0, y: 0, z: 0 }, dock: null, landingSeq: 0, landing: null, assisted: false, hullHit: 0, ...o });

function deliveryTo(kind) {
  for (let d = 1; d < 60; d++) {
    const c = careerBoard(world({ day: d })).find((x) => x.destination.kind === kind && RUNNABLE_DELIVER.includes(x.type));
    if (c) return c;
  }
  throw new Error('no ' + kind + ' delivery found');
}
const RUNNABLE_DELIVER = ['cargo', 'fragile_cargo', 'passengers', 'emergency_medicine'];

describe('career board', () => {
  it('is deterministic per day and only holds contracts the runtime can fly', () => {
    const a = careerBoard(world()), b = careerBoard(world());
    expect(a.map((c) => c.id)).toEqual(b.map((c) => c.id));
    expect(a.length).toBeGreaterThan(0);
    for (const c of a) { expect(isRunnable(c)).toBe(true); expect(validateContract(c, world())).toEqual([]); }
    expect(careerBoard(world({ day: 8 })).map((c) => c.id)).not.toEqual(a.map((c) => c.id));
  });
  it('contract days roll at midnight UTC', () => {
    expect(contractDay(Date.UTC(2026, 11, 22, 0, 0, 1))).toBe(contractDay(Date.UTC(2026, 11, 22, 23, 59, 59)));
    expect(contractDay(Date.UTC(2026, 11, 23, 0, 0, 1))).toBe(contractDay(Date.UTC(2026, 11, 22)) + 1);
  });
});

describe('delivery runs', () => {
  it('a base delivery completes only on a pad at that base, and pays the landing grade once', () => {
    const c = deliveryTo('base'), run = startRun(c);
    const name = c.destinationName.toUpperCase();
    expect(stepRun(run, flying(), 1).event).toBe(null);
    expect(stepRun(run, flying({ landed: true, onPad: true, padName: 'NE-1 SOMEWHERE ELSE' }), 1).event).toBe(null);
    stepRun(run, flying({ landingSeq: 1, landing: { grade: 'A', outcome: 'LANDED' } }), 0.1);
    const r = stepRun(run, flying({ landed: true, onPad: true, padName: `AZ-3 ${name}`, landingSeq: 1, landing: { grade: 'A', outcome: 'LANDED' } }), 0.1);
    expect(r.event.type).toBe('complete');
    const parts = runPayout(run);
    expect(parts[0]).toMatchObject({ key: `contract:${c.id}`, credits: c.reward.credits });
    expect(parts.some((p) => p.key === `landing:${c.id}`)).toBe(true);
    let prof = createProfile();
    for (const p of parts) prof = claimReward(prof, p.key, p).profile;
    const again = parts.map((p) => claimReward(prof, p.key, p).granted);
    expect(again.every((g) => g === false)).toBe(true); // replaying cannot re-pay
  });

  it('a station delivery needs the dock rule: inside 40 m below 5 m/s for 0.8 s', () => {
    const c = { ...deliveryTo('base'), destination: { kind: 'station', id: 'amber', sys: 'HELIOS' }, destinationName: 'Amber Gate Station' };
    const run = startRun(c);
    expect(stepRun(run, flying(), 1).progress).toMatch(/Jump to HELIOS/);
    const near = flying({ sys: 'HELIOS', dock: { station: 'amber', distM: 30, speed: 3 } });
    expect(stepRun(run, near, 0.5).event).toBe(null);
    expect(stepRun(run, flying({ sys: 'HELIOS', dock: { station: 'amber', distM: 30, speed: 6 } }), 0.5).event).toBe(null); // too fast resets
    expect(stepRun(run, near, 0.5).event).toBe(null);
    expect(stepRun(run, near, DOCK.holdS).event.type).toBe('complete');
  });

  it('fails on hull, fragile cargo integrity and deadlines', () => {
    const c = deliveryTo('base');
    expect(stepRun(startRun(c), flying({ hullPct: 10 }), 0.1).event.type).toBe('fail');
    const fragile = { ...c, cargo: { name: 'glass', massT: 3, fragility: 0.9 }, failureConditions: [{ kind: 'cargo_integrity', min: 0.4 }] };
    const run = startRun(fragile);
    let ev = null;
    for (let i = 0; i < 400 && !ev; i++) ev = stepRun(run, flying({ gLoad: 6 }), 0.1).event; // sustained 6 g
    expect(ev && ev.reason).toMatch(/integrity/);
    const damped = startRun(fragile);
    for (let i = 0; i < 100; i++) stepRun(damped, flying({ gLoad: 3 }), 0.1, { gForceDamp: 0.3 }); // 2.1 g felt: no harm
    expect(damped.integrity).toBe(1);
    const med = { ...c, type: 'emergency_medicine', deadlineMinutes: 2, failureConditions: [] };
    const mr = startRun(med);
    expect(stepRun(mr, flying(), 100).event).toBe(null);
    expect(stepRun(mr, flying(), 30).event.reason).toMatch(/patient/);
  });

  it('the hangar counts as docked at Kestrel; cargo mass goes to the sim loadout', () => {
    const c = { ...deliveryTo('base'), destination: { kind: 'station', id: 'kestrel', sys: 'SOLARIS' }, destinationName: 'Kestrel Relay' };
    expect(stepRun(startRun(c), flying({ mode: 'hangar' }), 0.1).event.type).toBe('complete');
    expect(cargoKgOf({ cargo: { massT: 2.5 } })).toBe(2500);
    expect(cargoKgOf({ cargo: null })).toBe(0);
  });
});

describe('survey runs', () => {
  const c = { id: 'S1', type: 'survey', title: 'Survey', destination: { kind: 'body', id: 'vespera-minor', sys: 'SOLARIS' }, destinationName: 'Vespera Minor',
    reward: { credits: 400, xp: 120, rep: {} }, expectedMinutes: 8, failureConditions: [{ kind: 'abandon' }], params: { points: 2, scanSeconds: 4 },
    optionalObjectives: [{ id: 'low_pass', text: 'Below 40 km', bonus: 80 }] };
  it('needs each point held for its scan time, points spread apart, near the right body', () => {
    const run = startRun(c);
    const over = (x, alt = 30e3) => flying({ bodyName: 'Vespera Minor (Cratered Moon)', altitudeM: alt, pos: { x, y: 0, z: 0 } });
    expect(stepRun(run, flying({ bodyName: 'Thalassa IV', altitudeM: 1000 }), 5).event).toBe(null);
    expect(run.points.length).toBe(0);
    stepRun(run, over(0), 4); expect(run.points.length).toBe(1);
    stepRun(run, over(5000), 4); expect(run.points.length).toBe(1); // too close to point 1
    const r = stepRun(run, over(30000), 4);
    expect(r.event.type).toBe('complete');
    expect(runPayout(run).map((p) => p.key)).toContain('contract:S1:low_pass');
  });
});

describe('ranks come from XP, not credits', () => {
  it('names and thresholds', () => {
    expect(RANKS.map((r) => r.xp)).toEqual([0, 250, 800, 1800, 3400, 6000]);
    expect(rankForXp(249)).toBe('CADET'); expect(rankForXp(250)).toBe('PILOT'); expect(rankForXp(6000)).toBe('ACE OF THE CORRIDOR');
    expect(rankProgress(525).fraction).toBeCloseTo(0.5, 6);
  });
  it('rank gates the board: a Pilot can be offered work a Cadet cannot', () => {
    const types = (r) => new Set(Array.from({ length: 20 }, (_, d) => careerBoard(world({ day: d + 1, rankIndex: r, done: ['m1', 'm2', 'm4'] }))).flat().map((c) => c.type));
    expect(types(0).has('emergency_medicine')).toBe(false);
    expect(types(1).has('emergency_medicine')).toBe(true);
  });
});
