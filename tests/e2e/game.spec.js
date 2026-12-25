// End-to-end checks in a real Chromium: boot, prologue, briefing, rings, docking, a peaceful jump,
// a combat mission, the new flight physics, and a phone-sized window.
// Screenshots go to shots/ so CI can publish them without artifact storage.
//
// CI renders WebGL in software at a few frames a second, so most tests stop the game's own loop and
// step it by hand (50 ms of game time per step, rendering switched off) to get exact, fast game time.
// A rendered frame of open space takes seconds in software, so only screenshots render.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';

fs.mkdirSync('shots', { recursive: true });
const LONG = { timeout: 120_000 };
test.setTimeout(240_000);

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

/** Load the game. `seenCrawl` skips the one-time prologue. */
async function boot(page, { seenCrawl = true } = {}) {
  await page.addInitScript((seen) => {
    if (seen && !localStorage.getItem('stellaris.campaign.v1')) localStorage.setItem('stellaris.campaign.v1', JSON.stringify({ done: [], credits: 0, seenCrawl: true }));
  }, seenCrawl);
  await page.goto('/', { waitUntil: 'commit' });
  await page.waitForFunction(() => window.STELLARIS && window.STELLARIS.missions && window.StellarisLogic, null, LONG);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

/** Stop the real-time loop and install a stepper that advances game time by `secs`. */
async function manual(page) {
  await page.evaluate(() => {
    const S = window.STELLARIS;
    S.state.autoLoop = false;
    window.__t = performance.now() + 1000;
    window.__step = (secs, render = false) => {
      S.state.noRender = !render;
      const n = Math.max(1, Math.round(secs / 0.05));
      for (let i = 0; i < n; i++) { window.__t += 50; S.animate(window.__t); }
      S.state.noRender = false;
    };
    window.__frame = () => { window.__t += 50; S.state.noRender = false; S.animate(window.__t); };
  });
  await page.waitForTimeout(400); // let the last real frame finish (call this in the hangar, where frames are quick)
}
const step = (page, secs) => page.evaluate((s) => window.__step(s), secs);
const shot = async (page, name) => { await page.evaluate(() => window.__frame && window.__frame()); await page.screenshot({ path: `shots/${name}.png` }); };
const click = (page, id) => page.evaluate((id) => document.getElementById(id).click(), id);
const launch = (page) => click(page, 'btn-launch-flight');

/** Put the ship at a point given in star-system coordinates, at rest. */
const teleport = (page, p) => page.evaluate((p) => {
  const S = window.STELLARIS, st = S.state;
  st.shipPos.set(p.x - S.originShift.x, p.y - S.originShift.y, p.z - S.originShift.z);
  st.shipVel.set(0, 0, 0); st.throttle = 0;
}, p);

test('boots to the original hangar with the campaign loaded', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await expect(page.locator('#btn-launch-flight')).toBeVisible();
  const info = await page.evaluate(() => ({ mode: window.STELLARIS.state.mode, missions: window.StellarisLogic.MISSIONS.length }));
  expect(info).toEqual({ mode: 'hangar', missions: 9 });
  await page.screenshot({ path: 'shots/01-hangar.png' });
  expect(errors).toEqual([]);
});

test('prologue, briefing and the first mission objective', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page, { seenCrawl: false });
  await manual(page);
  await launch(page);
  await step(page, 0.5);
  await expect(page.locator('#ms-crawl')).toBeVisible();
  await page.screenshot({ path: 'shots/02-prologue.png' });
  await page.keyboard.press('Enter');
  await expect(page.locator('#ms-crawl')).toBeHidden();
  await step(page, 3);
  // Commander Varn offers the job over comms; Enter opens the briefing, Enter again accepts it.
  await expect(page.locator('#ms-comms')).toContainText('ENTER');
  await page.keyboard.press('Enter');
  await expect(page.locator('#ms-brief')).toHaveClass(/open/);
  await expect(page.locator('#ms-brief')).toContainText('FIRST LIGHT');
  await page.screenshot({ path: 'shots/03-briefing.png' });
  await page.keyboard.press('Enter');
  await expect(page.locator('#ms-brief')).not.toHaveClass(/open/);
  await step(page, 0.5);
  expect(await page.evaluate(() => window.STELLARIS.missions.run.m.id)).toBe('m1');
  await expect(page.locator('#ms-track')).toContainText('Gate 1 of 5');
  await step(page, 1);
  await shot(page, '04-first-mission');
  // Space does nothing on a peaceful mission
  await page.evaluate(() => { window.STELLARIS.state.keys.Space = true; });
  await step(page, 1);
  expect(await page.evaluate(() => window.STELLARIS.missions.live.bolts.length)).toBe(0);
  await page.evaluate(() => { window.STELLARIS.state.keys.Space = false; });
  // The mission log opens on M
  await page.keyboard.press('KeyM');
  await expect(page.locator('#ms-log')).toHaveClass(/open/);
  await page.screenshot({ path: 'shots/05-mission-log.png' });
  await page.keyboard.press('Escape');
  await expect(page.locator('#ms-log')).not.toHaveClass(/open/);
  expect(errors).toEqual([]);
});

/**
 * Put the ship just before or after gate k (render units along the gate normal), at rest, nose along the normal and,
 * for a slot, wings along the slot (or level when `level` is set).
 */
const atGate = (page, k, along, level = false) => page.evaluate(({ k, along, level }) => {
  const S = window.STELLARIS, st = S.state, r = S.missions.live.rings[k];
  const p = { x: r.c.x + r.n.x * along, y: r.c.y + r.n.y * along, z: r.c.z + r.n.z * along };
  st.shipPos.set(p.x - S.originShift.x, p.y - S.originShift.y, p.z - S.originShift.z);
  st.shipVel.set(0, 0, 0); st.throttle = 0;
  // body basis: Z = -n (nose along n), X = slot axis or level, Y = Z x X
  const Z = { x: -r.n.x, y: -r.n.y, z: -r.n.z };
  let X = r.u && !level ? r.u : { x: -Z.z, y: 0, z: Z.x };
  const l = Math.hypot(X.x, X.y, X.z); X = { x: X.x / l, y: X.y / l, z: X.z / l };
  const Y = { x: Z.y * X.z - Z.z * X.y, y: Z.z * X.x - Z.x * X.z, z: Z.x * X.y - Z.y * X.x };
  const m00 = X.x, m11 = Y.y, m22 = Z.z, tr = m00 + m11 + m22;
  let q;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [(Y.z - Z.y) / s, (Z.x - X.z) / s, (X.y - Y.x) / s, s / 4]; }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; q = [s / 4, (Y.x + X.y) / s, (Z.x + X.z) / s, (Y.z - Z.y) / s]; }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; q = [(Y.x + X.y) / s, s / 4, (Z.y + Y.z) / s, (Z.x - X.z) / s]; }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; q = [(Z.x + X.z) / s, (Z.y + Y.z) / s, s / 4, (X.y - Y.x) / s]; }
  st.shipQuat.set(q[0], q[1], q[2], q[3]);
  if (st.angVel) st.angVel.set(0, 0, 0);
}, { k, along, level });
const gateState = (page) => page.evaluate(() => { const st = window.STELLARIS.missions.run.st; return { step: st.step.do, k: st.g ? st.g.k : null, tries: st.g ? st.g.tries.slice() : null, fa: !!window.STELLARIS.state.flightAssist }; });
/** Fly through gate k: before it, then after it. */
async function passGate(page, k, opts = {}) {
  await atGate(page, k, -1, opts.level);
  await step(page, 0.1);
  await atGate(page, k, 1, opts.level);
  await step(page, 0.1);
}

test('First Light: five teaching gates, a miss and a retry, a checkpoint that survives a refresh, then docking', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await manual(page);
  await launch(page);
  await page.evaluate(() => window.STELLARIS.missions.start('m1'));
  await step(page, 0.3);
  const rings = await page.evaluate(() => window.STELLARIS.missions.live.rings.map((r) => ({ c: r.c, slot: !!r.u })));
  expect(rings).toHaveLength(5);
  expect(rings.map((r) => r.slot)).toEqual([false, true, false, false, false]);
  await expect(page.locator('#ms-track')).toContainText('Throttle and steer');
  // gate 1: throttle and steer
  await passGate(page, 0);
  expect(await gateState(page)).toMatchObject({ k: 1 });
  await expect(page.locator('#ms-track')).toContainText('Pitch and roll');
  // gate 2: the slot is rolled 60 degrees; wings level is a miss, and the retry starts at the last gate, at once
  await passGate(page, 1, { level: true });
  expect(await gateState(page)).toMatchObject({ k: 1, tries: [0, 1, 0, 0, 0] });
  await expect(page.locator('#ms-banner')).toContainText('AGAIN');
  const back = await page.evaluate(() => { const S = window.STELLARIS, r = S.missions.live.rings[0]; const p = { x: S.state.shipPos.x + S.originShift.x, y: S.state.shipPos.y + S.originShift.y, z: S.state.shipPos.z + S.originShift.z }; return Math.hypot(p.x - r.c.x, p.y - r.c.y, p.z - r.c.z) * 100; });
  expect(back).toBeLessThan(150);
  await passGate(page, 1);
  expect(await gateState(page)).toMatchObject({ k: 2 });
  // gate 3: boost, within the window
  await passGate(page, 2);
  expect(await gateState(page)).toMatchObject({ k: 3, fa: false }); // gate 4 teaches drift with flight assist off
  await shot(page, '06-first-light-gate4');
  // refresh: the checkpoint is kept, and the briefing offers to resume it
  await page.reload({ waitUntil: 'commit' });
  await page.waitForFunction(() => window.STELLARIS && window.STELLARIS.missions, null, LONG);
  await manual(page);
  await launch(page);
  await step(page, 0.3);
  await page.keyboard.press('Enter');
  await expect(page.locator('#ms-brief')).toContainText('CHECKPOINT SAVED');
  await page.keyboard.press('Enter');
  await step(page, 0.3);
  expect(await gateState(page)).toMatchObject({ step: 'gates', k: 3, tries: [0, 1, 0, 0, 0] });
  // gates 4 and 5: no sideways drift, and slow
  await passGate(page, 3);
  expect(await gateState(page)).toMatchObject({ k: 4, fa: true });
  await passGate(page, 4);
  expect(await page.evaluate(() => window.STELLARIS.missions.run.st.step.do)).toBe('dock');
  // Too fast: no docking. Slow: the clamps take the ship.
  const dp = await page.evaluate(() => { const M = window.STELLARIS.missions; return M.dockPoint(M.live.ents.kestrel); });
  await teleport(page, { x: dp.x, y: dp.y, z: dp.z - 0.08 });
  await page.evaluate(() => window.STELLARIS.state.shipVel.set(0, 0, 8));
  await step(page, 0.3);
  expect(await page.evaluate(() => window.STELLARIS.missions.run.st.phase)).toBe('approach');
  await teleport(page, dp);
  await step(page, 1.5);
  expect(await page.evaluate(() => window.STELLARIS.missions.run.st.phase)).toBe('clamp');
  await step(page, 2.5);
  await shot(page, '06-docked');
  await step(page, 45);
  const p = await page.evaluate(() => { const M = window.STELLARIS.missions, c = window.STELLARIS.career; return { active: !!M.run.m, done: M.progress.data.done, credits: M.progress.data.credits, career: !!c, ledger: c ? Object.keys(c.profile.ledger || {}).filter((k) => /m1/.test(k)).sort() : [], cp: M.campaign.data.cp, mastery: Object.keys(M.campaign.data.mastery).sort() }; });
  expect(p).toMatchObject({ active: false, done: ['m1'], cp: null, mastery: ['mastery:m1:fast', 'mastery:m1:no-hints'] });
  // the mission pays 500 once; with the career layer the mastery bonuses are career credits, without it campaign credits
  expect(p.credits).toBe(p.career ? 500 : 700);
  if (p.career) expect(p.ledger).toEqual(['mastery:m1:fast', 'mastery:m1:no-hints', 'mission:m1']);
  expect(errors).toEqual([]);
});

test('a peaceful hyperspace jump to Helios', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await manual(page);
  await launch(page);
  await page.evaluate(() => window.STELLARIS.missions.start('m3'));
  await step(page, 0.5);
  expect(await page.evaluate(() => window.STELLARIS.state.targetSystemId)).toBe('HELIOS');
  await page.evaluate(() => window.STELLARIS.engageHyperdrive());
  await step(page, 9);
  await shot(page, '07-hyperspace');
  await step(page, 14);
  const s = await page.evaluate(() => ({ sys: window.STELLARIS.state.currentSystemId, stage: window.STELLARIS.state.hsStage, step: window.STELLARIS.missions.run.st.step.do, station: !!window.STELLARIS.missions.live.ents.amber }));
  expect(s).toEqual({ sys: 'HELIOS', stage: 0, step: 'dock', station: true });
  await step(page, 1);
  await shot(page, '08-helios-arrival');
  expect(errors).toEqual([]);
});

test('combat only when the mission calls for it: defending Vulcan relay', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await manual(page);
  await launch(page);
  await page.evaluate(() => {
    const S = window.STELLARIS;
    S.loadStarSystem('VULCAN');
    S.state.shipPos.set(0, 0, 80);
    S.missions.start('m8');
  });
  await step(page, 0.5);
  await teleport(page, { x: -40, y: 12, z: 290 });
  await step(page, 0.5);
  expect(await page.evaluate(() => window.STELLARIS.missions.run.st.step.do)).toBe('fight');
  await step(page, 3);
  expect(await page.evaluate(() => window.STELLARIS.missions.live.raiders.length)).toBe(3);
  await page.evaluate(() => { window.STELLARIS.state.keys.Space = true; });
  await step(page, 1);
  expect(await page.evaluate(() => window.STELLARIS.missions.live.bolts.filter((b) => !b.enemy).length)).toBeGreaterThan(0);
  await step(page, 4);
  await shot(page, '09-combat');
  await page.evaluate(() => { window.STELLARIS.state.keys.Space = false; });
  // Destroy the wave: each raider explodes and the next wave follows
  await page.evaluate(() => { for (const r of window.STELLARIS.missions.live.raiders) r.hp = 0.5; });
  await page.evaluate(() => {
    const M = window.STELLARIS.missions, S = window.STELLARIS;
    for (const r of [...M.live.raiders]) { const me = { x: S.state.shipPos.x + S.originShift.x, y: S.state.shipPos.y + S.originShift.y, z: S.state.shipPos.z + S.originShift.z }; r.p = { x: me.x, y: me.y, z: me.z - 1.5 }; r.v = { x: 0, y: 0, z: 0 }; }
    S.state.shipQuat.set(0, 0, 0, 1); S.state.shipEuler.set(0, 0, 0);
  });
  await page.evaluate(() => { window.STELLARIS.state.keys.Space = true; });
  await step(page, 0.6);
  await page.evaluate(() => { window.STELLARIS.state.keys.Space = false; });
  expect(await page.evaluate(() => window.STELLARIS.missions.live.raiders.length)).toBeLessThan(3);
  expect(await page.evaluate(() => window.STELLARIS.missions.run.m && window.STELLARIS.missions.run.m.id)).toBe('m8');
  expect(errors).toEqual([]);
});

test('The Long Quiet: the decision at the Sanctum, its branch, and free flight after the campaign', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await manual(page);
  await launch(page);
  await page.evaluate(() => { const S = window.STELLARIS; S.loadStarSystem('AETHERIA'); S.missions.start('m9'); });
  await step(page, 0.5);
  expect(await page.evaluate(() => window.STELLARIS.missions.run.st.step.do)).toBe('rings');
  // through the Concord Gate, slowly (at rest here)
  await teleport(page, { x: 0, y: 10, z: 298 });
  await step(page, 0.2);
  await teleport(page, { x: 0, y: 10, z: 302 });
  await step(page, 0.2);
  expect(await page.evaluate(() => window.STELLARIS.missions.run.st.step.do)).toBe('dock');
  await step(page, 0.5);
  await shot(page, '09b-sanctum');
  const dp = await page.evaluate(() => { const M = window.STELLARIS.missions; return M.dockPoint(M.live.ents.sanctum); });
  await teleport(page, dp);
  await step(page, 9);
  // Keeper Orra and the Cinder talk; Enter skips lines
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Enter'); await step(page, 0.5); }
  await step(page, 3);
  await expect(page.locator('#ms-choice')).toHaveClass(/open/, LONG);
  await page.screenshot({ path: 'shots/09c-decision.png' });
  await page.keyboard.press('Digit2');
  await expect(page.locator('#ms-choice')).not.toHaveClass(/open/);
  await step(page, 0.5);
  expect(await page.evaluate(() => ({ step: window.STELLARIS.missions.run.st.step.do, finale: window.STELLARIS.missions.finale }))).toEqual({ step: 'hold', finale: 'truce' });
  // hold beside the dead relay while the Reach relight it
  const relay = await page.evaluate(() => window.STELLARIS.missions.live.ents.deadrelay.p);
  await teleport(page, { x: relay.x, y: relay.y + 1.5, z: relay.z - 1.5 });
  await step(page, 7);
  for (let i = 0; i < 8; i++) { await page.keyboard.press('Enter'); await step(page, 0.5); }
  await step(page, 4);
  await expect(page.locator('#ms-crawl')).toBeVisible(LONG);
  await expect(page.locator('#ms-crawl')).toContainText('good kind');
  const r = await page.evaluate(() => { const M = window.STELLARIS.missions; return { active: !!M.run.m, done: M.progress.isDone('m9'), free: M.freeFlight, finale: M.finale }; });
  expect(r).toEqual({ active: false, done: true, free: true, finale: 'truce' });
  await page.keyboard.press('Enter');
  expect(errors).toEqual([]);
});

test('flight physics: Newtonian drift, strafing and the brake', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await manual(page);
  await launch(page);
  const speed = () => page.evaluate(() => window.STELLARIS.state.shipVel.length());
  // well above the asteroid belt, nose pointing down -Z, so nothing gets in the way
  await teleport(page, { x: 0, y: 250, z: 300 });
  await page.evaluate(() => { const S = window.STELLARIS; S.state.shipQuat.set(0, 0, 0, 1); S.state.shipEuler.set(0, 0, 0); });
  // assist on: let go of the throttle and the ship settles
  await page.evaluate(() => { window.STELLARIS.state.throttle = 0.6; });
  await step(page, 2);
  const cruising = await speed();
  expect(cruising).toBeGreaterThan(0.5);
  await page.evaluate(() => { window.STELLARIS.state.throttle = 0; });
  await step(page, 3);
  expect(await speed()).toBeLessThan(cruising * 0.3);
  // assist off: thrust, cut the engine, and the ship keeps drifting
  await page.evaluate(() => { const S = window.STELLARIS; S.toggleFlightAssist(); S.state.throttle = 0.5; });
  await step(page, 1);
  const thrusting = await speed();
  await page.evaluate(() => { window.STELLARIS.state.throttle = 0; });
  await step(page, 2);
  expect(await speed()).toBeGreaterThan(thrusting * 0.8);
  // B is the retro brake
  await page.evaluate(() => { window.STELLARIS.state.keys.KeyB = true; });
  await step(page, 3);
  await page.evaluate(() => { window.STELLARIS.state.keys.KeyB = false; });
  expect(await speed()).toBeLessThan(thrusting * 0.5);
  // X strafes to the right of the nose
  await page.evaluate(() => { const S = window.STELLARIS; S.state.shipVel.set(0, 0, 0); S.state.keys.KeyX = true; });
  await step(page, 1);
  const lateral = await page.evaluate(() => { const S = window.STELLARIS, r = new window.THREE.Vector3(1, 0, 0).applyQuaternion(S.state.shipQuat); const v = S.state.shipVel; S.state.keys.KeyX = false; return v.x * r.x + v.y * r.y + v.z * r.z; });
  expect(lateral).toBeGreaterThan(0.2);
  await shot(page, '10-assist-off');
  expect(errors).toEqual([]);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('hangar and a mission on a phone-sized screen', async ({ page }) => {
    const errors = watchErrors(page);
    await boot(page);
    await page.screenshot({ path: 'shots/11-phone-hangar.png' });
    await manual(page);
    await launch(page);
    await page.evaluate(() => window.STELLARIS.missions.start('m1'));
    await step(page, 1);
    await expect(page.locator('#ms-track')).toBeVisible();
    await shot(page, '12-phone-flight');
    expect(errors).toEqual([]);
  });
});

test.describe('robustness', () => {
  // Saves from older versions, hand edits and half-written values must never stop the boot.
  const CORRUPT = {
    'builds is an object': { stellaris_saved_builds_v1: '{}' },
    'builds hold null': { stellaris_saved_builds_v1: '[null, 3, "x"]' },
    'builds are not JSON': { stellaris_saved_builds_v1: '{{{' },
    'config is null': { stellaris_active_config_v1: 'null' },
    'config has markup and a huge name': { stellaris_active_config_v1: JSON.stringify({ shipName: '<img src=x onerror="window.__xss=1">' + 'W'.repeat(4000), shipClass: '<b>', primaryColor: 'red;}' }) },
    'settings are garbage': { 'stellaris.settings.v1': '{"quality":{},"uiScale":"abc","hudMode":42}' },
    'campaign is garbage': { 'stellaris.campaign.v1': '{"done":"x","credits":"lots","seenCrawl":"yes"}' },
  };
  for (const [name, store] of Object.entries(CORRUPT)) {
    test(`boots cleanly when ${name}`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.addInitScript((store) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.clear();
        for (const [k, v] of Object.entries(store)) localStorage.setItem(k, v);
      }, store);
      await page.goto('/', { waitUntil: 'commit' });
      await page.waitForFunction(() => window.STELLARIS && window.STELLARIS.missions, null, LONG);
      const r = await page.evaluate(async () => {
        const S = window.STELLARIS, f = () => S.renderer.diagnostics().renderer.frames, f0 = f();
        await new Promise((res) => setTimeout(res, 1500));
        const c = S.state.shipConfig;
        return { advanced: f() > f0, overlay: !!document.querySelector('.glh-title'), xss: window.__xss || 0, nameLen: c.shipName.length, cls: c.shipClass, builds: Array.isArray(S.state.savedBuilds) };
      });
      expect(r).toMatchObject({ advanced: true, overlay: false, xss: 0, builds: true });
      expect(r.nameLen).toBeLessThanOrEqual(24);
      expect(errors).toEqual([]);
    });
  }

  test('a throwing hook is logged once and the frame loop keeps rendering', async ({ page }) => {
    await boot(page);
    await manual(page);
    const r = await page.evaluate(() => {
      const S = window.STELLARIS, f = () => S.renderer.diagnostics().renderer.frames;
      let good = 0;
      S.hooks.update.push(function throwsInTest() { throw new Error('test hook failure'); });
      S.hooks.update.push(() => { good++; });
      const f0 = f();
      for (let i = 0; i < 5; i++) window.__frame();
      return { frames: f() - f0, good, overlay: !!document.querySelector('.glh-title') };
    });
    expect(r).toEqual({ frames: 5, good: 5, overlay: false });
  });

  test('a boot exception shows the diagnostics overlay instead of a black screen', async ({ page }) => {
    await page.addInitScript(() => { window.requestAnimationFrame = () => { throw new Error('test boot failure'); }; });
    await page.goto('/', { waitUntil: 'commit' });
    await expect(page.locator('.glh-title')).toHaveText(/script error/i, LONG);
    await expect(page.locator('.glh-actions button').first()).toHaveText('Reset saved data');
  });
});
