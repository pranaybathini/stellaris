// Frame-rate benchmark: the original simulator against the new game, same browser, same window.
// Measures real frame intervals, JavaScript time per frame (inside requestAnimationFrame callbacks)
// and WebGL draw calls per frame. Prints JSON and, on GitHub Actions, a table in the job summary.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { chromiumArgs } from '../playwright.config.js';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173';
const LEGACY = 'file://' + path.resolve('legacy/stellaris_simulator_mach3.html');
const WARMUP = Number(process.env.WARMUP_MS || 3000);
const MEASURE = Number(process.env.MEASURE_MS || 10000);

// Injected before any page script runs.
const probe = () => {
  const P = (window.__perf = { t: -1, js: 0, draws: 0, frames: [], on: false, first: 0 });
  const raf = window.requestAnimationFrame.bind(window);
  const flush = (t) => {
    if (P.t >= 0 && P.on) P.frames.push({ t: P.t, js: P.js, draws: P.draws });
    P.t = t; P.js = 0; P.draws = 0;
  };
  window.requestAnimationFrame = (cb) => raf((t) => {
    if (t !== P.t) flush(t);
    const s = performance.now();
    if (!P.first) P.first = s;
    try { cb(t); } finally { P.js += performance.now() - s; }
  });
  for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!C) continue;
    for (const fn of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) {
      const orig = C.prototype[fn];
      if (!orig) continue;
      C.prototype[fn] = function (...a) { P.draws++; return orig.apply(this, a); };
    }
  }
};

function summarise(frames, heapMB) {
  // Too few frames for intervals: report the bare rate so the row still says something.
  if (frames.length < 3) return { fps: +(frames.length / (MEASURE / 1000)).toFixed(2), frames: frames.length };
  const iv = [];
  for (let i = 1; i < frames.length; i++) iv.push(frames[i].t - frames[i - 1].t);
  const sorted = [...iv].sort((a, b) => a - b);
  const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  const secs = (frames[frames.length - 1].t - frames[0].t) / 1000;
  const avg = (k) => frames.reduce((s, f) => s + f[k], 0) / frames.length;
  return {
    fps: +(iv.length / secs).toFixed(1),
    frameMsMedian: +q(0.5).toFixed(1),
    frameMsP95: +q(0.95).toFixed(1),
    jsMsPerFrame: +avg('js').toFixed(2),
    drawCallsPerFrame: Math.round(avg('draws')),
    heapGrowthMB: heapMB,
    frames: frames.length
  };
}

async function measure(browser, label, url, setup, quality) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  try {
    await ctx.addInitScript(probe);
    if (quality) await ctx.addInitScript((q) => localStorage.setItem('stellaris.settings.v1', JSON.stringify({ quality: q })), quality);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log(`[${label}] pageerror: ${e.message}`));
    page.on('console', (m) => { if (/stellaris\]/.test(m.text())) console.log(`[${label}] ${m.text()}`); });
    // Scripts run before the load event, so wait for frames instead of 'load'.
    await page.goto(url, { waitUntil: 'commit', timeout: 60000 });
    await page.waitForFunction(() => window.__perf && window.__perf.first > 0, null, { timeout: 120000 });
    const firstFrameMs = Math.round(await page.evaluate(() => window.__perf.first));
    await page.waitForTimeout(1500);
    await setup(page);
    await page.waitForTimeout(WARMUP);
    const heap0 = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : 0));
    await page.evaluate(() => { window.__perf.frames = []; window.__perf.on = true; });
    await page.waitForTimeout(MEASURE);
    const frames = await page.evaluate(() => { window.__perf.on = false; return window.__perf.frames; });
    const heap1 = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : 0));
    const extra = await page.evaluate(() => {
      const S = window.STELLARIS;
      if (!S || typeof S.state !== 'function') return {};
      const st = S.state();
      return { resolutionScale: st.resolutionScale, mode: st.mode, enemies: st.enemies, skyBakeMs: S.game.bootTimes.skyMs };
    });
    const r = { label, firstFrameMs, ...summarise(frames, +((heap1 - heap0) / 1048576).toFixed(1)), ...extra };
    console.log(JSON.stringify(r));
    return r;
  } finally {
    await ctx.close();
  }
}

// The original page's panels can sit outside the window or under its own overlays, so press its buttons directly.
const legacyClick = (p, id) => p.evaluate((id) => document.getElementById(id).click(), id);

// The original draws straight to the canvas with no post-processing, so the new game is measured on its
// Low preset (no bloom, no multisampling) for a like-for-like comparison, plus once on High for its hangar.
const hangar = async (p) => { await p.evaluate(() => window.STELLARIS.game.enterHangar()); };
const scenarios = [
  ['Original: hangar', LEGACY, async () => {}],
  ['New: hangar (Low)', BASE, hangar, 'low'],
  ['New: hangar (High, bloom + 4x MSAA)', BASE, hangar, 'high'],
  ['Original: free flight', LEGACY, async (p) => { await legacyClick(p, 'btn-launch-flight'); await p.keyboard.down('KeyW'); }],
  ['New: combat, wave 1, guns firing (Low)', BASE, async (p) => {
    await p.evaluate(() => { window.STELLARIS.startSector('SOLARIS'); window.STELLARIS.godMode(true); });
    await p.waitForFunction(() => window.STELLARIS.state().enemies > 0, null, { timeout: 240000 });
    await p.keyboard.down('Space');
  }, 'low'],
  ['Original: hyperspace jump', LEGACY, async (p) => { await legacyClick(p, 'btn-launch-flight'); await p.waitForTimeout(1500); await legacyClick(p, 'btn-engage-hyperdrive'); }],
  ['New: hyperspace jump (Low)', BASE, async (p) => { await p.evaluate(() => window.STELLARIS.jump('SOLARIS')); }, 'low']
];

const browser = await chromium.launch({ args: chromiumArgs });
const results = [];
for (const [label, url, setup, quality] of scenarios) {
  try { results.push(await measure(browser, label, url, setup, quality)); }
  catch (e) { console.log(`[${label}] failed: ${e.message}`); results.push({ label, error: e.message }); }
}
await browser.close();

const rows = results.map((r) => r.error ? `| ${r.label} | failed: ${r.error.split('\n')[0]} | | | | | |`
  : `| ${r.label} | ${r.fps} | ${r.frameMsMedian ?? '-'} / ${r.frameMsP95 ?? '-'} | ${r.jsMsPerFrame ?? '-'} | ${r.drawCallsPerFrame ?? '-'} | ${r.heapGrowthMB ?? '-'} | ${r.firstFrameMs} |`);
const md = [
  `### Frame rate, original vs new (Chromium, software WebGL on a GitHub runner, 1280x720, ${MEASURE / 1000}s each)`,
  '',
  '| Scenario | FPS | Frame ms (median / p95) | JS ms per frame | Draw calls per frame | Heap growth MB | First frame ms |',
  '|---|---|---|---|---|---|---|',
  ...rows,
  '',
  'Runners have no GPU, so absolute FPS is far below a real machine. JS time and draw calls carry over directly.'
].join('\n');
console.log('\n' + md);
fs.writeFileSync('perf-results.json', JSON.stringify(results, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
