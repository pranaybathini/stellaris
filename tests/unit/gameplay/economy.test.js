import { describe, it, expect } from 'vitest';
import { defaultWorld } from '../../../public/js/gameplay/world-data.js';
import { generateBoard, AZURE_APPROACH_CONTRACT } from '../../../public/js/gameplay/contracts.js';
import {
  RANKS, rankForXp, rankProgress, createProfile, claimReward, isClaimed, purchaseModule, installModule, removeModule, sellModule,
  buyShip, applyModules, firstUpgradePrice, MODULES, landingScore, landingReward, adjustRep, repTier, missionXp,
  migrateCampaignV1, checkAchievements, applyContractFailure, SHIPS
} from '../../../public/js/gameplay/economy.js';
import '../../../public/missions.js';

const CAMPAIGN = globalThis.StellarisLogic.MISSIONS;
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };

describe('first upgrade economy', () => {
  // A "typical activity" for a new pilot: the median cadet contract at Kestrel over 60 days.
  const cadetRewards = [];
  for (let day = 1; day <= 60; day++) for (const c of generateBoard({ ...defaultWorld(), day })) cadetRewards.push(c.reward.credits);
  const typical = median(cadetRewards);
  const price = firstUpgradePrice();
  const interesting = MODULES.filter((m) => m.tier === 1 && m.minRank === 0).map((m) => m.price);

  it('an interesting first upgrade is affordable after about three activities, not after one or two', () => {
    expect(typical).toBeGreaterThan(450);
    expect(typical).toBeLessThan(900);
    expect(typical * 2).toBeLessThan(price);              // not after two
    expect(typical * 3).toBeGreaterThanOrEqual(price);    // after three
    expect(interesting.filter((p) => p <= typical * 3).length).toBeGreaterThanOrEqual(4); // a real choice, not one item
  });

  it('the campaign path (First Light, the Azure Approach with grade A, The Nerath Run) buys one on the third activity', () => {
    const m1 = CAMPAIGN.find((m) => m.id === 'm1').reward, m2 = CAMPAIGN.find((m) => m.id === 'm2').reward;
    const azure = AZURE_APPROACH_CONTRACT.reward.credits + landingReward(AZURE_APPROACH_CONTRACT.reward.credits, 'A').credits;
    expect(m1 + azure).toBeLessThan(price);
    expect(m1 + azure + m2).toBeGreaterThanOrEqual(price);
  });

  it('nobody has to grind: the full campaign alone pays for a tier-2 module or a second ship', () => {
    const total = CAMPAIGN.reduce((n, m) => n + m.reward, 0);
    expect(total).toBeGreaterThanOrEqual(SHIPS.VOYAGER.price);
    expect(Math.min(...MODULES.filter((m) => m.tier === 2).map((m) => m.price))).toBeLessThan(total / 2);
  });
});

describe('duplicate reward prevention', () => {
  it('pays a key once; the second claim changes nothing', () => {
    const p0 = createProfile();
    const a = claimReward(p0, 'contract:C1-kestrel-abc', { credits: 650, xp: 180, rep: { harbour: 6 } });
    expect(a.granted).toBe(true);
    expect(a.profile.credits).toBe(650);
    expect(a.profile.rep.harbour).toBe(6);
    const b = claimReward(a.profile, 'contract:C1-kestrel-abc', { credits: 650, xp: 180, rep: { harbour: 6 } });
    expect(b.granted).toBe(false);
    expect(b.profile).toBe(a.profile);
    expect(p0.credits).toBe(0); // input untouched
    expect(isClaimed(b.profile, 'contract:C1-kestrel-abc')).toBe(true);
  });
  it('mission replays and mastery objectives are separate keys', () => {
    let p = createProfile();
    p = claimReward(p, 'mission:m1', { credits: 500, xp: missionXp(500) }).profile;
    p = claimReward(p, 'mission:m1', { credits: 500 }).profile;
    p = claimReward(p, 'mastery:m1:no-hints', { credits: 100 }).profile;
    expect(p.credits).toBe(600);
  });
  it('achievements and failure penalties apply once', () => {
    let { profile, granted } = checkAchievements(createProfile(), { missionsDone: 1, bestGrade: 'S' });
    expect(granted.sort()).toEqual(['feather', 'first-light']);
    const again = checkAchievements(profile, { missionsDone: 3, bestGrade: 'S' });
    expect(again.granted).toEqual([]);
    const c = { id: 'C9-x', employer: { faction: 'harbour' } };
    const f1 = applyContractFailure(profile, c);
    expect(applyContractFailure(f1, c).rep.harbour).toBe(f1.rep.harbour);
  });
  it('v1 campaign saves migrate without paying missions again', () => {
    const p = migrateCampaignV1({ done: ['m1', 'm2'], credits: 1200 }, CAMPAIGN);
    expect(p.credits).toBe(1200);
    expect(p.xp).toBe(missionXp(500) + missionXp(700));
    expect(claimReward(p, 'mission:m2', { credits: 700 }).granted).toBe(false);
  });
});

describe('ranks and reputation', () => {
  it('ranks come from XP and keep the campaign names', () => {
    expect(RANKS.map((r) => r.name)).toEqual(globalThis.StellarisLogic.RANKS.map((r) => r[1]));
    expect(rankForXp(0)).toBe('CADET');
    expect(rankForXp(250)).toBe('PILOT');
    expect(rankForXp(99999)).toBe('ACE OF THE CORRIDOR');
    expect(rankProgress(525).fraction).toBeCloseTo(0.5, 2);
  });
  it('spending credits never lowers rank', () => {
    let p = claimReward(createProfile(), 'x', { credits: 2000, xp: 300 }).profile;
    const before = rankForXp(p.xp);
    p = purchaseModule(p, 'engines-1').profile;
    expect(rankForXp(p.xp)).toBe(before);
  });
  it('reputation clamps to -100..100 with named tiers', () => {
    let r = adjustRep({}, 'harbour', 500);
    expect(r.harbour).toBe(100); expect(repTier(r.harbour)).toBe('ALLIED');
    r = adjustRep(r, 'harbour', -300);
    expect(r.harbour).toBe(-100); expect(repTier(r.harbour)).toBe('HOSTILE');
    expect(repTier(0)).toBe('NEUTRAL');
  });
});

describe('modules and ships', () => {
  const rich = () => claimReward(createProfile(), 'seed', { credits: 50000, xp: 4000 }).profile;
  it('every module has an upside and a cost', () => {
    for (const m of MODULES) {
      const base = applyModules('NOVA', []), with1 = applyModules('NOVA', [m.id]);
      const better = Object.keys(base).some((k) => with1[k] !== base[k] && (['scanTime', 'hyperCharge', 'energyUse'].includes(k) ? with1[k] < base[k] : with1[k] > base[k]));
      const worse = Object.keys(base).some((k) => with1[k] !== base[k] && (['scanTime', 'hyperCharge', 'energyUse'].includes(k) ? with1[k] > base[k] : with1[k] < base[k]));
      expect(better, m.id).toBe(true);
      expect(worse, m.id).toBe(true);
    }
  });
  it('purchase, install, remove and sell are pure and checked', () => {
    const p0 = createProfile();
    expect(purchaseModule(p0, 'engines-1')).toMatchObject({ ok: false, error: 'not enough credits' });
    expect(purchaseModule(rich(), 'nope').ok).toBe(false);
    let p = claimReward(p0, 'seed', { credits: 2000 }).profile;
    expect(purchaseModule(p, 'shield-1').error).toMatch(/requires PILOT/);
    const bought = purchaseModule(p, 'engines-1');
    expect(bought.ok).toBe(true); expect(bought.profile.credits).toBe(200); expect(p.credits).toBe(2000);
    const fit = installModule(bought.profile, 'NOVA', 'engines-1');
    expect(fit.ok).toBe(true);
    expect(applyModules('NOVA', fit.profile.ships.NOVA.modules).maxSpeed).toBeGreaterThan(SHIPS.NOVA.flight.maxSpeed);
    const r = removeModule(fit.profile, 'NOVA', 'engines-1');
    expect(r.profile.inventory).toEqual(['engines-1']);
    expect(sellModule(r.profile, 'engines-1').profile.credits).toBe(200 + Math.round(1800 * 0.7));
  });
  it('one module per family and a slot limit per ship', () => {
    let p = rich();
    for (const id of ['engines-1', 'engines-2', 'sensors-1', 'cooling-1', 'hull-1']) p = purchaseModule(p, id).profile;
    p = installModule(p, 'NOVA', 'engines-1').profile;
    expect(installModule(p, 'NOVA', 'engines-2').error).toMatch(/already fitted/);
    p = installModule(p, 'NOVA', 'sensors-1').profile;
    p = installModule(p, 'NOVA', 'cooling-1').profile;
    expect(installModule(p, 'NOVA', 'hull-1').error).toBe('no free slot');
  });
  it('buys ships with rank checks and trade-in, returning fitted modules', () => {
    expect(buyShip(createProfile(), 'VOYAGER').ok).toBe(false);
    let p = rich();
    p = purchaseModule(p, 'sensors-1').profile;
    p = installModule(p, 'NOVA', 'sensors-1').profile;
    const r = buyShip(p, 'TITAN', 'NOVA');
    expect(r.ok).toBe(true);
    expect(r.profile.ships.NOVA).toBeUndefined();
    expect(r.profile.inventory).toContain('sensors-1');
    expect(r.profile.activeShip).toBe('TITAN');
    expect(buyShip(r.profile, 'TITAN').error).toBe('already owned');
  });
});

describe('landing grade', () => {
  it('grades a feather-light centred touchdown S and a hard one lower', () => {
    expect(landingScore({ vs: 0.8, lateral: 0.2, offset: 1, headingErr: 2 }).grade).toBe('S');
    expect(landingScore({ vs: 2.5, lateral: 0.8, offset: 6, headingErr: 8 }).grade).toMatch(/[AB]/);
    expect(landingScore({ vs: 4.5, lateral: 2, offset: 15, headingErr: 20 }).grade).toMatch(/[CD]/);
    expect(landingScore({ vs: 7 }).crashed).toBe(true);
    expect(landingScore({ vs: 7, crashVs: 8 }).crashed).toBe(false); // reinforced hull
    expect(landingScore({ vs: 0.5, offset: 30, padRadius: 23 }).grade).toBe('D');
    expect(landingScore({ vs: 2, gear: false }).grade).toBe('F');
  });
  it('turns grades into bonuses scaled by cargo integrity', () => {
    expect(landingReward(750, 'S').credits).toBe(190);
    expect(landingReward(750, 'A').credits).toBe(115);
    expect(landingReward(750, 'C').credits).toBe(0);
    expect(landingReward(750, 'A', 0.5).credits).toBeLessThan(landingReward(750, 'A').credits);
  });
});
