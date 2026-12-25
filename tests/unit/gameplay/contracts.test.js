import { describe, it, expect } from 'vitest';
import { defaultWorld } from '../../../public/js/gameplay/world-data.js';
import {
  createRng, generateBoard, generateContract, validateContract, rewardBounds, computeReward, estimateMinutes,
  routeOf, availableTypes, computeRisk, TYPE_IDS, CONTRACT_TYPES, AZURE_APPROACH_CONTRACT, riskLevel, resolveLocation
} from '../../../public/js/gameplay/contracts.js';

const ALL_DONE = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9'];
const veteran = (over = {}) => defaultWorld({ flags: { done: ALL_DONE, finale: 'charts' }, player: { ...defaultWorld().player, rank: 4 }, ...over });

describe('seeded rng', () => {
  it('repeats exactly for the same seed and differs for another', () => {
    const a = createRng('kestrel'), b = createRng('kestrel'), c = createRng('amber');
    const sa = Array.from({ length: 8 }, () => a.next()), sb = Array.from({ length: 8 }, () => b.next());
    expect(sa).toEqual(sb);
    expect(Array.from({ length: 8 }, () => c.next())).not.toEqual(sa);
    expect(sa.every((x) => x >= 0 && x < 1)).toBe(true);
  });
  it('forks are independent of draws on the parent', () => {
    const a = createRng(7), b = createRng(7);
    a.next(); a.next();
    expect(a.fork('events').next()).toBe(b.fork('events').next());
  });
});

describe('contract generation', () => {
  it('is deterministic: same world and day give the same board, another day differs', () => {
    const w = defaultWorld();
    expect(generateBoard(w)).toEqual(generateBoard(defaultWorld()));
    expect(generateBoard({ ...w, day: 2 }).map((c) => c.id)).not.toEqual(generateBoard(w).map((c) => c.id));
  });

  it('every generated contract is schema-valid across many days, ranks and locations', () => {
    const worlds = [defaultWorld(), veteran(), veteran({ player: { ...veteran().player, location: { sys: 'SOLARIS', at: 'azure' } } }),
      veteran({ player: { ...veteran().player, rank: 2, location: { sys: 'HELIOS', at: 'amber' } }, conditions: { weather: { azure: 'storm', kharon: 'wind' }, raiderActivity: 0.8 } })];
    let n = 0;
    for (const w of worlds) for (let day = 1; day <= 40; day++) {
      for (const c of generateBoard({ ...w, day })) {
        expect(validateContract(c, w), `${c.id} ${c.type}`).toEqual([]);
        n++;
      }
    }
    expect(n).toBeGreaterThan(800);
  });

  it('can generate all 14 types once the campaign has taught their mechanics', () => {
    const w = veteran();
    expect(availableTypes(w).sort()).toEqual(TYPE_IDS.slice().sort());
    for (const t of TYPE_IDS) {
      let c = null;
      for (let i = 0; i < 30 && !c; i++) c = generateContract(w, t, `t-${t}-${i}`);
      expect(c, t).toBeTruthy();
      expect(validateContract(c, w)).toEqual([]);
      expect(c.type).toBe(t);
    }
  });

  it('gates types by rank and by the campaign mission that teaches them', () => {
    const cadet = availableTypes(defaultWorld());
    expect(cadet).not.toContain('escort');
    expect(cadet).not.toContain('reconnaissance');
    expect(cadet).not.toContain('racing'); // racing waits for First Light
    expect(availableTypes(defaultWorld({ flags: { done: ['m1'] } }))).toContain('racing');
  });

  it('names real places: origin and destination resolve, never the same dock', () => {
    const w = veteran();
    for (let day = 1; day <= 20; day++) for (const c of generateBoard({ ...w, day })) {
      expect(resolveLocation(w, c.origin)).toBeTruthy();
      expect(resolveLocation(w, c.destination)).toBeTruthy();
      if (c.type !== 'racing') expect(c.destination.id).not.toBe(c.origin.id);
      expect(c.description).not.toMatch(/undefined|NaN|\{|\}/);
    }
  });

  it('a cadet board stays inside the cadet risk cap and has a short calm job', () => {
    for (let day = 1; day <= 30; day++) {
      const b = generateBoard({ ...defaultWorld(), day });
      expect(b.length).toBe(6);
      expect(b.every((c) => c.risk.score <= 0.3)).toBe(true);
      expect(b.some((c) => c.risk.level === 'LOW' && c.expectedMinutes <= 10)).toBe(true);
      const counts = {}; for (const c of b) counts[c.type] = (counts[c.type] || 0) + 1;
      expect(Math.max(...Object.values(counts))).toBeLessThanOrEqual(2);
    }
  });

  it('does not offer locked stations (Vulcan relay, Sanctum) before their missions', () => {
    for (let day = 1; day <= 30; day++) for (const c of generateBoard({ ...defaultWorld({ player: { ...defaultWorld().player, rank: 5 } }), day })) {
      expect(['vulcan-relay', 'sanctum']).not.toContain(c.destination.id);
    }
  });
});

describe('reward, risk and duration', () => {
  it('rewards stay within per-type bounds for every rank and extreme inputs', () => {
    for (const type of TYPE_IDS) for (let rank = 0; rank <= 5; rank++) {
      const b = rewardBounds(type, rank);
      for (const [risk, legs, jumps, ly] of [[0, 0, 0, 0], [1, 2, 1, 60], [0.5, 1, 0, 0]]) {
        const r = computeReward({ type, route: { legs, jumps, ly, landings: 2 }, risk, cargo: { fragility: 1 }, rankIndex: rank, rep: 100, variance: 1 });
        expect(r.credits).toBeGreaterThanOrEqual(b.min);
        expect(r.credits).toBeLessThanOrEqual(b.max);
        expect(r.credits % 10).toBe(0);
        expect(r.xp).toBeGreaterThan(0);
      }
    }
  });
  it('pays more for more risk, more distance and better reputation', () => {
    const route = { legs: 1, jumps: 0, ly: 0, landings: 1 };
    const base = computeReward({ type: 'cargo', route, risk: 0.1 }).credits;
    expect(computeReward({ type: 'cargo', route, risk: 0.5 }).credits).toBeGreaterThan(base);
    expect(computeReward({ type: 'cargo', route: { ...route, legs: 2, jumps: 1, ly: 30 }, risk: 0.1 }).credits).toBeGreaterThan(base);
    expect(computeReward({ type: 'cargo', route, risk: 0.1, rep: 100 }).credits).toBeGreaterThanOrEqual(base);
  });
  it('estimates longer trips for jumps and landings, within 3..60 minutes', () => {
    const w = defaultWorld();
    const kestrel = { kind: 'station', id: 'kestrel', sys: 'SOLARIS' };
    const azure = { kind: 'base', id: 'azure', sys: 'SOLARIS' };
    const amber = { kind: 'station', id: 'amber', sys: 'HELIOS' };
    const local = estimateMinutes(routeOf(w, kestrel, azure), 'cargo');
    const jump = estimateMinutes(routeOf(w, kestrel, amber), 'cargo');
    expect(local).toBeGreaterThanOrEqual(8); expect(local).toBeLessThanOrEqual(12); // the Azure Approach's 8-12 minutes
    expect(jump).toBeGreaterThan(estimateMinutes(routeOf(w, kestrel, { kind: 'body', id: 'vespera-minor', sys: 'SOLARIS' }), 'cargo'));
    for (const t of TYPE_IDS) { const m = estimateMinutes({ legs: 2, jumps: 1, ly: 60, landings: 2, chargeTime: 5 }, t); expect(m).toBeGreaterThanOrEqual(3); expect(m).toBeLessThanOrEqual(60); }
  });
  it('risk levels follow the score', () => {
    expect(riskLevel(0.1)).toBe('LOW'); expect(riskLevel(0.3)).toBe('MODERATE'); expect(riskLevel(0.6)).toBe('HIGH'); expect(riskLevel(0.9)).toBe('EXTREME');
  });
  it('the truce ending removes corridor raider risk', () => {
    const route = { jumps: 1, legs: 2, ly: 20, landings: 0 };
    const charts = veteran({ conditions: { weather: {}, raiderActivity: 0.9 } });
    const truce = veteran({ flags: { done: ALL_DONE, finale: 'truce' }, conditions: { weather: {}, raiderActivity: 0.9 } });
    const dest = { id: 'amber', sys: 'HELIOS', name: 'Amber Gate Station' };
    expect(computeRisk(truce, 'cargo', route, dest, null).score).toBeLessThan(computeRisk(charts, 'cargo', route, dest, null).score);
  });
});

describe('the Azure Approach contract', () => {
  it('is a valid handcrafted contract from Kestrel to Azure Deep Port', () => {
    expect(validateContract(AZURE_APPROACH_CONTRACT, defaultWorld())).toEqual([]);
    expect(AZURE_APPROACH_CONTRACT.origin.id).toBe('kestrel');
    expect(AZURE_APPROACH_CONTRACT.destination.id).toBe('azure');
    expect(AZURE_APPROACH_CONTRACT.expectedMinutes).toBeGreaterThanOrEqual(8);
    expect(AZURE_APPROACH_CONTRACT.expectedMinutes).toBeLessThanOrEqual(12);
  });
  it('validation catches broken contracts', () => {
    const w = defaultWorld();
    const bad = { ...AZURE_APPROACH_CONTRACT, handcrafted: false, type: 'teleport', destination: { kind: 'base', id: 'atlantis', sys: 'SOLARIS' }, cargo: null, risk: { score: 0.9, level: 'LOW' } };
    const e = validateContract(bad, w);
    expect(e.some((x) => x.startsWith('type'))).toBe(true);
    expect(e.some((x) => x.startsWith('destination'))).toBe(true);
    expect(e).toContain('risk');
    expect(validateContract({ ...generateBoard(w)[0], reward: { credits: 999999, xp: 1, rep: {} } }, w).some((x) => x.startsWith('reward'))).toBe(true);
  });
});
