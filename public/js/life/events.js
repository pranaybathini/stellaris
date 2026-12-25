// Event director. Pure and seeded: no DOM, no Math.random, no clock of its own.
// The runtime (world-events.js) builds a context each frame, calls step(dt, ctx) and stages whatever starts.
//
// Rules, as written in the design:
//  1. Context gates: nothing during a mission's active step, the final 2 km of a docking or landing, hyperspace,
//     combat, or the first 60 s after launch.
//  2. Budget: refills 1 point per 4 minutes of flight (max 2); an event costs 1. 40% of eligible rolls are quiet
//     (the point is spent on nothing).
//  3. Ignorable: every event carries a ttl and ends by itself ('expired') unless the player engaged it.
//  4. No repeats: an id cannot repeat within 30 minutes, nor follow itself in the same system.
//  5. Story-aware: gates read the campaign progress (done missions) and the finale choice.
//  6. Setting: World events Off / Calm / Lively multiplies the refill by 0, 1 or 1.5.
import { createRng } from '../gameplay/rng.js';
import { EVENT_MULT } from './settings.js';

export const REFILL_S = 240;        // seconds of flight per budget point
export const BUDGET_MAX = 2;
export const QUIET_P = 0.4;
export const NO_REPEAT_S = 30 * 60;
export const LAUNCH_GRACE_S = 60;
export const FINAL_APPROACH_M = 2000;
export const RETRY_S = 20;          // wait before looking again when nothing is eligible

const done = (story, id) => !!(story && Array.isArray(story.done) && story.done.includes(id));
const finale = (story) => (story && story.finale) || null;

/** Story gates for every event in the design table (rule 5), including ones the runtime does not stage yet. */
export const STORY_GATES = {
  freighter: () => true,
  distress: () => true,
  storm: () => true,
  meteor: () => true,
  flare: () => true,
  race: (s) => done(s, 'm1'),
  pod: (s) => done(s, 'm4'),
  raider: (s) => done(s, 'm4') && !done(s, 'm9') && finale(s) !== 'charts',
  reach: (s) => finale(s) === 'truce',
  clue: (s, need) => !need || done(s, need),
  aurora: () => true,
  patrol: (s) => finale(s) === 'charts',
};

/**
 * Events the runtime stages. when(ctx) is the world condition from the design table; ttl is how long an ignored
 * event lasts before it resolves itself (distress: "answered by another ship" after 3 minutes; storms pass).
 */
export const EVENTS = [
  { id: 'freighter', name: 'Passing freighter', weight: 3, ttl: 240, when: (c) => !!c.station && c.stationDistM < 30000 },
  { id: 'distress', name: 'Distress call', weight: 1.5, ttl: 180, when: (c) => !c.combat && !!c.hasBody },
  { id: 'storm', name: 'Storm cell', weight: 2, ttl: 300, when: (c) => !!c.overThalassa && !!c.stormWeather },
  { id: 'race', name: 'Race challenge', weight: 1, ttl: 150, when: (c) => (c.station === 'kestrel' || c.station === 'amber') && c.stationDistM < 15000 && !c.inAtmosphere },
  { id: 'pod', name: 'Lost cargo pod', weight: 1, ttl: 300, when: (c) => !c.inAtmosphere },
  { id: 'patrol', name: 'Patrol announcement', weight: 1, ttl: 45, when: (c) => c.sys === 'SOLARIS' || c.sys === 'HELIOS' },
];
export const EVENT_IDS = EVENTS.map((e) => e.id);

/** Rule 1. Returns the reason the context is gated, or '' when events may roll. */
export function gateReason(c) {
  if (!c || !c.flying) return 'not flying';
  if (c.hyperspace) return 'hyperspace';
  if (c.combat) return 'combat';
  if (c.missionActive) return 'mission';
  if (!(c.sinceLaunchS >= LAUNCH_GRACE_S)) return 'launch';
  if (typeof c.finalApproachM === 'number' && c.finalApproachM < FINAL_APPROACH_M) return 'final approach';
  return '';
}

/** Is the day's Thalassa weather stormy? Seeded per day so every machine agrees. */
export function stormyDay(seed, day) { return createRng(seed).fork('weather:' + day).chance(0.6); }

/**
 * createDirector({ seed, level }) -> director.
 * step(dt, ctx) returns null on most frames, { type: 'start', event } when an event begins, or
 * { type: 'end', event, how: 'expired' } when an ignored one resolves itself.
 */
export function createDirector({ seed = 'stellaris-v2', level = 'CALM' } = {}) {
  const D = {
    seed, level: EVENT_MULT[level] !== undefined ? level : 'CALM',
    clock: 0, flightS: 0, budget: 0, retry: 0, day: null, rng: null, seq: 0,
    active: null, history: [], lastBySys: {}, rolls: 0, quiet: 0, lastGate: '',
  };
  const streamFor = (day) => { if (D.day !== day || !D.rng) { D.day = day; D.rng = createRng(seed).fork('events:' + day); } return D.rng; };

  function eligible(ctx) {
    const story = ctx.story || { done: [], finale: null };
    const out = [];
    for (const e of EVENTS) {
      if (!STORY_GATES[e.id](story)) continue;
      if (!e.when(ctx)) continue;
      if (D.lastBySys[ctx.sys] === e.id) continue; // never twice in a row in one system
      let recent = false;
      for (let i = D.history.length - 1; i >= 0; i--) {
        const h = D.history[i];
        if (D.clock - h.at >= NO_REPEAT_S) break;
        if (h.id === e.id) { recent = true; break; }
      }
      if (!recent) out.push(e);
    }
    return out;
  }

  function end(how) {
    const ev = D.active; if (!ev) return null;
    D.active = null; ev.endedAt = D.clock; ev.how = how;
    return { type: 'end', event: ev, how };
  }

  return {
    get state() {
      return { clock: D.clock, flightS: D.flightS, budget: D.budget, level: D.level, active: D.active ? { ...D.active } : null,
        history: D.history.map((h) => ({ ...h })), rolls: D.rolls, quiet: D.quiet, gate: D.lastGate };
    },
    setLevel(level) { if (EVENT_MULT[level] !== undefined) D.level = level; },
    /** The active event (or null). */
    get active() { return D.active; },
    /** The player took the event up (answered the distress call, joined the race): it no longer expires by itself. */
    engage() { if (D.active) D.active.engaged = true; },
    /** End the active event: 'completed', 'declined', 'failed', 'cancelled'... */
    resolve(how = 'completed') { return end(how); },
    step(dt, ctx) {
      dt = dt > 0 && Number.isFinite(dt) ? dt : 0;
      D.clock += dt;
      const c = ctx || {};
      if (c.flying && !c.hyperspace) {
        D.flightS += dt;
        D.budget = Math.min(BUDGET_MAX, D.budget + dt / REFILL_S * EVENT_MULT[D.level]);
      }
      if (D.active) {
        if (!D.active.engaged && D.clock >= D.active.expiresAt) return end('expired');
        return null;
      }
      D.lastGate = gateReason(c);
      if (D.lastGate || D.budget < 1 - 1e-9) return null; // epsilon: 160 s x 1.5 / 240 is 0.999... in floating point
      if (D.retry > 0) { D.retry -= dt; return null; }
      const cands = eligible(c);
      if (!cands.length) { D.retry = RETRY_S; return null; }
      const rng = streamFor(c.day | 0);
      D.rolls++;
      D.budget = Math.max(0, D.budget - 1);
      if (rng.chance(QUIET_P)) { D.quiet++; return null; }
      const def = rng.weighted(cands, (e) => e.weight);
      const ev = { id: def.id, name: def.name, seq: ++D.seq, sys: c.sys, startedAt: D.clock, ttl: def.ttl, expiresAt: D.clock + def.ttl,
        engaged: false, seed: Math.floor(rng.next() * 4294967296) >>> 0 };
      D.active = ev;
      D.history.push({ id: ev.id, sys: ev.sys, at: D.clock });
      if (D.history.length > 64) D.history.shift();
      D.lastBySys[c.sys] = ev.id;
      return { type: 'start', event: ev };
    },
  };
}
