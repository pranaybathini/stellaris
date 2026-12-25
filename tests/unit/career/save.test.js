import { describe, it, expect } from 'vitest';
import {
  CAREER_KEY, CORRUPT_KEY, LEGACY, SCHEMA_VERSION, CAMPAIGN_MISSIONS, POWER_TOTAL,
  validateCareer, loadCareer, saveCareer, migrateLegacy, exportCareer, importCareer, normalizePower, freshProfile,
} from '../../../public/js/career/save.js';
import { missionXp, isClaimed, claimReward } from '../../../public/js/gameplay/economy.js';
import '../../../public/missions.js';

function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    keys: () => [...m.keys()], map: m,
  };
}

describe('career save: validation and clamping', () => {
  it('a fresh profile owns only the Nova, has balanced power and no money', () => {
    const p = freshProfile();
    expect(p.version).toBe(SCHEMA_VERSION);
    expect(Object.keys(p.ships)).toEqual(['NOVA']);
    expect(p.activeShip).toBe('NOVA');
    expect(p.credits).toBe(0);
    expect(p.power).toEqual({ eng: 2, sys: 2, aux: 2 });
    expect(p.ships.NOVA.cond).toEqual({ drive: 100, coolant: 100, sensors: 100 });
  });

  it('clamps every numeric field and drops unknown ids', () => {
    const { profile: p, repaired } = validateCareer({
      version: 1, credits: -50, xp: 'lots', rep: { harbour: 900, nobody: 5, kestrel: 'x' },
      ships: { NOVA: { modules: ['hull-1', 'hull-2', 'bogus', 'engines-1', 'cooling-1', 'fuel-1'], hull: 7, fuel: -3, cond: { drive: 250, 'hull-1': -4 } }, DEATHSTAR: {} },
      activeShip: 'DEATHSTAR', inventory: ['sensors-1', 'nope', 42], ledger: { 'mission:m1': true, 'x': 'yes', [`${'k'.repeat(200)}`]: true },
      power: { eng: 9, sys: -1, aux: 2.6 }, finale: 'explode', history: [{ key: 'a', title: '<b>', credits: 5, xp: 1, at: 1 }, 'junk'],
    });
    expect(p.credits).toBe(0);
    expect(p.xp).toBe(0);
    expect(p.rep).toEqual({ harbour: 100 });
    expect(Object.keys(p.ships)).toEqual(['NOVA']);
    // one module per family, at most 3 slots on the Nova
    expect(p.ships.NOVA.modules).toEqual(['hull-1', 'engines-1', 'cooling-1']);
    expect(p.ships.NOVA.hull).toBe(1);
    expect(p.ships.NOVA.fuel).toBe(0);
    expect(p.ships.NOVA.cond.drive).toBe(100);
    expect(p.ships.NOVA.cond['hull-1']).toBe(0);
    expect(p.ships.NOVA.cond['engines-1']).toBe(100);
    expect(p.activeShip).toBe('NOVA');
    expect(p.inventory).toEqual(['sensors-1']);
    expect(p.ledger).toEqual({ 'mission:m1': true });
    expect(p.power.eng + p.power.sys + p.power.aux).toBe(POWER_TOTAL);
    expect(Math.max(p.power.eng, p.power.sys, p.power.aux)).toBeLessThanOrEqual(4);
    expect(p.finale).toBe(null);
    expect(p.history).toHaveLength(1);
    expect(repaired).toContain('credits');
  });

  it('normalizes pips to six in total whatever comes in', () => {
    for (const raw of [null, { eng: 4, sys: 4, aux: 4 }, { eng: 0, sys: 0, aux: 0 }, { eng: 'a' }, [1, 2, 3]]) {
      const p = normalizePower(raw);
      expect(p.eng + p.sys + p.aux).toBe(POWER_TOTAL);
      for (const v of Object.values(p)) { expect(Number.isInteger(v)).toBe(true); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(4); }
    }
  });

  it('keeps a saved contract run only when it is well formed', () => {
    const good = validateCareer({ version: 1, run: { contract: { id: 'C1', type: 'cargo', reward: { credits: 1 }, destination: { kind: 'base' } }, t: 12, integrity: 4, minSurveyAlt: null } }).profile;
    expect(good.run.contract.id).toBe('C1');
    expect(good.run.integrity).toBe(1);
    expect(good.run.minSurveyAlt).toBe(Infinity); // JSON turns Infinity into null; it must not become 0
    expect(validateCareer({ version: 1, run: { contract: 'C1' } }).profile.run).toBe(null);
  });
});

describe('career save: migration from v1 and the hangar keys', () => {
  it('mission rewards match missions.js (11,200 CR campaign)', () => {
    const live = globalThis.StellarisLogic.MISSIONS.map((m) => ({ id: m.id, reward: m.reward }));
    expect(CAMPAIGN_MISSIONS).toEqual(live);
    expect(CAMPAIGN_MISSIONS.reduce((a, m) => a + m.reward, 0)).toBe(11200);
  });

  it('keeps credits, converts finished missions to XP and marks them claimed', () => {
    const st = memStorage({ [LEGACY.campaign]: JSON.stringify({ done: ['m1', 'm2', 'm2'], credits: 1200, seenCrawl: true }) });
    const { profile: p, source } = loadCareer(st);
    expect(source).toBe('migrated');
    expect(p.credits).toBe(1200);
    expect(p.xp).toBe(missionXp(500) + missionXp(700));
    expect(isClaimed(p, 'mission:m1')).toBe(true);
    expect(claimReward(p, 'mission:m2', { credits: 700 }).granted).toBe(false); // no double pay
    expect(p.migratedFrom).toContain('campaign.v1');
    // legacy key untouched
    expect(JSON.parse(st.getItem(LEGACY.campaign)).credits).toBe(1200);
  });

  it('keeps the class the pilot was flying as owned, and never touches the build keys', () => {
    const cfg = JSON.stringify({ shipClass: 'wraith', shipName: 'X' }), builds = JSON.stringify([{ shipClass: 'TITAN' }]);
    const st = memStorage({ [LEGACY.config]: cfg, [LEGACY.builds]: builds });
    const p = migrateLegacy(st);
    expect(Object.keys(p.ships).sort()).toEqual(['NOVA', 'WRAITH']);
    expect(p.activeShip).toBe('WRAITH');
    expect(p.ships.TITAN).toBeUndefined(); // saved builds are presets, not ownership
    expect(p.migratedFrom).toEqual(['active_config_v1', 'saved_builds_v1']);
    expect(st.getItem(LEGACY.config)).toBe(cfg);
    expect(st.getItem(LEGACY.builds)).toBe(builds);
  });

  it('a brand-new player gets a fresh Nova profile', () => {
    const r = loadCareer(memStorage());
    expect(r.source).toBe('fresh');
    expect(Object.keys(r.profile.ships)).toEqual(['NOVA']);
  });

  it('survives corrupt legacy data', () => {
    const st = memStorage({ [LEGACY.campaign]: '{"done": "m1", "credits": "NaN"}', [LEGACY.config]: 'not json' });
    const p = loadCareer(st).profile;
    expect(p.credits).toBe(0);
    expect(p.xp).toBe(0);
    expect(Object.keys(p.ships)).toEqual(['NOVA']);
  });
});

describe('career save: corrupt saves boot clean and keep a copy', () => {
  for (const [label, text] of [['truncated JSON', '{"version":1,"credits":50'], ['an array', '[1,2,3]'], ['a string', '"hello"'], ['null', 'null']]) {
    it(`${label}: rebuilt from legacy data, original kept under ${CORRUPT_KEY}`, () => {
      const st = memStorage({ [CAREER_KEY]: text, [LEGACY.campaign]: JSON.stringify({ done: ['m1'], credits: 500 }) });
      const r = loadCareer(st);
      expect(r.corrupt).toBe(true);
      expect(r.profile.credits).toBe(500);
      expect(st.getItem(CORRUPT_KEY)).toBe(text);
    });
  }

  it('a valid save wins over legacy data and round-trips', () => {
    const st = memStorage({ [LEGACY.campaign]: JSON.stringify({ done: [], credits: 9999 }) });
    const p = freshProfile(); p.credits = 321; p.ships.NOVA.modules = ['engines-1'];
    expect(saveCareer(st, p, 1000)).toBe(true);
    const r = loadCareer(st);
    expect(r.source).toBe('career');
    expect(r.profile.credits).toBe(321);
    expect(r.profile.ships.NOVA.modules).toEqual(['engines-1']);
    expect(r.profile.ships.NOVA.cond['engines-1']).toBe(100);
  });

  it('a field-level corruption inside a valid save is repaired, not reset', () => {
    const p = freshProfile(); p.credits = 777; p.xp = 300;
    const raw = JSON.parse(JSON.stringify(p)); raw.ships.NOVA.hull = 'cracked'; raw.power = 'max';
    const st = memStorage({ [CAREER_KEY]: JSON.stringify(raw) });
    const r = loadCareer(st);
    expect(r.corrupt).toBe(false);
    expect(r.profile.credits).toBe(777);
    expect(r.profile.xp).toBe(300);
    expect(r.profile.ships.NOVA.hull).toBe(1);
    expect(r.profile.power).toEqual({ eng: 2, sys: 2, aux: 2 });
  });
});

describe('career save: export and import', () => {
  it('round-trips through the export envelope', () => {
    const p = freshProfile(); p.credits = 4242; p.ledger['contract:C1'] = true;
    const r = importCareer(exportCareer(p, 0));
    expect(r.ok).toBe(true);
    expect(r.profile.credits).toBe(4242);
    expect(r.profile.ledger['contract:C1']).toBe(true);
  });
  it('accepts a bare profile and repairs it', () => {
    const r = importCareer(JSON.stringify({ credits: 10, ships: { NOVA: {} }, power: { eng: 6 } }));
    expect(r.ok).toBe(true);
    expect(r.profile.power.eng + r.profile.power.sys + r.profile.power.aux).toBe(POWER_TOTAL);
    expect(r.profile.credits).toBe(10);
  });
  it('rejects junk, other JSON and newer versions without changing anything', () => {
    expect(importCareer('').ok).toBe(false);
    expect(importCareer('{oops').error).toMatch(/JSON/);
    expect(importCareer('{"hello":1}').error).toMatch(/not a career save/);
    expect(importCareer(JSON.stringify({ format: 'stellaris-career', profile: { version: 9, credits: 1 } })).error).toMatch(/newer/);
    expect(importCareer('x'.repeat(500000)).ok).toBe(false);
  });
});
