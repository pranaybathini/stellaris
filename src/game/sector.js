// Wave director for one star system, and campaign progress. No rendering code here, so it is unit-tested.
import { CAMPAIGN, START_SYSTEM } from '../data/combat.js';

export const INTRO_TIME = 3.5;
export const INTERLUDE_TIME = 4;

export class SectorDirector {
  constructor(systemId) {
    this.systemId = systemId;
    this.def = CAMPAIGN[systemId] || CAMPAIGN[START_SYSTEM];
    this.waveIndex = -1;
    this.phase = 'idle'; // idle | intro | fighting | interlude | cleared
    this.timer = 0;
    this.elapsed = 0;
  }

  get totalWaves() { return this.def.waves.length; }
  get tier() { return this.def.tier; }

  start() {
    this.phase = 'intro';
    this.timer = INTRO_TIME;
    this.waveIndex = -1;
    this.elapsed = 0;
  }

  /**
   * Advance the director. `alive` is the number of hostiles still flying.
   * Returns an event object or null: { type: 'wave', index, roster, final } or { type: 'cleared' }.
   */
  update(dt, alive) {
    if (this.phase === 'idle' || this.phase === 'cleared') return null;
    this.elapsed += dt;
    if (this.phase === 'fighting') {
      if (alive > 0) return null;
      if (this.waveIndex >= this.totalWaves - 1) {
        this.phase = 'cleared';
        return { type: 'cleared' };
      }
      this.phase = 'interlude';
      this.timer = INTERLUDE_TIME;
      return { type: 'wave-clear', index: this.waveIndex };
    }
    this.timer -= dt;
    if (this.timer > 0) return null;
    this.waveIndex += 1;
    this.phase = 'fighting';
    return {
      type: 'wave',
      index: this.waveIndex,
      roster: { ...this.def.waves[this.waveIndex] },
      final: this.waveIndex === this.totalWaves - 1
    };
  }
}

/** Star rating for a cleared sector: survive with most of the hull, fast, and accurately. */
export function sectorStars({ hullFraction, accuracy, seconds, waves }) {
  let stars = 1;
  if (hullFraction >= 0.5) stars++;
  if (accuracy >= 0.3 && seconds <= waves * 75) stars++;
  return stars;
}

const KEY = 'stellaris.game.v1';

export function defaultProgress() {
  return { unlocked: [START_SYSTEM], cleared: {}, current: START_SYSTEM };
}

export function loadProgress(storage = globalThis.localStorage) {
  try {
    const raw = storage && storage.getItem(KEY);
    if (!raw) return defaultProgress();
    const p = JSON.parse(raw);
    const d = defaultProgress();
    return {
      unlocked: Array.isArray(p.unlocked) && p.unlocked.length ? p.unlocked.filter((id) => CAMPAIGN[id]) : d.unlocked,
      cleared: p.cleared && typeof p.cleared === 'object' ? p.cleared : {},
      current: CAMPAIGN[p.current] ? p.current : d.current
    };
  } catch {
    return defaultProgress();
  }
}

export function saveProgress(progress, storage = globalThis.localStorage) {
  try { storage && storage.setItem(KEY, JSON.stringify(progress)); } catch { /* private mode */ }
}

/** Record a cleared sector and unlock its neighbours. Returns the list of newly unlocked ids. */
export function recordClear(progress, systemId, result) {
  const prev = progress.cleared[systemId];
  if (!prev || result.score > prev.score) {
    progress.cleared[systemId] = { score: result.score, stars: Math.max(result.stars, prev ? prev.stars : 0) };
  } else if (result.stars > prev.stars) {
    prev.stars = result.stars;
  }
  const fresh = [];
  for (const id of (CAMPAIGN[systemId] || { links: [] }).links) {
    if (!progress.unlocked.includes(id)) { progress.unlocked.push(id); fresh.push(id); }
  }
  return fresh;
}

export function isCampaignComplete(progress) {
  return !!progress.cleared.AETHERIA;
}
