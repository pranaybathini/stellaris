import { describe, it, expect } from 'vitest';
import * as G from '../../../public/js/journey/geometry.js';
import { BEATS, HOLD_O, CLEARANCE_DELAY, KESTREL, trackGates, endFrame, landingUpdate, track, failCheck, RADIO } from '../../../public/js/journey/beats.js';
import { createJourney, startJourney, stepJourney, currentBeat, beatIndex, STATUS } from '../../../public/js/journey/machine.js';
import { createCtx } from '../../../public/js/journey/world.js';

// A Thalassa-like planet and a base on its +z side: base +y = surface normal (+z world), heading (-z base) = -x world.
function world() {
  const planet = { index: 3, pos: G.v(0, 0, 0), radius: 6.4e6, spin: 0, spinAxis: G.v(0, 1, 0) };
  const n = G.v(0, 0, 1), heading = G.v(-1, 0, 0);
  const q = G.qLook(heading, n); // base frame: -z along heading, +y along the normal
  const base = { pos: G.v(0, 0, planet.radius), q };
  const ax = G.baseAxes(base), padLocal = G.v(35, 18, 0);
  const pad = { id: 'AZ-3', number: 3, x: 35, z: 0, deck: 18, radius: 23, pos: G.toWorld(base, padLocal), normal: ax.up, heading: ax.heading, right: ax.right, velocity: G.v() };
  return { planet, base, pad };
}
function ctxAt(extra = {}) {
  const c = createCtx(), w = world();
  Object.assign(c, { flying: true, kestrel: { pos: G.v(0, 0, 0) }, ...w });
  Object.assign(c.ship, { fa: true, hullPct: 100 });
  return Object.assign(c, extra);
}
const fx = () => { const log = []; return { log, radio: (id) => log.push(['radio', id]), toast: (t, tone) => log.push(['toast', t, tone]), cue: (n) => log.push(['cue', n]), checkpoint: (id) => log.push(['cp', id]) }; };
const at = (id) => { const j = createJourney(BEATS); const c = ctxAt(); startJourney(j, c, fx(), beatIndex(j, id)); return { j, c }; };
const run = (j, c, secs, f = fx(), dt = 0.05) => { let r = null; for (let t = 0; t < secs - 1e-9; t += dt) { r = stepJourney(j, c, dt, f) || r; endFrame(j, c); } return r; };

describe('the Azure Approach beat list', () => {
  it('has the flagship beats in order, with four checkpoints', () => {
    expect(BEATS.map((b) => b.id)).toEqual(['preflight', 'clearance', 'bay', 'lane', 'align', 'cruise', 'cruiseExit', 'entry', 'cloud', 'atc', 'harbour', 'final', 'landing', 'shutdown']);
    expect(BEATS.filter((b) => b.checkpoint).map((b) => b.checkpoint)).toEqual(['start', 'departure', 'entry', 'final']);
  });
});

describe('Kestrel beats', () => {
  it('pre-flight needs O held for the full check, the gear locked and flight assist on', () => {
    const { j, c } = at('preflight');
    c.held.O = true; run(j, c, HOLD_O * 0.6);
    c.held.O = false; run(j, c, 0.1); // letting go resets the hold
    c.held.O = true; run(j, c, HOLD_O * 0.6);
    expect(j.sub.sysOk).toBeFalsy();
    run(j, c, HOLD_O * 0.5);
    expect(j.sub.sysOk).toBe(true);
    c.held.O = false;
    c.ship.gearDown = true; c.ship.gearT = 0.5; run(j, c, 0.5);
    expect(currentBeat(j).id).toBe('preflight');
    c.ship.gearT = 1; c.ship.fa = false; run(j, c, 0.5);
    expect(currentBeat(j).id).toBe('preflight');
    c.ship.fa = true; run(j, c, 0.1);
    expect(currentBeat(j).id).toBe('clearance');
  });

  it('clearance: T requests it, the light goes green after the delay; moving first is noted', () => {
    const { j, c } = at('clearance'), f = fx();
    c.ship.pos = G.v(0, 0, -20); run(j, c, 0.2, f);
    expect(j.stats.jumpedClearance).toBe(true);
    const k = at('clearance'); const f2 = fx();
    run(k.j, k.c, 3, f2);
    expect(currentBeat(k.j).id).toBe('clearance');
    k.c.pressed.T = true; run(k.j, k.c, 0.05, f2); k.c.pressed.T = false;
    expect(f2.log).toContainEqual(['radio', RADIO.clearanceRequest]);
    run(k.j, k.c, CLEARANCE_DELAY - 0.2, f2);
    expect(currentBeat(k.j).id).toBe('clearance');
    run(k.j, k.c, 0.3, f2);
    expect(currentBeat(k.j).id).toBe('bay');
    expect(f2.log).toContainEqual(['radio', RADIO.cleared]);
    expect(k.j.stats.jumpedClearance).toBe(false);
  });

  it('bay: counts overspeed inside the bay and completes outside the doors', () => {
    const { j, c } = at('bay');
    c.ship.pos = G.v(0, 0, -20); c.ship.speed = 14; run(j, c, 0.2);
    c.ship.speed = 6; run(j, c, 0.2);
    c.ship.speed = 15; run(j, c, 0.2);
    expect(j.stats.bayOverspeed).toBe(2);
    c.ship.pos = G.v(0, 0, -80); run(j, c, 0.1);
    expect(currentBeat(j).id).toBe('bay');
    c.ship.pos = G.v(0, 0, KESTREL.exitZ - 5); run(j, c, 0.1);
    expect(currentBeat(j).id).toBe('lane');
  });

  it('lane: reach the lane end with the gear up', () => {
    const { j, c } = at('lane');
    c.ship.gearDown = true; c.ship.pos = G.add(KESTREL.laneEnd, G.v(0, 50, 0)); run(j, c, 0.2);
    expect(currentBeat(j).id).toBe('lane');
    c.ship.gearDown = false; c.ship.pos = G.add(KESTREL.laneEnd, G.v(0, 0, -900)); run(j, c, 0.1);
    expect(currentBeat(j).id).toBe('align'); // reached earlier, gear raised after: still counts
  });

  it('align: only a cruise toward Thalassa IV counts, and it fixes the route start', () => {
    const { j, c } = at('align');
    c.ship.cruise.state = 'ALIGNING'; c.ship.cruise.target = 1; run(j, c, 0.1);
    expect(currentBeat(j).id).toBe('align');
    c.ship.cruise.target = c.planet.index; c.ship.pos = G.v(1, 2, 3); run(j, c, 0.05);
    expect(currentBeat(j).id).toBe('cruise');
    expect(j.mem.routeStart).toEqual(G.v(1, 2, 3));
  });
});

describe('atmosphere and approach', () => {
  it('gates: a crossing inside the radius is a hit (interpolated); jumping past one is a miss', () => {
    const { j, c } = at('entry'), g = G.GATES[0];
    const before = G.corridorPoint(c.base, c.planet, g.d + 300, g.h + 100), after = G.corridorPoint(c.base, c.planet, g.d - 300, g.h - 100);
    c.ship.pos = before; trackGates(j, c, G.GATES); endFrame(j, c);
    expect(j.stats.gates.G1).toBeUndefined();
    c.ship.pos = after; trackGates(j, c, G.GATES); endFrame(j, c);
    expect(j.stats.gates.G1.hit).toBe(true);
    expect(j.stats.gates.G1.miss).toBeLessThan(200);
    // the ship appears beyond it without being seen to cross (after a checkpoint jump): recorded as a miss
    delete j.mem.prevAlong;
    c.ship.pos = G.corridorPoint(c.base, c.planet, 15e3, 4e3); trackGates(j, c, G.GATES);
    expect(j.stats.gates.G2.hit).toBe(false);
  });

  it('entry advances at the cloud-top gate; the tower call needs T and grants clearance', () => {
    const { j, c } = at('entry'), f = fx();
    c.ship.pos = G.corridorPoint(c.base, c.planet, 41e3, 17.2e3); run(j, c, 0.05, f);
    c.ship.pos = G.corridorPoint(c.base, c.planet, 39e3, 16.8e3); run(j, c, 0.05, f);
    expect(currentBeat(j).id).toBe('cloud');
    expect(f.log).toContainEqual(['radio', RADIO.cloud]);
    c.ship.pos = G.corridorPoint(c.base, c.planet, 21e3, 5.1e3); run(j, c, 0.05, f);
    c.ship.pos = G.corridorPoint(c.base, c.planet, 19e3, 4.9e3); run(j, c, 0.05, f);
    expect(currentBeat(j).id).toBe('atc');
    run(j, c, 2, f);
    expect(currentBeat(j).id).toBe('atc');
    c.pressed.T = true; run(j, c, 0.05, f); c.pressed.T = false;
    expect(j.stats.clearance).toBe(true);
    expect(currentBeat(j).id).toBe('harbour');
  });

  it('final warns once per height when the gear is still up', () => {
    const { j, c } = at('final'), f = fx();
    c.ship.gearDown = false;
    c.ship.pos = G.add(c.pad.pos, G.add(G.scale(c.pad.normal, 250), G.scale(c.pad.heading, -2000)));
    run(j, c, 0.5, f);
    c.ship.pos = G.add(c.pad.pos, G.add(G.scale(c.pad.normal, 90), G.scale(c.pad.heading, -800)));
    run(j, c, 0.5, f);
    expect(f.log.filter((e) => e[0] === 'toast' && /Gear!/.test(e[1])).map((e) => e[1])).toEqual(['Gear! 300 m', 'Gear! 100 m']);
  });
});

describe('landing', () => {
  const L = (vs, extra = {}) => ({ padName: 'AZ-3 AZURE DEEP PORT', lateralM: 1, verticalSpeed: -vs, lateralSpeed: 0.2, headingErrDeg: 2, ...extra });
  function landingCtx() { const { j, c } = at('landing'); j.stats.clearance = true; c.ship.gearDown = true; c.ship.gearT = 1; return { j, c }; }

  it('scores the last airborne sample at first contact, then waits until settled', () => {
    const { j, c } = landingCtx(), f = fx();
    c.landing = L(3); run(j, c, 0.2, f);
    c.landing = L(0.8); run(j, c, 0.05, f);
    c.ship.gearContact = true; c.landing = L(0); run(j, c, 0.05, f); // contact frame: telemetry already reads 0
    expect(j.stats.touchdown.vs).toBeCloseTo(0.8);
    expect(j.stats.landing.grade).toBe('S');
    c.ship.landed = true; c.ship.vel = G.v(0, 0, 0); run(j, c, 0.5, f);
    expect(currentBeat(j).id).toBe('landing');
    run(j, c, 0.6, f);
    expect(currentBeat(j).id).toBe('shutdown');
    expect(f.log).toContainEqual(['radio', RADIO.touchdown]);
  });

  it('a hard contact is a crash: the journey fails and cargo takes the hit', () => {
    const { j, c } = landingCtx();
    c.landing = L(8); run(j, c, 0.1);
    c.ship.hullContact = true; run(j, c, 0.05);
    expect(j.status).toBe(STATUS.FAILED);
    expect(j.fail).toBe('crash');
    expect(j.stats.landing.crashed).toBe(true);
    expect(j.stats.cargo).toBeLessThan(0.7);
    expect(j.stats.crashes).toBe(1);
  });

  it('wrong pad and no clearance cap the grade at C', () => {
    const { j, c } = landingCtx();
    j.stats.clearance = false;
    c.landing = L(0.5, { padName: 'AZ-2 AZURE DEEP PORT' }); run(j, c, 0.1);
    c.ship.gearContact = true; run(j, c, 0.05);
    expect(j.stats.landing.grade).toBe('C');
    expect(j.stats.landing.notes).toEqual(expect.arrayContaining(['landed on the wrong pad', 'no landing clearance']));
  });

  it('starting the beat while already down scores nothing until the ship lifts off', () => {
    const j = createJourney(BEATS), c = ctxAt();
    c.ship.landed = true; c.ship.gearContact = true; c.ship.gearDown = true; c.landing = L(0);
    startJourney(j, c, fx(), beatIndex(j, 'landing')); j.stats.clearance = true;
    run(j, c, 3);
    expect(j.stats.landing).toBeNull();
    expect(j.sub.needLift).toBe(true);
    c.ship.landed = false; c.ship.gearContact = false; c.landing = L(2); run(j, c, 0.2);
    c.ship.gearContact = true; run(j, c, 0.05);
    expect(j.stats.landing.grade).toBe('A');
  });

  it('landingUpdate keeps the first contact as the score through a bounce', () => {
    const j = createJourney(BEATS), c = ctxAt();
    j.stats.clearance = true; j.sub = {}; c.ship.gearDown = true;
    c.landing = L(1.1); landingUpdate(j, c, 0.05, fx());
    c.ship.gearContact = true; landingUpdate(j, c, 0.05, fx());
    const first = j.stats.landing.score;
    c.ship.gearContact = false; c.landing = L(3); landingUpdate(j, c, 0.05, fx());
    c.ship.gearContact = true; landingUpdate(j, c, 0.05, fx());
    expect(j.stats.landing.score).toBe(first);
  });

  it('shutdown needs the lever at zero, the ship down and O held', () => {
    const { j, c } = at('shutdown');
    c.ship.landed = true; c.ship.lever = 0.3; c.held.O = true; run(j, c, HOLD_O + 0.5);
    expect(currentBeat(j).id).toBe('shutdown');
    c.ship.lever = 0; run(j, c, HOLD_O + 0.1);
    expect(j.status).toBe(STATUS.COMPLETE);
  });
});

describe('per-frame bookkeeping', () => {
  it('hull loss damages the cargo, the autopilot forfeits hand-flown and heat peaks are kept', () => {
    const j = createJourney(BEATS), c = ctxAt();
    startJourney(j, c, fx());
    track(j, c, 0.05);
    c.ship.hullPct = 90; c.ship.heat = 55; track(j, c, 0.05);
    expect(j.stats.cargo).toBeCloseTo(0.85);
    expect(j.stats.bayScrapes).toBe(1); // at the origin, inside the bay
    c.autopilot = true; track(j, c, 1);
    expect(j.stats.assistUsed).toBe(true);
    expect(j.stats.maxHeat).toBe(55);
  });

  it('the cargo or hull limit fails the contract', () => {
    const j = createJourney(BEATS, { failCheck });
    const c = ctxAt(); startJourney(j, c, fx());
    c.ship.hullPct = 10; stepJourney(j, c, 0.05, fx());
    expect(j.status).toBe(STATUS.FAILED);
    expect(j.fail).toMatch(/Hull below 20%/);
    const k = createJourney(BEATS, { failCheck }); startJourney(k, ctxAt(), fx());
    k.stats.cargo = 0.3; stepJourney(k, ctxAt(), 0.05, fx());
    expect(k.fail).toMatch(/cargo below 40%/);
  });
});
