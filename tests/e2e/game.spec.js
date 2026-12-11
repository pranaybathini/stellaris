// End-to-end checks in a real Chromium: boot, hangar, galaxy map, hyperspace, combat, game over, touch.
// Screenshots go to shots/ so CI can publish them without artifact storage.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';

fs.mkdirSync('shots', { recursive: true });
const shot = (page, name) => page.screenshot({ path: `shots/${name}.png` });

/** Collect page errors so every test can assert the console stayed clean. */
function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/favicon|GPU stall|WebGL-|GL Driver Message/i.test(t)) return;
    errors.push(`console: ${t}`);
  });
  return errors;
}

// CI renders in software, so game time runs slower than the wall clock: waits are generous.
const LONG = { timeout: 120_000 };
test.setTimeout(300_000);
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    if (!localStorage.getItem('stellaris.settings.v1')) localStorage.setItem('stellaris.settings.v1', JSON.stringify({ quality: 'medium' }));
  });
});

async function boot(page) {
  await page.goto('/', { waitUntil: 'commit' });
  await page.waitForFunction(() => window.STELLARIS && window.STELLARIS.state().frames > 5, null, LONG);
}
const waitMode = (page, m) => page.waitForFunction((m) => window.STELLARIS.state().mode === m, m, LONG);
const waitGame = (page, fn, arg) => page.waitForFunction(fn, arg, LONG);

/**
 * Click a menu button with a real mouse press at its centre, logging where the browser delivered the events.
 * Playwright's own click retries while it thinks another element covers the button; this shows what really happens.
 */
async function tap(page, sel) {
  const el = page.locator(sel);
  await el.waitFor({ state: 'visible', ...LONG });
  const b = await el.boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  const top = await page.evaluate(([x, y]) => {
    window.__ev = [];
    for (const t of ['pointerdown', 'mousedown', 'click']) {
      addEventListener(t, (e) => window.__ev.push(`${t}:${e.target.id || e.target.className}@${Math.round(e.clientX)},${Math.round(e.clientY)}`), { capture: true, once: true });
    }
    const h = document.elementFromPoint(x, y);
    return h && (h.id || h.className);
  }, [x, y]);
  await page.mouse.click(x, y);
  console.log('tap', sel, 'top:', top, 'events:', await page.evaluate(() => window.__ev.join(' | ')));
}

const state = (page) => page.evaluate(() => window.STELLARIS.state());
const mode = async (page) => (await state(page)).mode;

test('boots to the title screen and renders frames', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await expect(page.locator('#scr-title')).toHaveClass(/active/);
  await expect(page.locator('#btn-play')).toBeVisible();
  const s1 = await state(page);
  await page.waitForTimeout(1500);
  const s2 = await state(page);
  expect(s2.frames).toBeGreaterThan(s1.frames);
  await shot(page, '01-title');
  expect(errors).toEqual([]);
});

test('hangar: change class, livery and modules', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await page.click('#btn-hangar');
  await expect(page.locator('#scr-hangar')).toHaveClass(/active/);
  await page.waitForTimeout(800);
  await shot(page, '02-hangar-default');
  await page.click('#h-classes button[data-class="TITAN"]');
  await expect(page.locator('#h-mass')).toContainText('T');
  await page.click('#h-tabs button[data-tab="paint"]');
  await page.click('#h-tab-paint button[data-val="crimson"]');
  await page.click('#h-tabs button[data-tab="engines"]');
  await page.click('#h-tab-engines button[data-val="ring_drive"]');
  await page.click('#h-tabs button[data-tab="hull"]');
  await page.click('#h-tab-hull button[data-val="laser_pods"]');
  await page.waitForTimeout(600);
  const cfg = await page.evaluate(() => window.STELLARIS.game.config);
  expect(cfg.shipClass).toBe('TITAN');
  expect(cfg.engineType).toBe('ring_drive');
  expect(cfg.wingtipStyle).toBe('laser_pods');
  await expect(page.locator('#h-stats')).toContainText('4 x');
  await page.click('#h-thrust');
  await page.waitForTimeout(500);
  await shot(page, '03-hangar-titan');
  // The build survives a reload.
  await page.reload();
  await page.waitForFunction(() => window.STELLARIS && window.STELLARIS.game.config.shipClass === 'TITAN', null, LONG);
  expect(errors).toEqual([]);
});

test('galaxy map and hyperspace jump into a sector', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await page.click('#btn-play');
  await expect(page.locator('#scr-map')).toHaveClass(/active/);
  await expect(page.locator('#m-name')).toHaveText('SOLARIS PRIME');
  await page.waitForTimeout(500);
  await shot(page, '04-galaxy-map');
  await page.click('#m-jump');
  expect(await mode(page)).toBe('hyper');
  await expect(page.locator('#hyper-banner')).toBeVisible();
  await waitGame(page, () => window.STELLARIS.game.hyperT > 2.8);
  await shot(page, '05-hyper-charge');
  await waitGame(page, () => window.STELLARIS.game.hyperT > 5.6);
  await shot(page, '06-hyper-tunnel');
  await waitMode(page, 'combat');
  await waitGame(page, () => window.STELLARIS.game.elapsed > 1.5);
  await shot(page, '07-sector-arrival');
  expect(errors).toEqual([]);
});

test('combat: guns fire, missiles lock, waves clear and the next systems unlock', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await page.evaluate(() => { window.STELLARIS.startSector('SOLARIS'); window.STELLARIS.godMode(true); });
  await expect(page.locator('#hud')).toBeVisible();
  // First wave arrives after the intro.
  await waitGame(page, () => window.STELLARIS.state().enemies > 0);
  await page.keyboard.down('Space');
  await waitGame(page, () => window.STELLARIS.state().shots > 5);
  await shot(page, '08a-combat-guns');
  await page.keyboard.up('Space');
  let s = await state(page);
  expect(s.shots).toBeGreaterThan(5);
  // Point the nose at the target so the missile lock can finish, then fire one.
  // Hold a hostile in front of the nose so the missile lock can finish, then fire one.
  await page.waitForFunction(() => {
    const g = window.STELLARIS.game, p = g.player, e = (p.target && p.target.alive) ? p.target : g.enemies.list.find((x) => x.alive);
    if (!e) return false;
    e.pos.copy(p.pos).addScaledVector(p.fwd, 160);
    e.vel.set(0, 0, 0);
    p.target = e;
    return p.locked;
  }, null, { timeout: 120_000, polling: 50 });
  await shot(page, '08-combat-lock');
  const before = (await state(page)).player.missiles;
  await page.keyboard.press('KeyF');
  await waitGame(page, (n) => window.STELLARIS.state().player.missiles === n, before - 1);
  await waitGame(page, (t) => window.STELLARIS.game.elapsed > t, (await page.evaluate(() => window.STELLARIS.game.elapsed)) + 0.6);
  await shot(page, '09-combat-missile');
  // Clear the remaining waves.
  for (let i = 0; i < 150 && (await mode(page)) === 'combat'; i++) {
    await page.evaluate(() => window.STELLARIS.killAll());
    await page.waitForTimeout(1000);
  }
  await expect(page.locator('#scr-debrief')).toHaveClass(/active/, LONG);
  await shot(page, '10-debrief');
  const progress = await page.evaluate(() => window.STELLARIS.game.progress);
  expect(progress.cleared.SOLARIS).toBeTruthy();
  expect(progress.unlocked).toEqual(expect.arrayContaining(['HELIOS', 'PROXIMA']));
  s = await state(page);
  expect(s.kills).toBeGreaterThanOrEqual(10);
  expect(errors).toEqual([]);
});

test('losing the ship shows game over and retry restarts the sector', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await page.evaluate(() => window.STELLARIS.startSector('SOLARIS'));
  await page.evaluate(() => { const g = window.STELLARIS.game; g.damagePlayer(10_000, g.player.pos.clone()); });
  await expect(page.locator('#scr-gameover')).toHaveClass(/active/, LONG);
  await shot(page, '11-game-over');
  await tap(page, '#go-retry');
  await waitGame(page, () => { const s = window.STELLARIS.state(); return s.mode === 'combat' && s.player.alive; });
  expect(errors).toEqual([]);
});

test('pause menu and settings', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await page.evaluate(() => window.STELLARIS.startSector('SOLARIS'));
  await page.keyboard.press('Escape');
  await expect(page.locator('#scr-pause')).toHaveClass(/active/);
  await shot(page, '14-pause');
  // Diagnostics for the hit test: what sits at the centre of the Settings button.
  console.log('pause hit test', await page.evaluate(() => {
    const b = document.getElementById('p-settings').getBoundingClientRect();
    const x = b.left + b.width / 2, y = b.top + b.height / 2;
    return JSON.stringify({ rect: [b.left, b.top, b.width, b.height], stack: document.elementsFromPoint(x, y).slice(0, 5).map((e) => e.id || e.className || e.tagName),
      inner: [innerWidth, innerHeight], paused: window.STELLARIS.state().paused });
  }));
  await tap(page, '#p-settings');
  await tap(page, '#s-quality button[data-q="low"]');
  await tap(page, '#s-fps');
  await tap(page, '#s-close');
  expect((await state(page)).quality).toBe('low');
  await tap(page, '#p-resume');
  expect((await state(page)).paused).toBe(false);
  await expect(page.locator('#perf')).toBeVisible();
  expect(errors).toEqual([]);
});

test('phone layout shows touch controls', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = watchErrors(page);
  await boot(page);
  await shot(page, '12-phone-title');
  await page.evaluate(() => window.STELLARIS.startSector('SOLARIS'));
  await expect(page.locator('#touch')).toBeVisible();
  await waitGame(page, () => window.STELLARIS.state().enemies > 0);
  await page.waitForTimeout(3000);
  await shot(page, '13-phone-combat');
  await ctx.close();
  expect(errors).toEqual([]);
});
