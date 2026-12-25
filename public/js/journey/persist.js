// Journey result storage. The payout goes through window.STELLARIS.career when the career module is present (it pays
// once per contract key and refuses test flights); without it the journey keeps its own ledger under
// localStorage 'stellaris.journey.v1' with the same pay-once rule. Best records are always kept here.
import { CONTRACT, computeReward } from './scoring.js';

export const STORAGE_KEY = 'stellaris.journey.v1';
const GRADE_ORDER = ['S', 'A', 'B', 'C', 'D', 'F'];

export function emptyRecord() { return { v: 1, credits: 0, xp: 0, paid: {}, runs: 0, completions: 0, best: null, history: [] }; }

export function loadRecord(storage) {
  try {
    const raw = storage && storage.getItem(STORAGE_KEY);
    const r = raw ? JSON.parse(raw) : null;
    return r && r.v === 1 ? { ...emptyRecord(), ...r } : emptyRecord();
  } catch { return emptyRecord(); }
}

export function saveRecord(storage, rec) { try { if (storage) storage.setItem(STORAGE_KEY, JSON.stringify(rec)); } catch { /* storage full or blocked */ } }

const betterGrade = (a, b) => (!b ? a : GRADE_ORDER.indexOf(a) <= GRADE_ORDER.indexOf(b) ? a : b);

/**
 * Settle a finished run. result = { grade, cargo, handFlown, timeS, practice }. Returns
 * { reward (computeReward), paid: { credits, xp, via: 'career'|'journey'|'none', reason? }, record }.
 * A practice run (started from a checkpoint) is scored but pays nothing.
 */
export function settle(result, { career = null, storage = null } = {}) {
  const reward = computeReward(result);
  const rec = loadRecord(storage);
  rec.runs++;
  let paid = { credits: 0, xp: 0, via: 'none', reason: result.practice ? 'practice' : '' };
  if (!result.practice) {
    rec.completions++;
    if (career && typeof career.award === 'function') {
      const r = career.award(CONTRACT.id, result.grade, { cargoIntegrity: result.cargo, objectives: reward.objectives }) || {};
      paid = { credits: r.credits || 0, xp: r.xp || 0, via: 'career', reason: r.granted ? '' : r.reason || 'already paid' };
    } else {
      // own ledger: each part pays once (contract, landing grade, each optional objective)
      let credits = 0, xp = 0;
      const keys = [`contract:${CONTRACT.id}`, `landing:${CONTRACT.id}`, ...reward.objectives.map((o) => `contract:${CONTRACT.id}:${o}`)];
      const parts = reward.parts;
      // parts[0] contract, parts[1] landing grade (if any), then objectives in order
      const hasLanding = parts.length > 1 && parts[1].label.startsWith('Landing grade');
      const keyed = [[keys[0], parts[0]]];
      if (hasLanding) keyed.push([keys[1], parts[1]]);
      reward.objectives.forEach((o, i) => keyed.push([keys[2 + i], parts[(hasLanding ? 2 : 1) + i]]));
      for (const [k, p] of keyed) if (p && !rec.paid[k]) { rec.paid[k] = Date.now(); credits += p.credits; xp += p.xp; }
      rec.credits += credits; rec.xp += xp;
      paid = { credits, xp, via: 'journey', reason: credits || xp ? '' : 'already paid' };
    }
  }
  if (result.grade) {
    const b = rec.best;
    rec.best = {
      grade: betterGrade(result.grade, b && b.grade),
      timeS: result.practice ? (b ? b.timeS : null) : b && b.timeS != null ? Math.min(b.timeS, result.timeS) : result.timeS,
    };
  }
  rec.history = [...rec.history, { at: Date.now(), grade: result.grade, timeS: Math.round(result.timeS), cargo: Math.round(result.cargo * 100), practice: !!result.practice, credits: paid.credits }].slice(-20);
  saveRecord(storage, rec);
  return { reward, paid, record: rec };
}
