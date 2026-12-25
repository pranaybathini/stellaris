// Non-campaign contract runs: which generated contracts the career layer can fly, the per-frame condition checks
// against a flight snapshot (built from state.flight by career.js), failure rules, and the payout.
// Pure: no DOM, no engine. Campaign missions are not run here; they stay in missions.js.
import { generateBoard, CONTRACT_TYPES } from '../gameplay/contracts.js';
import { defaultWorld } from '../gameplay/world-data.js';
import { landingReward } from '../gameplay/economy.js';

/** Contract types this runtime can check from flight state alone, and how they finish. */
export const RUNNABLE = {
  cargo: 'deliver', fragile_cargo: 'deliver', passengers: 'deliver', emergency_medicine: 'deliver',
  survey: 'survey', exploration: 'survey',
};
export const DOCK = { captureM: 40, speedMS: 5, holdS: 0.8 }; // same rule as missions.js (StellarisLogic.DOCK)
export const SURVEY = { rangeM: 120e3, lowPassM: 40e3, spacingM: 20e3, defaultPoints: 1 };
const G0 = 9.80665;

export const isRunnable = (c) => !!(c && RUNNABLE[c.type] && c.destination && ['station', 'base', 'body'].includes(c.destination.kind));

/** Today's board at the player's dock: generated contracts this runtime can fly (deterministic per day). */
export function careerBoard(world, count = 6) {
  const big = generateBoard(world, { count: 14 });
  return big.filter(isRunnable).slice(0, count);
}

/** World state for the generator from the career profile and campaign progress. */
export function careerWorld({ day, rankIndex, done = [], finale = null, rep = {}, shipClass = 'NOVA', at = 'kestrel', sys = 'SOLARIS' }) {
  return defaultWorld({ day, flags: { done, finale }, player: { rank: rankIndex, shipClass, modules: [], cargoT: 8, location: { sys, at }, reputation: rep, visited: [] } });
}

/** Contract days roll at 00:00 UTC. */
export const contractDay = (nowMs = Date.now()) => Math.floor(nowMs / 86400000) - 20000;

export function cargoKgOf(c) { return c && c.cargo ? Math.round(c.cargo.massT * 1000) : 0; }
const failMin = (c, kind) => { const f = (c.failureConditions || []).find((x) => x.kind === kind); return f || null; };

export function startRun(contract) {
  return { contract, t: 0, integrity: 1, peakG: 0, minHull: 100, survey: 0, points: [], cur: null, dockHold: 0, contact: false, assisted: false, landingSeq: -1, grade: null, minSurveyAlt: Infinity };
}

/**
 * One frame of a run. snap: { sys, mode, flying, hullPct, landed, onPad, padName, bodyName, altitudeM, gLoad, pos:{x,y,z} (m),
 * dock: { station, distM, speed } | null, landingSeq, landing: { grade, outcome } | null, assisted, hullHit (pct lost this frame) }.
 * opts: { gForceDamp 0..0.8, sensorMul }. Mutates and returns run; result.event is null or { type, reason }.
 */
export function stepRun(run, snap, dt, opts = {}) {
  const c = run.contract, dest = c.destination, kind = RUNNABLE[c.type];
  const res = { run, event: null, progress: '' };
  if (snap.mode === 'hangar' || snap.mode === 'systems') {
    if (dest.kind === 'station' && dest.id === 'kestrel' && snap.sys === 'SOLARIS') res.event = { type: 'complete', reason: 'docked at Kestrel Relay' };
    else res.progress = 'In the hangar: launch to fly the contract';
    return res;
  }
  if (!snap.flying) return res;
  run.t += dt;
  run.minHull = Math.min(run.minHull, snap.hullPct);
  if (snap.assisted) run.assisted = true;
  const felt = Math.max(0, snap.gLoad || 0) * (1 - (opts.gForceDamp || 0));
  run.peakG = Math.max(run.peakG, felt);
  const frag = c.cargo ? c.cargo.fragility || 0 : c.passengers ? 0.5 : 0;
  if (frag > 0) {
    if (felt > 2.5) run.integrity -= (felt - 2.5) * 0.02 * frag * dt;
    if (snap.hullHit > 0) { run.integrity -= snap.hullHit * 0.02 * frag; run.contact = true; }
  } else if (snap.hullHit > 0) run.contact = true;
  if (snap.landingSeq != null && snap.landingSeq !== run.landingSeq) {
    if (run.landingSeq >= 0 && snap.landing) {
      const o = snap.landing.outcome;
      if (frag > 0) run.integrity -= o === 'CRASH' ? 0.6 * frag : o === 'DAMAGED' ? 0.3 * frag : o === 'HARD' ? 0.12 * frag : 0;
      run.grade = snap.landing.grade;
    }
    run.landingSeq = snap.landingSeq;
  }
  run.integrity = Math.max(0, Math.min(1, run.integrity));

  // failures
  const hullF = failMin(c, 'hull');
  if (snap.hullPct <= 0) { res.event = { type: 'fail', reason: 'ship destroyed' }; return res; }
  if (hullF && snap.hullPct < hullF.min) { res.event = { type: 'fail', reason: `hull below ${hullF.min}%` }; return res; }
  const intF = failMin(c, 'cargo_integrity');
  if (intF && run.integrity < intF.min) { res.event = { type: 'fail', reason: `cargo integrity below ${Math.round(intF.min * 100)}%` }; return res; }
  const pc = failMin(c, 'passenger_comfort');
  if (pc && run.peakG > pc.maxG) { res.event = { type: 'fail', reason: `passengers took ${run.peakG.toFixed(1)} g` }; return res; }
  const dl = failMin(c, 'deadline') || (c.deadlineMinutes ? { minutes: c.deadlineMinutes } : null);
  if (dl && dl.minutes && run.t > dl.minutes * 60) { res.event = { type: 'fail', reason: c.type === 'emergency_medicine' ? 'the patient could not wait' : 'deadline passed' }; return res; }

  if (dest.sys !== snap.sys) { res.progress = `Jump to ${dest.sys}`; return res; }
  if (kind === 'deliver' && dest.kind === 'base') {
    const name = (c.destinationName || dest.id).toUpperCase();
    if (snap.landed && snap.onPad && (snap.padName || '').toUpperCase().includes(name)) res.event = { type: 'complete', reason: `landed at ${c.destinationName}` };
    else res.progress = `Land on a pad at ${c.destinationName}`;
  } else if (kind === 'deliver' && dest.kind === 'station') {
    const d = snap.dock && snap.dock.station === dest.id ? snap.dock : null;
    if (d && d.distM < DOCK.captureM && d.speed < DOCK.speedMS) run.dockHold += dt; else run.dockHold = 0;
    if (run.dockHold >= DOCK.holdS) res.event = { type: 'complete', reason: `docked at ${c.destinationName}` };
    else res.progress = d ? `Docking port ${Math.round(d.distM)} m, ${d.speed.toFixed(1)} m/s (below ${DOCK.speedMS})` : `Dock at ${c.destinationName}`;
  } else if (kind === 'survey') {
    const need = (c.params && c.params.points) || SURVEY.defaultPoints, secs = (c.params && c.params.scanSeconds) || 4;
    const range = SURVEY.rangeM * (opts.sensorMul || 1);
    const over = (snap.bodyName || '').toLowerCase().startsWith((c.destinationName || '').toLowerCase()) && snap.altitudeM < range;
    if (over) {
      const far = run.points.every((p) => Math.hypot(p.x - snap.pos.x, p.y - snap.pos.y, p.z - snap.pos.z) > SURVEY.spacingM);
      if (far) {
        run.survey += dt; run.minSurveyAlt = Math.min(run.minSurveyAlt, snap.altitudeM);
        if (run.survey >= secs) { run.points.push({ x: snap.pos.x, y: snap.pos.y, z: snap.pos.z }); run.survey = 0; }
      } else run.survey = 0;
    } else run.survey = 0;
    if (run.points.length >= need) res.event = { type: 'complete', reason: `survey of ${c.destinationName} logged` };
    else res.progress = over ? `Scanning point ${run.points.length + 1}/${need}: ${Math.min(secs, run.survey).toFixed(1)}/${secs} s` + (run.points.length && run.survey === 0 ? ` (move ${Math.round(SURVEY.spacingM / 1000)} km from the last point)` : '')
      : `Fly within ${Math.round(range / 1000)} km of ${c.destinationName} (${run.points.length}/${need} points)`;
  }
  return res;
}

/** Credits, XP, rep and bonus lines for a finished run. Keys make every part pay once (economy.claimReward). */
export function runPayout(run) {
  const c = run.contract, mins = run.t / 60;
  let credits = c.reward.credits;
  if (c.type === 'emergency_medicine' && c.params) credits = Math.round(credits * Math.max(c.params.floor || 0.5, 1 - (c.params.decayPerMinute || 0) * mins) / 10) * 10;
  const parts = [{ key: `contract:${c.id}`, label: c.title, credits, xp: c.reward.xp, rep: c.reward.rep }];
  const met = {
    landing_grade_a: run.grade === 'S' || run.grade === 'A',
    intact: run.integrity > 0.95,
    clean_dock: !run.contact,
    under_time: mins <= c.expectedMinutes,
    quiet_ride: run.peakG <= ((c.params && c.params.comfortG) || 2),
    low_pass: run.minSurveyAlt < SURVEY.lowPassM,
    hand_flown: !run.assisted,
  };
  for (const o of c.optionalObjectives || []) if (met[o.id]) parts.push({ key: `contract:${c.id}:${o.id}`, label: o.text, credits: o.bonus, xp: 0 });
  if (run.grade && c.destination.kind === 'base') {
    const lr = landingReward(c.reward.credits, run.grade, c.cargo ? run.integrity : 1);
    if (lr.credits || lr.xp) parts.push({ key: `landing:${c.id}`, label: `Landing grade ${run.grade}`, credits: lr.credits, xp: lr.xp });
  }
  return parts;
}

export const G_PER_FORCE = (forceN, massKg) => (massKg > 0 ? forceN / massKg / G0 : 0);
export { CONTRACT_TYPES };
