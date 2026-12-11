import { describe, it, expect } from 'vitest';
import { interceptTime, leadPoint, segmentSphere, applyDamage, mulberry32 } from '../../src/game/math.js';
import { SectorDirector, INTRO_TIME, INTERLUDE_TIME, sectorStars, defaultProgress, recordClear, loadProgress, saveProgress, isCampaignComplete } from '../../src/game/sector.js';
import { computeCombatStats, combatRatings, CAMPAIGN, DEFAULT_CONFIG, tierScaling, ENEMY_TYPES } from '../../src/data/combat.js';
import { computeEffectiveStats, SHIP_CLASSES, CONFIG_OPTIONS } from '../../src/data/ships.js';
import { STAR_SYSTEMS } from '../../src/data/systems.js';
import { QualityController } from '../../src/engine/quality.js';

describe('targeting math', () => {
  it('finds the intercept for a crossing target', () => {
    const t = interceptTime({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -100 }, { x: 10, y: 0, z: 0 }, 100);
    expect(t).toBeGreaterThan(1);
    const p = leadPoint({}, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -100 }, { x: 10, y: 0, z: 0 }, 100);
    // The bolt and target arrive at the lead point at the same time.
    expect(Math.hypot(p.x, p.y, p.z) / 100).toBeCloseTo(t, 5);
    expect(p.x).toBeCloseTo(10 * t, 5);
  });

  it('returns -1 when the target outruns the bolt', () => {
    expect(interceptTime({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -100 }, { x: 0, y: 0, z: -500 }, 100)).toBe(-1);
  });

  it('detects segment hits that a point test would miss', () => {
    // A fast bolt jumps from in front of the sphere to behind it in one frame.
    expect(segmentSphere(0, 0, 10, 0, 0, -10, 0, 0, 0, 1)).toBeGreaterThanOrEqual(0);
    expect(segmentSphere(5, 0, 10, 5, 0, -10, 0, 0, 0, 1)).toBe(-1);
  });

  it('drains shields before hull', () => {
    const e = { hull: 50, shield: 20 };
    applyDamage(e, 30);
    expect(e).toEqual({ hull: 40, shield: 0 });
    applyDamage(e, 100);
    expect(e.hull).toBe(0);
  });

  it('keeps the original deterministic PRNG', () => {
    const a = mulberry32(42), b = mulberry32(42);
    expect(a()).toBe(b());
  });
});

describe('ship data ported from the original', () => {
  it('keeps the original flight stats for the default NOVA build', () => {
    const s = computeEffectiveStats(DEFAULT_CONFIG, { engines: 100, shields: 100, hyper: 100, avionics: 100 });
    expect(s).toEqual({ maxSpeed: 340, boostSpeed: 600, accel: 85, maneuver: 86, stability: 90, hyperCharge: 3.4, energyUse: 54 });
  });

  it('gives every class and module combination sane combat stats', () => {
    for (const shipClass of Object.keys(SHIP_CLASSES)) {
      for (const wingtipStyle of CONFIG_OPTIONS.wingtipStyle.map((o) => o.id)) {
        for (const equipStyle of CONFIG_OPTIONS.equipStyle.map((o) => o.id)) {
          const s = computeCombatStats({ ...DEFAULT_CONFIG, shipClass, wingtipStyle, equipStyle });
          expect(s.hull).toBeGreaterThan(50);
          expect(s.shield).toBeGreaterThan(50);
          expect([2, 4]).toContain(s.guns);
          expect(s.gunDamage * s.guns * s.fireRate).toBeGreaterThan(100);
          expect(s.cruiseSpeed).toBeGreaterThan(10);
          const r = combatRatings({ ...DEFAULT_CONFIG, shipClass, wingtipStyle, equipStyle });
          for (const v of Object.values(r)) { expect(v).toBeGreaterThanOrEqual(4); expect(v).toBeLessThanOrEqual(100); }
        }
      }
    }
  });

  it('makes hangar choices matter in a fight', () => {
    const base = computeCombatStats(DEFAULT_CONFIG);
    expect(computeCombatStats({ ...DEFAULT_CONFIG, equipStyle: 'shield_pylons' }).shield).toBeGreaterThan(base.shield);
    expect(computeCombatStats({ ...DEFAULT_CONFIG, wingtipStyle: 'laser_pods' }).guns).toBe(4);
    expect(computeCombatStats({ ...DEFAULT_CONFIG, shipClass: 'TITAN' }).hull).toBeGreaterThan(computeCombatStats({ ...DEFAULT_CONFIG, shipClass: 'WRAITH' }).hull);
  });
});

describe('campaign', () => {
  it('covers all eight original star systems with reachable links', () => {
    const ids = STAR_SYSTEMS.map((s) => s.id).sort();
    expect(Object.keys(CAMPAIGN).sort()).toEqual(ids);
    const seen = new Set(['SOLARIS']);
    const queue = ['SOLARIS'];
    while (queue.length) for (const n of CAMPAIGN[queue.shift()].links) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    expect([...seen].sort()).toEqual(ids);
  });

  it('only uses known enemy types', () => {
    for (const c of Object.values(CAMPAIGN)) for (const w of c.waves) for (const k of Object.keys(w)) expect(ENEMY_TYPES[k]).toBeTruthy();
  });

  it('runs intro, waves and clear in order', () => {
    const d = new SectorDirector('SOLARIS');
    d.start();
    expect(d.update(INTRO_TIME - 0.1, 0)).toBeNull();
    const w0 = d.update(0.2, 0);
    expect(w0).toMatchObject({ type: 'wave', index: 0, final: false });
    expect(d.update(1, 3)).toBeNull(); // enemies still alive
    expect(d.update(0.1, 0)).toMatchObject({ type: 'wave-clear' });
    expect(d.update(INTERLUDE_TIME + 0.1, 0)).toMatchObject({ type: 'wave', index: 1 });
    d.update(0.1, 0); d.update(INTERLUDE_TIME + 0.1, 0);
    expect(d.waveIndex).toBe(2);
    expect(d.update(0.1, 0)).toEqual({ type: 'cleared' });
    expect(d.update(1, 0)).toBeNull();
  });

  it('unlocks neighbours and keeps best scores', () => {
    const p = defaultProgress();
    expect(recordClear(p, 'SOLARIS', { score: 500, stars: 2 })).toEqual(['HELIOS', 'PROXIMA']);
    recordClear(p, 'SOLARIS', { score: 300, stars: 3 });
    expect(p.cleared.SOLARIS).toEqual({ score: 500, stars: 3 });
    expect(isCampaignComplete(p)).toBe(false);
  });

  it('survives corrupt or missing saves', () => {
    const mem = { v: null, getItem() { return this.v; }, setItem(k, v) { this.v = v; } };
    expect(loadProgress(mem)).toEqual(defaultProgress());
    mem.v = '{not json';
    expect(loadProgress(mem)).toEqual(defaultProgress());
    const p = defaultProgress(); recordClear(p, 'SOLARIS', { score: 1, stars: 1 });
    saveProgress(p, mem);
    expect(loadProgress(mem).unlocked).toContain('HELIOS');
  });

  it('rates sectors from one to three stars', () => {
    expect(sectorStars({ hullFraction: 0.1, accuracy: 0.1, seconds: 999, waves: 3 })).toBe(1);
    expect(sectorStars({ hullFraction: 0.9, accuracy: 0.5, seconds: 100, waves: 3 })).toBe(3);
  });

  it('scales difficulty up with tier', () => {
    expect(tierScaling(5).hp).toBeGreaterThan(tierScaling(1).hp);
    expect(tierScaling(5).accuracy).toBeLessThan(tierScaling(1).accuracy);
  });
});

describe('adaptive quality', () => {
  it('drops resolution under sustained slow frames and recovers slowly', () => {
    const q = new QualityController({ targetFps: 60, settleFrames: 10 });
    for (let i = 0; i < 200; i++) q.sample(30);
    expect(q.scale).toBeLessThan(1);
    const low = q.scale;
    for (let i = 0; i < 2000; i++) q.sample(8);
    expect(q.scale).toBeGreaterThan(low);
  });

  it('reports the floor when the lowest resolution is still too slow', () => {
    const q = new QualityController({ targetFps: 60, settleFrames: 10 });
    const results = [];
    for (let i = 0; i < 600; i++) results.push(q.sample(60));
    expect(q.scale).toBe(q.minScale);
    expect(results).toContain('floor');
  });

  it('ignores a single hitch', () => {
    const q = new QualityController({ targetFps: 60, settleFrames: 10 });
    for (let i = 0; i < 100; i++) q.sample(16);
    q.sample(500);
    for (let i = 0; i < 100; i++) q.sample(16);
    expect(q.scale).toBe(1);
  });
});
