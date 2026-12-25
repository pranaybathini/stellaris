// Collision: solids registry, swept-sphere contacts against stations/rocks/stars, hull mirror and predictive warning.
// Planet ground belongs to the ship-sim (gear and hull contact points); this module resolves everything else
// through sim resolveContact. The sim owns hull integrity; hullHP is its percentage mirror.
// Owns the live bindings hullHP, hullFlash, msgTimer (only this module assigns them).
import { THREE } from '../engine/three.js';
import { audio, camera, originShift, state } from './core.js';
import { currentSystem3D } from './state.js';
import { nav2, ORDER } from './nav.js';
import { FL } from './flight.js';
import { hullImpactDamage, resolveContact, teleport } from '../sim/index.js';
import { liveStructures } from './world.js';
import { sweepStructures, timeToStructure } from './world-collide.js';
import { planetImpactTime, sphereTimeToContact, WARN, warnFor } from './world-warning.js';

// ---- COLLISION BEGIN: centralized solids registry, swept-sphere CCD, predictive warning ----
export let SHIP_R = 2.2; // render units; follows the ship's bounding radius (setShipRadius, called by the loop)
export let hullHP = 100, hullFlash = 0, msgTimer = 0;
export function setShipRadius(r) { if (r > 0) SHIP_R = r; }
const M = 100; // metres per render unit
export const warnEl = document.createElement('div');
warnEl.style.cssText = 'position:fixed;top:17%;left:50%;transform:translateX(-50%);padding:6px 16px;font:600 12px monospace;letter-spacing:.08em;border:1px solid;border-radius:3px;background:rgba(18,6,10,.8);display:none;z-index:40;pointer-events:none;white-space:nowrap';
export const hitEl = document.createElement('div');
hitEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:39;opacity:0;box-shadow:inset 0 0 140px 30px rgba(255,42,85,.75)';
export let _solidSrc = null, _solids = [];
export function solids() {
  if (_solidSrc !== currentSystem3D) {
    _solidSrc = currentSystem3D; _solids = [];
    if (currentSystem3D) {
      const u = currentSystem3D.userData;
      for (const c of u.celestials) _solids.push({ p: c.position, r: c.userData.radius, k: c.userData.kind, n: c.userData.name, vx: 0, vy: 0, vz: 0 });
      for (const a of u.asteroids) _solids.push({ p: a.position, r: a.userData.cr, k: 'ROCK', n: 'DEBRIS', vx: a.userData.driftVel[0], vy: 0, vz: a.userData.driftVel[2] });
    }
  }
  return _solids;
}
// Push the ship radially out of any solid (arrival validation / rock drifting onto the hull)
export function pushOut(margin) {
  const P = state.shipPos;
  for (let it = 0; it < 12; it++) {
    let moved = false;
    for (const o of solids()) {
      const need = o.r + SHIP_R + margin;
      let dx = P.x - o.p.x, dy = P.y - o.p.y, dz = P.z - o.p.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < need) {
        if (d < 1e-4) { dx = 0; dy = 0; dz = 1; } else { dx /= d; dy /= d; dz /= d; }
        P.x = o.p.x + dx * need; P.y = o.p.y + dy * need; P.z = o.p.z + dz * need; moved = true;
      }
    }
    if (!moved) break;
  }
}
// Swept sphere from the pre-step position to the sim's new position, against every solid except planets
// (the sim's ground). Hits move the ship to the contact point and remove the inward velocity via the sim.
const _p = { x: 0, y: 0, z: 0 }, _sv = { x: 0, y: 0, z: 0 };
export function collideSim(frame, dt) {
  const sim = FL.sim;
  if (!sim || sim.external || (state.hsStage >= 4 && state.hsStage <= 7)) return;
  collideSpheres(frame, dt);
  collideStructures(frame);
}
function collideSpheres(frame, dt) {
  const sim = FL.sim, b = sim.body, P = state.shipPos; // P: last written (pre-step) render position
  const ex = b.pos.x / M - originShift.x, ey = b.pos.y / M - originShift.y, ez = b.pos.z / M - originShift.z;
  let sx = ex - P.x, sy = ey - P.y, sz = ez - P.z;
  const S = solids(), tl = Math.max(dt, 1e-4);
  let bt = 1, bo = null, inside = null;
  for (const o of S) {
    if (o.k === 'PLANET') continue;
    const R = o.r + SHIP_R;
    const fx = ex - o.p.x, fy = ey - o.p.y, fz = ez - o.p.z;
    if (fx * fx + fy * fy + fz * fz < R * R * 0.98) inside = inside || o; // ended inside (a rock drifted onto the hull)
    const dx = sx - o.vx * tl, dy = sy - o.vy * tl, dz = sz - o.vz * tl;
    const gx = P.x - o.p.x, gy = P.y - o.p.y, gz = P.z - o.p.z;
    const A = dx * dx + dy * dy + dz * dz; if (A < 1e-14) continue;
    const B = gx * dx + gy * dy + gz * dz, C = gx * gx + gy * gy + gz * gz - R * R;
    if (C <= 0 || B >= 0) continue;
    const disc = B * B - A * C; if (disc < 0) continue;
    const t = (-B - Math.sqrt(disc)) / A;
    if (t >= 0 && t < bt) { bt = t; bo = o; }
  }
  const o = bo || inside; if (!o) return;
  const R = o.r + SHIP_R;
  let cx, cy, cz;
  if (bo) { cx = P.x + sx * bt; cy = P.y + sy * bt; cz = P.z + sz * bt; } else { cx = ex; cy = ey; cz = ez; }
  let nx = cx - o.p.x, ny = cy - o.p.y, nz = cz - o.p.z;
  const nl = Math.hypot(nx, ny, nz); if (nl < 1e-6) { nx = 0; ny = 1; nz = 0; } else { nx /= nl; ny /= nl; nz /= nl; }
  const k = R + 0.002 * Math.max(1, SHIP_R);
  _p.x = (o.p.x + nx * k + originShift.x) * M; _p.y = (o.p.y + ny * k + originShift.y) * M; _p.z = (o.p.z + nz * k + originShift.z) * M;
  teleport(sim, _p, null, null);
  _sv.x = o.vx * M; _sv.y = o.vy * M; _sv.z = o.vz * M;
  const impact = resolveContact(sim, nx, ny, nz, 0.25, _sv); // m/s into the surface
  if (impact > 2) {
    const big = o.k !== 'ROCK' || o.r * M > 60; // rocks over 60 m radius hit like a wall
    const st = sim.state, dmg = hullImpactDamage(impact) * (big ? 0.6 : 0.3) * st.hullMax; // a hard hit, not a write-off
    st.hull = Math.max(0.05 * st.hullMax, st.hull - dmg); // collisions dent, they do not destroy outright
    if (big) state.throttle = Math.min(state.throttle, 0.1);
  }
  frame.pos.x = b.pos.x; frame.pos.y = b.pos.y; frame.pos.z = b.pos.z;
  frame.vel.x = b.vel.x; frame.vel.y = b.vel.y; frame.vel.z = b.vel.z;
}
/** Contact radius (m) of the ship against station walls: half its width, or 0.3 of its length if longer. */
export function structureRadius(sim) {
  const d = sim && sim.params && sim.params.cls && sim.params.cls.dims;
  return d ? 0.5 * Math.max(d[0], 0.6 * d[2]) : SHIP_R * M;
}
// Second pass: relay stations (box colliders in metres, world.js). Swept from the pre-step sim position.
const _hit = { t: 0, name: '', normal: null, pos: null, depth: 0 }, _zero = { x: 0, y: 0, z: 0 };
function collideStructures(frame) {
  const sim = FL.sim, b = sim.body, S = liveStructures(currentSystem3D, originShift);
  if (!S.length) return;
  const h = sweepStructures(S, FL.prevBody, b.pos, structureRadius(sim), _hit);
  if (!h) return;
  teleport(sim, h.pos, null, null);
  const impact = resolveContact(sim, h.normal.x, h.normal.y, h.normal.z, 0.2, _zero);
  if (impact > 2) {
    const st = sim.state, dmg = hullImpactDamage(impact) * 0.6 * st.hullMax;
    st.hull = Math.max(0.05 * st.hullMax, st.hull - dmg);
    if (impact > 10) state.throttle = Math.min(state.throttle, 0.1);
  }
  frame.pos.x = b.pos.x; frame.pos.y = b.pos.y; frame.pos.z = b.pos.z;
  frame.vel.x = b.vel.x; frame.vel.y = b.vel.y; frame.vel.z = b.vel.z;
}
/** Mirror the sim hull into hullHP; any loss (collision, crash landing, overheat, API damage) flashes the screen. */
let _lastHull = -1;
export function syncHull() {
  const sim = FL.sim; if (!sim) return;
  const st = sim.state, pct = 100 * st.hull / st.hullMax;
  if (_lastHull >= 0 && pct < _lastHull - 0.25) {
    const sev = Math.min(1, (_lastHull - pct) / 20);
    hullFlash = Math.max(hullFlash, 0.35 + 0.65 * sev); msgTimer = 1.6;
    if (audio.impact) audio.impact(sev);
  }
  _lastHull = pct; hullHP = pct;
}
export function camOut() {
  const c = camera.position;
  for (const o of solids()) {
    const need = o.r + Math.min(1.2, 0.5 * SHIP_R), dx = c.x - o.p.x, dy = c.y - o.p.y, dz = c.z - o.p.z, d = Math.hypot(dx, dy, dz);
    if (d < need && d > 1e-4) { const k = need / d; c.x = o.p.x + dx * k; c.y = o.p.y + dy * k; c.z = o.p.z + dz * k; }
  }
}
// Warning from the predicted trajectory in metres and m/s (world-warning.js), not raw distance:
// planets from the sim's ground clearance and velocity relative to the rotating surface or pad, rocks, stars
// and mission bodies by swept sphere with their own drift, relay stations by a swept box test.
const _wp = { x: 0, y: 0, z: 0 }, _wv = { x: 0, y: 0, z: 0 };
export function updateWarning(dt, fwd, speedU) {
  const P = state.shipPos, sim = FL.sim;
  const live = sim && !sim.external;
  const vx = live ? sim.body.vel.x : fwd.x * speedU * M, vy = live ? sim.body.vel.y : fwd.y * speedU * M, vz = live ? sim.body.vel.z : fwd.z * speedU * M;
  let best = null, bt = Infinity, bd = 0, bp = null;
  // planets: only the sim's ground model can say whether the ship is falling onto the ground under it
  const tel = live && sim.frame ? sim.frame.telemetry : null;
  const tp = planetImpactTime(live ? sim.frame : null, ORDER.indexOf(nav2.s) >= 5);
  if (tp < Infinity && tel.dominantName) {
    const o = solids().find((s) => s.k === 'PLANET' && s.n === tel.dominantName);
    if (o) { best = o; bt = tp; bd = tel.altitude; bp = o.p; }
  }
  for (const o of solids()) {
    if (o.k === 'PLANET') continue;
    const kind = o.k === 'STAR' ? 'STAR' : 'ROCK', w = WARN[kind];
    const px = (P.x - o.p.x) * M, py = (P.y - o.p.y) * M, pz = (P.z - o.p.z) * M;
    const rvx = vx - o.vx * M, rvy = vy - o.vy * M, rvz = vz - o.vz * M;
    const t = sphereTimeToContact(px, py, pz, rvx, rvy, rvz, (o.r + SHIP_R) * M + w.margin);
    if (t >= bt) continue;
    const d = Math.hypot(px, py, pz) || 1, closing = -(px * rvx + py * rvy + pz * rvz) / d;
    if (warnFor(kind, t, closing)) { bt = t; best = o; bd = Math.max(0, d - o.r * M); bp = o.p; }
  }
  if (live) { // relay stations
    const S = liveStructures(currentSystem3D, originShift);
    if (S.length) {
      const b = sim.body, sp = Math.hypot(vx, vy, vz);
      _wv.x = vx; _wv.y = vy; _wv.z = vz;
      const h = sp > 2 ? timeToStructure(S, b.pos, _wv, structureRadius(sim), WARN.STRUCTURE.horizon) : null;
      if (h && h.t < bt && h.t > 0.05) {
        bt = h.t; bd = sp * h.t; best = { n: h.name };
        _wp.x = b.pos.x / M + vx / M * h.t - originShift.x; _wp.y = b.pos.y / M + vy / M * h.t - originShift.y; _wp.z = b.pos.z / M + vz / M * h.t - originShift.z;
        bp = _wp;
      }
    }
  }
  hitEl.style.opacity = String(Math.min(1, hullFlash));
  hullFlash = Math.max(0, hullFlash - dt * 1.6); msgTimer = Math.max(0, msgTimer - dt);
  let txt = '', col = '#ffb020';
  if (msgTimer > 0) { txt = 'IMPACT // HULL ' + Math.round(hullHP) + '%'; col = '#ff2a55'; }
  else if (best) {
    const dx = bp.x - P.x, dy = bp.y - P.y, dz = bp.z - P.z, d = Math.hypot(dx, dy, dz) || 1;
    const r = new THREE.Vector3(1, 0, 0).applyQuaternion(state.shipQuat), u = new THREE.Vector3(0, 1, 0).applyQuaternion(state.shipQuat);
    const lx = (dx * r.x + dy * r.y + dz * r.z) / d, ly = (dx * u.x + dy * u.y + dz * u.z) / d;
    const dir = [ly > 0.25 ? 'ABOVE' : ly < -0.25 ? 'BELOW' : '', lx > 0.25 ? 'STARBOARD' : lx < -0.25 ? 'PORT' : ''].filter(Boolean).join(' / ') || 'AHEAD';
    txt = '\u26A0 ' + (best.n || 'OBSTACLE') + ' ' + dir + ' // ' + fmtDist(bd) + ' // IMPACT ' + bt.toFixed(1) + 's';
    col = bt < 2.5 ? '#ff2a55' : '#ffb020';
  }
  const show = txt && (state.mode === 'flight' || state.mode === 'hyperspace') && !(state.hsStage >= 4 && state.hsStage <= 7);
  warnEl.style.display = show ? 'block' : 'none';
  if (show) { warnEl.textContent = txt; warnEl.style.color = col; warnEl.style.borderColor = col; }
}

const fmtDist = (m) => (m >= 10000 ? (m / 1000).toFixed(0) + ' km' : m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m');

// window.STELLARIS.damage(percent)/repair() (api.js): act on the sim hull, which hullHP mirrors.
export function apiDamage(amount) {
  const sim = FL.sim;
  if (sim) { sim.state.hull = Math.max(0, sim.state.hull - amount / 100 * sim.state.hullMax); hullHP = 100 * sim.state.hull / sim.state.hullMax; _lastHull = hullHP; }
  else hullHP = Math.max(0, hullHP - amount);
  hullFlash = Math.max(hullFlash, 0.22); msgTimer = 0; if (audio.impact) audio.impact(Math.min(0.5, amount / 30));
}
export function apiRepair() {
  const sim = FL.sim;
  if (sim) sim.state.hull = sim.state.hullMax;
  hullHP = 100; _lastHull = 100;
}


// DOM insertion and listeners for this section, run once by main.js at boot.
export function initCollision() {
  document.body.appendChild(warnEl);
  document.body.appendChild(hitEl);
}
