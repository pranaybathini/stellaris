// Versioned career save (`stellaris.career.v1`): schema, validation with clamping, migration from the v1 campaign
// save and the hangar's builds/active-config keys, export/import as JSON text. Pure: storage is passed in.
//
// Legacy keys are only ever read. A corrupt career save is copied aside (never deleted) before a clean profile
// is rebuilt from the legacy data, so nothing the player had is lost.
import { SHIPS, MODULES, createProfile, migrateCampaignV1, clampRep } from '../gameplay/economy.js';
import { FACTIONS } from '../gameplay/world-data.js';

export const CAREER_KEY = 'stellaris.career.v1';
export const CORRUPT_KEY = 'stellaris.career.v1.corrupt';
export const BACKUP_KEY = 'stellaris.career.v1.backup';
export const LEGACY = { campaign: 'stellaris.campaign.v1', builds: 'stellaris_saved_builds_v1', config: 'stellaris_active_config_v1' };
export const SCHEMA_VERSION = 1;
export const EXPORT_FORMAT = 'stellaris-career';

/** Campaign mission rewards as missions.js pays them (11,200 CR in total); used to convert finished missions to XP. */
export const CAMPAIGN_MISSIONS = [
  { id: 'm1', reward: 500 }, { id: 'm2', reward: 700 }, { id: 'm3', reward: 800 }, { id: 'm4', reward: 1000 },
  { id: 'm5', reward: 1200 }, { id: 'm6', reward: 1000 }, { id: 'm7', reward: 1500 }, { id: 'm8', reward: 2000 },
  { id: 'm9', reward: 2500 },
];

export const POWER_TOTAL = 6, PIP_MAX = 4;
export const CORE_SYSTEMS = ['drive', 'coolant', 'sensors'];
const MAX_CREDITS = 1e9, MAX_XP = 1e8, MAX_LEDGER = 4000, MAX_INVENTORY = 64, MAX_HISTORY = 60;
const MODULE_IDS = new Set(MODULES.map((m) => m.id));
const FACTION_IDS = new Set(FACTIONS.map((f) => f.id));

const isPlain = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const num = (v, lo, hi, d) => { if ((typeof v !== 'number' && typeof v !== 'string') || v === '') return d; const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const int = (v, lo, hi, d) => Math.round(num(v, lo, hi, d));
const str = (v, max, d = '') => (typeof v === 'string' && v.length <= max ? v : d);

export function defaultPower() { return { eng: 2, sys: 2, aux: 2 }; }

/** Pips: integers 0..PIP_MAX that add up to POWER_TOTAL (excess is taken from the largest channel first). */
export function normalizePower(raw) {
  const p = isPlain(raw) ? { eng: int(raw.eng, 0, PIP_MAX, 2), sys: int(raw.sys, 0, PIP_MAX, 2), aux: int(raw.aux, 0, PIP_MAX, 2) } : defaultPower();
  let sum = p.eng + p.sys + p.aux;
  const keys = ['eng', 'sys', 'aux'];
  while (sum > POWER_TOTAL) { const k = keys.reduce((a, b) => (p[b] > p[a] ? b : a)); p[k]--; sum--; }
  while (sum < POWER_TOTAL) { const k = keys.reduce((a, b) => (p[b] < p[a] ? b : a)); p[k]++; sum++; }
  return p;
}

/** One owned ship: fitted modules (one per family, within slots), hull and fuel fractions, component condition 0..100. */
export function validateShip(id, raw) {
  const s = SHIPS[id], r = isPlain(raw) ? raw : {};
  const modules = [], families = new Set();
  for (const m of Array.isArray(r.modules) ? r.modules : []) {
    const mod = MODULES.find((x) => x.id === m);
    if (!mod || families.has(mod.family) || modules.length >= s.slots) continue;
    families.add(mod.family); modules.push(m);
  }
  const cond = {}, rc = isPlain(r.cond) ? r.cond : {};
  for (const k of [...CORE_SYSTEMS, ...modules]) cond[k] = Math.round(num(rc[k], 0, 100, 100) * 10) / 10;
  return { modules, hull: num(r.hull, 0, 1, 1), fuel: num(r.fuel, 0, 1, 1), cond };
}

function validateRun(raw) {
  if (!isPlain(raw) || !isPlain(raw.contract) || typeof raw.contract.id !== 'string') return null;
  const c = raw.contract;
  if (!isPlain(c.reward) || !isPlain(c.destination) || typeof c.type !== 'string') return null;
  return {
    contract: c,
    t: num(raw.t, 0, 86400, 0), integrity: num(raw.integrity, 0, 1, 1), peakG: num(raw.peakG, 0, 100, 0),
    minHull: num(raw.minHull, 0, 100, 100), survey: num(raw.survey, 0, 3600, 0), dockHold: 0,
    contact: raw.contact === true, assisted: raw.assisted === true, landingSeq: -1, // re-armed by the next frame
    grade: ['S', 'A', 'B', 'C', 'D', 'F'].includes(raw.grade) ? raw.grade : null,
    minSurveyAlt: raw.minSurveyAlt == null ? Infinity : num(raw.minSurveyAlt, 0, 1e12, Infinity),
    points: (Array.isArray(raw.points) ? raw.points : []).filter((q) => isPlain(q) && [q.x, q.y, q.z].every(Number.isFinite)).slice(0, 12).map((q) => ({ x: q.x, y: q.y, z: q.z })),
  };
}

/**
 * Raw parsed JSON -> a complete, valid profile. Every field is clamped or replaced by its default; unknown keys go.
 * Returns { profile, repaired } where repaired lists what had to change (empty for a clean save).
 */
export function validateCareer(raw) {
  const repaired = [];
  const base = createProfile();
  if (!isPlain(raw)) return { profile: finish(base), repaired: ['not an object'] };
  if (raw.version !== SCHEMA_VERSION) repaired.push(`version ${raw.version}`);
  const p = base;
  p.credits = int(raw.credits, 0, MAX_CREDITS, 0); if (p.credits !== raw.credits) repaired.push('credits');
  p.xp = int(raw.xp, 0, MAX_XP, 0); if (p.xp !== raw.xp) repaired.push('xp');
  p.rep = {};
  if (isPlain(raw.rep)) for (const [f, v] of Object.entries(raw.rep)) if (FACTION_IDS.has(f) && Number.isFinite(Number(v))) p.rep[f] = clampRep(Number(v));
  p.ships = {};
  if (isPlain(raw.ships)) for (const id of Object.keys(raw.ships)) if (SHIPS[id]) p.ships[id] = validateShip(id, raw.ships[id]);
  if (!p.ships.NOVA) p.ships.NOVA = validateShip('NOVA', null); // the starter is always owned
  p.activeShip = p.ships[raw.activeShip] ? raw.activeShip : 'NOVA';
  p.inventory = (Array.isArray(raw.inventory) ? raw.inventory : []).filter((m) => MODULE_IDS.has(m)).slice(0, MAX_INVENTORY);
  p.ledger = {};
  if (isPlain(raw.ledger)) {
    let n = 0;
    for (const k of Object.keys(raw.ledger)) { if (k.length <= 120 && raw.ledger[k] === true && n++ < MAX_LEDGER) p.ledger[k] = true; }
  }
  p.finale = raw.finale === 'charts' || raw.finale === 'truce' ? raw.finale : null;
  p.power = normalizePower(raw.power);
  const rs = isPlain(raw.stats) ? raw.stats : {};
  p.stats = { contractsDone: int(rs.contractsDone, 0, 1e6, 0), contractsFailed: int(rs.contractsFailed, 0, 1e6, 0), repairsCr: int(rs.repairsCr, 0, MAX_CREDITS, 0), fuelCr: int(rs.fuelCr, 0, MAX_CREDITS, 0) };
  p.history = (Array.isArray(raw.history) ? raw.history : []).filter((h) => isPlain(h) && typeof h.key === 'string').slice(-MAX_HISTORY)
    .map((h) => ({ key: str(h.key, 120), title: str(h.title, 120), credits: int(h.credits, -MAX_CREDITS, MAX_CREDITS, 0), xp: int(h.xp, 0, MAX_XP, 0), at: int(h.at, 0, 1e13, 0) }));
  p.run = validateRun(raw.run);
  p.migratedFrom = (Array.isArray(raw.migratedFrom) ? raw.migratedFrom : []).filter((x) => typeof x === 'string' && x.length < 40).slice(0, 8);
  p.updatedAt = int(raw.updatedAt, 0, 1e13, 0);
  return { profile: finish(p), repaired };
}

function finish(p) {
  p.version = SCHEMA_VERSION;
  if (!p.power) p.power = defaultPower();
  if (!p.stats) p.stats = { contractsDone: 0, contractsFailed: 0, repairsCr: 0, fuelCr: 0 };
  if (!p.history) p.history = [];
  if (p.run === undefined) p.run = null;
  if (!p.migratedFrom) p.migratedFrom = [];
  if (!p.updatedAt) p.updatedAt = 0;
  for (const id of Object.keys(p.ships)) p.ships[id] = validateShip(id, p.ships[id]);
  return p;
}

/** A fresh profile: the Nova only, balanced power, no credits. */
export const freshProfile = () => validateCareer({ version: SCHEMA_VERSION }).profile;

function readRaw(storage, key) {
  try { const t = storage && storage.getItem(key); if (t == null) return { missing: true }; return { text: t, value: JSON.parse(t) }; }
  catch (e) { return { corrupt: true }; }
}

/**
 * Build a profile from the legacy saves: campaign credits and finished missions (as XP, marked claimed, so nothing
 * pays twice), and the hangar's active ship class, which is kept as owned so a returning pilot keeps the ship they fly.
 */
export function migrateLegacy(storage) {
  const camp = readRaw(storage, LEGACY.campaign), cfg = readRaw(storage, LEGACY.config);
  const from = [];
  let v1 = null;
  if (isPlain(camp.value)) {
    const done = Array.isArray(camp.value.done) ? camp.value.done.filter((x) => typeof x === 'string' && x.length <= 40) : [];
    v1 = { credits: int(camp.value.credits, 0, MAX_CREDITS, 0), done: [...new Set(done)] };
    from.push('campaign.v1');
  }
  const p = migrateCampaignV1(v1, CAMPAIGN_MISSIONS);
  if (isPlain(cfg.value) && typeof cfg.value.shipClass === 'string') {
    const cls = cfg.value.shipClass.toUpperCase();
    if (SHIPS[cls] && cls !== 'NOVA') { p.ships[cls] = { modules: [] }; p.activeShip = cls; p.ledger[`legacy:ship:${cls}`] = true; }
    from.push('active_config_v1');
  }
  if (readRaw(storage, LEGACY.builds).value !== undefined) from.push('saved_builds_v1'); // builds stay as hangar presets
  p.migratedFrom = from;
  return validateCareer({ ...p, version: SCHEMA_VERSION }).profile;
}

/**
 * Load the career. Order: a valid stellaris.career.v1 (repaired field by field), else the legacy saves.
 * Returns { profile, source: 'career'|'migrated'|'fresh', repaired, corrupt }.
 */
export function loadCareer(storage) {
  const r = readRaw(storage, CAREER_KEY);
  if (r.value !== undefined && isPlain(r.value)) {
    const { profile, repaired } = validateCareer(r.value);
    return { profile, source: 'career', repaired, corrupt: false };
  }
  let corrupt = false;
  if (!r.missing) { // unreadable or not an object: keep a copy for the player, then start from legacy data
    corrupt = true;
    try { if (r.text !== undefined) storage.setItem(CORRUPT_KEY, r.text); else { const t = storage.getItem(CAREER_KEY); if (t != null) storage.setItem(CORRUPT_KEY, t); } } catch (e) { /* storage blocked */ }
  }
  const profile = migrateLegacy(storage);
  return { profile, source: profile.migratedFrom.length ? 'migrated' : 'fresh', repaired: [], corrupt };
}

export function saveCareer(storage, profile, now = Date.now()) {
  try { profile.updatedAt = now; storage.setItem(CAREER_KEY, JSON.stringify(profile)); return true; } catch (e) { return false; }
}

// ---------------------------------------------------------------- export / import (JSON text the player can copy)
export function exportCareer(profile, now = Date.now()) {
  return JSON.stringify({ format: EXPORT_FORMAT, version: SCHEMA_VERSION, exportedAt: new Date(now).toISOString(), profile }, null, 1);
}

/** Text -> { ok, profile, repaired, error }. Accepts an export envelope or a bare profile. */
export function importCareer(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'nothing to import' };
  if (text.length > 400000) return { ok: false, error: 'too large to be a career save' };
  let data;
  try { data = JSON.parse(text); } catch (e) { return { ok: false, error: 'not valid JSON' }; }
  if (!isPlain(data)) return { ok: false, error: 'not a career save' };
  const raw = data.format === EXPORT_FORMAT ? data.profile : data;
  if (!isPlain(raw) || (raw.credits === undefined && raw.xp === undefined && raw.ships === undefined)) return { ok: false, error: 'not a career save' };
  if (Number(raw.version) > SCHEMA_VERSION) return { ok: false, error: `made by a newer version (${raw.version})` };
  const { profile, repaired } = validateCareer({ ...raw, version: SCHEMA_VERSION });
  return { ok: true, profile, repaired };
}
