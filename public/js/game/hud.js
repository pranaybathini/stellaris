// Flight HUD: per-frame canvas instruments plus the 10 Hz DOM instrument panels, and canvas resizing.
// Reads state.flight (owned by the flight integration) through hud-flight.js; with no live flight it draws only the
// boresight and the legacy body markers. HUD mode (CINEMATIC / FLIGHT / SIMULATION) comes from state.settings.
import { camera, galCanvas, hooks, hudCanvas, hudCtx, renderer, state } from './core.js';
import { currentSystem3D } from './state.js';
import { ap } from './nav.js';
import { flightView } from './hud-flight.js';
import { updateHudPanels, hideHudPanels, initHudPanels, farFromBody } from './hud-panels.js';
import { showLandingCard, hideTransientHud } from './hud-toast.js';
import { fmtDistance } from './hud-format.js';
import { runHooks } from './loop.js';
import { onSettingsChange } from './settings.js';
import { installKeyRouter } from './input-router.js';
import { nearestDock, DOCK_RANGE_M } from './hud-dock.js';
import {
  pal, readPalette, drawBoresight, drawHeadingTape, projectDir, projectPoint, drawPrograde, drawRetrograde, drawTarget,
  drawEdgeCaret, drawBodyMarker,
} from './hud-canvas.js';

let dpr = 1, cssW = 0, cssH = 0;
const MPU = 100; // metres per render unit
const root = () => document.documentElement;

/** Mirror state.mode on <html data-mode> so CSS can lay out per mode (setMode is called from many places). */
function syncMode() {
  const r = root();
  if (r.dataset.mode !== state.mode) r.dataset.mode = state.mode;
}

function hudMode() { return (state.settings && state.settings.hudMode) || 'FLIGHT'; }
function uiScale() { return (state.settings && state.settings.uiScale) || 1; }

// Render 2D Flight & Hyperspace HUD (called every frame by the loop)
export function renderFlightHUD(time) {
  syncMode();
  const ctx = hudCtx;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, hudCanvas.width, hudCanvas.height);
  const photo = state.flight && state.flight.camera && state.flight.camera.hudHidden;
  document.body.classList.toggle('photo-mode', !!photo);
  if ((state.mode !== 'flight' && state.mode !== 'hyperspace') || photo) {
    hideHudPanels();
    if (state.mode !== 'flight' && state.mode !== 'hyperspace') hideTransientHud();
    return;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = cssW || window.innerWidth, h = cssH || window.innerHeight;

  // A failing instrument hides itself and logs once; the rest of the HUD keeps drawing.
  let v = null;
  try { v = updateDom(time); } catch (e) { warnOnce('dom', e); hideHudPanels(); }
  try { drawInstruments(ctx, w, h, time, v); } catch (e) { warnOnce('canvas', e); }
  try { watchTouchdown(); } catch (e) { warnOnce('landing card', e); }
  runHooks(hooks.hud, 'hud', ctx, w, h, time);
}

const _warned = new Set();
function warnOnce(part, e) { if (!_warned.has(part)) { _warned.add(part); console.warn(`[hud] ${part} failed`, e); } }

/** Flight view model for this frame and the 10 Hz DOM panels. */
function updateDom(time) {
  const mode = hudMode();
  const v = flightView(state.flight, mode);
  if (v) v.docking = dockingActivity();
  root().classList.toggle('has-flight', !!v);
  if (v && state.mode === 'flight' && state.hsStage === 0) updateHudPanels(v, performance.now(), mode);
  else hideHudPanels();
  return v;
}

/** Docking readout while approaching a station port: closing on one within DOCK_RANGE_M, or holding inside 300 m. */
function dockingActivity() {
  const st = currentSystem3D && currentSystem3D.userData.stations;
  if (!st || (ap && ap.on)) return null;
  const d = nearestDock(st, state.shipPos, state.shipVel, state.shipQuat, DOCK_RANGE_M);
  // Only while the nose points at the port: sitting in the launch bay or flying past is not a docking approach.
  return d && d.alignDeg < 90 && (d.closingSpeed > 0.5 || (d.distanceM < 300 && d.closingSpeed > -1)) ? d : null;
}

// Landing grade card: shown once per touchdown counted by the sim.
let _tdSim = null, _tdCount = 0;
function watchTouchdown() {
  const sim = state.flight && state.flight.active ? state.flight.sim : null;
  if (!sim || !sim.state) { _tdSim = null; return; }
  const n = sim.state.touchdowns | 0;
  if (sim !== _tdSim) { _tdSim = sim; _tdCount = n; return; }
  if (n > _tdCount) { _tdCount = n; if (state.mode === 'flight') showLandingCard(sim.landingReport); }
}

/** Camera modes in which the screen centre is not where the nose points: no boresight or flight-path markers. */
const DETACHED_CAMS = new Set(['ORBIT', 'CINEMATIC']);

function drawInstruments(ctx, w, h, time, v) {
  const mode = hudMode(), s = uiScale(), cx = w / 2, cy = h / 2;
  if (mode === 'CINEMATIC') return; // warnings stay in the DOM layer; nothing on the canvas
  const cam = state.flight && state.flight.camera && state.flight.camera.mode;
  const detached = DETACHED_CAMS.has(cam);

  if (!detached) drawBoresight(ctx, cx, cy, s);
  if (state.hsStage >= 1 && state.hsStage <= 6) drawJumpRings(ctx, cx, cy, time, s);
  if (state.hsStage !== 0) return;

  beginLabels(w, h, s);
  let targetName = '';
  if (v) {
    const far = farFromBody(v);
    const tapeW = w < 440 ? 180 : w < 600 ? 220 : 300;
    drawHeadingTape(ctx, cx, 20 * s, v.heading, far ? NaN : v.pitch, s, tapeW);
    reserve(cx - tapeW * s / 2, 0, cx + tapeW * s / 2, 66 * s);
    const fast = Number.isFinite(v.speed) && Math.abs(v.speed) > 0.5;
    if (fast && v.prograde && !detached) {
      const p = projectDir(camera, v.prograde, w, h, 48);
      if (p.on) drawPrograde(ctx, p.x, p.y, s); else drawEdgeCaret(ctx, p, s, 'PRO');
    }
    if (fast && v.retrograde && !detached) {
      const p = projectDir(camera, v.retrograde, w, h, 48);
      if (p.on) drawRetrograde(ctx, p.x, p.y, s); // off screen it would only repeat the prograde caret
    }
    if (v.target && Array.isArray(v.target.bearing)) {
      targetName = cleanName(v.target.name || '');
      const p = projectDir(camera, v.target.bearing, w, h, 56);
      if (p.on) drawTargetLabelled(ctx, p.x, p.y, s, v.target);
      else drawEdgeCaret(ctx, p, s, (v.target.name || 'TARGET').toUpperCase());
    }
  }
  drawBodies(ctx, w, h, s, !!v, targetName);
  if (!v) drawNoSimNotes(ctx, w, h, cx, cy, s);
}

// Hyperspace alignment rings (stages 1-6): static with reduced motion, slow contraction otherwise.
function drawJumpRings(ctx, cx, cy, time, s) {
  const still = state.settings && state.settings.reducedMotion;
  ctx.save();
  ctx.strokeStyle = state.hsStage <= 3 ? pal.caution : pal.nav;
  ctx.lineWidth = 1.25;
  for (let i = 1; i <= 3; i++) {
    const rad = still ? 50 * i : 50 * i - ((time * 30) % 50);
    ctx.globalAlpha = 0.25 + 0.15 * i;
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(12, rad) * s, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}

// ---------------------------------------------------------------- label layout
// Screen rectangles already taken this frame: the DOM readouts (re-measured at most 4x a second), the heading tape,
// the target marker, and every label drawn so far. A body label that would land on any of them is not drawn (the
// corner ticks still are, unless they too sit on a readout). Priority: the target first, then nearest bodies.
const MAX_RECTS = 48;
const _rects = Array.from({ length: MAX_RECTS }, () => ({ x0: 0, y0: 0, x1: 0, y1: 0 }));
let _nRects = 0, _nDom = 0, _domAt = -1e9, _domW = 0, _domH = 0;
const DOM_IDS = ['hud-spd', 'hud-alt', 'hud-sys', 'hud-sim', 'hud-cruise', 'hud-landing', 'hud-dock', 'hud-target', 'hud-warn', 'hud-toast', 'hud-landcard'];
const _domEls = [];

function reserve(x0, y0, x1, y1) {
  if (_nRects >= MAX_RECTS) return;
  const r = _rects[_nRects++]; r.x0 = x0; r.y0 = y0; r.x1 = x1; r.y1 = y1;
}
function hits(x0, y0, x1, y1, from = 0) {
  for (let i = from; i < _nRects; i++) { const r = _rects[i]; if (x0 < r.x1 && x1 > r.x0 && y0 < r.y1 && y1 > r.y0) return true; }
  return false;
}
function beginLabels(w, h) {
  const now = performance.now();
  if (now - _domAt > 250 || w !== _domW || h !== _domH) {
    _domAt = now; _domW = w; _domH = h; _nRects = 0;
    for (let i = 0; i < DOM_IDS.length; i++) {
      let el = _domEls[i];
      if (!el || !el.isConnected) el = _domEls[i] = document.getElementById(DOM_IDS[i]);
      if (!el || el.hidden) continue;
      const b = el.getBoundingClientRect();
      if (b.width > 0 && b.height > 0) reserve(b.left - 4, b.top - 4, b.right + 4, b.bottom + 4);
    }
    _nDom = _nRects;
  }
  _nRects = _nDom;
}
/** The target bracket stays where the target is; its label goes right, left or above, whichever is clear of the readouts. */
function drawTargetLabelled(ctx, x, y, s, T) {
  const r = 14 * s, name = T.name || 'TARGET', lw = textW(Math.max(name.length, 9), s, 11), lh = 26 * s;
  reserve(x - r - 2, y - r - 2, x + r + 2, y + r + 2);
  let side = 'none';
  if (!hits(x + r + 4 * s, y - 13 * s, x + r + 8 * s + lw, y - 13 * s + lh)) { side = 'right'; reserve(x + r + 4 * s, y - 13 * s, x + r + 8 * s + lw, y - 13 * s + lh); }
  else if (!hits(x - r - 8 * s - lw, y - 13 * s, x - r - 4 * s, y - 13 * s + lh)) { side = 'left'; reserve(x - r - 8 * s - lw, y - 13 * s, x - r - 4 * s, y - 13 * s + lh); }
  else if (!hits(x - lw / 2, y - r - 30 * s, x + lw / 2, y - r - 2 * s)) { side = 'above'; reserve(x - lw / 2, y - r - 30 * s, x + lw / 2, y - r - 2 * s); }
  drawTarget(ctx, x, y, s, name, T.distanceM, side); // 'none': the TARGET panel already names it
}

/** Width of `n` monospace characters at `px` CSS pixels (Geist Mono advance is 0.6 em). */
const textW = (n, s, px = 10) => n * px * 0.62 * s;
const cleanName = (n) => String(n).replace(/\s*\(.*\)$/, '').trim();

const MAX_BODIES = 64;
const _cand = Array.from({ length: MAX_BODIES }, () => ({ x: 0, y: 0, d: 0, name: '', star: false }));
const byDist = (a, b) => a.d - b.d;
const _order = [];

// Celestial bodies of the current system: corner-tick markers with name and surface distance.
function drawBodies(ctx, w, h, s, live, targetName) {
  if (!currentSystem3D) return;
  const celestials = currentSystem3D.userData.celestials || [];
  let nearestDist = Infinity, n = 0;
  for (let i = 0; i < celestials.length && n < MAX_BODIES; i++) {
    const obj = celestials[i], wp = obj.position;
    const dist = Math.max(0, wp.distanceTo(state.shipPos) - (obj.userData.radius || 0));
    if (dist < nearestDist) nearestDist = dist;
    const p = projectPoint(camera, wp.x, wp.y, wp.z, w, h, 48);
    if (!p.on) continue;
    const c = _cand[n++]; c.x = p.x; c.y = p.y; c.d = dist; c.name = cleanName(obj.userData.name || ''); c.star = obj.userData.kind === 'STAR';
  }
  _order.length = 0;
  for (let i = 0; i < n; i++) _order.push(_cand[i]);
  _order.sort(byDist);
  const tn = targetName.toUpperCase();
  for (let i = 0; i < _order.length; i++) {
    const c = _order[i], r = 10 * s;
    if (overDom(c.x, c.y, r)) continue;
    if (tn && c.name.toUpperCase() === tn) continue; // the target marker already names it
    const [dv, du] = fmtDistance(c.d * MPU);
    const label = du ? dv + ' ' + du : dv;
    const lw = textW(Math.max(c.name.length, label.length), s);
    const x0 = c.x - r, y0 = c.y - r - 2 * s, x1 = c.x + r + 5 * s + lw, y1 = c.y + Math.max(r, 13 * s);
    if (hits(x0, y0, x1, y1)) { drawBodyMarker(ctx, c.x, c.y, s, null, null, c.star); reserve(c.x - r, c.y - r, c.x + r, c.y + r); continue; }
    drawBodyMarker(ctx, c.x, c.y, s, c.name, label, c.star);
    reserve(x0, y0, x1, y1);
  }
  if (!live && isFinite(nearestDist)) {
    const el = document.getElementById('hud-nearest-dist');
    if (el) { const [dv, du] = fmtDistance(nearestDist * MPU); el.textContent = dv + ' ' + du; }
  }
}
/** True when the marker itself would sit on a DOM readout (then nothing is drawn for that body). */
function overDom(x, y, r) {
  for (let i = 0; i < _nDom; i++) { const q = _rects[i]; if (x - r < q.x1 && x + r > q.x0 && y - r < q.y1 && y + r > q.y0) return true; }
  return false;
}

// Without a live flight sim (only before the sim has started): velocity marker from the ship state and the FA note.
function drawNoSimNotes(ctx, w, h, cx, cy, s) {
  const V = state.shipVel, sp = V.length();
  if (sp > 0.3 && !ap.on) {
    const p = projectDir(camera, [V.x / sp, V.y / sp, V.z / sp], w, h, 48);
    if (p.on) drawPrograde(ctx, p.x, p.y, s);
  }
  if (!state.flightAssist) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.85)'; ctx.shadowBlur = 2; ctx.textAlign = 'center';
    ctx.font = `500 ${11 * s}px ${pal.mono}`;
    ctx.fillStyle = pal.caution; ctx.fillText('\u25B2 FLIGHT ASSIST OFF', cx, cy + 48 * s);
    ctx.restore();
  }
}

// Resize Handler
export function resizeCanvases() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();

  // The HUD canvas is backed at device resolution (capped at 2x) for crisp text; drawing stays in CSS pixels.
  dpr = Math.min(2, window.devicePixelRatio || 1);
  cssW = w; cssH = h;
  hudCanvas.width = Math.round(w * dpr);
  hudCanvas.height = Math.round(h * dpr);

  const galRect = galCanvas.parentElement.getBoundingClientRect();
  if (galRect.width > 0 && galRect.height > 0) {
    galCanvas.width = galRect.width;
    galCanvas.height = galRect.height;
  }
}

// DOM insertion and listeners for this section, run once by main.js at boot.
export function initHud() {
  // The key router must be the first window capture listener (before initNav's flight keys), and initHud is the
  // first init main.js runs. Until settings load it routes nothing (default bindings are the identity).
  installKeyRouter(window, state);
  window.addEventListener('resize', resizeCanvases);
  initHudPanels();
  readPalette();
  onSettingsChange((s, changed) => { if (changed.includes('colourblind')) readPalette(); });
  syncMode();
  // React to mode changes immediately, not only on the next rendered frame.
  const ws = document.querySelector('.workspace-area');
  if (ws && 'MutationObserver' in window) new MutationObserver(syncMode).observe(ws, { subtree: true, attributes: true, attributeFilter: ['class'] });
}

