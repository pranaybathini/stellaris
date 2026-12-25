// Touching Thalassa's sea off the pad is a water landing or a water crash, never "cargo wrecked".
import { describe, it, expect } from 'vitest';
import * as G from '../../../public/js/journey/geometry.js';
import { BEATS, track, failCheck, seaContact } from '../../../public/js/journey/beats.js';
import { createJourney, startJourney, stepJourney, beatIndex, restoreCheckpoint, saveCheckpoint, STATUS } from '../../../public/js/journey/machine.js';
import { waterFailure, DITCH_LIMIT } from '../../../public/js/journey/scoring.js';
import { createCtx } from '../../../public/js/journey/world.js';

const R = 6.4e6;
function ctxAbove(alt, vel) {
  const c = createCtx();
  c.flying = true;
  c.planet = { index: 1, pos: G.v(0, 0, 0), radius: R, spin: 0, spinAxis: G.v(0, 1, 0) };
  c.pad = { id: 'AZ-3', pos: G.v(0, R + 18, 4000), normal: G.v(0, 1, 0), radius: 23 };
  Object.assign(c.ship, { pos: G.v(0, R + alt, 0), vel, hullPct: 100, fa: true });
  return c;
}
const fx = { radio() {}, toast() {}, cue() {}, checkpoint() {} };

/** Fly one frame just above the water, then one frame in contact (the sim has already stopped the ship there). */
function splash(vel, hullAfter) {
  const j = createJourney(BEATS, { failCheck }), c = ctxAbove(30, vel);
  startJourney(j, c, fx, beatIndex(j, 'harbour'));
  track(j, c, 0.05); stepJourney(j, c, 0.05, fx);
  Object.assign(c.ship, { pos: G.v(0, R + 2, 0), vel: G.v(0, 0, 0), hullContact: true, hullPct: hullAfter });
  track(j, c, 0.05); stepJourney(j, c, 0.05, fx);
  return { j, c };
}

describe('sea contact', () => {
  it('a slow touch of the water is a water landing, named as such, with the distance to the pad', () => {
    const { j } = splash(G.v(0, -3, -10), 100);
    expect(j.status).toBe(STATUS.FAILED);
    expect(j.fail).toMatch(/^Water landing/);
    expect(j.fail).toMatch(/4\.0 km from pad AZ-3/);
    expect(j.stats.water.kind).toBe('water-landing');
  });

  it('a fast impact on the water is a water crash, even when the hull loss would also wreck the cargo', () => {
    const { j } = splash(G.v(0, -40, -90), 55); // 45 % hull lost: the cargo rule alone would say "wrecked"
    expect(j.fail).toMatch(/^Water impact at 98 m\/s/); // |(0, -40, -90)| over the surface
    expect(j.fail).not.toMatch(/wrecked/);
    expect(j.stats.water.kind).toBe('water-crash');
  });

  it('the limits between a ditching and a crash', () => {
    expect(waterFailure({ vs: DITCH_LIMIT.vs, speed: DITCH_LIMIT.speed, distM: 900 }).kind).toBe('water-landing');
    expect(waterFailure({ vs: DITCH_LIMIT.vs + 1, speed: 10 }).kind).toBe('water-crash');
    expect(waterFailure({ vs: 1, speed: DITCH_LIMIT.speed + 1 }).text).toMatch(/short of the port|from pad/);
  });

  it('a pad deck under the ship is not the sea, and nothing counts high above the water', () => {
    const j = createJourney(BEATS), c = ctxAbove(18, G.v());
    c.ship.gearContact = true; c.ship.onPad = true;
    expect(seaContact(j, c)).toBeNull();
    c.ship.onPad = false; c.ship.pos = G.v(0, R + 5000, 0);
    expect(seaContact(j, c)).toBeNull();
  });

  it('a restore forgets the splash, so the checkpoint can be flown again', () => {
    const { j, c } = splash(G.v(0, -3, -10), 100);
    saveCheckpoint(j, 'final', {}); // (a checkpoint taken earlier in the run)
    j.checkpoints.final.beatIndex = beatIndex(j, 'final');
    restoreCheckpoint(j, 'final', c, fx);
    expect(j.stats.water).toBeNull();
    expect(j.mem.sea).toBeUndefined();
  });
});
