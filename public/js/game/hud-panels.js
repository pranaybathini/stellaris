// DOM instruments of the flight HUD (markup in game.html, #flight-hud): speed, altitude, warnings, system bars,
// and the contextual landing / cruise / target panels. Written at 10 Hz at most; text only changes when it differs.
import { fmtDistance, fmtSpeed, fmtRate, fmtSigned, fmtTime, fmtPct, FAR_ALTITUDE_M } from './hud-format.js';
import { gearStatus } from './hud-flight.js';

const FADE_MS = 2000; // contextual panels stay (dimmed) this long after they stop being relevant
const PERIOD_MS = 100;
const GLYPH = { safe: '\u25CF', caution: '\u25B2', danger: '\u25C6', off: '\u25A1' };

let els = null, lastUpdate = -1e9;
const ctx = { dock: { last: -1e9, shown: false }, landing: { last: -1e9, shown: false }, cruise: { last: -1e9, shown: false }, target: { last: -1e9, shown: false } };

function cache() {
  els = {};
  for (const el of document.querySelectorAll('#flight-hud [id]')) els[el.id] = el;
  for (const el of document.querySelectorAll('#flight-hud [data-k]')) els['k:' + el.dataset.k] = el;
}

const txt = (el, s) => { if (el && el.textContent !== s) el.textContent = s; };
const show = (el, on) => { if (el && el.hidden === on) el.hidden = !on; };
const level = (el, lv) => { if (el && el.dataset.lv !== lv) el.dataset.lv = lv; };
const bar = (el, f) => { if (el) { const w = (Number.isFinite(f) ? Math.max(0, Math.min(1, f)) * 100 : 0).toFixed(1) + '%'; if (el.style.width !== w) el.style.width = w; } };
const k = (name) => els['k:' + name];
/** Write a value cell: text, a status level (colour) and a status glyph (shape) so colour is never the only cue. */
function cell(name, text, lv) {
  const el = k(name); if (!el) return;
  txt(el, lv ? GLYPH[lv] + ' ' + text : text);
  level(el, lv || '');
}
const band = (x, a, b) => (!Number.isFinite(x) ? '' : x <= a ? 'safe' : x <= b ? 'caution' : 'danger');
const dist = (m) => { const [v, u] = fmtDistance(m); return u ? v + ' ' + u : v; };
const spd = (v) => { const [a, u] = fmtSpeed(v); return a + ' ' + u; };
const rate = (v) => { const [a, u] = fmtRate(v); return a + ' ' + u; };
/** Cruise states in which normal-space readouts (STOP distance) are meaningless. */
const CRUISING = new Set(['SPOOLING', 'CRUISING', 'DECELERATING']);

/** True when the ship is far enough from the dominant body that ALT, V/S and pitch carry no information. */
export function farFromBody(v) { return !v || !Number.isFinite(v.altitude) || v.altitude > FAR_ALTITUDE_M; }

/** CLOSEST cell text: "--" when not closing (or the approach is in the past), IMPACT when the path hits the target. */
export function closestText(T) {
  if (!T) return '--';
  const closing = Number.isFinite(T.closingSpeed) && T.closingSpeed >= 0.5;
  if (!closing || !Number.isFinite(T.closestApproachM) || !(T.closestApproachT >= 0)) return '--';
  const when = fmtTime(T.closestApproachT);
  if (T.closestApproachM <= 0) return when === '--' ? 'IMPACT' : 'IMPACT in ' + when;
  return when === '--' ? dist(T.closestApproachM) : dist(T.closestApproachM) + ' in ' + when;
}

export function initHudPanels() { cache(); }

/** Hide everything (no live flight or not in flight mode). */
export function hideHudPanels() {
  if (!els) cache();
  const root = els && document.getElementById('flight-hud');
  if (root && !root.classList.contains('off')) root.classList.add('off');
  for (const key of Object.keys(ctx)) { ctx[key].shown = false; ctx[key].last = -1e9; }
}

export function updateHudPanels(v, now, hudMode) {
  if (!els) cache();
  const root = document.getElementById('flight-hud');
  if (!root) return;
  if (root.classList.contains('off')) { root.classList.remove('off'); lastUpdate = -1e9; }
  if (now - lastUpdate < PERIOD_MS) return;
  lastUpdate = now;

  // Speed block
  const [sv, su] = fmtSpeed(v.speed);
  txt(els['hud-spd-val'], sv); txt(els['hud-spd-unit'], su);
  txt(els['hud-regime'], v.regime || '');
  const thr = v.throttle;
  txt(els['hud-thr-val'], Number.isFinite(thr) ? (thr < 0 ? 'REV ' : '') + Math.round(Math.abs(thr) * 100) + '%' : '--');
  bar(els['hud-thr-bar'], Math.abs(thr));
  show(els['hud-boost'], v.boost);
  txt(els['hud-fa'], v.flightAssist ? 'FA ON' : 'FA OFF');
  level(els['hud-fa'], v.flightAssist ? 'safe' : 'caution');

  // Altitude block: altitude above the dominant body, or nothing in deep space
  // Beyond FAR_ALTITUDE_M (or with no dominant body) altitude and vertical speed are noise: show "--".
  const far = farFromBody(v);
  const [av, au] = fmtDistance(v.altitude);
  txt(els['hud-alt-val'], far ? '--' : av); txt(els['hud-alt-unit'], far ? '' : au);
  const [vsv, vsu] = fmtRate(v.verticalSpeed);
  txt(els['hud-vs-val'], far ? '--' : vsv); txt(els['hud-vs-unit'], far ? '' : vsu);
  // Braking distance matters only when moving under normal thrust (the cruise drive brakes itself)
  const cruising = !!(v.cruise && CRUISING.has(v.cruise.state));
  const moving = !cruising && Number.isFinite(v.speed) && Math.abs(v.speed) > 0.5 && Number.isFinite(v.brakingDistance);
  const ts = fmtTime(v.timeToStop);
  txt(els['hud-stop-val'], moving ? dist(v.brakingDistance) + (ts === '--' ? '' : ' \u00B7 ' + ts) : '--');
  txt(els['hud-body'], v.bodyName && !far ? v.bodyName.toUpperCase() : '');

  // Warnings: red diamond for danger, amber triangle for caution, words always
  const w = els['hud-warn'];
  if (w) {
    const html = v.warnings.slice(0, 3).map((x) => `<div class="hud-w" data-lv="${x.level}"><i aria-hidden="true">${GLYPH[x.level]}</i>${x.label}</div>`).join('');
    if (w.dataset.html !== html) { w.innerHTML = html; w.dataset.html = html; }
  }

  // System bars
  bar(els['hud-hull-fill'], v.hullFrac); txt(els['hud-hull-val'], fmtPct(v.hullFrac));
  level(els['hud-hull-row'], band(1 - v.hullFrac, 0.4, 0.75));
  bar(els['hud-fuel-fill'], v.fuelFrac); txt(els['hud-fuel-val'], fmtPct(v.fuelFrac));
  level(els['hud-fuel-row'], band(1 - v.fuelFrac, 0.75, 0.9));
  const heat = v.heat / 100; // telemetry.heat is a percentage (sim/ship-sim.js)
  bar(els['hud-heat-fill'], heat); txt(els['hud-heat-val'], fmtPct(heat));
  level(els['hud-heat-row'], band(heat, 0.6, 0.85));

  // Contextual panels. The current activity decides what is relevant: docking shows the port readout (alignment,
  // closing speed), landing the pad readout (altitude, descent rate); the target and cruise panels step aside then.
  const activity = v.docking ? 'dock' : v.landing ? 'landing' : '';
  context('dock', activity === 'dock', now, false, () => {
    const D = v.docking;
    txt(els['hud-dk-port'], D.port ? D.port + (D.station ? ' \u00B7 ' + String(D.station).toUpperCase() : '') : '');
    cell('dk-dist', dist(D.distanceM));
    // closing speed: below 5 m/s inside 40 m is the capture window (missions.js DOCK)
    cell('dk-close', fmtSigned(D.closingSpeed) + ' m/s', D.closingSpeed < -0.2 ? 'off' : band(D.closingSpeed, D.distanceM < 300 ? 5 : 40, D.distanceM < 300 ? 8 : 80));
    cell('dk-align', D.alignDeg.toFixed(0) + '\u00B0', band(D.alignDeg, 10, 25));
    cell('dk-off', dist(D.offsetM), band(D.offsetM, 10, 30));
  });
  context('landing', activity === 'landing', now, activity === 'dock', () => {
    const L = v.landing, g = gearStatus(v.gear || (L.gearDeployed != null ? { deployed: L.gearDeployed, t: L.gearDeployed ? 1 : 0 } : null));
    // header: the pad id; telemetry.onPad says the pad deck is the sim's ground (OVER PAD), landed on it is ON PAD
    const padEl = els['hud-ld-pad'], onDeck = v.onPad && v.landed;
    txt(padEl, (L.padId || L.padName || '') + (v.onPad ? (onDeck ? ' \u00B7 ON PAD' : ' \u00B7 OVER PAD') : ''));
    level(padEl, onDeck ? 'safe' : '');
    cell('ld-alt', Number.isFinite(v.altitude) && !far ? dist(Math.max(0, v.altitude)) : '--');
    cell('ld-dist', dist(L.distanceM));
    cell('ld-vs', fmtSigned(L.verticalSpeed) + ' m/s', band(Math.abs(L.verticalSpeed), 2, 5));
    cell('ld-lat', fmtSigned(L.lateralSpeed) + ' m/s', band(Math.abs(L.lateralSpeed), 1, 3));
    cell('ld-off', dist(L.lateralM), band(Math.abs(L.lateralM), 10, 30));
    cell('ld-align', Number.isFinite(L.headingErrDeg) ? Math.abs(L.headingErrDeg).toFixed(0) + '\u00B0' : '--', band(Math.abs(L.headingErrDeg), 5, 15));
    const gs = els['hud-ld-gear']; txt(gs, g.label); level(gs, g.level);
    const c = L.clearance || 'NONE';
    cell('ld-clear', c, c === 'CLEARED' ? 'safe' : c === 'REQUESTED' ? 'caution' : 'off');
  });
  context('cruise', !!v.cruise && !activity, now, !!activity, () => {
    const C = v.cruise;
    txt(els['hud-cr-state'], C.state);
    bar(els['hud-cr-spool'], C.spool); txt(els['hud-cr-spool-val'], fmtPct(C.spool));
    cell('cr-speed', Number.isFinite(C.speed) && C.speed > 0 ? spd(C.speed) : '--');
    cell('cr-dist', dist(C.distance));
    cell('cr-eta', fmtTime(C.eta));
    const why = C.massLocked ? 'MASS LOCKED' : C.reason || '';
    const r = els['hud-cr-reason']; txt(r, why); level(r, why ? 'caution' : ''); show(r, !!why);
  });
  context('target', !!v.target && !activity, now, !!activity, () => {
    const T = v.target;
    txt(els['hud-tg-name'], T.name || 'TARGET');
    cell('tg-dist', dist(T.distanceM));
    cell('tg-close', Number.isFinite(T.closingSpeed) ? rate(T.closingSpeed) : '--');
    const cpa = closestText(T);
    cell('tg-cpa', cpa, cpa.startsWith('IMPACT') ? 'danger' : '');
    cell('tg-eta', fmtTime(T.eta));
  });
  markPrimary();

  // Simulation instruments
  if (hudMode === 'SIMULATION') {
    cell('sim-grav', Number.isFinite(v.gravity) ? v.gravity.toFixed(2) + ' m/s\u00B2' : '--');
    cell('sim-twr', Number.isFinite(v.hoverTWR) ? v.hoverTWR.toFixed(2) : '\u221E');
    cell('sim-mass', Number.isFinite(v.massKg) ? (v.massKg / 1000).toFixed(1) + ' t' : '--');
    cell('sim-q', Number.isFinite(v.dynamicPressure) ? (v.dynamicPressure / 1000).toFixed(2) + ' kPa' : '--');
    cell('sim-flux', Number.isFinite(v.heatFlux) ? (v.heatFlux / 1000).toFixed(1) + ' kW/m\u00B2' : '--');
    const a = v.angVel, deg = (x) => (x * 180 / Math.PI).toFixed(1);
    cell('sim-rates', a ? `${deg(a.x)} / ${deg(a.y)} / ${deg(a.z)} \u00B0/s` : '--');
    const t = v.thrusters;
    cell('sim-thrust', t ? `${fmtPct(t.main)} / ${fmtPct(t.retro)}` : '--');
    const pitchOk = Number.isFinite(v.pitch) && !far;
    cell('sim-hdg', Number.isFinite(v.heading) ? v.heading.toFixed(1) + '\u00B0 / ' + (pitchOk ? v.pitch.toFixed(1) + '\u00B0' : '--') : '--');
  }
}

/** Small screens show one contextual panel: the first visible of docking, landing, cruise, target gets `.primary`. */
const PRIORITY = ['dock', 'landing', 'cruise', 'target'];
function markPrimary() {
  const top = PRIORITY.find((n) => ctx[n].shown);
  for (const n of PRIORITY) { const el = els['hud-' + n]; if (el) el.classList.toggle('primary', n === top); }
}

/** Show a contextual panel while relevant, keep it dimmed for FADE_MS afterwards, then hide it (at once when another
 *  activity has taken over: `superseded`). */
function context(name, relevant, now, superseded, fill) {
  const el = els['hud-' + name], c = ctx[name];
  if (!el) return;
  if (!relevant && superseded) { if (c.shown) { c.shown = false; el.hidden = true; el.classList.remove('stale'); } return; }
  if (relevant) {
    c.last = now; fill();
    if (!c.shown) { c.shown = true; el.hidden = false; }
    el.classList.remove('stale');
  } else if (c.shown) {
    if (now - c.last > FADE_MS) { c.shown = false; el.hidden = true; el.classList.remove('stale'); }
    else el.classList.add('stale');
  }
}
