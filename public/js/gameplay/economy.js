// Economy and progression: XP and ranks, per-faction reputation, ships, modules with trade-offs,
// purchases, landing grades and duplicate-reward prevention. Pure functions over plain objects;
// every "mutating" helper returns a new profile and never touches its input.

// ------------------------------------------------------------------ ranks (XP, not credits)
// Rank names are the campaign's. In v1 rank came from credits; spending would have demoted you,
// so v2 ranks come from XP, which never goes down.
export const RANKS = [
  { xp: 0, name: 'CADET' },
  { xp: 250, name: 'PILOT' },
  { xp: 800, name: 'FLIGHT LIEUTENANT' },
  { xp: 1800, name: 'CAPTAIN' },
  { xp: 3400, name: 'COMMANDER' },
  { xp: 6000, name: 'ACE OF THE CORRIDOR' }
];

export function rankIndexForXp(xp) {
  let i = 0;
  for (let k = 0; k < RANKS.length; k++) if (xp >= RANKS[k].xp) i = k;
  return i;
}
export const rankForXp = (xp) => RANKS[rankIndexForXp(xp)].name;

/** Progress toward the next rank: { index, name, next, fraction 0..1 }. */
export function rankProgress(xp) {
  const i = rankIndexForXp(xp);
  const cur = RANKS[i], nxt = RANKS[i + 1];
  if (!nxt) return { index: i, name: cur.name, next: null, fraction: 1 };
  return { index: i, name: cur.name, next: nxt.name, fraction: (xp - cur.xp) / (nxt.xp - cur.xp) };
}

/** XP a campaign mission gives on first completion. */
export const missionXp = (reward) => Math.round(reward * 0.3);

// ------------------------------------------------------------------ reputation
export const REP_TIERS = [[-60, 'HOSTILE'], [-15, 'WARY'], [25, 'NEUTRAL'], [60, 'TRUSTED'], [Infinity, 'ALLIED']];
export const repTier = (v) => REP_TIERS.find(([max]) => v < max)[1];
export const clampRep = (v) => Math.max(-100, Math.min(100, Math.round(v)));

export function adjustRep(rep, faction, delta) {
  return { ...rep, [faction]: clampRep((rep[faction] || 0) + delta) };
}
/** Contract price multiplier from standing: -10% at -100, +10% at +100. */
export const repPriceFactor = (v) => 1 + clampRep(v) / 1000;
/** Higher standing opens rarer work; TRUSTED unlocks the faction's special contracts. */
export const repUnlocksSpecial = (v) => v >= 25;

// ------------------------------------------------------------------ ships
// Base flight stats copy SHIP_CLASSES in game.html; career stats are added here.
const career = (hull, shield, cargoT, slots, scanRange, jumpLY) => ({ hull, shield, cargoT, slots, scanRange, scanTime: 3, heatCap: 100, jumpLY, crashVs: 6, gForceDamp: 0 });
export const SHIPS = {
  NOVA:    { price: 0,     minRank: 0, flight: { maxSpeed: 340, boostSpeed: 600, accel: 80, maneuver: 82, stability: 90, hyperCharge: 3.8, energyUse: 54 }, ...career(100, 0, 8, 3, 190, 30), role: 'All-purpose explorer (starter)' },
  VOYAGER: { price: 9000,  minRank: 1, flight: { maxSpeed: 315, boostSpeed: 560, accel: 74, maneuver: 75, stability: 94, hyperCharge: 3.0, energyUse: 46 }, ...career(90, 0, 6, 4, 260, 50), role: 'Long-range science vessel' },
  WRAITH:  { price: 12000, minRank: 2, flight: { maxSpeed: 390, boostSpeed: 680, accel: 92, maneuver: 96, stability: 78, hyperCharge: 3.2, energyUse: 62 }, ...career(80, 20, 3, 2, 170, 30), role: 'Agile interceptor: racing, recon' },
  PHANTOM: { price: 15000, minRank: 3, flight: { maxSpeed: 365, boostSpeed: 640, accel: 86, maneuver: 88, stability: 85, hyperCharge: 3.5, energyUse: 58 }, ...career(85, 15, 4, 3, 200, 35), role: 'Low-signature strike craft: reconnaissance' },
  TITAN:   { price: 18000, minRank: 3, flight: { maxSpeed: 270, boostSpeed: 490, accel: 64, maneuver: 58, stability: 98, hyperCharge: 4.8, energyUse: 84 }, ...career(180, 40, 24, 4, 190, 30), role: 'Heavy corvette: bulk cargo, escort' },
  SPECTRE: { price: 24000, minRank: 4, flight: { maxSpeed: 440, boostSpeed: 780, accel: 98, maneuver: 76, stability: 74, hyperCharge: 2.7, energyUse: 78 }, ...career(70, 10, 2, 2, 180, 40), role: 'Experimental velocity craft' }
};
export const TRADE_IN = 0.6;   // ships sell back at 60% of list
export const MODULE_REFUND = 0.7;

// ------------------------------------------------------------------ modules
// delta: { stat: { mul } | { add } }. Every module has an upside and a cost.
const m = (id, family, tier, name, price, minRank, delta, blurb) => ({ id, family, tier, name, price, minRank, delta, blurb });
export const MODULES = [
  m('hull-1', 'hull', 1, 'Reinforced Hull I', 1700, 0, { hull: { add: 30 }, crashVs: { add: 1.5 }, accel: { mul: 0.95 }, maneuver: { mul: 0.97 } }, '+30 hull, survives harder touchdowns; heavier, slower to turn'),
  m('hull-2', 'hull', 2, 'Reinforced Hull II', 5200, 2, { hull: { add: 70 }, crashVs: { add: 3 }, accel: { mul: 0.9 }, maneuver: { mul: 0.93 }, maxSpeed: { mul: 0.97 } }, 'Armoured belly plating; noticeably heavier'),
  m('fuel-1', 'fuel', 1, 'Auxiliary Fuel Cells I', 1500, 0, { jumpLY: { add: 15 }, hyperCharge: { mul: 0.92 }, accel: { mul: 0.97 }, cargoT: { add: -1 } }, 'Longer jumps, faster spool; eats a tonne of hold'),
  m('fuel-2', 'fuel', 2, 'Auxiliary Fuel Cells II', 4600, 2, { jumpLY: { add: 30 }, hyperCharge: { mul: 0.82 }, accel: { mul: 0.94 }, cargoT: { add: -2 } }, 'Reach Aetheria in one jump from anywhere'),
  m('shield-1', 'shield', 1, 'Shield Emitters I', 2400, 1, { shield: { add: 40 }, energyUse: { mul: 1.12 }, heatCap: { mul: 0.92 } }, 'Absorbs debris and fire; drains the capacitor'),
  m('shield-2', 'shield', 2, 'Shield Emitters II', 6800, 3, { shield: { add: 90 }, energyUse: { mul: 1.22 }, heatCap: { mul: 0.85 } }, 'Convoy-grade shielding; runs hot'),
  m('sensors-1', 'sensors', 1, 'Deep-Space Sensors I', 1600, 0, { scanRange: { mul: 1.4 }, scanTime: { mul: 0.75 }, energyUse: { mul: 1.05 } }, 'Scan from 40% further, 25% faster; shows discovery clues on the HUD'),
  m('sensors-2', 'sensors', 2, 'Deep-Space Sensors II', 4800, 2, { scanRange: { mul: 1.9 }, scanTime: { mul: 0.55 }, energyUse: { mul: 1.1 }, stability: { mul: 0.97 } }, 'Long-baseline array; slight drag on stability'),
  m('engines-1', 'engines', 1, 'Performance Engines I', 1800, 0, { maxSpeed: { mul: 1.08 }, accel: { mul: 1.1 }, boostSpeed: { mul: 1.06 }, heatCap: { mul: 0.88 }, energyUse: { mul: 1.06 } }, 'Faster and punchier; runs hotter'),
  m('engines-2', 'engines', 2, 'Performance Engines II', 5600, 2, { maxSpeed: { mul: 1.15 }, accel: { mul: 1.2 }, boostSpeed: { mul: 1.12 }, heatCap: { mul: 0.78 }, energyUse: { mul: 1.12 }, stability: { mul: 0.95 } }, 'Race tune; twitchy and hot'),
  m('cooling-1', 'cooling', 1, 'Thermal Regulators I', 1400, 0, { heatCap: { mul: 1.3 }, cargoT: { add: -1 } }, 'Longer boosts and mining runs; takes a tonne of hold'),
  m('cooling-2', 'cooling', 2, 'Thermal Regulators II', 4200, 2, { heatCap: { mul: 1.6 }, cargoT: { add: -2 }, accel: { mul: 0.98 } }, 'Run the beam or the boost almost forever'),
  m('dampers-1', 'dampers', 1, 'Inertial Dampers I', 1500, 0, { gForceDamp: { add: 0.3 }, maneuver: { mul: 0.96 } }, 'Passengers and fragile cargo feel 30% less g; slightly lazier turns'),
  m('dampers-2', 'dampers', 2, 'Inertial Dampers II', 4400, 2, { gForceDamp: { add: 0.55 }, maneuver: { mul: 0.92 } }, 'Carry glass through a storm')
];
export const moduleById = (id) => MODULES.find((x) => x.id === id) || null;
/** Cheapest module a new pilot would actually want (tier 1, open at Cadet). */
export const firstUpgradePrice = () => Math.min(...MODULES.filter((x) => x.tier === 1 && x.minRank === 0).map((x) => x.price));

/** Apply fitted modules to a ship's stats. Multipliers compose, additions sum; stats never go below 0. */
export function applyModules(shipId, moduleIds) {
  const s = SHIPS[shipId];
  if (!s) throw new Error(`unknown ship ${shipId}`);
  const out = { ...s.flight, hull: s.hull, shield: s.shield, cargoT: s.cargoT, scanRange: s.scanRange, scanTime: s.scanTime, heatCap: s.heatCap, jumpLY: s.jumpLY, crashVs: s.crashVs, gForceDamp: s.gForceDamp };
  for (const id of moduleIds) {
    const mod = moduleById(id);
    if (!mod) continue;
    for (const [k, d] of Object.entries(mod.delta)) {
      if (!(k in out)) continue;
      if (d.mul != null) out[k] *= d.mul;
      if (d.add != null) out[k] += d.add;
    }
  }
  for (const k of Object.keys(out)) out[k] = Math.max(0, Math.round(out[k] * 1000) / 1000);
  out.gForceDamp = Math.min(0.8, out.gForceDamp);
  return out;
}

// ------------------------------------------------------------------ profile
export const PROFILE_KEY = 'stellaris.career.v1';
export const PROFILE_VERSION = 1;

export function createProfile() {
  return {
    version: PROFILE_VERSION,
    credits: 0, xp: 0, rep: {},
    ships: { NOVA: { modules: [] } }, activeShip: 'NOVA',
    inventory: [],          // owned modules not fitted
    ledger: {},             // claimed reward keys -> true
    finale: null            // 'charts' | 'truce' once The Long Quiet is done
  };
}

/** Bring a v1 campaign save (credits = rank) into a career profile without paying anything twice. */
export function migrateCampaignV1(v1, missions) {
  const p = createProfile();
  if (!v1) return p;
  p.credits = v1.credits || 0;
  for (const id of v1.done || []) {
    const mis = (missions || []).find((x) => x.id === id);
    p.xp += missionXp(mis ? mis.reward : 0);
    p.ledger[`mission:${id}`] = true;
  }
  return p;
}

// ------------------------------------------------------------------ duplicate-reward prevention
export const isClaimed = (profile, key) => !!(profile.ledger && profile.ledger[key]);

/**
 * Grant a payout once per key. payout = { credits?, xp?, rep?: {faction: delta} }.
 * Keys: mission:<id>, mastery:<mission>:<objective>, contract:<id>, contract:<id>:<objective>,
 * landing:<contractId>, discovery:<id>:<stage>, achievement:<id>.
 * Returns { profile, granted }. A claimed key returns the same profile object, so callers can compare.
 */
export function claimReward(profile, key, payout) {
  if (!key || typeof key !== 'string') throw new Error('reward key required');
  if (isClaimed(profile, key)) return { profile, granted: false };
  let rep = profile.rep;
  for (const [f, d] of Object.entries((payout && payout.rep) || {})) rep = adjustRep(rep, f, d);
  return {
    granted: true,
    profile: {
      ...profile,
      credits: profile.credits + Math.max(0, Math.round((payout && payout.credits) || 0)),
      xp: profile.xp + Math.max(0, Math.round((payout && payout.xp) || 0)),
      rep,
      ledger: { ...profile.ledger, [key]: true }
    }
  };
}

/** Failure or abandonment: reputation only, never credits or XP taken away. Keyed so a retry can't stack it. */
export function applyContractFailure(profile, contract, abandoned = false) {
  const key = `contract-fail:${contract.id}`;
  if (isClaimed(profile, key)) return profile;
  const f = contract.employer.faction;
  return { ...profile, rep: adjustRep(profile.rep, f, abandoned ? -2 : -4), ledger: { ...profile.ledger, [key]: true } };
}

// ------------------------------------------------------------------ purchases
const fail = (profile, error) => ({ ok: false, profile, error });

export function purchaseModule(profile, moduleId) {
  const mod = moduleById(moduleId);
  if (!mod) return fail(profile, 'unknown module');
  if (rankIndexForXp(profile.xp) < mod.minRank) return fail(profile, `requires ${RANKS[mod.minRank].name}`);
  if (profile.credits < mod.price) return fail(profile, 'not enough credits');
  return { ok: true, profile: { ...profile, credits: profile.credits - mod.price, inventory: [...profile.inventory, moduleId] } };
}

/** Fit a module from inventory onto an owned ship. One module per family; slot count per ship. */
export function installModule(profile, shipId, moduleId) {
  const ship = profile.ships[shipId];
  if (!ship) return fail(profile, 'ship not owned');
  const idx = profile.inventory.indexOf(moduleId);
  if (idx < 0) return fail(profile, 'module not in inventory');
  const mod = moduleById(moduleId);
  const fitted = ship.modules.map(moduleById);
  if (fitted.some((x) => x.family === mod.family)) return fail(profile, `a ${mod.family} module is already fitted`);
  if (fitted.length >= SHIPS[shipId].slots) return fail(profile, 'no free slot');
  const inventory = profile.inventory.slice(); inventory.splice(idx, 1);
  return { ok: true, profile: { ...profile, inventory, ships: { ...profile.ships, [shipId]: { ...ship, modules: [...ship.modules, moduleId] } } } };
}

export function removeModule(profile, shipId, moduleId) {
  const ship = profile.ships[shipId];
  if (!ship || !ship.modules.includes(moduleId)) return fail(profile, 'not fitted');
  return { ok: true, profile: { ...profile, inventory: [...profile.inventory, moduleId], ships: { ...profile.ships, [shipId]: { ...ship, modules: ship.modules.filter((x) => x !== moduleId) } } } };
}

export function sellModule(profile, moduleId) {
  const idx = profile.inventory.indexOf(moduleId);
  if (idx < 0) return fail(profile, 'module not in inventory');
  const inventory = profile.inventory.slice(); inventory.splice(idx, 1);
  return { ok: true, profile: { ...profile, inventory, credits: profile.credits + Math.round(moduleById(moduleId).price * MODULE_REFUND) } };
}

/** Buy a ship; optionally trade in an owned one (its fitted modules return to inventory). */
export function buyShip(profile, shipId, tradeIn = null) {
  const s = SHIPS[shipId];
  if (!s) return fail(profile, 'unknown ship');
  if (profile.ships[shipId]) return fail(profile, 'already owned');
  if (rankIndexForXp(profile.xp) < s.minRank) return fail(profile, `requires ${RANKS[s.minRank].name}`);
  let credit = 0, ships = { ...profile.ships }, inventory = profile.inventory;
  if (tradeIn) {
    if (!ships[tradeIn]) return fail(profile, 'trade-in not owned');
    credit = Math.round(SHIPS[tradeIn].price * TRADE_IN);
    inventory = [...inventory, ...ships[tradeIn].modules];
    delete ships[tradeIn];
  }
  if (profile.credits + credit < s.price) return fail(profile, 'not enough credits');
  ships[shipId] = { modules: [] };
  const activeShip = tradeIn && profile.activeShip === tradeIn ? shipId : profile.activeShip;
  return { ok: true, profile: { ...profile, credits: profile.credits + credit - s.price, ships, inventory, activeShip } };
}

// ------------------------------------------------------------------ landing grade
// Inputs come from the touchdown frame: vertical speed (m/s, down positive), lateral speed (m/s),
// offset from pad centre (m), heading error (deg), gear down, pad radius (m), crash threshold (m/s).
export const GRADE_BONUS = { S: 0.25, A: 0.15, B: 0.08, C: 0, D: 0, F: 0 };
export const GRADE_XP = { S: 60, A: 40, B: 20, C: 10, D: 0, F: 0 };

export function landingScore({ vs, lateral = 0, offset = 0, headingErr = 0, gear = true, padRadius = 23, crashVs = 6 }) {
  if (vs > crashVs || (!gear && vs > 1.5)) return { score: 0, grade: 'F', crashed: true, notes: [!gear ? 'gear up' : 'impact too hard'] };
  const notes = [];
  let score = 100;
  const pv = Math.min(45, Math.max(0, (vs - 1.0) * 12)); if (pv) notes.push(`descent rate ${vs.toFixed(1)} m/s`); score -= pv;
  const pl = Math.min(20, Math.max(0, (lateral - 0.5) * 10)); if (pl) notes.push(`drift ${lateral.toFixed(1)} m/s`); score -= pl;
  const po = Math.min(20, Math.max(0, offset * (20 / padRadius))); if (po > 2) notes.push(`${Math.round(offset)} m off centre`); score -= po;
  const ph = Math.min(10, Math.max(0, (headingErr - 5) * 0.4)); if (ph) notes.push(`heading off by ${Math.round(headingErr)} deg`); score -= ph;
  if (!gear) { score -= 30; notes.push('belly landing'); }
  score = Math.max(0, Math.round(score));
  let grade = score >= 95 ? 'S' : score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : 'D';
  if (offset > padRadius) { grade = 'D'; notes.push('touched down off the pad'); } // off the pad caps the grade
  return { score, grade, crashed: false, notes };
}

/** Credits and XP a landing adds on top of the contract. Fragile cargo integrity scales the credit bonus. */
export function landingReward(contractCredits, grade, cargoIntegrity = 1) {
  const credits = Math.round((contractCredits * GRADE_BONUS[grade] * Math.max(0, Math.min(1, cargoIntegrity))) / 5) * 5;
  return { credits, xp: GRADE_XP[grade] };
}

// ------------------------------------------------------------------ achievements
export const ACHIEVEMENTS = [
  { id: 'first-light', name: 'First Light', test: (s) => s.missionsDone >= 1, credits: 0, xp: 25 },
  { id: 'feather', name: 'Feather', text: 'Land with grade S', test: (s) => s.bestGrade === 'S', credits: 250, xp: 50 },
  { id: 'all-five', name: 'Five Harbours', text: 'Land at all five Thalassa IV bases', test: (s) => (s.basesLanded || 0) >= 5, credits: 500, xp: 80 },
  { id: 'cartographer', name: 'Cartographer', text: 'Visit all eight systems', test: (s) => (s.systemsVisited || 0) >= 8, credits: 400, xp: 80 },
  { id: 'every-world', name: 'Every World', text: 'Close-scan all 17 bodies', test: (s) => (s.bodiesScanned || 0) >= 17, credits: 800, xp: 120 },
  { id: 'quiet-hands', name: 'Quiet Hands', text: 'Finish the campaign firing only in Convoy and Ashfall', test: (s) => !!s.campaignPacifist, credits: 600, xp: 100 },
  { id: 'storm-chaser', name: 'Storm Chaser', text: 'Land at a base during a storm', test: (s) => !!s.stormLanding, credits: 300, xp: 60 },
  { id: 'long-haul', name: 'Long Haul', text: 'Fly 100,000 km', test: (s) => (s.distanceKm || 0) >= 100000, credits: 300, xp: 60 },
  { id: 'archivist', name: 'Archivist', text: 'Complete six discovery chains', test: (s) => (s.discoveriesComplete || 0) >= 6, credits: 1000, xp: 150 },
  { id: 'contractor', name: 'Contractor', text: 'Complete 25 contracts', test: (s) => (s.contractsDone || 0) >= 25, credits: 750, xp: 100 }
];

/** Grant every achievement whose test now passes, once each. Returns { profile, granted: [ids] }. */
export function checkAchievements(profile, stats) {
  let p = profile; const granted = [];
  for (const a of ACHIEVEMENTS) {
    if (!a.test(stats)) continue;
    const r = claimReward(p, `achievement:${a.id}`, { credits: a.credits, xp: a.xp });
    if (r.granted) { p = r.profile; granted.push(a.id); }
  }
  return { profile: p, granted };
}
