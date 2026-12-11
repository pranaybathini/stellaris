// Combat layer on top of the original hangar data: what each class and module means in a fight,
// the enemy roster, and the campaign route through the eight star systems.
import { SHIP_CLASSES, computeEffectiveStats } from './ships.js';

export const DEFAULT_CONFIG = {
  shipClass: 'NOVA',
  shipName: 'ASTRAL VANGUARD',
  wingStyle: 'swept',
  wingtipStyle: 'winglets',
  hullDetail: 'ribbed',
  finStyle: 'twin_canted',
  equipStyle: 'sensor_array',
  engineType: 'twin',
  exhaustType: 'plasma',
  primaryColor: '#1e293b',
  secondaryColor: '#0f172a',
  accentColor: '#00e5ff',
  engineColor: '#00e5ff',
  canopyColor: '#00b4d8',
  materialFinish: 'titanium',
  decalPattern: 1
};

// Per-class combat profile. Light ships hit fast and die fast; the TITAN is a flying brick.
export const CLASS_COMBAT = {
  WRAITH:  { hull: 90,  shield: 70,  gunDamage: 9,  fireRate: 10.5, heatPerShot: 4.2, missiles: 6 },
  PHANTOM: { hull: 105, shield: 95,  gunDamage: 10, fireRate: 9.5,  heatPerShot: 4.0, missiles: 8 },
  NOVA:    { hull: 120, shield: 100, gunDamage: 10, fireRate: 9,    heatPerShot: 3.8, missiles: 8 },
  TITAN:   { hull: 210, shield: 140, gunDamage: 14, fireRate: 6.5,  heatPerShot: 4.6, missiles: 12 },
  SPECTRE: { hull: 85,  shield: 75,  gunDamage: 12, fireRate: 9.5,  heatPerShot: 4.4, missiles: 6 },
  VOYAGER: { hull: 130, shield: 125, gunDamage: 9,  fireRate: 8.5,  heatPerShot: 3.4, missiles: 10 }
};

/**
 * Turn a hangar build into the numbers the fight uses.
 * Flight numbers come straight from the original computeEffectiveStats so the hangar telemetry
 * still matches how the ship flies.
 */
export function computeCombatStats(cfg) {
  const flight = computeEffectiveStats(cfg, null);
  const base = CLASS_COMBAT[cfg.shipClass] || CLASS_COMBAT.NOVA;
  let hull = base.hull, shield = base.shield, gunDamage = base.gunDamage, fireRate = base.fireRate;
  let missiles = base.missiles, lockTime = 1.1, lockRange = 900, guns = 2, shieldRegen = 9, boostCap = 100;

  if (cfg.wingtipStyle === 'laser_pods') guns = 4;
  if (cfg.wingtipStyle === 'vortex_fins') fireRate *= 1.08;
  if (cfg.hullDetail === 'ribbed') hull *= 1.12;
  if (cfg.hullDetail === 'stealth_chines') lockTime *= 0.85;
  if (cfg.hullDetail === 'dorsal_spine') gunDamage *= 1.08;
  if (cfg.equipStyle === 'shield_pylons') { shield *= 1.35; shieldRegen *= 1.3; }
  if (cfg.equipStyle === 'sensor_array') { lockTime *= 0.7; lockRange *= 1.3; }
  if (cfg.equipStyle === 'drop_tanks') { missiles += 4; boostCap = 140; }
  if (cfg.finStyle === 'x_fins') hull *= 1.05;

  // Four guns share the reactor, so each bolt is a bit weaker than with two.
  const perGun = guns === 4 ? 0.62 : 1;

  return {
    ...flight,
    hull: Math.round(hull),
    shield: Math.round(shield),
    shieldRegen,
    gunDamage: +(gunDamage * perGun).toFixed(1),
    fireRate: +fireRate.toFixed(2),
    guns,
    heatPerShot: base.heatPerShot * (guns === 4 ? 0.7 : 1),
    missiles,
    lockTime: +lockTime.toFixed(2),
    lockRange: Math.round(lockRange),
    boostCap,
    // World units per second. Faster than the original 0.065 units per m/s so dogfights feel quick.
    cruiseSpeed: flight.maxSpeed * 0.12,
    boostSpeedU: flight.boostSpeed * 0.12,
    turnRate: (flight.maneuver / 100) * 1.85
  };
}

/** A single 0-100 rating per axis for the hangar's combat panel. */
export function combatRatings(cfg) {
  const s = computeCombatStats(cfg);
  const clamp = (v) => Math.max(4, Math.min(100, Math.round(v)));
  return {
    armor: clamp((s.hull + s.shield) / 3.6),
    firepower: clamp(s.gunDamage * s.guns * s.fireRate / 2.2),
    speed: clamp(s.maxSpeed / 4.6),
    agility: clamp(s.maneuver),
    missiles: clamp(s.missiles * 7)
  };
}

export const HOSTILE_LIVERY = {
  primaryColor: '#2a0d12',
  secondaryColor: '#120507',
  accentColor: '#ff2a55',
  engineColor: '#ff3d2e',
  canopyColor: '#ff6b3d',
  materialFinish: 'gunmetal',
  decalPattern: 2
};

// Enemy archetypes. Each one is built with the same procedural ship builder as the player.
export const ENEMY_TYPES = {
  raider: {
    name: 'RAIDER', ship: { shipClass: 'WRAITH', wingStyle: 'forward', wingtipStyle: 'clean', hullDetail: 'stealth_chines', finStyle: 'twin_canted', equipStyle: 'none', engineType: 'twin', exhaustType: 'ion' },
    scale: 1, radius: 3.4, hull: 34, shield: 0, speed: 50, turn: 1.55, fireCooldown: 0.5, burst: 1, damage: 6, spread: 0.035,
    range: 420, score: 100, dropChance: 0.12
  },
  lancer: {
    name: 'LANCER', ship: { shipClass: 'PHANTOM', wingStyle: 'stealth_angular', wingtipStyle: 'laser_pods', hullDetail: 'stealth_chines', finStyle: 'tailless', equipStyle: 'none', engineType: 'twin', exhaustType: 'plasma' },
    scale: 1.05, radius: 3.8, hull: 44, shield: 30, speed: 46, turn: 1.3, fireCooldown: 1.1, burst: 3, damage: 7, spread: 0.025,
    range: 480, score: 175, dropChance: 0.18, missileCooldown: 11
  },
  gunship: {
    name: 'GUNSHIP', ship: { shipClass: 'TITAN', wingStyle: 'delta', wingtipStyle: 'vortex_fins', hullDetail: 'ribbed', finStyle: 'x_fins', equipStyle: 'shield_pylons', engineType: 'quad_heavy', exhaustType: 'plasma' },
    scale: 1.8, radius: 8, hull: 170, shield: 70, speed: 22, turn: 0.55, fireCooldown: 0.28, burst: 1, damage: 7, spread: 0.06,
    range: 380, turret: true, score: 400, dropChance: 0.5
  },
  dreadnought: {
    name: 'DREADNOUGHT', ship: { shipClass: 'TITAN', wingStyle: 'delta', wingtipStyle: 'vortex_fins', hullDetail: 'dorsal_spine', finStyle: 'x_fins', equipStyle: 'shield_pylons', engineType: 'quad_heavy', exhaustType: 'antimatter' },
    scale: 7, radius: 30, hull: 1500, shield: 700, speed: 8, turn: 0.18, fireCooldown: 0.16, burst: 1, damage: 8, spread: 0.07,
    range: 650, turret: true, boss: true, score: 3000, dropChance: 1, launchCooldown: 16, missileCooldown: 7
  }
};

// Campaign: SOLARIS is home; clearing a sector unlocks the systems it links to.
export const CAMPAIGN = {
  SOLARIS:  { tier: 1, links: ['HELIOS', 'PROXIMA'], waves: [{ raider: 3 }, { raider: 4 }, { raider: 3, lancer: 1 }] },
  HELIOS:   { tier: 2, links: ['CRONUS', 'ARRAKIS'], waves: [{ raider: 4 }, { raider: 3, lancer: 2 }, { raider: 3, gunship: 1 }] },
  PROXIMA:  { tier: 2, links: ['ARRAKIS'],           waves: [{ lancer: 3 }, { raider: 5 }, { raider: 2, lancer: 2, gunship: 1 }] },
  CRONUS:   { tier: 3, links: ['CRYOS', 'VULCAN'],   waves: [{ raider: 5 }, { lancer: 3, raider: 2 }, { gunship: 2, raider: 3 }, { lancer: 4 }] },
  ARRAKIS:  { tier: 3, links: ['VULCAN'],            waves: [{ raider: 6 }, { lancer: 2, gunship: 1 }, { raider: 4, lancer: 3 }] },
  CRYOS:    { tier: 4, links: ['AETHERIA'],          waves: [{ lancer: 4 }, { raider: 6, gunship: 1 }, { gunship: 2, lancer: 3 }, { raider: 5, lancer: 3 }] },
  VULCAN:   { tier: 4, links: ['AETHERIA'],          waves: [{ raider: 6 }, { gunship: 2, raider: 2 }, { lancer: 5, raider: 3 }, { gunship: 3 }] },
  AETHERIA: { tier: 5, links: [],                    waves: [{ raider: 5, lancer: 2 }, { lancer: 4, gunship: 2 }, { dreadnought: 1, raider: 4 }] }
};

export const START_SYSTEM = 'SOLARIS';

/** Difficulty multipliers for a campaign tier (1-5). */
export function tierScaling(tier) {
  const t = Math.max(0, tier - 1);
  return {
    hp: 1 + 0.2 * t,
    damage: 1 + 0.12 * t,
    accuracy: 1 / (1 + 0.15 * t), // multiplies spread: smaller is more accurate
    fireRate: 1 + 0.08 * t
  };
}

export function classNames() {
  return Object.keys(SHIP_CLASSES);
}
