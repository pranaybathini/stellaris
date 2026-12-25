// Landing score, cargo integrity and the contract payout for the Azure Approach (pure).
// The grade uses the shared economy rule so the career and the journey agree.
import { landingScore, landingReward, GRADE_XP } from '../gameplay/economy.js';
import { AZURE_APPROACH_CONTRACT } from '../gameplay/contracts.js';

export const CONTRACT = AZURE_APPROACH_CONTRACT;
export const PAD_RADIUS = 23;

/**
 * Touchdown sample -> grade. sample = { vs (m/s, down positive), lateral (m/s), offset (m from pad centre),
 * headingErr (deg), gear (bool), onAssignedPad (bool), cleared (bool: tower clearance before touchdown) }.
 */
export function scoreLanding(sample, padRadius = PAD_RADIUS) {
  const r = landingScore({
    vs: Math.max(0, sample.vs), lateral: Math.max(0, sample.lateral), offset: Math.max(0, sample.offset),
    headingErr: Math.abs(sample.headingErr), gear: !!sample.gear, padRadius,
  });
  const notes = r.notes.slice();
  let grade = r.grade;
  if (!r.crashed && sample.onAssignedPad === false && sample.offset <= padRadius) { // landed on a pad, but not pad 3
    grade = worse(grade, 'C'); notes.push('landed on the wrong pad');
  }
  if (!r.crashed && sample.cleared === false) { grade = worse(grade, 'C'); notes.push('no landing clearance'); }
  return { score: r.score, grade, crashed: r.crashed, notes, metrics: metricBreakdown(sample, padRadius) };
}

const ORDER = ['S', 'A', 'B', 'C', 'D', 'F'];
export const worse = (a, b) => (ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b);

/** The four metrics the debrief shows, each with a 0..1 quality (1 perfect). */
export function metricBreakdown(s, padRadius = PAD_RADIUS) {
  const q = (x, good, bad) => Math.max(0, Math.min(1, 1 - (x - good) / (bad - good)));
  return [
    { id: 'vs', label: 'Vertical speed', value: `${Math.max(0, s.vs).toFixed(1)} m/s`, q: q(Math.max(0, s.vs), 1, 4.75) },
    { id: 'lateral', label: 'Lateral speed', value: `${Math.max(0, s.lateral).toFixed(1)} m/s`, q: q(Math.max(0, s.lateral), 0.5, 2.5) },
    { id: 'align', label: 'Alignment', value: `${Math.abs(s.headingErr).toFixed(0)}°`, q: q(Math.abs(s.headingErr), 5, 30) },
    { id: 'centre', label: 'Pad centre', value: `${Math.max(0, s.offset).toFixed(1)} m`, q: q(Math.max(0, s.offset), 0, padRadius) },
  ];
}

/**
 * Cargo integrity (0..1) for the fragile buoy cores. Hull damage shakes the crates (1.5 % per % of hull lost), a hard
 * touchdown jolts them (8 % per m/s above 2 m/s), a crash costs 30 %.
 */
export function cargoAfter(integrity, { hullLossPct = 0, touchdownVs = 0, crash = false } = {}) {
  let c = integrity - 0.015 * Math.max(0, hullLossPct) - 0.08 * Math.max(0, touchdownVs - 2) - (crash ? 0.3 : 0);
  return Math.max(0, Math.min(1, c));
}

/**
 * The payout shown on the debrief. result = { grade, cargo (0..1), handFlown (bool) }.
 * Returns { credits, xp, rep, parts: [{ label, credits, xp }], objectives: [ids met] }.
 */
export function computeReward(result, contract = CONTRACT) {
  const parts = [{ label: contract.title, credits: contract.reward.credits, xp: contract.reward.xp }];
  const g = result.grade;
  if (g && g !== 'F') {
    const lr = landingReward(contract.reward.credits, g, result.cargo);
    parts.push({ label: `Landing grade ${g}`, credits: lr.credits, xp: lr.xp != null ? lr.xp : GRADE_XP[g] || 0 });
  }
  const met = [];
  if (g === 'S' || g === 'A') met.push('landing_grade_a');
  if (result.handFlown) met.push('hand_flown');
  if (result.cargo > 0.95) met.push('intact');
  for (const id of met) {
    const o = contract.optionalObjectives.find((x) => x.id === id);
    if (o) parts.push({ label: o.text, credits: o.bonus, xp: 0 });
  }
  return {
    credits: parts.reduce((s, p) => s + p.credits, 0), xp: parts.reduce((s, p) => s + p.xp, 0),
    rep: { ...contract.reward.rep }, parts, objectives: met,
  };
}

/** A contact this slow with the sea is a ditching (water landing); faster is a water crash. */
export const DITCH_LIMIT = { vs: 6, speed: 25 };

/**
 * Message for touching the sea off the pad. contact = { vs (m/s down), speed (m/s over the surface), distM (to the
 * pad) }. Returns { kind: 'water-landing' | 'water-crash', text }.
 */
export function waterFailure({ vs = 0, speed = 0, distM = Infinity } = {}) {
  const where = Number.isFinite(distM) ? `${distM >= 1e3 ? `${(distM / 1e3).toFixed(1)} km` : `${Math.round(distM)} m`} from pad AZ-3` : 'short of the port';
  if (vs <= DITCH_LIMIT.vs && speed <= DITCH_LIMIT.speed) {
    return { kind: 'water-landing', text: `Water landing: you set down in the sea ${where}. The ship floats, but the harbour tug has to tow you in, so the delivery is off. Fly the approach again.` };
  }
  return { kind: 'water-crash', text: `Water impact at ${Math.round(Math.max(vs, speed))} m/s, ${where}. The sea is as hard as concrete at that speed. Back to the checkpoint.` };
}

/** Contract failure test. */
export function contractFailure({ cargo, hullPct }) {
  if (cargo < 0.4) return 'The buoy cores are wrecked (cargo below 40%).';
  if (hullPct < 20) return 'Hull below 20%. The harbour will not accept the ship.';
  return null;
}
