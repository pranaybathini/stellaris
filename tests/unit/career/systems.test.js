import { describe, it, expect } from 'vitest';
import {
  shiftPower, powerEffects, simModulesFor, loadoutFor, careerStats, conditionState, conditionFactor,
  applyHullDamage, applyHeatDamage, absorbWithShield, repairQuote, refuelQuote, shipOffer, PRICES,
} from '../../../public/js/career/systems.js';
import { freshProfile, validateShip } from '../../../public/js/career/save.js';
import { MODULES, SHIPS, RANKS, rankIndexForXp, purchaseModule, installModule } from '../../../public/js/gameplay/economy.js';
import { createShipSim, setLoadout, updateShipSim, withLoadout, performance } from '../../../public/js/sim/index.js';

describe('power distribution', () => {
  it('moves pips between channels and keeps six in total, four at most', () => {
    let p = { eng: 2, sys: 2, aux: 2 };
    p = shiftPower(p, 'eng'); expect(p).toEqual({ eng: 3, sys: 1, aux: 2 });
    p = shiftPower(p, 'eng'); p = shiftPower(p, 'eng');
    expect(p.eng).toBe(4); expect(p.eng + p.sys + p.aux).toBe(6);
    expect(shiftPower(p, 'eng')).toEqual(p); // full
    expect(shiftPower(p, 'eng', -1).eng).toBe(3);
    expect(shiftPower(p, 'nope')).toEqual(p);
  });
  it('engines scale thrust 0.8..1.2, systems scale cooling 0.7..1.3, aux feeds shields or sensors', () => {
    expect(powerEffects({ eng: 2, sys: 2, aux: 2 }).thrustScale).toBe(1);
    expect(powerEffects({ eng: 2, sys: 2, aux: 2 }).heatDissMul).toBe(1);
    expect(powerEffects({ eng: 4, sys: 1, aux: 1 }).thrustScale).toBe(1.2);
    expect(powerEffects({ eng: 0, sys: 4, aux: 2 }).thrustScale).toBe(0.8);
    expect(powerEffects({ eng: 0, sys: 4, aux: 2 }).heatDissMul).toBe(1.3);
    const noShield = powerEffects({ eng: 1, sys: 1, aux: 4 });
    expect(noShield.auxMode).toBe('SNS'); expect(noShield.sensorMul).toBe(1.2); expect(noShield.shieldRegenPerS).toBe(0);
    const shield = powerEffects({ eng: 1, sys: 1, aux: 4 }, {}, 40);
    expect(shield.auxMode).toBe('SHD'); expect(shield.shieldRegenPerS).toBeCloseTo(40 * 0.045, 6);
  });
  it('a damaged drive or coolant loop cuts its channel', () => {
    const p = { eng: 2, sys: 2, aux: 2 };
    expect(powerEffects(p, { drive: 20 }).thrustScale).toBeLessThan(0.7);
    expect(powerEffects(p, { coolant: 0 }).heatDissMul).toBeCloseTo(0.4, 3);
    expect(powerEffects(p, { drive: 80, coolant: 90 }).thrustScale).toBe(1);
  });
});

describe('condition and damage', () => {
  it('states and how much function survives', () => {
    expect([100, 75, 74, 40, 39, 10, 9, 0].map(conditionState)).toEqual(['NOMINAL', 'NOMINAL', 'WORN', 'WORN', 'DAMAGED', 'DAMAGED', 'OFFLINE', 'OFFLINE']);
    expect(conditionFactor(80)).toBe(1); expect(conditionFactor(20)).toBe(0.5); expect(conditionFactor(5)).toBe(0);
  });
  it('hull loss wears one component hard and the rest a little, deterministically', () => {
    const cond = { drive: 100, coolant: 100, sensors: 100, 'engines-1': 100 };
    const a = applyHullDamage(cond, ['engines-1'], 20, 3), b = applyHullDamage(cond, ['engines-1'], 20, 3);
    expect(a).toEqual(b);
    const hits = Object.values(a).map((v) => 100 - v).sort((x, y) => y - x);
    expect(hits[0]).toBeCloseTo(32, 5); // 1.6 x 20
    expect(hits.slice(1).every((h) => Math.abs(h - 5) < 1e-9)).toBe(true); // 0.25 x 20
    expect(applyHullDamage(cond, [], 0)).toEqual(cond);
    expect(cond.drive).toBe(100); // input untouched
  });
  it('overheating cooks the coolant loop and engine tuning only above 100 %', () => {
    const c = { drive: 100, coolant: 100, sensors: 100, 'engines-1': 100, 'hull-1': 100 };
    expect(applyHeatDamage(c, ['engines-1', 'hull-1'], 95, 1)).toBe(c);
    const h = applyHeatDamage(c, ['engines-1', 'hull-1'], 120, 1);
    expect(h.coolant).toBeCloseTo(100 - 1.6, 6); expect(h['engines-1']).toBeCloseTo(100 - 0.8, 6); expect(h['hull-1']).toBe(100);
  });
  it('shields soak hull loss first', () => {
    expect(absorbWithShield(10, 4)).toEqual({ shield: 6, absorbed: 4, through: 0 });
    expect(absorbWithShield(3, 10)).toEqual({ shield: 0, absorbed: 3, through: 7 });
    expect(absorbWithShield(0, 5).through).toBe(5);
  });
});

describe('upgrades reach the ship-sim', () => {
  it('maps every family with physics to a sim module, tier II twice', () => {
    expect(simModulesFor(['engines-1'])).toEqual(['thruster_tuning']);
    expect(simModulesFor(['engines-2'])).toEqual(['thruster_tuning', 'thruster_tuning']);
    expect(simModulesFor(['shield-1', 'dampers-1'])).toEqual([]);
    expect(simModulesFor(['hull-2'], { 'hull-2': 20 })).toEqual(['armor_plating']); // damaged tier II loses a copy
    expect(simModulesFor(['hull-1'], { 'hull-1': 5 })).toEqual([]); // offline
    for (const m of MODULES) for (const id of simModulesFor([m.id])) expect(() => withLoadout('NOVA', { modules: [id] })).not.toThrow();
  });

  it('tier-1 prices are 1,400 to 1,800 for a Cadet', () => {
    const t1 = MODULES.filter((m) => m.tier === 1 && m.minRank === 0).map((m) => m.price);
    expect(Math.min(...t1)).toBe(1400); expect(Math.max(...t1)).toBe(1800);
  });

  it('Performance Engines I: more thrust and hover margin, runs hotter (via setLoadout)', () => {
    const plain = withLoadout('NOVA', loadoutFor(validateShip('NOVA', { modules: [] })));
    const tuned = withLoadout('NOVA', loadoutFor(validateShip('NOVA', { modules: ['engines-1'] })));
    expect(tuned.thrustN.main / plain.thrustN.main).toBeCloseTo(1.1, 6);
    expect(tuned.boostHeatPerSec).toBeGreaterThan(plain.boostHeatPerSec);
    expect(performance(tuned).hoverTWR).toBeGreaterThan(performance(plain).hoverTWR);
  });

  it('Reinforced Hull I adds 35 % hull and 6 t; the live sim shows it in telemetry', () => {
    const sim = createShipSim({ classId: 'NOVA', bodies: [] });
    const f0 = updateShipSim(sim, 1 / 60);
    const m0 = f0.telemetry.massKg;
    setLoadout(sim, loadoutFor(validateShip('NOVA', { modules: ['hull-1'] })));
    sim.state.hullMax = sim.params.hull; sim.state.hull = sim.params.hull;
    const f1 = updateShipSim(sim, 1 / 60);
    expect(f1.telemetry.hull).toBeCloseTo(130 * 1.35, 6);
    expect(f1.telemetry.massKg - m0).toBeCloseTo(6000, 0);
  });

  it('ctx.thrustScale (engine pips) changes the acceleration the sim delivers', () => {
    const accel = (scale) => {
      const sim = createShipSim({ classId: 'NOVA', bodies: [] });
      sim.ctx.thrustScale = scale; sim.input.flightAssist = false; sim.input.throttle = 1;
      for (let i = 0; i < 60; i++) updateShipSim(sim, 1 / 60);
      return Math.hypot(sim.body.vel.x, sim.body.vel.y, sim.body.vel.z);
    };
    expect(accel(1.2) / accel(1)).toBeCloseTo(1.2, 2);
    expect(accel(0.8) / accel(1)).toBeCloseTo(0.8, 2);
  });

  it('career stats show the trade-offs and condition', () => {
    const s = careerStats('NOVA', validateShip('NOVA', { modules: ['shield-1', 'cooling-1'], cond: { 'shield-1': 20 } }));
    expect(s.shield).toBe(20); // 40, halved while DAMAGED
    expect(s.cargoT).toBe(SHIPS.NOVA.cargoT - 1);
  });
});

describe('service prices', () => {
  it('repair is priced per hull point and per missing condition point', () => {
    const ship = validateShip('NOVA', { modules: ['engines-1'], hull: 0.5, cond: { drive: 90, 'engines-1': 50 } });
    const q = repairQuote(ship, 130);
    expect(q.hull).toBe(Math.round(65 * PRICES.hullPerPoint));
    expect(q.parts).toBe(Math.round(10 * PRICES.corePerPoint + 50 * 1800 * PRICES.moduleRepairPerPoint));
    expect(q.total).toBe(q.hull + q.parts);
    expect(repairQuote(validateShip('NOVA', {}), 130).total).toBe(0);
    expect(repairQuote(validateShip('NOVA', { hull: 0.99 }), 130).total).toBe(PRICES.minimumFee);
  });
  it('fuel is priced per kg, full tank free', () => {
    expect(refuelQuote(1, 8000).total).toBe(0);
    expect(refuelQuote(0, 8000)).toEqual({ kg: 8000, total: 160 });
  });
  it('ships: the Nova is owned, others cost credits and rank', () => {
    const p = freshProfile();
    expect(shipOffer(p, 'NOVA', 0).state).toBe('OWNED');
    expect(shipOffer(p, 'VOYAGER', 0).state).toBe('RANK');
    expect(shipOffer({ ...p, credits: 9000 }, 'VOYAGER', 1).state).toBe('BUY');
    expect(shipOffer({ ...p, credits: 8999 }, 'VOYAGER', 1).state).toBe('CREDITS');
  });
  it('a cadet who earned 2,065 CR can afford and fit the first upgrade', () => {
    let p = { ...freshProfile(), credits: 2065 };
    expect(RANKS[rankIndexForXp(p.xp)].name).toBe('CADET');
    const buy = purchaseModule(p, 'engines-1'); expect(buy.ok).toBe(true);
    const fit = installModule(buy.profile, 'NOVA', 'engines-1'); expect(fit.ok).toBe(true);
    p = fit.profile;
    expect(p.credits).toBe(265);
    expect(simModulesFor(p.ships.NOVA.modules)).toEqual(['thruster_tuning']);
  });
});
