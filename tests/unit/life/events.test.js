import { describe, it, expect } from 'vitest';
import { createDirector, gateReason, STORY_GATES, EVENTS, REFILL_S, NO_REPEAT_S, stormyDay } from '../../../public/js/life/events.js';

// A context where every event's world condition holds.
const open = (over = {}) => ({
  flying: true, hyperspace: false, combat: false, missionActive: false, finalApproachM: null, sinceLaunchS: 600,
  sys: 'SOLARIS', station: 'kestrel', stationDistM: 5000, overThalassa: true, stormWeather: true, inAtmosphere: false, hasBody: true,
  day: 3, story: { done: ['m1', 'm2', 'm3', 'm4'], finale: 'charts' }, ...over,
});

/** Run the director for `secs` at 1 s steps; resolve every event as soon as it starts. */
function run(d, secs, ctx, onStart) {
  const starts = [];
  for (let t = 0; t < secs; t++) {
    const r = d.step(1, typeof ctx === 'function' ? ctx(t) : ctx);
    if (r && r.type === 'start') { starts.push({ t: d.state.clock, ...r.event }); if (onStart) onStart(r.event); d.resolve('completed'); }
  }
  return starts;
}

describe('event director: gates (rule 1)', () => {
  it('blocks missions, final approach, hyperspace, combat and the first minute after launch', () => {
    expect(gateReason(open())).toBe('');
    expect(gateReason(open({ missionActive: true }))).toBe('mission');
    expect(gateReason(open({ finalApproachM: 1500 }))).toBe('final approach');
    expect(gateReason(open({ finalApproachM: 2500 }))).toBe('');
    expect(gateReason(open({ hyperspace: true }))).toBe('hyperspace');
    expect(gateReason(open({ combat: true }))).toBe('combat');
    expect(gateReason(open({ sinceLaunchS: 59 }))).toBe('launch');
    expect(gateReason(open({ flying: false }))).toBe('not flying');
  });
  it('never starts an event while gated, however long', () => {
    for (const g of [{ missionActive: true }, { finalApproachM: 100 }, { combat: true }, { sinceLaunchS: 10 }]) {
      const d = createDirector({ seed: 'g' });
      expect(run(d, 3600, open(g))).toHaveLength(0);
    }
  });
  it('hyperspace does not refill the budget', () => {
    const d = createDirector({ seed: 'h' });
    run(d, 1200, open({ hyperspace: true }));
    expect(d.state.budget).toBe(0);
  });
});

describe('event director: budget and quiet rolls (rules 2 and 6)', () => {
  it('refills one point per four minutes of flight, capped at two', () => {
    const d = createDirector({ seed: 'b' });
    run(d, REFILL_S - 1, open({ missionActive: true }));
    expect(d.state.budget).toBeLessThan(1);
    run(d, 1, open({ missionActive: true }));
    expect(d.state.budget).toBeCloseTo(1, 6);
    run(d, 3000, open({ missionActive: true }));
    expect(d.state.budget).toBe(2);
  });
  it('spends at most one point per four minutes in steady flight (Calm)', () => {
    const d = createDirector({ seed: 'steady' });
    run(d, 3 * 3600, open());
    const st = d.state;
    // rolls (quiet or not) cannot outpace the refill
    expect(st.rolls).toBeLessThanOrEqual(Math.floor(3 * 3600 / REFILL_S));
    expect(st.rolls).toBeGreaterThanOrEqual(Math.floor(3 * 3600 / REFILL_S) - 2);
  });
  it('a pilot on a ten-minute trip sees at most two events and the first never before four minutes', () => {
    for (let s = 0; s < 40; s++) {
      const d = createDirector({ seed: 'trip' + s });
      const st = run(d, 600, open());
      expect(st.length).toBeLessThanOrEqual(2);
      if (st.length) expect(st[0].t).toBeGreaterThanOrEqual(REFILL_S);
    }
  });
  it('about 40% of eligible rolls are quiet', () => {
    let rolls = 0, quiet = 0;
    for (let s = 0; s < 30; s++) {
      const d = createDirector({ seed: 'q' + s });
      run(d, 4 * 3600, (t) => open({ day: 1 + Math.floor(t / 3600) }));
      rolls += d.state.rolls; quiet += d.state.quiet;
    }
    expect(rolls).toBeGreaterThan(1000);
    expect(quiet / rolls).toBeGreaterThan(0.36);
    expect(quiet / rolls).toBeLessThan(0.44);
  });
  it('Off never refills, Lively refills 1.5x', () => {
    const off = createDirector({ seed: 'o', level: 'OFF' });
    expect(run(off, 7200, open())).toHaveLength(0);
    expect(off.state.budget).toBe(0);
    const lively = createDirector({ seed: 'l', level: 'LIVELY' }), calm = createDirector({ seed: 'l', level: 'CALM' });
    run(lively, 160, open({ missionActive: true })); run(calm, 160, open({ missionActive: true }));
    expect(lively.state.budget).toBeCloseTo(1, 6);
    expect(calm.state.budget).toBeCloseTo(160 / 240, 6);
    // first roll comes after 160 s of flight on Lively, 240 s on Calm
    const firstRoll = (lvl) => { const d = createDirector({ seed: 'm', level: lvl }); let t = 0; while (d.state.rolls === 0 && t < 1000) { d.step(1, open()); t++; } return t; };
    expect(firstRoll('LIVELY')).toBe(160);
    expect(firstRoll('CALM')).toBe(240);
  });
});

describe('event director: ignorable, no repeats, story (rules 3 to 5)', () => {
  it('an ignored event resolves itself after its ttl; an engaged one waits for the runtime', () => {
    const d = createDirector({ seed: 'ttl' });
    let start = null, end = null;
    for (let t = 0; t < 3600 && !end; t++) {
      const r = d.step(1, open());
      if (r && r.type === 'start') start = r.event;
      if (r && r.type === 'end') end = r;
    }
    expect(start).toBeTruthy();
    expect(end.how).toBe('expired');
    expect(end.event.endedAt - start.startedAt).toBeCloseTo(start.ttl, 0);
    const e = createDirector({ seed: 'ttl' });
    let s2 = null;
    for (let t = 0; t < 3600 && !s2; t++) { const r = e.step(1, open()); if (r && r.type === 'start') { s2 = r.event; e.engage(); } }
    for (let t = 0; t < 2000; t++) expect(e.step(1, open())).toBeNull();
    expect(e.resolve('completed').how).toBe('completed');
  });
  it('distress is answered by another ship after three minutes', () => {
    expect(EVENTS.find((x) => x.id === 'distress').ttl).toBe(180);
  });
  it('no id repeats within 30 minutes, and never twice in a row in one system', () => {
    for (let s = 0; s < 20; s++) {
      const d = createDirector({ seed: 'rep' + s, level: 'LIVELY' });
      const st = run(d, 6 * 3600, (t) => open({ sys: t % 7200 < 3600 ? 'SOLARIS' : 'HELIOS', day: 1 + Math.floor(t / 5000) }));
      expect(st.length).toBeGreaterThan(20);
      for (let i = 0; i < st.length; i++) {
        for (let j = i + 1; j < st.length; j++) if (st[j].id === st[i].id) { expect(st[j].t - st[i].t).toBeGreaterThanOrEqual(NO_REPEAT_S); break; }
      }
      const lastBy = {};
      for (const e of st) { expect(lastBy[e.sys]).not.toBe(e.id); lastBy[e.sys] = e.id; }
    }
  });
  it('story gates follow the design table', () => {
    const s = (done, fin = null) => ({ done, finale: fin });
    expect(STORY_GATES.race(s([]))).toBe(false);
    expect(STORY_GATES.race(s(['m1']))).toBe(true);
    expect(STORY_GATES.pod(s(['m1', 'm2', 'm3']))).toBe(false);
    expect(STORY_GATES.pod(s(['m4']))).toBe(true);
    expect(STORY_GATES.raider(s(['m4']))).toBe(true);
    expect(STORY_GATES.raider(s(['m4', 'm9'], 'truce'))).toBe(false);
    expect(STORY_GATES.raider(s(['m4'], 'charts'))).toBe(false);
    expect(STORY_GATES.reach(s(['m9'], 'charts'))).toBe(false);
    expect(STORY_GATES.reach(s(['m9'], 'truce'))).toBe(true);
    expect(STORY_GATES.patrol(s(['m9'], 'truce'))).toBe(false);
    expect(STORY_GATES.patrol(s(['m9'], 'charts'))).toBe(true);
    expect(STORY_GATES.clue(s(['m2']), 'm3')).toBe(false);
  });
  it('a fresh campaign only ever gets the ungated events', () => {
    const d = createDirector({ seed: 'fresh', level: 'LIVELY' });
    const st = run(d, 8 * 3600, (t) => open({ story: { done: [], finale: null }, day: 1 + Math.floor(t / 3600) }));
    const ids = new Set(st.map((e) => e.id));
    expect(ids.has('race') || ids.has('pod') || ids.has('patrol')).toBe(false);
    expect(ids.has('freighter')).toBe(true);
  });
  it('world conditions: no freighter away from a station, no storm away from Thalassa', () => {
    const d = createDirector({ seed: 'w', level: 'LIVELY' });
    const st = run(d, 8 * 3600, (t) => open({ station: null, stationDistM: Infinity, overThalassa: false, day: 1 + Math.floor(t / 3600) }));
    const ids = new Set(st.map((e) => e.id));
    expect(ids.has('freighter') || ids.has('storm') || ids.has('race')).toBe(false);
    expect(st.length).toBeGreaterThan(5);
  });
  it('is deterministic for a seed and the weather is seeded per day', () => {
    const a = run(createDirector({ seed: 'det' }), 7200, open()).map((e) => e.id + '@' + e.t);
    const b = run(createDirector({ seed: 'det' }), 7200, open()).map((e) => e.id + '@' + e.t);
    expect(a).toEqual(b);
    expect(stormyDay('x', 4)).toBe(stormyDay('x', 4));
  });
});
