// Flagship journey (Azure Approach) in a real Chromium, flown with real key presses (page.keyboard), never shortcuts.
// 1. From the hangar entry: pre-flight, clearance, the bay and the departure lane.
// 2. A practice run from the 'final' checkpoint (the journey's own checkpoint API), flown down to pad AZ-3 by a
//    small keyboard pilot that reads the instruments and holds keys, then the debrief.
// The game loop is stepped by hand (50 ms of game time per step, rendering off) as in game.spec.js.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';

fs.mkdirSync('shots', { recursive: true });
const LONG = { timeout: 120_000 };
test.setTimeout(300_000);

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/favicon|GPU stall|WebGL-|GL Driver Message|AudioContext/i.test(t)) return;
    errors.push(`console: ${t}`);
  });
  return errors;
}

async function boot(page) {
  await page.addInitScript(() => {
    if (!localStorage.getItem('stellaris.campaign.v1')) localStorage.setItem('stellaris.campaign.v1', JSON.stringify({ done: [], credits: 0, seenCrawl: true }));
  });
  await page.goto('/game.html', { waitUntil: 'commit' });
  await page.waitForFunction(() => window.STELLARIS && window.STELLARIS.missions, null, LONG);
  // until main.js loads the journey itself, load it the way it would be: as a module after the API is up
  await page.evaluate(async () => { if (!window.STELLARIS.journey) { const m = await import('/js/journey/index.js'); await m.boot(window); } });
  await page.waitForFunction(() => !!window.STELLARIS.journey, null, LONG);
  await page.evaluate(() => {
    const S = window.STELLARIS;
    S.state.autoLoop = false;
    window.__t = performance.now() + 1000;
    window.__step = (secs) => { S.state.noRender = true; const n = Math.max(1, Math.round(secs / 0.05)); for (let i = 0; i < n; i++) { window.__t += 50; S.animate(window.__t); } S.state.noRender = false; };
    window.__frame = () => { window.__t += 50; S.state.noRender = false; S.animate(window.__t); };
  });
  await page.waitForTimeout(400);
}
const step = (page, s) => page.evaluate((s) => window.__step(s), s);
const journey = (page) => page.evaluate(() => window.STELLARIS.journey.state);
const hold = async (page, key, secs) => { await page.keyboard.down(key); await step(page, secs); await page.keyboard.up(key); };

test('Azure Approach: the hangar entry starts the journey and the first beats need real input', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await expect(page.locator('#btn-journey-azure')).toBeVisible();
  await expect(page.locator('#journey-entry')).toContainText('Azure Approach');
  await page.locator('#btn-journey-azure').click();
  await step(page, 0.3);
  let s = await journey(page);
  expect(s).toMatchObject({ status: 'running', beat: 'preflight', index: 0 });
  expect(await page.evaluate(() => window.STELLARIS.state.mode)).toBe('flight');
  await expect(page.locator('.jr-strip')).toContainText('Systems check');

  // nothing happens without input
  await step(page, 5);
  expect((await journey(page)).beat).toBe('preflight');

  // a short tap is not a systems check; holding O for two seconds is
  await hold(page, 'KeyO', 0.5); await step(page, 0.2);
  expect((await journey(page)).objectives[0].done).toBe(false);
  await hold(page, 'KeyO', 2.2);
  expect((await journey(page)).objectives[0].done).toBe(true);
  await page.keyboard.press('KeyG');
  await step(page, 3);
  s = await journey(page);
  expect(s.beat).toBe('clearance');

  // clearance: T, then the light turns green after a few seconds
  await page.keyboard.press('KeyT');
  await step(page, 1);
  expect((await journey(page)).beat).toBe('clearance');
  await expect(page.locator('.jr-radio')).toContainText('Kestrel Control');
  await step(page, 4);
  expect((await journey(page)).beat).toBe('bay');

  // the bay: precision mode, a little throttle, out through the doors at walking pace
  await page.keyboard.press('KeyP');
  await hold(page, 'KeyW', 0.35);
  for (let i = 0; i < 40 && (await journey(page)).beat === 'bay'; i++) await step(page, 1);
  s = await journey(page);
  expect(s.beat).toBe('lane');
  expect(s.stats.bayOverspeed).toBe(0);
  expect(s.stats.jumpedClearance).toBe(false);

  // the lane: gear up, precision off, throttle up, then ease off near the end
  await page.keyboard.press('KeyG');
  await page.keyboard.press('KeyP');
  await hold(page, 'KeyW', 1.0);
  for (let i = 0; i < 40 && (await journey(page)).beat === 'lane'; i++) {
    const d = await page.evaluate(() => { const S = window.STELLARIS, w = S.journey.world; return Math.hypot(w.ship.pos.x - w.kestrel.pos.x, w.ship.pos.y - w.kestrel.pos.y, w.ship.pos.z - w.kestrel.pos.z + 3060); });
    if (d < 900) { await hold(page, 'KeyS', 1.2); }
    await step(page, 1);
  }
  s = await journey(page);
  expect(s.beat).toBe('align');
  expect(s.splits.map((x) => x.id)).toEqual(['preflight', 'clearance', 'bay', 'lane']);
  expect(s.lastCheckpoint).toBe('departure');
  await page.evaluate(() => window.__frame());
  await page.screenshot({ path: 'shots/journey-01-lane.png' });
  expect(errors).toEqual([]);
});

// A keyboard pilot for the final approach: it reads the instruments and returns which keys to hold this frame.
function installPilot() {
  const S = window.STELLARIS, mem = {};
  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }), dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const norm = (a) => { const l = Math.hypot(a.x, a.y, a.z) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };
  const rot = (q, a) => { const tx = 2 * (q.y * a.z - q.z * a.y), ty = 2 * (q.z * a.x - q.x * a.z), tz = 2 * (q.x * a.y - q.y * a.x); return { x: a.x + q.w * tx + q.y * tz - q.z * ty, y: a.y + q.w * ty + q.z * tx - q.x * tz, z: a.z + q.w * tz + q.x * ty - q.y * tx }; };
  const inv = (q, a) => rot({ x: -q.x, y: -q.y, z: -q.z, w: q.w }, a);
  function aim(keys, q, d) { // rate control on yaw and pitch, as a pilot eases off near the mark
    const b = inv(q, norm(d)), w = S.flight.frame.angVel, ey = Math.atan2(-b.x, -b.z), ep = Math.atan2(b.y, Math.hypot(b.x, b.z));
    const dy = Math.max(-0.9, Math.min(0.9, ey * 2.5)), dp = Math.max(-0.9, Math.min(0.9, ep * 2.5));
    if (w.y < dy - 0.015) keys.add('KeyA'); else if (w.y > dy + 0.015) keys.add('KeyD');
    if (w.x < dp - 0.015) keys.add('ArrowUp'); else if (w.x > dp + 0.015) keys.add('ArrowDown');
  }
  function level(keys, q, up) { const s = dot(rot(q, { x: 1, y: 0, z: 0 }), up); if (s > 0.01) keys.add('KeyE'); else if (s < -0.01) keys.add('KeyQ'); }
  function lever(keys, target, db = 0.008) {
    const l = S.state.throttle; let k = null;
    if (target <= 0.001 && l > 0.001) k = 'KeyS'; else if (l < target - db) k = 'KeyW'; else if (l > target + db) k = 'KeyS';
    if (k && mem.lastLever && k !== mem.lastLever) { mem.lastLever = null; return; } // let go before pressing the other key
    mem.lastLever = k; if (k) keys.add(k);
  }
  window.__jpilot = () => {
    const J = S.journey, st = J.state, keys = new Set(), taps = [];
    if (st.status !== 'running') return { keys: [], taps, beat: st.beat, status: st.status };
    const w = J.world, sh = w.ship, pad = w.pad, q = sh.q, n = pad.normal, f = pad.heading, r = pad.right;
    const rel = sub(sh.pos, pad.pos), h = dot(rel, n), along = -dot(rel, f), cross = dot(rel, r);
    const vr = sub(sh.vel, pad.velocity), vs = dot(vr, n), vf = dot(vr, f), vx = dot(vr, r);
    const prec = !!S.sim.input.precision;
    if (st.beat === 'shutdown') { if (S.state.throttle > 0.005) keys.add('KeyS'); else keys.add('KeyO'); return { keys: [...keys], taps, beat: st.beat, status: st.status }; }
    if (along < 2600 && !sh.gearDown && !mem.gear) { mem.gear = true; taps.push('KeyG'); }
    if (along > 260 && !mem.hover) { // on the glide slope: nose on the pad, slowing with range
      aim(keys, q, sub({ x: pad.pos.x + n.x * 4, y: pad.pos.y + n.y * 4, z: pad.pos.z + n.z * 4 }, sh.pos));
      lever(keys, Math.max(18, Math.min(70, along * 0.02)) / 360, 0.012);
      level(keys, q, n);
    } else { // over the harbour: nose level along the pad heading, hover in, settle at about 1 m/s
      mem.hover = true;
      if (!prec && !mem.prec) { mem.prec = true; taps.push('KeyP'); }
      aim(keys, q, f); level(keys, q, n);
      lever(keys, Math.max(-3, Math.min(22, along * 0.12 + Math.sign(along) * 0.6)) / (prec ? 50 : 360), 0.006);
      const over = Math.abs(along) < 4 && Math.abs(cross) < 3 && Math.abs(vf) < 0.8 && Math.abs(vx) < 0.6;
      if (over) mem.descend = true;
      let vsT = Math.max(-4, Math.min(3, ((mem.descend ? 0 : Math.max(6, along * Math.tan(9 * Math.PI / 180))) - h) * 0.35));
      if (mem.descend) vsT = h > 6 ? -1.6 : -0.9;
      if (vs > vsT + 0.25) keys.add('KeyF'); else if (vs < vsT - 0.25) keys.add('KeyR');
      const vxT = Math.max(-3, Math.min(3, -cross * 0.3));
      if (vx > vxT + 0.2) keys.add('KeyZ'); else if (vx < vxT - 0.2) keys.add('KeyX');
    }
    return { keys: [...keys], taps, beat: st.beat, status: st.status, h, along };
  };
}

test('Azure Approach: a practice final from the checkpoint, landed on AZ-3 with the keyboard', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await page.evaluate(() => window.STELLARIS.journey.startAt('final'));
  await step(page, 0.2);
  let s = await journey(page);
  expect(s).toMatchObject({ status: 'running', beat: 'final', practice: true, lastCheckpoint: 'final' });
  // the restore put the ship on the glide slope, 4.4 km out, gear up
  const w0 = await page.evaluate(() => window.STELLARIS.journey.world);
  expect(w0.ship.gearDown).toBe(false);
  expect(w0.ship.speed).toBeGreaterThan(50);

  await page.evaluate(installPilot);
  const held = new Set();
  let d = null, shotTaken = false;
  for (let i = 0; i < 6000; i++) {
    d = await page.evaluate(() => { window.__step(0.05); return window.__jpilot(); });
    if (d.status !== 'running') break;
    if (d.beat === 'landing' && !shotTaken && d.h < 60) { shotTaken = true; await page.evaluate(() => window.__frame()); await page.screenshot({ path: 'shots/journey-02-short-final.png' }); }
    const want = new Set(d.keys);
    for (const k of [...held]) if (!want.has(k)) { await page.keyboard.up(k); held.delete(k); }
    for (const k of want) if (!held.has(k)) { await page.keyboard.down(k); held.add(k); }
    for (const k of d.taps) await page.keyboard.press(k);
  }
  for (const k of held) await page.keyboard.up(k);
  expect(d.status).toBe('complete');
  const last = await page.evaluate(() => window.STELLARIS.journey.last);
  expect(last.practice).toBe(true);
  expect(last.touchdown.onAssignedPad).toBe(true);
  expect(last.touchdown.gear).toBe(true);
  expect(['S', 'A', 'B']).toContain(last.grade);
  expect(last.gates.map((g) => g.id)).toEqual(['F1', 'F2']);
  expect(last.paid.credits).toBe(0); // practice: scored, never paid
  await expect(page.locator('.jr-debrief')).toBeVisible();
  await expect(page.locator('.jr-debrief')).toContainText('Practice run');
  await page.evaluate(() => window.__frame());
  await page.screenshot({ path: 'shots/journey-03-debrief.png' });
  await page.locator('.jr-debrief button', { hasText: 'CONTINUE' }).click();
  expect(await page.evaluate(() => window.STELLARIS.journey.active)).toBe(false);
  expect(errors).toEqual([]);
});

test('Azure Approach: a crash on final goes back to the checkpoint', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await page.evaluate(() => window.STELLARIS.journey.startAt('final'));
  await step(page, 0.2);
  // nose down hard and full throttle into the sea short of the pad: no gear, far too fast
  await page.keyboard.down('ArrowDown'); await step(page, 1.2); await page.keyboard.up('ArrowDown');
  await page.keyboard.down('KeyW');
  let s = null;
  for (let i = 0; i < 60; i++) { await step(page, 1); s = await journey(page); if (s.status === 'failed' || s.restores > 0) break; }
  await page.keyboard.up('KeyW');
  expect(s.status === 'failed' || s.restores > 0).toBe(true);
  for (let i = 0; i < 10 && (await journey(page)).restores === 0; i++) await step(page, 1);
  s = await journey(page);
  if (s.status === 'failed') { await page.keyboard.press('KeyU'); await step(page, 0.5); s = await journey(page); }
  expect(s.restores).toBeGreaterThan(0);
  expect(s.status).toBe('running');
  expect(s.beat).toBe('final');
  expect(errors).toEqual([]);
});
