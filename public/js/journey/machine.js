// Journey state machine (pure, no DOM): an ordered list of beats, each with objectives and a completion test, plus
// checkpoints, timers, failure and retry. The world adapter (world.js) builds a ctx snapshot each frame from public game
// state; beats read it and never move the ship. The only pose change is a checkpoint restore, which the caller applies.
//
// Beat shape: { id, title, checkpoint?: id, enter?(j, ctx, fx), update(j, ctx, dt, fx) -> null | 'done' | { fail: reason },
//               objectives?(j, ctx) -> [{ text, done, value? }] }
// fx: side-effect sink { radio(lineId, ctx), toast(text, tone), cue(name), checkpoint(id) } (a stub in tests).

export const STATUS = { IDLE: 'idle', RUNNING: 'running', FAILED: 'failed', COMPLETE: 'complete' };

const NOOP_FX = { radio() {}, toast() {}, cue() {}, checkpoint() {} };

export function createJourney(beats, opt = {}) {
  return {
    beats, status: STATUS.IDLE, index: -1, t: 0, beatT: 0, sub: {}, fail: null,
    checkpoints: {}, lastCheckpoint: null, restores: 0, events: [], mem: {},
    splits: [],             // [{ id, t }] game time at which each beat finished
    stats: freshStats(),
    failCheck: opt.failCheck || null,
  };
}

export function freshStats() {
  return {
    assistUsed: false, assistSeconds: 0, bayOverspeed: 0, bayScrapes: 0, jumpedClearance: false,
    gates: {}, cargo: 1, hullStart: 100, maxHeat: 0, touchdown: null, landing: null, clearance: false,
    crashes: 0, restores: 0, cruiseExitKm: null, water: null,
  };
}

/** Stats owned by one beat: reset by a restore to a checkpoint at or before that beat. */
const STAT_BEAT = { clearance: 'atc', touchdown: 'landing', landing: 'landing', cruiseExitKm: 'cruiseExit' };

export const currentBeat = (j) => (j.index >= 0 && j.index < j.beats.length ? j.beats[j.index] : null);
export const beatIndex = (j, id) => j.beats.findIndex((b) => b.id === id);

function emit(j, type, data = {}) { j.events.push({ type, t: j.t, ...data }); if (j.events.length > 200) j.events.shift(); }

function enterBeat(j, i, ctx, fx) {
  j.index = i; j.beatT = 0; j.sub = {};
  const b = currentBeat(j);
  if (!b) { j.status = STATUS.COMPLETE; emit(j, 'complete'); return; }
  emit(j, 'beat', { id: b.id, title: b.title });
  if (b.checkpoint) fx.checkpoint(b.checkpoint);
  if (b.enter) b.enter(j, ctx, fx);
}

export function startJourney(j, ctx, fx = NOOP_FX, fromIndex = 0) {
  j.status = STATUS.RUNNING; j.t = 0; j.fail = null; j.splits = []; j.stats = freshStats(); j.events = []; j.restores = 0; j.mem = {}; j.checkpoints = {}; j.lastCheckpoint = null;
  emit(j, 'start');
  enterBeat(j, fromIndex, ctx, fx);
  return j;
}

/**
 * Advance one frame. dt is game time (0 while paused). With ctx.hold (an autopilot is flying) the clock runs but no
 * beat can progress. Returns the beat id that finished this frame, if any.
 */
export function stepJourney(j, ctx, dt, fx = NOOP_FX) {
  if (j.status !== STATUS.RUNNING) return null;
  j.t += dt;
  if (ctx.hold) return null;
  j.beatT += dt;
  const b = currentBeat(j);
  if (!b) { j.status = STATUS.COMPLETE; return null; }
  if (j.failCheck) {
    const reason = j.failCheck(j, ctx);
    if (reason) { failJourney(j, reason); return null; }
  }
  const r = b.update(j, ctx, dt, fx);
  if (r && typeof r === 'object' && r.fail) { failJourney(j, r.fail); return null; }
  if (r === 'done') {
    j.splits.push({ id: b.id, t: j.t });
    emit(j, 'beatDone', { id: b.id });
    enterBeat(j, j.index + 1, ctx, fx);
    return b.id;
  }
  return null;
}

export function failJourney(j, reason) {
  j.status = STATUS.FAILED; j.fail = reason; emit(j, 'fail', { reason });
}

/** Record a checkpoint: which beat it resumes and the world data needed to put the ship back (opaque here). */
export function saveCheckpoint(j, id, data) {
  const i = j.beats.findIndex((b) => b.checkpoint === id);
  j.checkpoints[id] = { id, beatIndex: i >= 0 ? i : Math.max(0, j.index), data, t: j.t, splits: j.splits.length, cargo: j.stats.cargo };
  j.lastCheckpoint = id;
  emit(j, 'checkpoint', { id });
  return j.checkpoints[id];
}

/**
 * Resume at checkpoint `id` (default: the last one). The journey goes back to that beat and runs; finished beats
 * after it are forgotten, as are gate records made after it. Returns the checkpoint (its data is for the caller to
 * apply to the world) or null when there is no such checkpoint.
 */
export function restoreCheckpoint(j, id = j.lastCheckpoint, ctx = {}, fx = NOOP_FX) {
  const cp = id && j.checkpoints[id];
  if (!cp) return null;
  j.status = STATUS.RUNNING; j.fail = null; j.restores++; j.stats.restores = j.restores; j.stats.water = null;
  j.splits.length = Math.min(j.splits.length, cp.splits);
  const keep = new Set(j.beats.slice(0, cp.beatIndex).map((b) => b.id));
  for (const g of Object.keys(j.stats.gates)) if (!keep.has(j.stats.gates[g].beat)) delete j.stats.gates[g];
  // results earned in beats that will be flown again are forgotten, and so is cargo damage done after the
  // checkpoint (that stretch is flown again; otherwise one wrecking crash would make every retry fail at once)
  if (typeof cp.cargo === 'number') j.stats.cargo = cp.cargo;
  for (const [field, beat] of Object.entries(STAT_BEAT)) if (!keep.has(beat)) j.stats[field] = field === 'clearance' ? false : null;
  // per-flight memory that would compare positions across the jump
  delete j.mem.prevAlong; delete j.mem.prevPos; delete j.mem.gearWarn; delete j.mem.lastHull; delete j.mem.sea; delete j.mem.prevSurface;
  // later checkpoints no longer exist
  for (const k of Object.keys(j.checkpoints)) if (j.checkpoints[k].beatIndex > cp.beatIndex) delete j.checkpoints[k];
  j.lastCheckpoint = id;
  emit(j, 'restore', { id });
  const b = j.beats[cp.beatIndex];
  j.index = cp.beatIndex; j.beatT = 0; j.sub = {};
  emit(j, 'beat', { id: b.id, title: b.title });
  if (b.enter) b.enter(j, ctx, fx);
  return cp;
}

/** Objectives of the current beat for the UI. */
export function objectives(j, ctx) {
  const b = currentBeat(j);
  return b && b.objectives ? b.objectives(j, ctx) : [];
}

/** Drain and return the events since the last call. */
export function takeEvents(j) { const e = j.events; j.events = []; return e; }
