// Discovery framework (pure): progress through clue -> place -> payoff, stage reward keys, prerequisites, versioned
// persistence with corruption recovery, the scan-hold rule and a flight odometer. No DOM, no engine, no game imports.
// Definitions come from gameplay/journal.js DISCOVERIES ({ id, sys, needs?, reward, chain[] }).

export const DISCOVERY_KEY = 'stellaris.discovery.v1';
export const DISCOVERY_VERSION = 1;
export const STAGE = Object.freeze({ CLUE: 0, FOUND: 1, LOGGED: 2 });
/** Share of a discovery's XP paid when the place is found; the rest (and all credits) pay on the payoff. */
export const FOUND_XP_SHARE = 0.2;

export function createProgress() {
  return { version: DISCOVERY_VERSION, entries: {}, paid: {}, unlocks: [] };
}

export const stageKey = (id, stage) => `discovery:${id}:${stage}`;
export const lastStage = (def) => Math.max(0, def.chain.length - 1);

/** Is the discovery open to the player? `isDone(missionId)` answers campaign prerequisites. */
export function isAvailable(def, isDone = () => false) {
  return !def.needs || !!isDone(def.needs);
}

/** Current stage of `id`, or -1 when nothing has been heard yet. */
export function stageOf(progress, id) {
  const e = progress.entries[id];
  return e ? e.stage : -1;
}

/**
 * Move a discovery forward to `stage` at time `t`. Stages never go back and never skip: reaching the payoff also
 * records the clue and the find. Returns { progress, reached: [stages newly reached], blocked: reason | null }.
 * The input is not mutated.
 */
export function advance(progress, def, stage, t, isDone = () => false) {
  if (!def || !Array.isArray(def.chain)) return { progress, reached: [], blocked: 'unknown' };
  if (!isAvailable(def, isDone)) return { progress, reached: [], blocked: 'needs' };
  const last = lastStage(def), target = Math.max(0, Math.min(last, Math.floor(stage)));
  const cur = progress.entries[def.id];
  const from = cur ? cur.stage : -1;
  if (target <= from) return { progress, reached: [], blocked: null };
  const at = cur ? cur.at.slice() : [];
  const reached = [];
  for (let s = from + 1; s <= target; s++) { at[s] = t; reached.push(s); }
  const entries = { ...progress.entries, [def.id]: { stage: target, at } };
  let unlocks = progress.unlocks;
  if (target === last && def.unlock && !unlocks.includes(def.unlock)) unlocks = [...unlocks, def.unlock];
  return { progress: { ...progress, entries, unlocks }, reached, blocked: null };
}

/** What reaching `stage` pays: null for the clue, a share of XP for the find, the rest on the payoff. */
export function stagePayout(def, stage) {
  const last = lastStage(def), r = def.reward || { credits: 0, xp: 0 };
  const foundXp = Math.round((r.xp || 0) * FOUND_XP_SHARE);
  if (stage === last) return { credits: r.credits || 0, xp: (r.xp || 0) - (last > 1 ? foundXp : 0) };
  if (stage === 1 && last > 1) return { credits: 0, xp: foundXp };
  return null;
}

/** Reached stages whose payout is not yet confirmed paid (career ledger), oldest first. */
export function pendingClaims(progress, defs) {
  const out = [];
  for (const def of defs) {
    const e = progress.entries[def.id]; if (!e) continue;
    for (let s = 0; s <= e.stage; s++) {
      const payout = stagePayout(def, s), key = stageKey(def.id, s);
      if (payout && !progress.paid[key]) out.push({ id: def.id, stage: s, key, payout });
    }
  }
  return out;
}

/** Record a claim result. `result` is career.claim()'s { granted, credits, xp } (granted false = paid earlier). */
export function markPaid(progress, key, result, t = 0) {
  const r = result || {};
  return { ...progress, paid: { ...progress.paid, [key]: { credits: r.credits | 0, xp: r.xp | 0, granted: !!r.granted, t } } };
}

// ------------------------------------------------------------------ persistence

export function serializeProgress(p) {
  return JSON.stringify({ ...p, version: DISCOVERY_VERSION });
}

/**
 * Parse stored progress. Never throws. Returns { progress, corrupt, repaired: [field notes] }:
 * unreadable data gives fresh progress with corrupt = true (the caller keeps a copy of the raw text); readable data
 * is repaired field by field (unknown discoveries dropped, stages clamped, times made finite).
 */
export function deserializeProgress(raw, defs) {
  const fresh = createProgress();
  if (raw == null || raw === '') return { progress: fresh, corrupt: false, repaired: [] };
  let d;
  try { d = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return { progress: fresh, corrupt: true, repaired: [] }; }
  if (!d || typeof d !== 'object' || Array.isArray(d) || d.version !== DISCOVERY_VERSION) return { progress: fresh, corrupt: true, repaired: [] };
  const repaired = [], byId = new Map(defs.map((x) => [x.id, x]));
  const entries = {};
  for (const [id, e] of Object.entries(plain(d.entries))) {
    const def = byId.get(id);
    if (!def) { repaired.push(`entries.${id}: unknown`); continue; }
    const st = Number(e && e.stage);
    if (!Number.isInteger(st) || st < 0) { repaired.push(`entries.${id}.stage`); continue; }
    const stage = Math.min(st, lastStage(def));
    if (stage !== st) repaired.push(`entries.${id}.stage`);
    const at = [];
    for (let s = 0; s <= stage; s++) { const v = Number(e.at && e.at[s]); at[s] = Number.isFinite(v) ? v : 0; }
    entries[id] = { stage, at };
  }
  const paid = {};
  for (const [k, v] of Object.entries(plain(d.paid))) {
    if (!/^discovery:[a-z0-9-]+:\d$/.test(k)) { repaired.push(`paid.${k}`); continue; }
    paid[k] = { credits: Number(v && v.credits) | 0, xp: Number(v && v.xp) | 0, granted: !!(v && v.granted), t: Number(v && v.t) || 0 };
  }
  const unlocks = Array.isArray(d.unlocks) ? [...new Set(d.unlocks.filter((u) => typeof u === 'string' && u.length <= 40))] : [];
  if (!Array.isArray(d.unlocks) && d.unlocks !== undefined) repaired.push('unlocks');
  // unlocks follow completed entries, so a lost unlock list is rebuilt
  for (const [id, e] of Object.entries(entries)) { const def = byId.get(id); if (def.unlock && e.stage === lastStage(def) && !unlocks.includes(def.unlock)) unlocks.push(def.unlock); }
  return { progress: { version: DISCOVERY_VERSION, entries, paid, unlocks }, corrupt: false, repaired };
}
const plain = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});

// ------------------------------------------------------------------ scanning

/**
 * The scan-hold rule (as the campaign's scan step): inside `range` metres with the target inside a `coneDeg` cone
 * around the nose, progress fills over `seconds`; out of the cone it drains at half that rate. Returns the new
 * progress (0..1) and whether the ship is in range / on target this frame.
 */
export function scanStep(progress, { dist, cosOff, range, coneDeg, seconds, dt }) {
  const inRange = dist <= range, onTarget = inRange && cosOff >= Math.cos(coneDeg * Math.PI / 180);
  const rate = 1 / Math.max(0.1, seconds);
  const p = onTarget ? progress + dt * rate : progress - dt * rate * 0.5;
  return { progress: Math.max(0, Math.min(1, p)), inRange, onTarget };
}

/** Cosine between the nose direction `fwd` (unit) and the direction from `from` to `to`. */
export function cosToTarget(fwd, from, to) {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z, l = Math.hypot(dx, dy, dz);
  if (l < 1e-9) return 1;
  return (fwd.x * dx + fwd.y * dy + fwd.z * dz) / l;
}

/** Forward (local -Z) of a unit quaternion. */
export function forwardOf(q, out = { x: 0, y: 0, z: 0 }) {
  const { x, y, z, w } = q;
  out.x = -2 * (x * z + w * y); out.y = -2 * (y * z - w * x); out.z = -(1 - 2 * (x * x + y * y));
  return out;
}

// ------------------------------------------------------------------ odometer

/** Distance and time flown from successive sim positions (metres). Teleports (system loads, respawns) are skipped. */
export function createOdometer() { return { last: null, metres: 0, seconds: 0, legMetres: 0, rejected: 0 }; }

/**
 * Feed one frame. `active` = flying with a live sim (not paused, not in a jump). `speed` m/s is the sim's own speed,
 * used only to reject jumps that no flight could make in `dt`. Returns the metres added.
 */
export function stepOdometer(o, pos, speed, dt, active, airborne = true) {
  if (!active || !pos || !(dt > 0)) { o.last = null; return 0; }
  if (!o.last) { o.last = { x: pos.x, y: pos.y, z: pos.z }; return 0; }
  const d = Math.hypot(pos.x - o.last.x, pos.y - o.last.y, pos.z - o.last.z);
  o.last.x = pos.x; o.last.y = pos.y; o.last.z = pos.z;
  const limit = Math.max(500, (Math.abs(speed) || 0) * dt * 3 + 50);
  if (!Number.isFinite(d) || d > limit) { o.rejected++; return 0; }
  if (!airborne) return 0; // parked: the ground carries the ship (a spinning planet), that is not flying
  o.seconds += dt; o.metres += d; o.legMetres += d;
  return d;
}
