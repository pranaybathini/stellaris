import { describe, it, expect } from 'vitest';
import {
  createJourney, startJourney, stepJourney, saveCheckpoint, restoreCheckpoint, takeEvents, objectives, currentBeat, STATUS,
} from '../../../public/js/journey/machine.js';

// Toy beats: each completes when its flag is set in the ctx; 'b' carries a checkpoint and a gate record.
const toy = () => [
  { id: 'a', title: 'A', checkpoint: 'cpA', update: (j, c) => (c.a ? 'done' : null), objectives: (j, c) => [{ text: 'a', done: !!c.a }] },
  { id: 'b', title: 'B', update(j, c) { if (c.gate) j.stats.gates.G1 = { hit: true, beat: 'b' }; return c.b ? 'done' : null; } },
  { id: 'c', title: 'C', checkpoint: 'cpC', enter(j) { j.sub.entered = (j.sub.entered || 0) + 1; }, update: (j, c) => (c.boom ? { fail: 'crash' } : c.c ? 'done' : null) },
  { id: 'd', title: 'D', update(j, c) { if (c.land) { j.stats.landing = { grade: 'A' }; j.stats.clearance = true; } return c.d ? 'done' : null; } },
];
const fxLog = () => { const log = []; return { log, radio: (id) => log.push(['radio', id]), toast: (t) => log.push(['toast', t]), cue: (n) => log.push(['cue', n]), checkpoint: (id) => log.push(['cp', id]) }; };

describe('journey state machine', () => {
  it('starts at the first beat and enters its checkpoint', () => {
    const j = createJourney(toy()), fx = fxLog();
    startJourney(j, {}, fx);
    expect(j.status).toBe(STATUS.RUNNING);
    expect(currentBeat(j).id).toBe('a');
    expect(fx.log).toContainEqual(['cp', 'cpA']);
    expect(objectives(j, { a: false })).toEqual([{ text: 'a', done: false }]);
  });

  it('a beat completes only when its condition holds, and records splits in game time', () => {
    const j = createJourney(toy());
    startJourney(j, {});
    for (let i = 0; i < 10; i++) stepJourney(j, {}, 0.5);
    expect(currentBeat(j).id).toBe('a');
    expect(stepJourney(j, { a: true }, 0.5)).toBe('a');
    expect(currentBeat(j).id).toBe('b');
    expect(j.splits).toEqual([{ id: 'a', t: 5.5 }]);
  });

  it('paused frames (dt 0) advance nothing and an autopilot hold freezes progress but not the clock', () => {
    const j = createJourney(toy());
    startJourney(j, {});
    stepJourney(j, { a: true, hold: true }, 1);
    expect(currentBeat(j).id).toBe('a');
    expect(j.t).toBe(1);
    stepJourney(j, { a: false }, 0);
    expect(j.t).toBe(1);
  });

  it('runs every beat to completion and reports it once', () => {
    const j = createJourney(toy());
    startJourney(j, {});
    for (const k of ['a', 'b', 'c', 'd']) stepJourney(j, { [k]: true }, 1);
    expect(j.status).toBe(STATUS.COMPLETE);
    const ev = takeEvents(j);
    expect(ev.filter((e) => e.type === 'complete')).toHaveLength(1);
    expect(ev.filter((e) => e.type === 'beatDone').map((e) => e.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(takeEvents(j)).toEqual([]);
    expect(stepJourney(j, { a: true }, 1)).toBeNull();
  });

  it('a failing beat or failCheck stops the journey with a reason', () => {
    const j = createJourney(toy());
    startJourney(j, {});
    stepJourney(j, { a: true }, 1); stepJourney(j, { b: true }, 1);
    stepJourney(j, { boom: true }, 1);
    expect(j.status).toBe(STATUS.FAILED);
    expect(j.fail).toBe('crash');
    const k = createJourney(toy(), { failCheck: (jj, c) => (c.hull < 20 ? 'hull' : null) });
    startJourney(k, {});
    stepJourney(k, { a: true, hull: 10 }, 1);
    expect(k.status).toBe(STATUS.FAILED);
    expect(currentBeat(k).id).toBe('a'); // the failure came first: the beat did not also complete
  });
});

describe('checkpoints', () => {
  it('saveCheckpoint records the beat that carries it and the data to restore', () => {
    const j = createJourney(toy());
    startJourney(j, {});
    const cp = saveCheckpoint(j, 'cpC', { pose: 1 });
    expect(cp.beatIndex).toBe(2);
    expect(j.lastCheckpoint).toBe('cpC');
  });

  it('restore returns to the checkpoint beat, forgets later progress and re-enters the beat', () => {
    const j = createJourney(toy());
    startJourney(j, {}, { checkpoint: (id) => saveCheckpoint(j, id, { pose: id }), radio() {}, toast() {}, cue() {} });
    const fx = { checkpoint: (id) => saveCheckpoint(j, id, { pose: id }), radio() {}, toast() {}, cue() {} };
    stepJourney(j, { a: true }, 1, fx);
    stepJourney(j, { gate: true, b: true }, 1, fx); // G1 recorded in beat b, then b done, c entered (cpC saved)
    expect(j.stats.gates.G1).toBeTruthy();
    stepJourney(j, { c: true }, 1, fx);
    stepJourney(j, { land: true }, 1, fx);
    expect(j.stats.landing).toEqual({ grade: 'A' });
    stepJourney(j, { boom: false }, 1, fx);
    // back to C: beat d's results are forgotten, b's gate (earlier than C) is kept
    const cp = restoreCheckpoint(j, 'cpC', {}, fx);
    expect(cp.data).toEqual({ pose: 'cpC' });
    expect(currentBeat(j).id).toBe('c');
    expect(j.sub.entered).toBe(1);
    expect(j.status).toBe(STATUS.RUNNING);
    expect(j.splits.map((s) => s.id)).toEqual(['a', 'b']);
    expect(j.stats.gates.G1).toBeTruthy();
    expect(j.stats.landing).toBeNull();
    expect(j.stats.clearance).toBe(false);
    expect(j.restores).toBe(1);
    expect(j.stats.restores).toBe(1);
  });

  it('restoring an earlier checkpoint drops later checkpoints and their gates', () => {
    const j = createJourney(toy());
    const fx = { checkpoint: (id) => saveCheckpoint(j, id, { id }), radio() {}, toast() {}, cue() {} };
    startJourney(j, {}, fx);
    stepJourney(j, { a: true }, 1, fx);
    stepJourney(j, { gate: true, b: true }, 1, fx);
    expect(Object.keys(j.checkpoints).sort()).toEqual(['cpA', 'cpC']);
    restoreCheckpoint(j, 'cpA', {}, fx);
    expect(Object.keys(j.checkpoints)).toEqual(['cpA']);
    expect(j.stats.gates.G1).toBeUndefined();
    expect(j.splits).toEqual([]);
    expect(currentBeat(j).id).toBe('a');
  });

  it('a restore gives back the cargo integrity the checkpoint had, so a wrecking crash can be flown again', () => {
    const j = createJourney(toy());
    const fx = { checkpoint: (id) => saveCheckpoint(j, id, {}), radio() {}, toast() {}, cue() {} };
    startJourney(j, {}, fx);
    stepJourney(j, { a: true }, 1, fx); stepJourney(j, { b: true }, 1, fx);
    j.stats.cargo = 0.2;
    stepJourney(j, { boom: true }, 1, fx);
    expect(j.status).toBe(STATUS.FAILED);
    restoreCheckpoint(j, 'cpC', {}, fx);
    expect(j.stats.cargo).toBe(1);
    expect(j.status).toBe(STATUS.RUNNING);
  });

  it('a failed journey resumes from the last checkpoint; an unknown one is refused', () => {
    const j = createJourney(toy());
    const fx = { checkpoint: (id) => saveCheckpoint(j, id, {}), radio() {}, toast() {}, cue() {} };
    startJourney(j, {}, fx);
    stepJourney(j, { a: true }, 1, fx); stepJourney(j, { b: true }, 1, fx);
    stepJourney(j, { boom: true }, 1, fx);
    expect(j.status).toBe(STATUS.FAILED);
    expect(restoreCheckpoint(j, 'nope')).toBeNull();
    expect(restoreCheckpoint(j, undefined, {}, fx).id).toBe('cpC');
    expect(j.status).toBe(STATUS.RUNNING);
    expect(j.fail).toBeNull();
    expect(stepJourney(j, { c: true }, 1, fx)).toBe('c');
  });
});
