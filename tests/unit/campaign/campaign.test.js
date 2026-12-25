// Campaign logic: First Light gates, adaptive hints, checkpoints, one-time rewards, failure and recovery, the finale.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import '../../../public/missions.js';

const L = globalThis.StellarisLogic;
const V = L.V;
const src = readFileSync(new URL('../../../public/js/game/systems-data.js', import.meta.url), 'utf8');
const systemIds = [...src.matchAll(/^\s{4}id: '([A-Z]+)',$/gm)].map((m) => m[1]).filter((id) => !['WRAITH', 'PHANTOM', 'NOVA', 'TITAN', 'SPECTRE', 'VOYAGER'].includes(id));
const memStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m }; };
const m1 = L.MISSIONS.find((m) => m.id === 'm1');
const course = m1.steps[0];
const rings = () => L.gateRings(course, course.start);
const U = 1 / L.M_PER_U;

/** Fly straight from `from` through ring k's centre at speed (m/s), one 0.1 s frame at a time, returning events. */
function flyThrough(run, rs, k, { speed = 60, right = null, lateral = null, from = null, boostAccel = 30, maxT = 200 } = {}) {
  const ring = rs[k];
  const start = from || V.sub(ring.c, V.scale(ring.n, 300 * U));
  const dir = V.norm(V.sub(V.add(ring.c, V.scale(ring.n, 1)), start));
  let p = start, events = [];
  const vel = lateral ? V.add(V.scale(dir, speed), lateral) : V.scale(dir, speed);
  const r = right || (ring.u ? ring.u : V.norm(V.cross(dir, { x: 0, y: 1, z: 0 })));
  for (let t = 0; t < maxT; t += 0.1) {
    const cur = V.add(p, V.scale(dir, speed * 0.1 * U));
    const ev = L.gateTick(run, course, rs, { prev: p, cur, velMS: vel, right: r, dt: 0.1, bumped: false, boostAccel });
    p = cur;
    if (ev.event) { events.push(ev); if (ev.event !== null) break; }
  }
  return events;
}

describe('First Light course data', () => {
  it('has five teaching gates, then a dock at a real Kestrel port', () => {
    expect(course.do).toBe('gates');
    expect(course.rings).toHaveLength(5);
    expect(course.gates.map((g) => g.teach)).toEqual(['Throttle and steer', 'Pitch and roll', 'Boost', 'Newtonian drift', 'Braking and precision']);
    expect(m1.steps[1]).toMatchObject({ do: 'dock', at: 'kestrel' });
    expect(L.WORLD.kestrel.world).toBe('kestrel');
  });
  it('gate 4 faces 90 degrees off the boost leg (you arrive drifting the wrong way) and turns flight assist off', () => {
    const rs = rings();
    expect(Math.abs(V.dot(rs[2].n, rs[3].n))).toBeLessThan(0.08);
    expect(course.gates[3].fa).toBe(false);
  });
  it('gate 2 is a slot rolled 60 degrees, gate 5 a small ring', () => {
    const rs = rings();
    expect(rs[1].b).toBeCloseTo(0.3);
    expect(rs[1].u).toBeTruthy();
    expect(rs[4].r * L.M_PER_U).toBe(25);
  });
  it('every gate has a three-step hint ladder', () => {
    for (const g of course.gates) expect(g.hints).toHaveLength(3);
  });
  it('the first success fits in about five minutes for a new pilot (about a minute of flying at 100 m/s)', () => {
    const pts = [course.start, ...course.rings].map(V.of);
    let d = 0; for (let i = 1; i < pts.length; i++) d += V.dist(pts[i - 1], pts[i]) * L.M_PER_U;
    d += V.dist(pts[pts.length - 1], { x: -1.76, y: 0, z: -0.6 }) * L.M_PER_U; // back to port D2
    expect(d).toBeLessThan(6000);
  });
});

describe('gate progression', () => {
  it('passes gate 1 flown through the centre and advances to gate 2', () => {
    const run = L.createGateRun(5), rs = rings();
    const ev = flyThrough(run, rs, 0);
    expect(ev.at(-1).event).toBe('pass');
    expect(run.k).toBe(1);
  });
  it('a slot needs the wings matched to its angle; a miss is "again", not progress', () => {
    const rs = rings(), run = L.createGateRun(5, 1);
    const flat = V.norm(V.cross(rs[1].n, { x: 0, y: 1, z: 0 })); // wings level: 60 degrees off the slot
    const bad = flyThrough(run, rs, 1, { right: flat });
    expect(bad.at(-1).event).toBe('again');
    expect(run.k).toBe(1);
    expect(run.tries[1]).toBe(1);
    const good = flyThrough(run, rs, 1, { right: rs[1].u });
    expect(good.at(-1).event).toBe('pass');
    expect(run.k).toBe(2);
  });
  it('boost gate: the clock starts at gate 2 and expiry means again', () => {
    const rs = rings(), run = L.createGateRun(5, 1);
    flyThrough(run, rs, 1, { right: rs[1].u });
    expect(run.window).toBeGreaterThan(0);
    let ev;
    for (let t = 0; t < 60 && !(ev && ev.event); t += 0.5) ev = L.gateTick(run, course, rs, { prev: rs[1].c, cur: rs[1].c, velMS: { x: 0, y: 0, z: 0 }, right: rs[1].u, dt: 0.5, bumped: false, boostAccel: 30 });
    expect(ev.event).toBe('again');
    expect(ev.reason).toMatch(/slow/i);
    expect(run.k).toBe(2);
  });
  it('drift gate: sideways drift above the limit is again; cancelled drift passes', () => {
    const rs = rings(), run = L.createGateRun(5, 3);
    const side = V.scale(V.norm(V.cross(rs[3].n, { x: 0, y: 1, z: 0 })), 120);
    expect(flyThrough(run, rs, 3, { lateral: side }).at(-1).event).toBe('again');
    expect(flyThrough(run, rs, 3, { lateral: V.scale(side, 0.2) }).at(-1).event).toBe('pass');
    expect(run.k).toBe(4);
  });
  it('precision gate: too fast is again, slow completes the course', () => {
    const rs = rings(), run = L.createGateRun(5, 4);
    expect(flyThrough(run, rs, 4, { speed: 60 }).at(-1).event).toBe('again');
    const ev = flyThrough(run, rs, 4, { speed: 12 });
    expect(ev.at(-1).event).toBe('done');
    expect(run.done).toBe(true);
  });
  it('a bump or flying far away sends the pilot back to the gate', () => {
    const rs = rings(), run = L.createGateRun(5);
    expect(L.gateTick(run, course, rs, { prev: course.start.map ? V.of(course.start) : course.start, cur: V.of(course.start), velMS: { x: 0, y: 0, z: 0 }, right: { x: 1, y: 0, z: 0 }, dt: 0.1, bumped: true, boostAccel: 30 }).event).toBe('again');
    const far = V.add(rs[0].c, { x: 0, y: 0, z: 40 }), farther = V.add(rs[0].c, { x: 0, y: 0, z: 40.5 });
    expect(L.gateTick(run, course, rs, { prev: far, cur: farther, velMS: { x: 0, y: 0, z: 50 }, right: { x: 1, y: 0, z: 0 }, dt: 0.1, bumped: false, boostAccel: 30 }).reason).toMatch(/off course/i);
    expect(run.tries[0]).toBe(2);
    expect(run.k).toBe(0);
  });
  it('tolerances get more generous with every miss, up to three', () => {
    const g = course.gates[4];
    expect(L.gateTolerance(g, 0).maxSpeedMS).toBe(20);
    expect(L.gateTolerance(g, 1).maxSpeedMS).toBe(25);
    expect(L.gateTolerance(g, 3).maxSpeedMS).toBe(35);
    expect(L.gateTolerance(g, 9).maxSpeedMS).toBe(35);
    expect(L.gateTolerance(course.gates[1], 0).maxRollDeg).toBe(30);
  });
  it('the boost window stretches for a ship that cannot cover the leg in time', () => {
    expect(L.boostWindow(1240, 60, 14)).toBe(14);
    expect(L.boostWindow(1240, 5, 14)).toBeGreaterThan(14);
  });
});

describe('recovery', () => {
  it('a retry starts just past the last gate, at rest, nose on the next gate', () => {
    const rs = rings(), pose = L.gateRespawn(course, rs, 2, course.start);
    expect(V.dist(pose.p, rs[1].c) * L.M_PER_U).toBeCloseTo(60, 0);
    expect(V.len(pose.velMS)).toBe(0);
    expect(V.dot(pose.face, V.norm(V.sub(rs[2].c, pose.p)))).toBeCloseTo(1, 5);
  });
  it('the drift gate retry starts already drifting along the old path', () => {
    const rs = rings(), pose = L.gateRespawn(course, rs, 3, course.start);
    expect(V.len(pose.velMS)).toBeCloseTo(120, 5);
    expect(V.dot(V.norm(pose.velMS), rs[2].n)).toBeCloseTo(1, 5);
    expect(L.lateralMS(pose.velMS, rs[3].n)).toBeGreaterThan(100); // the lesson: you must cancel it
  });
  it('the first gate retries from the start point', () => {
    const pose = L.gateRespawn(course, rings(), 0, course.start);
    expect(pose.p).toEqual(V.of(course.start));
  });
});

describe('adaptive hints', () => {
  it('an expert who clears quickly never sees a hint', () => {
    expect(L.hintLevel(10, 0, { after: 25 })).toBe(0);
  });
  it('struggling time climbs the ladder: text, HUD aid, ghost', () => {
    expect(L.hintLevel(26, 0, { after: 25 })).toBe(1);
    expect(L.hintLevel(40, 0, { after: 25 })).toBe(2);
    expect(L.hintLevel(60, 0, { after: 25 })).toBe(3);
  });
  it('misses climb the ladder too', () => {
    expect(L.hintLevel(0, 1, { tries: 2 })).toBe(0);
    expect(L.hintLevel(0, 2, { tries: 2 })).toBe(1);
    expect(L.hintLevel(0, 4, { tries: 2 })).toBe(3);
    expect(L.hintLevel(0, 9, { tries: 2 })).toBe(3);
  });
  it('gateTick reports the hint level for the current gate', () => {
    const rs = rings(), run = L.createGateRun(5);
    let ev;
    for (let i = 0; i < 270; i++) ev = L.gateTick(run, course, rs, { prev: V.of(course.start), cur: V.of(course.start), velMS: { x: 0, y: 0, z: 0 }, right: { x: 1, y: 0, z: 0 }, dt: 0.1, bumped: false, boostAccel: 30 });
    expect(ev.hint).toBe(1);
  });
});

describe('checkpoints survive a refresh', () => {
  it('stores and restores a checkpoint under its own key, leaving the v1 save shape alone', () => {
    const store = memStore();
    const camp = L.createCampaignState(store, L.MISSIONS);
    camp.setCheckpoint({ m: 'm1', i: 0, k: { k: 3, tries: [0, 1, 2, 0, 0], total: 95 }, hull: 88, mx: { hints: 1 } });
    const again = L.createCampaignState(store, L.MISSIONS);
    expect(again.data.cp).toMatchObject({ m: 'm1', i: 0, k: { k: 3 }, hull: 88, mx: { hints: 1 } });
    expect(store.map.has(L.RUN_KEY)).toBe(true);
    expect(store.map.has('stellaris.campaign.v1')).toBe(false);
    const progress = L.createProgress(store);
    progress.complete('m1', 500);
    expect(JSON.parse(store.map.get('stellaris.campaign.v1'))).toEqual({ done: ['m1'], credits: 500, seenCrawl: false });
  });
  it('drops checkpoints for unknown missions, bad step indexes and garbage', () => {
    for (const bad of ['{"cp":{"m":"m99","i":0}}', '{"cp":{"m":"m1","i":7}}', '{"cp":{"m":"m1","i":-1}}', '{"cp":"x"}', 'not json', '[1,2]']) {
      const store = memStore(); store.setItem(L.RUN_KEY, bad);
      const camp = L.createCampaignState(store, L.MISSIONS);
      expect(camp.data.cp).toBe(null);
      expect(camp.data.free).toBe(false);
    }
  });
  it('clamps hull and filters mastery keys and choices', () => {
    const store = memStore();
    store.setItem(L.RUN_KEY, JSON.stringify({ cp: { m: 'm5', i: 1, hull: 900 }, mastery: { 'mastery:m1:fast': 'career', 'evil': 'career', 'mastery:m2:x': 'yes' }, choices: { m5: 'mercy', m99999: 'x' }, finale: 'nope', free: 'yes' }));
    const camp = L.createCampaignState(store, L.MISSIONS);
    expect(camp.data.cp.hull).toBe(100);
    expect(camp.data.mastery).toEqual({ 'mastery:m1:fast': 'career' });
    expect(camp.data.choices).toEqual({ m5: 'mercy' });
    expect(camp.data.finale).toBe(null);
    expect(camp.data.free).toBe(false);
  });
  it('clearing removes the checkpoint', () => {
    const store = memStore(), camp = L.createCampaignState(store, L.MISSIONS);
    camp.setCheckpoint({ m: 'm3', i: 1 });
    camp.clearCheckpoint();
    expect(L.createCampaignState(store, L.MISSIONS).data.cp).toBe(null);
  });
  it('old v1 saves still load unchanged', () => {
    const store = memStore();
    store.setItem('stellaris.campaign.v1', JSON.stringify({ done: ['m1', 'm2'], credits: 1200, seenCrawl: true }));
    const p = L.createProgress(store);
    expect(p.data).toEqual({ done: ['m1', 'm2'], credits: 1200, seenCrawl: true });
    expect(L.nextMission(L.MISSIONS, p.isDone).id).toBe('m3');
    expect(L.createCampaignState(store, L.MISSIONS).data.cp).toBe(null);
  });
});

describe('rewards pay once', () => {
  const fakeCareer = () => {
    const ledger = {};
    return { ledger, state: { credits: 0, rank: 'CADET' }, claim(key, payout) { if (ledger[key]) return { granted: false, credits: 0, xp: 0 }; ledger[key] = payout; this.state.credits += payout.credits; return { granted: true, credits: payout.credits, xp: payout.xp }; } };
  };
  it('without the career layer, the v1 save pays once', () => {
    const progress = L.createProgress(memStore());
    expect(L.payMission(m1, { progress, career: null })).toMatchObject({ granted: true, credits: 500 });
    expect(L.payMission(m1, { progress, career: null })).toMatchObject({ granted: false, credits: 0 });
    expect(progress.data.credits).toBe(500);
  });
  it('with the career, credits and XP go through claim under mission:<id>, deduplicated with the career sync', () => {
    const progress = L.createProgress(memStore()), career = fakeCareer();
    const r = L.payMission(m1, { progress, career });
    expect(r).toMatchObject({ granted: true, credits: 500, xp: 150, via: 'career' });
    expect(career.ledger['mission:m1']).toEqual({ credits: 500, xp: 150 });
    expect(career.claim('mission:m1', { credits: 500, xp: 150 }).granted).toBe(false); // the career's own sync
    expect(L.payMission(m1, { progress, career }).granted).toBe(false);
    expect(career.state.credits).toBe(500);
  });
  it('mastery objectives pay once each, career or not', () => {
    const progress = L.createProgress(memStore()), camp = L.createCampaignState(memStore(), L.MISSIONS), obj = m1.mastery[0];
    expect(L.payMastery(m1, obj, { progress, career: null, camp }).granted).toBe(true);
    expect(L.payMastery(m1, obj, { progress, career: null, camp }).granted).toBe(false);
    expect(progress.data.credits).toBe(100);
    const career = fakeCareer();
    expect(L.payMastery(m1, obj, { progress, career, camp }).granted).toBe(false); // already paid into the v1 total
    const obj2 = m1.mastery[1];
    expect(L.payMastery(m1, obj2, { progress, career, camp }).granted).toBe(true);
    expect(L.payMastery(m1, obj2, { progress, career, camp }).granted).toBe(false);
    expect(career.ledger['mastery:m1:fast']).toEqual({ credits: 100, xp: 30 });
  });
  it('every mission keeps its reward and has a briefing, failure line, recovery and mastery objectives', () => {
    expect(L.MISSIONS.map((m) => m.reward)).toEqual([500, 700, 800, 1000, 1200, 1000, 1500, 2000, 2500]);
    for (const m of L.MISSIONS) {
      expect(m.brief.length).toBeGreaterThan(0);
      expect(m.brief.join(' ').length).toBeLessThan(330); // short
      expect(Array.isArray(m.fails)).toBe(true);
      expect(typeof m.recovery).toBe('string');
      expect(m.mastery.length).toBeGreaterThan(0);
      expect(m.outro).toHaveLength(2);
    }
  });
});

describe('rank', () => {
  it('reads the career rank when the career exists, else the credit rank', () => {
    expect(L.rankName({ state: { rank: 'FLT LT' } }, 0)).toBe('FLT LT');
    expect(L.rankName(null, 3200)).toBe('CAPTAIN');
    expect(L.rankName({ get state() { throw new Error('not ready'); } }, 0)).toBe('CADET');
  });
});

describe('mission data at true scale', () => {
  it('validates clean with the new step kinds', () => {
    expect(L.validate(L.MISSIONS, L.WORLD, systemIds)).toEqual([]);
  });
  it('flags branch steps that name no choice option', () => {
    const bad = [{ id: 'x', title: 'X', sys: 'SOLARIS', steps: [{ do: 'goto', at: 'kestrel', rM: 10, when: 'nope' }] }];
    expect(L.validate(bad, L.WORLD, systemIds)).toEqual(['x: unknown branch nope']);
  });
  it('objectives that belong together sit within a few kilometres, not tens of kilometres', () => {
    const near = (m, a, b, maxM) => { const e = m.ents; expect(V.dist(V.of(e[a].pos), V.of(e[b].pos)) * L.M_PER_U).toBeLessThan(maxM); };
    const M = (id) => L.MISSIONS.find((m) => m.id === id);
    near(M('m4'), 'hull', 'pod', 1000); near(M('m4'), 'hull', 'recorder', 1000);
    near(M('m7'), 'outpost', 'comms', 300); near(M('m7'), 'outpost', 'depot', 300); near(M('m7'), 'outpost', 'hangar', 300);
    near(M('m9'), 'gate', 'sanctum', 4000); near(M('m9'), 'sanctum', 'deadrelay', 4000);
  });
  it('the convoy runs at a freighter pace and the scan and patrol ranges are in metres', () => {
    const m5 = L.MISSIONS.find((m) => m.id === 'm5'), esc = m5.steps.find((s) => s.do === 'escort');
    expect(esc.speedMS).toBe(120);
    expect(esc.keepM).toBe(3000);
    const m7 = L.MISSIONS.find((m) => m.id === 'm7').steps.find((s) => s.do === 'stealth');
    expect(m7.rangeM).toBeGreaterThan(m7.patrols.radiusM - 300 + m7.patrols.detectM); // scanning from outside the sensor reach is possible
  });
  it('m2 lands at Nerath Prime, not base 0 by accident', () => {
    const m2 = L.MISSIONS.find((m) => m.id === 'm2');
    expect(m2.steps.find((s) => s.do === 'land').base).toBe('nerath');
    expect(m2.steps.find((s) => s.do === 'approach').base).toBe('nerath');
  });
});

describe('the long quiet', () => {
  const m9 = L.MISSIONS.find((m) => m.id === 'm9');
  it('offers a two-way choice with a branch for each', () => {
    const ch = m9.steps.find((s) => s.do === 'choice');
    expect(ch.options.map((o) => o.id)).toEqual(['charts', 'truce']);
    expect(m9.steps.filter((s) => s.when === 'charts')).toHaveLength(1);
    expect(m9.steps.filter((s) => s.when === 'truce')).toHaveLength(1);
  });
  it('each choice changes reputation differently', () => {
    const a = L.finaleOutcome('charts'), b = L.finaleOutcome('truce');
    expect(a.rep.kestrel).toBeGreaterThan(0);
    expect(b.rep.ashen).toBeGreaterThan(0);
    expect(b.rep.kestrel).toBeLessThan(0);
    expect(b.flags.ashenEmployer).toBe(true);
  });
  it('earlier choices change what is said and the epilogue', () => {
    const mercy = L.finaleOutcome('truce', { m5: 'mercy', m7: 'ghost' }), force = L.finaleOutcome('truce', { m5: 'force' });
    expect(mercy.lines.map((l) => l[1]).join(' ')).toMatch(/limp home/);
    expect(force.lines.map((l) => l[1]).join(' ')).toMatch(/burned/);
    expect(mercy.epilogue.join(' ')).not.toEqual(force.epilogue.join(' '));
    expect(L.finaleOutcome('charts', { m7: 'ghost' }).epilogue.join(' ')).toMatch(/without being seen/);
    for (const o of [mercy, force, L.finaleOutcome('charts')]) for (const [who] of o.lines) expect(L.CAST[who]).toBeTruthy();
  });
  it('the finale is decided once and free flight unlocks', () => {
    const store = memStore(), camp = L.createCampaignState(store, L.MISSIONS);
    expect(camp.setFinale('truce')).toBe(true);
    expect(camp.setFinale('charts')).toBe(false);
    camp.setFree();
    const again = L.createCampaignState(store, L.MISSIONS);
    expect(again.data.finale).toBe('truce');
    expect(again.data.free).toBe(true);
  });
  it('keeps combat out of the finale', () => {
    expect(m9.steps.some((s) => s.do === 'fight' || s.do === 'escort')).toBe(false);
  });
});
