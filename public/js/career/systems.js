// Ship systems for the career layer: power pips, component condition and damage, the economy-module -> sim-module
// loadout mapping, shields, and service prices. Pure functions; the runtime (career.js) applies the results to the
// sim only through what the sim supports: setLoadout (modules, cargo, fuel), ctx.thrustScale, and the derived
// heat-dissipation parameter that withLoadout computes.
import { SHIPS, moduleById, applyModules } from '../gameplay/economy.js';
import { POWER_TOTAL, PIP_MAX, CORE_SYSTEMS } from './save.js';

export const CHANNELS = ['eng', 'sys', 'aux'];

/** Move one pip into `ch` (taking it from the fullest other channel); dir -1 gives one away to the emptiest. */
export function shiftPower(power, ch, dir = 1) {
  const p = { ...power };
  if (!CHANNELS.includes(ch)) return p;
  const others = CHANNELS.filter((c) => c !== ch);
  if (dir > 0) {
    if (p[ch] >= PIP_MAX) return p;
    const from = others.reduce((a, b) => (p[b] > p[a] ? b : a));
    if (p[from] <= 0) return p;
    p[from]--; p[ch]++;
  } else {
    if (p[ch] <= 0) return p;
    const to = others.reduce((a, b) => (p[b] < p[a] ? b : a));
    if (p[to] >= PIP_MAX) return p;
    p[to]++; p[ch]--;
  }
  return p;
}
export const balancedPower = () => ({ eng: POWER_TOTAL / 3, sys: POWER_TOTAL / 3, aux: POWER_TOTAL / 3 });

// ---------------------------------------------------------------- condition
export const CONDITION_STATES = [[75, 'NOMINAL'], [40, 'WORN'], [10, 'DAMAGED'], [0, 'OFFLINE']];
export const conditionState = (c) => (c >= 75 ? 'NOMINAL' : c >= 40 ? 'WORN' : c >= 10 ? 'DAMAGED' : 'OFFLINE');
/** How much of a component's function survives: full until DAMAGED, half while DAMAGED, none OFFLINE. */
export function conditionFactor(c) {
  const s = conditionState(c);
  return s === 'OFFLINE' ? 0 : s === 'DAMAGED' ? 0.5 : 1;
}

// ---------------------------------------------------------------- economy modules -> sim modules
// The sim's MODULES (ship-classes.js) carry the physics: mass, thrust, heat, hull, fuel, sensors. Tier II is the same
// sim module fitted twice, which the sim composes (multipliers multiply, additions add): "roughly double".
// Shields and dampers have no sim module; their effect lives in the career layer (shield pool, felt g on cargo).
export const SIM_MODULES = {
  hull: 'armor_plating', fuel: 'aux_fuel_tank', engines: 'thruster_tuning', cooling: 'heat_sink', sensors: 'sensor_suite',
};

/** Sim module ids for a ship's fitted modules, honouring condition (OFFLINE drops it, DAMAGED tier II loses a copy). */
export function simModulesFor(fitted, cond = {}) {
  const out = [];
  for (const id of fitted) {
    const mod = moduleById(id); if (!mod) continue;
    const sm = SIM_MODULES[mod.family]; if (!sm) continue;
    const f = conditionFactor(cond[id] == null ? 100 : cond[id]);
    const copies = f === 0 ? 0 : f < 1 ? Math.max(1, mod.tier - 1) : mod.tier;
    for (let i = 0; i < copies; i++) out.push(sm);
  }
  return out;
}

/** The loadout handed to the sim's setLoadout for an owned ship and the cargo aboard. */
export function loadoutFor(ship, cargoKg = 0) {
  return { modules: simModulesFor(ship.modules, ship.cond), cargoKg: Math.max(0, cargoKg) };
}

/** Career stats of a ship with its modules (economy.applyModules), with shield and damper condition applied. */
export function careerStats(shipId, ship) {
  const s = applyModules(shipId, ship.modules);
  for (const id of ship.modules) {
    const mod = moduleById(id); if (!mod) continue;
    const f = conditionFactor(ship.cond[id] == null ? 100 : ship.cond[id]);
    if (mod.family === 'shield') s.shield = Math.round(s.shield * f);
    if (mod.family === 'dampers') s.gForceDamp = s.gForceDamp * f;
  }
  return s;
}

/**
 * Effects of the power distribution and core condition on the sim and the career layer.
 * eng: thrust (ctx.thrustScale) 0.8..1.2; sys: heat dissipation 0.7..1.3; aux: shield recharge when a shield is
 * fitted, otherwise sensor range 0.8..1.2. A damaged drive or coolant loop cuts its channel.
 */
export function powerEffects(power, cond = {}, shieldCap = 0) {
  const c = (k) => (cond[k] == null ? 100 : cond[k]);
  const drive = c('drive') >= 75 ? 1 : 0.55 + 0.45 * c('drive') / 75;
  const coolant = c('coolant') >= 75 ? 1 : 0.4 + 0.6 * c('coolant') / 75;
  const sensors = c('sensors') >= 75 ? 1 : 0.5 + 0.5 * c('sensors') / 75;
  const auxShield = shieldCap > 0;
  return {
    thrustScale: round3((0.8 + 0.1 * power.eng) * drive),
    heatDissMul: round3((0.7 + 0.15 * power.sys) * coolant),
    auxMode: auxShield ? 'SHD' : 'SNS',
    shieldRegenPerS: auxShield ? round3(shieldCap * (0.005 + 0.01 * power.aux)) : 0,
    sensorMul: round3((auxShield ? 1 : 0.8 + 0.1 * power.aux) * sensors),
  };
}
const round3 = (x) => Math.round(x * 1000) / 1000;

// ---------------------------------------------------------------- damage
/** Seeded pick (no Math.random: the same hit on the same save damages the same part, which tests can rely on). */
function pickIndex(n, seed) { let h = 2166136261 ^ Math.floor(seed * 1000); h = Math.imul(h ^ (h >>> 13), 16777619); return Math.abs(h) % n; }

/**
 * Hull loss -> component wear. `lossPct` is the hull lost (percent of max) after shields. Most of the wear goes to one
 * component (seeded by `seed`), the rest is spread thin, so a scrape costs a little and a crash breaks things.
 */
export function applyHullDamage(cond, fitted, lossPct, seed = 0) {
  const parts = [...CORE_SYSTEMS, ...fitted];
  const out = { ...cond };
  if (!(lossPct > 0)) return out;
  const main = parts[pickIndex(parts.length, seed + lossPct)];
  for (const k of parts) {
    const hit = k === main ? lossPct * 1.6 : lossPct * 0.25;
    out[k] = Math.max(0, Math.round(((out[k] == null ? 100 : out[k]) - hit) * 10) / 10);
  }
  return out;
}

/** Running hot past 100 % heat cooks the coolant loop (and engine tuning, if fitted). */
export function applyHeatDamage(cond, fitted, heat, dt) {
  if (!(heat > 100)) return cond;
  const out = { ...cond }, d = (heat - 100) * 0.08 * dt;
  out.coolant = Math.max(0, (out.coolant == null ? 100 : out.coolant) - d);
  for (const id of fitted) { const m = moduleById(id); if (m && (m.family === 'engines' || m.family === 'cooling')) out[id] = Math.max(0, (out[id] == null ? 100 : out[id]) - d * 0.5); }
  return out;
}

/** Shields soak hull loss first. Returns { shield, absorbed, through } (hull points). */
export function absorbWithShield(shield, hullLossPts) {
  const absorbed = Math.min(Math.max(0, shield), Math.max(0, hullLossPts));
  return { shield: shield - absorbed, absorbed, through: hullLossPts - absorbed };
}

// ---------------------------------------------------------------- services (credits)
export const PRICES = { hullPerPoint: 3, corePerPoint: 4, moduleRepairPerPoint: 0.002, fuelPerKg: 0.02, minimumFee: 10 };

/** Cost to repair the hull (hullMax points), cores and modules to 100. Returns { total, hull, parts }. */
export function repairQuote(ship, hullMax) {
  const hull = Math.round(Math.max(0, 1 - ship.hull) * hullMax * PRICES.hullPerPoint);
  let parts = 0;
  for (const [k, c] of Object.entries(ship.cond)) {
    const missing = Math.max(0, 100 - c);
    if (!missing) continue;
    if (CORE_SYSTEMS.includes(k)) parts += missing * PRICES.corePerPoint;
    else { const m = moduleById(k); if (m) parts += missing * m.price * PRICES.moduleRepairPerPoint; }
  }
  parts = Math.round(parts);
  const total = hull + parts;
  return { total: total > 0 ? Math.max(PRICES.minimumFee, total) : 0, hull, parts };
}

/** Cost to fill the tank from fraction `fuel` (fuelCapKg from the sim's derived params). */
export function refuelQuote(fuel, fuelCapKg) {
  const kg = Math.max(0, 1 - fuel) * fuelCapKg;
  const c = Math.round(kg * PRICES.fuelPerKg);
  return { kg: Math.round(kg), total: c > 0 ? Math.max(PRICES.minimumFee, c) : 0 };
}

/** Hangar label for a ship class: owned, buyable now, or locked by rank or credits. */
export function shipOffer(profile, shipId, rankIndex) {
  const s = SHIPS[shipId];
  if (!s) return null;
  if (profile.ships[shipId]) return { state: 'OWNED', price: s.price };
  if (rankIndex < s.minRank) return { state: 'RANK', price: s.price, minRank: s.minRank };
  return { state: profile.credits >= s.price ? 'BUY' : 'CREDITS', price: s.price };
}
