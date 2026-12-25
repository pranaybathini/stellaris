// Planetary navigation: Thalassa IV bases, staged autopilot (nav2 state machine), landing camera, navigation panel.
import { THREE } from '../engine/three.js';
import { baseQuat, BASES, THALASSA } from './universe.js';
import { $, audio, camera, originShift, state } from './core.js';
import { currentSystem3D, playerShip, setMode } from './state.js';
import { CRUISE, cancelCruise, dist, engageCruise, qLookDir, qRotateInv, quat, surfaceVelocity, v3 } from '../sim/index.js';
import { attitudeInputs, bindFlightKeys, FL, setGearDown } from './flight.js';
import { shipRadius } from './camera.js';
import { padToSim } from './world-pads.js';
import { updateStations } from './world.js';

// ---- NAV BEGIN: planetary navigation panel + staged autopilot (Thalassa IV)
export const PH = ['ROUTE CALCULATED', 'NAVIGATION ACTIVE', 'PLANETARY APPROACH', 'ATMOSPHERIC ENTRY', 'DESCENT', 'LANDING ALIGNMENT', 'TOUCHDOWN', 'LANDED'];
export const ap = { on: false, stage: 0, t: 0, speed: 0, base: 0, dir: [0, 0, -1], aim: null, fp: null, hov: 0, tel: null };
export function thalassa() {
  if (!currentSystem3D) return null;
  for (const c of currentSystem3D.userData.celestials) if (c.userData.name && c.userData.name.startsWith('Thalassa')) return c;
  return null;
}
export function padOf(c, b) { // world position / normal / heading of a base (the surface spins with the planet)
  const R = c.userData.radius, th = c.userData.sphere.rotation.y, la = b.lat * Math.PI / 180, lo = b.lon * Math.PI / 180;
  const ln = [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)], ct = Math.cos(th), st = Math.sin(th);
  const n = [ln[0] * ct + ln[2] * st, ln[1], -ln[0] * st + ln[2] * ct];
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), th); q.multiply(baseQuat(ln, b.hdg));
  const f = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
  return { n, q, f: [f.x, f.y, f.z], p: [c.position.x + n[0] * R, c.position.y + n[1] * R, c.position.z + n[2] * R] };
}
export const ORDER = ['ROUTE_CONFIRMED', 'AUTOPILOT_ACTIVE', 'PLANETARY_APPROACH', 'ATMOSPHERIC_ENTRY', 'ATMOSPHERIC_DESCENT', 'BASE_ACQUIRED', 'LANDING_ALIGNMENT', 'FINAL_DESCENT', 'TOUCHDOWN', 'LANDED'];
export const LBL = { ROUTE_CONFIRMED: 'ROUTE CALCULATED', AUTOPILOT_ACTIVE: 'NAVIGATION ACTIVE', PLANETARY_APPROACH: 'PLANETARY APPROACH', ATMOSPHERIC_ENTRY: 'ATMOSPHERIC ENTRY', ATMOSPHERIC_DESCENT: 'DESCENT', BASE_ACQUIRED: 'BASE ACQUIRED', LANDING_ALIGNMENT: 'LANDING ALIGNMENT', FINAL_DESCENT: 'FINAL DESCENT', TOUCHDOWN: 'TOUCHDOWN', LANDED: 'LANDED' };
export const IDLE = ['SPACEFLIGHT', 'PLANET_SELECTED', 'BASE_SELECTED'], CONTACT = 2.45;
export const nav2 = { s: 'SPACEFLIGHT' }; // single authoritative navigation state; HUD, camera and guidance all read it
export function go(to) { // explicit, validated transitions: next state only, abort before touchdown, lift-off after landing
  const i = ORDER.indexOf(nav2.s); let ok = false;
  if (to === 'ROUTE_CONFIRMED') ok = IDLE.includes(nav2.s) || nav2.s === 'AUTOPILOT_ABORTED';
  else if (to === 'AUTOPILOT_ABORTED') ok = i >= 0 && i < 8;
  else if (to === 'SPACEFLIGHT') ok = nav2.s === 'LANDED' || nav2.s === 'AUTOPILOT_ABORTED';
  else ok = i >= 0 && ORDER.indexOf(to) === i + 1;
  if (ok) nav2.s = to; return ok;
}
export const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], clamp = (x, a, b) => Math.max(a, Math.min(b, x));
// ---- Autopilot: drives the ship-sim through sim.input, never by writing positions ----
const ENTRY_ALT = 12e3, ENTRY_BACK = 30e3, HOVER_ALT = 300, FINAL_ALT = 60; // metres
// Every numbered pad of every base as a sim landing pad (metres, system frame; world-pads.js padToSim). A pad's
// deck is its real height above the sphere (Azure 18 m on piles, ground pads 1 m), so the sim's pad plane, the
// altitude telemetry and gear contact all measure to the deck the ship stands on.
const PADS = [];
BASES.forEach((b, i) => b.pads.forEach((pd, k) => PADS.push({ bi: i, def: pd, sim: {
  name: pd.id + ' ' + b.name, id: pd.id, number: pd.number, pos: v3(), normal: v3(), heading: v3(), right: v3(), velocity: v3(),
  radius: pd.radius, deck: pd.deck, baseIndex: i, padIndex: k, q: new THREE.Quaternion() } })));
/** Pad numbers assigned per base (ATC / missions); a base without an entry uses its tower default (b.atcPad). */
export const padAssign = {};
export function assignPad(baseIndex, number) { if (BASES[baseIndex] && BASES[baseIndex].pads.some((p) => p.number === number)) padAssign[baseIndex] = number; return padAssign[baseIndex] || BASES[baseIndex].atcPad; }
const _tv = v3(), _tq = quat(), _att = { pitch: 0, yaw: 0, roll: 0 }, _up = v3(), _dir = v3(), _base = { pos: v3(), q: null };
export function thalassaIndex() {
  const sim = FL.sim; if (!sim) return -1;
  for (let i = 0; i < sim.bodies.length; i++) if (sim.bodies[i].name.startsWith('Thalassa')) return i;
  return -1;
}
function baseFrame(c, i) { // base origin (sim metres) and frame for padToSim
  const pd = padOf(c, BASES[i]);
  _base.pos.x = (pd.p[0] + originShift.x) * 100; _base.pos.y = (pd.p[1] + originShift.y) * 100; _base.pos.z = (pd.p[2] + originShift.z) * 100; _base.q = pd.q;
  return pd;
}
function simPad(rec, pd, ti) {
  const p = padToSim(rec.sim, _base, rec.def);
  surfaceVelocity(p.velocity, FL.sim.bodies[ti], p.pos); p.q.copy(pd.q);
  return p;
}
/** Pad `number` (default: the pad assigned at base i) as a sim landing pad, or null when Thalassa is not here. */
export function padForBase(i, number) {
  const c = thalassa(), ti = thalassaIndex(); if (!c || ti < 0 || !FL.sim) return null;
  const n = number || padAssign[i] || BASES[i].atcPad;
  const rec = PADS.find((r) => r.bi === i && r.def.number === n) || PADS.find((r) => r.bi === i);
  return simPad(rec, baseFrame(c, i), ti);
}
/** The pad the flight should track: the autopilot's assigned pad, else the nearest numbered pad within 30 km. */
export function nearestPad() {
  if (ap.on) return padForBase(ap.base);
  const c = thalassa(), ti = thalassaIndex(); if (!c || ti < 0 || !FL.sim) return null;
  const P = FL.sim.body.pos;
  let best = null, bd = 30e3;
  for (let i = 0; i < BASES.length; i++) {
    const pd = baseFrame(c, i);
    if (dist(P, _base.pos) > bd + 1000) continue;
    for (const rec of PADS) {
      if (rec.bi !== i) continue;
      const p = simPad(rec, pd, ti), d = dist(P, p.pos);
      if (d < bd) { bd = d; best = p; }
    }
  }
  return best;
}
/** The pad the ship is resting on (sim landed with the pad plane as its ground), or null. */
export function landedPad() {
  const s = FL.sim;
  return s && s.state.landed && FL.padContact && FL.pad ? FL.pad : null;
}
function commandVelocity(inp, sim, vx, vy, vz, precision) { // world velocity relative to the surface frame -> FA set-points
  const p = sim.params, cap = precision ? Math.min(50, p.localMaxSpeed) : p.localMaxSpeed, lat = precision ? Math.min(15, p.lateralMaxSpeed) : p.lateralMaxSpeed;
  _tv.x = vx; _tv.y = vy; _tv.z = vz; qRotateInv(_tv, sim.body.q, _tv);
  inp.throttle = clamp(_tv.z > 0 ? -_tv.z / (0.25 * cap) : -_tv.z / cap, -1, 1);
  inp.strafeX = clamp(_tv.x / lat, -1, 1); inp.strafeY = clamp(_tv.y / lat, -1, 1); inp.precision = precision;
}
/**
 * Engage the cruise drive toward a point rather than a body (the sim's cruiseEngage only takes bodies and refuses
 * near one). The route target is written into cr.targetPos each frame; Thalassa (`ti`) is the drive's target body,
 * so its gravity well does not mass-lock the trip, while every other body still does. Returns false when locked.
 */
function cruiseToPoint(sim, ti) {
  const cr = sim.cruise; if (cr.state !== CRUISE.IDLE) return false;
  cr.targetIndex = ti; cr.targetRadius = 0; cr.approachAlt = 2000;
  cr.exitSpeed = sim.params.localMaxSpeed * cr.T.exitSpeedFrac;
  cr.targetPos.x = sim.body.pos.x; cr.targetPos.y = sim.body.pos.y; cr.targetPos.z = sim.body.pos.z;
  cr.speed = 0; cr.spool = 0; cr.emergency = false; cr.cancelled = false; cr.reason = ''; cr.elapsed = 0;
  cr.state = CRUISE.ALIGNING; cr.timeInState = 0; cr.events++;
  return true;
}
function steer(inp, sim, q) { // attitude toward q; never exactly zero so the cruise drive does not take the nose
  attitudeInputs(_att, sim.body.q, q, sim.params.maxRate);
  inp.pitch = _att.pitch || 1e-6; inp.yaw = _att.yaw || 1e-6; inp.roll = _att.roll;
}
export function apStep(dt) {
  let J = ORDER.indexOf(nav2.s); ap.on = J >= 0; if (!ap.on) return false;
  const sim = FL.sim, pad = padForBase(ap.base), ti = thalassaIndex();
  if (!sim || !pad) { go('AUTOPILOT_ABORTED'); ap.on = false; return false; }
  const T = sim.bodies[ti], R = T.radius, b = sim.body, P = b.pos, inp = sim.input, cr = sim.cruise;
  const rx = P.x - T.pos.x, ry = P.y - T.pos.y, rz = P.z - T.pos.z, d = Math.hypot(rx, ry, rz), alt = d - R;
  _up.x = rx / d; _up.y = ry / d; _up.z = rz / d;
  const n = pad.normal, f = pad.heading, rt = pad.right;
  const lx = P.x - pad.pos.x, ly = P.y - pad.pos.y, lz = P.z - pad.pos.z;
  const along = lx * f.x + ly * f.y + lz * f.z, cross = lx * rt.x + ly * rt.y + lz * rt.z, hh = lx * n.x + ly * n.y + lz * n.z, lat = Math.hypot(along, cross);
  const E = [pad.pos.x + n.x * ENTRY_ALT - f.x * ENTRY_BACK, pad.pos.y + n.y * ENTRY_ALT - f.y * ENTRY_BACK, pad.pos.z + n.z * ENTRY_ALT - f.z * ENTRY_BACK];
  const dE = Math.hypot(P.x - E[0], P.y - E[1], P.z - E[2]);
  const fv = sim.state.frameVel, vrx = b.vel.x - pad.velocity.x, vry = b.vel.y - pad.velocity.y, vrz = b.vel.z - pad.velocity.z;
  const vs = vrx * n.x + vry * n.y + vrz * n.z, relSpeed = Math.hypot(vrx, vry, vrz);
  ap.t += dt;
  const A = (to, cond) => { if (cond) go(to); };
  const cruising = cr.state !== CRUISE.IDLE;
  A('AUTOPILOT_ACTIVE', ap.t > 1.6); A('PLANETARY_APPROACH', d < 3 * R);
  A('ATMOSPHERIC_ENTRY', !cruising && (dE < 4000 || (alt < ENTRY_ALT + 3000 && lat < ENTRY_BACK * 1.6)));
  A('ATMOSPHERIC_DESCENT', hh < 8000); A('BASE_ACQUIRED', hh < 3000 && lat < 8000);
  A('LANDING_ALIGNMENT', lat < 250 && hh < 600);
  const hdgOk = Math.abs(b.q.x * pad.q.x + b.q.y * pad.q.y + b.q.z * pad.q.z + b.q.w * pad.q.w) > 0.996;
  A('FINAL_DESCENT', lat < 8 && hh < FINAL_ALT + 40 && hdgOk && relSpeed < 4);
  if (nav2.s === 'FINAL_DESCENT' && sim.gear.anyContact) go('TOUCHDOWN');
  if (nav2.s === 'TOUCHDOWN' && sim.state.landed) go('LANDED');
  J = ORDER.indexOf(nav2.s);
  inp.flightAssist = true; inp.boost = false; inp.brake = false; inp.precision = false; inp.roll = 0;
  inp.throttle = 0; inp.strafeX = 0; inp.strafeY = 0; inp.pitch = 0; inp.yaw = 0;
  let vv = 0, hs = 0;
  if (J === 0) { inp.brake = true; setGearDown(false); }
  else if (J <= 2) { // route: cruise toward the entry point (detour round the planet if the line crosses it)
    // aim: straight at E when the line clears the planet, else a point 45° ahead along the great circle toward E at
    // 1.5 R (it slides ahead as the ship moves, so the route is a smooth arc that never cuts through the world)
    let ax = E[0], ay = E[1], az = E[2], path = dE, arc = false;
    const sx = ax - P.x, sy = ay - P.y, sz = az - P.z, sl = sx * sx + sy * sy + sz * sz || 1, t = clamp(-(rx * sx + ry * sy + rz * sz) / sl, 0, 1);
    if (Math.hypot(rx + sx * t, ry + sy * t, rz + sz * t) < R + 6e3) { // (E itself sits 12 km up)
      const ex = E[0] - T.pos.x, ey = E[1] - T.pos.y, ez = E[2] - T.pos.z, el = Math.hypot(ex, ey, ez);
      const c = clamp((rx * ex + ry * ey + rz * ez) / (d * el), -1, 1), phi = Math.acos(c);
      let wx = ex / el - c * _up.x, wy = ey / el - c * _up.y, wz = ez / el - c * _up.z, wl = Math.hypot(wx, wy, wz);
      if (wl < 1e-6) { wx = -_up.z; wy = 0; wz = _up.x; wl = Math.hypot(wx, wy, wz) || 1; } // antipodal: any way round
      wx /= wl; wy /= wl; wz /= wl;
      const lead = Math.min(phi, Math.PI / 4), cl = Math.cos(lead), sn = Math.sin(lead), k = 1.5 * R;
      ax = T.pos.x + (_up.x * cl + wx * sn) * k; ay = T.pos.y + (_up.y * cl + wy * sn) * k; az = T.pos.z + (_up.z * cl + wz * sn) * k;
      path = Math.hypot(ax - P.x, ay - P.y, az - P.z) + (phi - lead) * k + 0.5 * R; arc = true;
    }
    ap.aim = [ax / 100 - originShift.x, ay / 100 - originShift.y, az / 100 - originShift.z];
    const dA = Math.hypot(ax - P.x, ay - P.y, az - P.z) || 1;
    _dir.x = (ax - P.x) / dA; _dir.y = (ay - P.y) / dA; _dir.z = (az - P.z) / dA;
    steer(inp, sim, qLookDir(_tq, _dir, _up));
    // the cruise drive flies the route as a point target along the current aim, ending 2 km short of the entry point;
    // on the arc the drive's target distance is capped so its speed stays turnable (v ≈ 0.25 R/s)
    if (arc) path = Math.min(path, 0.5 * R);
    if (cr.state === CRUISE.IDLE && dE > 25e3 && J >= 1 && !(ap.cruiseRetry > 0)) { if (!cruiseToPoint(sim, ti)) ap.cruiseRetry = 2; }
    ap.cruiseRetry = (ap.cruiseRetry || 0) - dt;
    if (cr.state !== CRUISE.IDLE && cr.state !== CRUISE.EXIT && cr.targetIndex === ti) {
      cr.targetPos.x = P.x + _dir.x * path; cr.targetPos.y = P.y + _dir.y * path; cr.targetPos.z = P.z + _dir.z * path;
    }
    if (!cruising) { const v = Math.min(sim.params.boostMaxSpeed, 30 + 0.02 * dA); commandVelocity(inp, sim, _dir.x * v, _dir.y * v, _dir.z * v, false); inp.boost = v > sim.params.localMaxSpeed; inp.pitch = _att.pitch; inp.yaw = _att.yaw; }
    setGearDown(false);
  } else if (J <= 4) { // entry and descent: aim at a point above the pad that sinks as the ship closes in
    if (cruising) cancelCruise(sim);
    const h = Math.max(HOVER_ALT, lat * 0.4), ax = pad.pos.x + n.x * h, ay = pad.pos.y + n.y * h, az = pad.pos.z + n.z * h;
    ap.aim = [ax / 100 - originShift.x, ay / 100 - originShift.y, az / 100 - originShift.z];
    const dA = Math.hypot(ax - P.x, ay - P.y, az - P.z) || 1;
    _dir.x = (ax - P.x) / dA; _dir.y = (ay - P.y) / dA; _dir.z = (az - P.z) / dA;
    steer(inp, sim, qLookDir(_tq, _dir, n));
    const v = Math.min(sim.params.localMaxSpeed, 40 + 0.03 * dA);
    commandVelocity(inp, sim, _dir.x * v, _dir.y * v, _dir.z * v, false);
    hs = v;
  } else if (J <= 7) { // pad frame: hover, align, lower
    setGearDown(true);
    let lim, k, hT;
    if (J === 5) { lim = Math.min(120, 0.1 * lat + 5); k = 0.08; hT = HOVER_ALT; }
    else if (J === 6) { lim = Math.min(25, 0.2 * lat + 1.5); k = 0.2; hT = FINAL_ALT; }
    else { lim = 3; k = 0.4; hT = FINAL_ALT; }
    const va = clamp(-along * k, -lim, lim), vc = clamp(-cross * k, -lim, lim);
    vv = clamp((hT - hh) * (J === 7 ? 0.4 : 0.15), J === 5 ? -60 : J === 6 ? -15 : -8, J === 5 ? 15 : 6);
    if (J === 7) {
      if (lat < 2.5 && Math.abs(hh - FINAL_ALT) < 6) ap.hov += dt;
      if (ap.hov >= 1.5) vv = -Math.min(3, 0.6 + Math.max(0, hh - 4) * 0.06);
    }
    steer(inp, sim, pad.q);
    commandVelocity(inp, sim, f.x * va + rt.x * vc + n.x * vv, f.y * va + rt.y * vc + n.y * vv, f.z * va + rt.z * vc + n.z * vv, J === 7);
    hs = Math.hypot(va, vc);
  } else { inp.throttle = 0; setGearDown(true); } // touchdown / landed: thrusters idle, the gear holds the ship
  ap.tel = { hh, lat, along, cross, vs, hs, alt };
  ap.speed = relSpeed; ap.dir = relSpeed > 1e-6 ? [vrx / relSpeed, vry / relSpeed, vrz / relSpeed] : ap.dir;
  return true;
}
export function apEngage() {
  if (!thalassa() || !FL.sim || state.hsStage !== 0 || !go('ROUTE_CONFIRMED')) return;
  ap.on = true; ap.t = 0; ap.hov = 0; ap.cruiseRetry = 0; ap.base = sel.base; ap.yaw = 0.7; ap.ph = 3.2; ap.dist = 16; state.throttle = 0;
}
export function apAbort() { // manual control returns in place: no teleport, current attitude kept
  if (!go('AUTOPILOT_ABORTED')) return; ap.on = false;
  if (FL.sim) cancelCruise(FL.sim);
  state.throttle = 0;
}
export function apLift() {
  if (!go('SPACEFLIGHT')) return; ap.on = false;
  state.throttle = 0; FL.liftTimer = 4; // a few seconds of vertical thrust clear of the pad, then the pilot flies
}
// ----- cinematic landing camera: one camera per navigation state, smoothly interpolated, horizon kept level to the local vertical -----
export const mk = document.createElement('div'); mk.style.cssText = 'position:fixed;display:none;z-index:34;pointer-events:none;color:#7dd3fc;font:700 11px monospace;transform:translate(-50%,-50%);text-align:center;text-shadow:0 0 6px #000';
mk.innerHTML = '<div style="width:30px;height:30px;border:2px solid #22d3ee;margin:0 auto;transform:rotate(45deg);box-shadow:0 0 10px #22d3ee"></div><div class="t" style="margin-top:10px;white-space:pre"></div>';
export function apCamera(dt) {
  const J = ORDER.indexOf(nav2.s); if (J < 0) { mk.style.display = 'none'; return null; }
  const c = thalassa(); if (!c) return null;
  const k = shipRadius(playerShip) / 2.6; // the shots were framed for the legacy ~2.6 unit ship radius
  const pd = padOf(c, BASES[ap.base]), n = pd.n, f = pd.f, P = state.shipPos, S = [P.x, P.y, P.z], rr = [P.x - c.position.x, P.y - c.position.y, P.z - c.position.z], rm = Math.hypot(...rr) || 1, up = [rr[0] / rm, rr[1] / rm, rr[2] / rm];
  const sp = padForBase(ap.base), deck = sp ? [sp.pos.x / 100 - originShift.x, sp.pos.y / 100 - originShift.y, sp.pos.z / 100 - originShift.z] : pd.p;
  const right = [f[1] * n[2] - f[2] * n[1], f[2] * n[0] - f[0] * n[2], f[0] * n[1] - f[1] * n[0]];
  const V = (x, y, z) => { const v = new THREE.Vector3(x, y, z).applyQuaternion(state.shipQuat); return [v.x, v.y, v.z]; }, bk = V(0, 0, 1), rt = V(1, 0, 0), fw = V(0, 0, -1);
  const L = (o, ...t) => { const r = o.slice(); for (const [v, s] of t) { r[0] += v[0] * s * k; r[1] += v[1] * s * k; r[2] += v[2] * s * k; } return r; };
  let pos, look, upv = up;
  if (J <= 2) { pos = L(S, [bk, 14], [up, 5], [rt, 3]); look = L(S, [fw, 100], [up, -28]); }                                  // 1 planetary approach: curvature + horizon
  else if (J <= 4) { pos = L(S, [bk, 18], [up, 6], [rt, 7]); look = L(S, [fw, 110], [up, -14]); }                              // 2 entry/descent: sky above, terrain below
  else if (J === 5) { pos = L(S, [bk, 11], [up, 3.5], [rt, 4]); look = [deck[0] * 0.3 + P.x * 0.7, deck[1] * 0.3 + P.y * 0.7, deck[2] * 0.3 + P.z * 0.7]; }  // 3 base acquisition
  else if (J === 6) { pos = L(S, [bk, 12], [rt, 8], [n, 0.5]); look = L(S, [n, -2]); upv = n; }                                // 4 low rear-quarter, pad markings
  else if (J <= 8) { pos = L(S, [right, 18], [n, 2.8], [f, -9]); look = L(S, [n, -0.8]); upv = n; }                            // 5 pad contact
  else { ap.yaw += dt * 0.04; pos = L(S, [right, Math.sin(ap.yaw) * ap.dist], [f, -Math.cos(ap.yaw) * ap.dist], [n, ap.ph]); look = L(S, [n, 1.2]); upv = n; } // 6 ground-level orbit (player can rotate)
  return { pos, look, up: upv, pd: { p: deck }, J };
}
export function apMarker(o) { // landing target marker + approach guidance, projected through the real camera
  const cp = camera.position, lk = camera.target, fl = Math.hypot(lk.x - cp.x, lk.y - cp.y, lk.z - cp.z) || 1, fw = [(lk.x - cp.x) / fl, (lk.y - cp.y) / fl, (lk.z - cp.z) / fl], u = o.up;
  let r = [fw[1] * u[2] - fw[2] * u[1], fw[2] * u[0] - fw[0] * u[2], fw[0] * u[1] - fw[1] * u[0]]; const rl = Math.hypot(...r) || 1; r = [r[0] / rl, r[1] / rl, r[2] / rl];
  const uc = [r[1] * fw[2] - r[2] * fw[1], r[2] * fw[0] - r[0] * fw[2], r[0] * fw[1] - r[1] * fw[0]], v = [o.pd.p[0] - cp.x, o.pd.p[1] - cp.y, o.pd.p[2] - cp.z], z = dot3(v, fw);
  if (z <= 0 || o.J < 1) { mk.style.display = 'none'; return; }
  const th = Math.tan((camera.fov || 60) * Math.PI / 360), sx = clamp(dot3(v, r) / z / (th * innerWidth / innerHeight), -0.92, 0.92), sy = clamp(dot3(v, uc) / z / th, -0.9, 0.9), T = ap.tel;
  mk.style.display = o.J >= 9 ? 'none' : 'block'; mk.style.left = (50 + sx * 50) + '%'; mk.style.top = (50 - sy * 50) + '%';
  mk.querySelector('.t').textContent = 'LANDING TARGET ' + BASES[ap.base].name + '\nDIST ' + Math.round(Math.hypot(...v) * 0.1).toLocaleString() + ' km' + (o.J >= 5 && T ? '\nHGT ' + Math.round(T.hh) + ' m \u00B7 H ' + T.hs.toFixed(1) + ' m/s \u00B7 V/S ' + T.vs.toFixed(1) + ' m/s\nLAT ' + T.cross.toFixed(1) + ' m \u00B7 TRK ' + T.along.toFixed(1) + ' m' : '');
}
export function animBase(g, t) { // subtle life: vehicles on the access roads, rotating radar, blinking warning lights
  const a = g.userData.anim; if (!a) return;
  for (const v of a.veh) { const s = v.sd * (95 + (v.L - 95) * (0.5 + 0.5 * Math.sin(t * v.sp + v.ph))); v.m.position.set(Math.sin(v.ry) * s, 1.2, Math.cos(v.ry) * s); }
  for (const r of a.rot) r.m.rotation.y = t * r.w;
  a.mats[0].emissiveIntensity = 1.6 + 1.4 * Math.sin(t * 4); a.mats[1].emissiveIntensity = 2.2 + 0.6 * Math.sin(t * 1.7);
}
// ----- panel -----
export const sel = { base: 0, open: false };
export const css = document.createElement('style');
css.textContent = '#nav-panel{position:fixed;top:92px;right:12px;width:340px;max-height:calc(100vh - 110px);overflow:auto;z-index:35;display:none;background:rgba(6,14,26,.82);backdrop-filter:blur(8px);border:1px solid rgba(125,230,255,.45);box-shadow:0 0 18px rgba(34,211,238,.18),inset 0 0 24px rgba(34,211,238,.06);border-radius:4px;padding:8px;font:11px/1.35 monospace;color:#cfeefa}'
  + '#nav-panel .np-h{display:flex;justify-content:space-between;align-items:center;letter-spacing:.14em;color:#7dd3fc;font-weight:700;margin-bottom:6px}#nav-panel button{font:inherit;color:#cfeefa;background:rgba(34,211,238,.08);border:1px solid rgba(125,230,255,.4);border-radius:3px;cursor:pointer;padding:3px 8px}'
  + '#nav-panel .np-sel{display:flex;justify-content:space-between;padding:6px 8px;border:1px solid rgba(125,230,255,.5);border-radius:3px;cursor:pointer;color:#fff;font-weight:700}#np-list{display:none;margin:4px 0}#np-list.o{display:block}'
  + '.np-row{display:grid;grid-template-columns:22px 1fr auto;gap:6px;align-items:center;padding:4px;border-bottom:1px solid rgba(125,230,255,.15)}.np-row.no{opacity:.45}.np-th{width:18px;height:18px;border-radius:50%}'
  + '#nav-panel canvas{width:100%;display:block;margin:6px 0 2px;border:1px solid rgba(125,230,255,.25);background:#020810}.np-car{display:flex;gap:4px;align-items:stretch}#np-track{display:flex;gap:6px;overflow-x:auto;scroll-snap-type:x mandatory;scroll-behavior:smooth;flex:1;scrollbar-width:none;user-select:none;cursor:grab}#np-track::-webkit-scrollbar{display:none}'
  + '.np-card{flex:0 0 138px;scroll-snap-align:start;border:1px solid rgba(125,230,255,.25);border-radius:3px;padding:5px;background:rgba(10,24,40,.7);transition:all .2s}.np-card.s{border-color:#22d3ee;box-shadow:0 0 12px rgba(34,211,238,.5);background:rgba(14,40,60,.85)}.np-card .pv{height:34px;border-radius:2px;margin-bottom:4px}.np-card b{color:#fff;font-size:11px}.np-card small{display:block;color:#8fb7c9;font-size:10px}.np-card .tag{color:#22d3ee;font-size:9px;letter-spacing:.1em}'
  + '#np-go{width:100%;margin-top:8px;padding:9px;font-weight:800;letter-spacing:.16em;background:rgba(34,211,238,.18)!important;border-color:#22d3ee!important;color:#fff!important}#np-go:disabled{opacity:.35;cursor:not-allowed}#np-abort{width:100%;margin-top:4px;display:none;border-color:#ff5577!important;color:#ff9aaa!important}.np-fp{color:#fbbf24;font-size:10px;min-height:14px;margin-top:4px}#np-hangar{width:100%;margin-top:4px;display:none}'
  + '@media(max-width:700px){#nav-panel{top:auto;bottom:8px;left:8px;right:8px;width:auto;max-height:52vh}}';
export const nav = document.createElement('div'); nav.id = 'nav-panel';
nav.innerHTML = '<div class="np-h"><span>PLANETARY NAVIGATION</span><button id="np-min">_</button></div><div id="np-body"><div class="np-sel" id="np-sel"><span id="np-sel-t">THALASSA IV</span><b>\u25BC</b></div><div id="np-list"></div>'
  + '<canvas id="np-map" width="320" height="128"></canvas><canvas id="np-surf" width="320" height="52"></canvas><div id="np-coord" class="np-fp" style="color:#7dd3fc"></div>'
  + '<div class="np-car"><button id="np-prev">\u2039</button><div id="np-track"></div><button id="np-next">\u203A</button></div><div class="np-fp" id="np-fp"></div><button id="np-go">ENGAGE AUTOPILOT</button><button id="np-abort">ABORT AUTOPILOT</button><button id="np-hangar">RETURN TO HANGAR</button></div>';
export let track; // #np-track, looked up in initNav() once the panel is in the document
export function pick(i, scroll) { sel.base = Math.max(0, Math.min(BASES.length - 1, i)); try { localStorage.setItem('stellaris.nav.base', String(sel.base)); } catch (e) {} if (IDLE.includes(nav2.s)) nav2.s = 'BASE_SELECTED'; [...track.children].forEach((e, k) => e.classList.toggle('s', k === sel.base)); if (scroll) track.scrollTo({ left: sel.base * 144 - 6 }); }
export let drag = null;
export let navT = 0;
export function drawMaps(c) {
  const S = currentSystem3D.userData.celestials, P = state.shipPos, cv = $('np-map'), g = cv.getContext('2d'), W = cv.width, H = cv.height;
  g.fillStyle = '#020810'; g.fillRect(0, 0, W, H);
  let a = P.x, b2 = P.x, c2 = P.z, d2 = P.z; for (const o of S) { a = Math.min(a, o.position.x); b2 = Math.max(b2, o.position.x); c2 = Math.min(c2, o.position.z); d2 = Math.max(d2, o.position.z); }
  const sc = Math.min((W - 40) / ((b2 - a) || 1), (H - 28) / ((d2 - c2) || 1)), cx = (a + b2) / 2, cz = (c2 + d2) / 2, X = x => W / 2 + (x - cx) * sc, Z = z => H / 2 + (z - cz) * sc;
  const star = S.find(o => o.userData.kind === 'STAR');
  g.lineWidth = 1; for (const o of S) {
    const u = o.userData;
    if (star && u.kind === 'PLANET') { g.strokeStyle = 'rgba(125,230,255,.14)'; g.beginPath(); g.arc(X(star.position.x), Z(star.position.z), Math.hypot(o.position.x - star.position.x, o.position.z - star.position.z) * sc, 0, 7); g.stroke(); }
    const th = c && o === c; g.fillStyle = u.kind === 'STAR' ? '#ffd166' : th ? '#38bdf8' : '#8aa4b8'; g.beginPath(); g.arc(X(o.position.x), Z(o.position.z), Math.max(2, Math.min(7, u.radius * sc)), 0, 7); g.fill();
    if (th) { g.strokeStyle = '#22d3ee'; g.beginPath(); g.arc(X(o.position.x), Z(o.position.z), 9, 0, 7); g.stroke(); g.fillStyle = '#7dd3fc'; g.fillText('THALASSA IV', X(o.position.x) + 11, Z(o.position.z) + 3); }
  }
  if (c) { const tp = ap.on && ap.aim ? ap.aim : [c.position.x, c.position.y, c.position.z]; g.strokeStyle = ap.on ? '#fbbf24' : 'rgba(34,211,238,.6)'; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(X(P.x), Z(P.z)); g.lineTo(X(tp[0]), Z(tp[2])); g.stroke(); g.setLineDash([]); }
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(X(P.x), Z(P.z) - 5); g.lineTo(X(P.x) + 4, Z(P.z) + 4); g.lineTo(X(P.x) - 4, Z(P.z) + 4); g.fill();
  const km = 40 / sc * 0.1; g.fillStyle = '#7dd3fc'; g.fillRect(8, H - 10, 40, 2); g.fillText(Math.round(km / 1000) * 1000 ? Math.round(km).toLocaleString() + ' km' : '', 52, H - 6); g.fillText('\u2191 -Z   \u2192 +X', W - 74, 11);
}
export function drawSurf(c) {
  const g = $('np-surf').getContext('2d'), W = 320, H = 52; g.fillStyle = '#04121f'; g.fillRect(0, 0, W, H); g.strokeStyle = 'rgba(125,230,255,.15)';
  for (let i = 1; i < 6; i++) { g.beginPath(); g.moveTo(i * W / 6, 0); g.lineTo(i * W / 6, H); g.stroke(); } g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
  const P2 = (la, lo) => [(lo + 180) / 360 * W, (90 - la) / 180 * H];
  BASES.forEach((b, i) => { const p = P2(b.lat, b.lon); g.fillStyle = i === sel.base ? '#22d3ee' : '#4b7388'; g.beginPath(); g.arc(p[0], p[1], i === sel.base ? 3.5 : 2, 0, 7); g.fill(); if (i === sel.base) { g.strokeStyle = '#22d3ee'; g.beginPath(); g.arc(p[0], p[1], 7, 0, 7); g.stroke(); } });
  if (c) { const P = state.shipPos, rx = P.x - c.position.x, ry = P.y - c.position.y, rz = P.z - c.position.z, d = Math.hypot(rx, ry, rz) || 1, th = -c.userData.sphere.rotation.y, lx = rx * Math.cos(th) + rz * Math.sin(th), lz = -rx * Math.sin(th) + rz * Math.cos(th);
    const p = P2(Math.asin(ry / d) * 57.2958, Math.atan2(lx, lz) * 57.2958); g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(p[0] - 3, p[1] - 3); g.lineTo(p[0] + 3, p[1] + 3); g.moveTo(p[0] + 3, p[1] - 3); g.lineTo(p[0] - 3, p[1] + 3); g.stroke(); }
  g.fillStyle = '#7dd3fc'; g.fillText('SURFACE \u00B7 THALASSA IV', 4, 10);
}
const _sl = v3();
export function navUpdate(dt) {
  const show = state.mode === 'flight' && state.hsStage === 0; nav.style.display = show ? 'block' : 'none'; if (!show) mk.style.display = 'none';
  const c = thalassa();
  const now = performance.now() / 1000;
  if (c && c.userData.sphere.userData.bases) {
    const bs = c.userData.sphere.userData.bases, S = state.shipPos;
    for (let i = 0; i < bs.length; i++) {
      const pd = padOf(c, BASES[i]), p = pd.p;
      bs[i].visible = Math.hypot(S.x - p[0], S.y - p[1], S.z - p[2]) < 30000;
      if (!bs[i].visible) continue;
      animBase(bs[i], now);
      if (bs[i].userData.update) { // ship in base-frame metres (PAPI reads the eye's elevation)
        _sl.x = (S.x - p[0]) * 100; _sl.y = (S.y - p[1]) * 100; _sl.z = (S.z - p[2]) * 100; qRotateInv(_sl, pd.q, _sl);
        bs[i].userData.update(now, _sl);
      }
    }
  }
  if (currentSystem3D) updateStations(currentSystem3D, now, dt, state.shipPos);
  navT -= dt; if (!show || navT > 0) return; navT = 0.12;
  const P = state.shipPos, go = $('np-go');
  if (c) { drawMaps(c); drawSurf(c); }
  const b = BASES[sel.base]; let rows = '';
  if (sel.open) { for (const o of currentSystem3D.userData.celestials) if (o.userData.kind === 'PLANET') { const u = o.userData, ok = o === c, cls = (u.name.match(/\((.*)\)/) || [, 'PLANET'])[1], at = u.atmoH ? (ok ? 'N\u2082/O\u2082 \u00B7 ' + u.atmoKm + ' km' : 'ATMO \u00B7 ' + Math.round(u.atmoKm) + ' km') : 'AIRLESS', dk = Math.max(0, Math.hypot(P.x - o.position.x, P.y - o.position.y, P.z - o.position.z) - u.radius) * 0.1;
      rows += '<div class="np-row' + (ok ? '' : ' no') + '"><div class="np-th" style="background:radial-gradient(circle at 35% 30%,#fff,hsl(' + (u.name.length * 47 % 360) + ',55%,45%))"></div><div><b style="color:#fff">' + u.name.split(' (')[0].toUpperCase() + '</b><br><small>' + cls + ' \u00B7 ' + at + '</small></div><div style="text-align:right;color:' + (ok ? '#22d3ee' : '#6b8796') + '">' + Math.round(dk).toLocaleString() + ' km<br><small>' + (ok ? 'NAV READY' : 'NO LANDING DATA') + '</small></div></div>'; }
    $('np-list').innerHTML = rows; }
  [...track.children].forEach((e, i) => { if (c) { const p = padOf(c, BASES[i]).p; e.querySelector('.cd').textContent = Math.round(Math.hypot(P.x - p[0], P.y - p[1], P.z - p[2]) * 0.1).toLocaleString() + ' km'; } else e.querySelector('.cd').textContent = 'NO NAV DATA'; });
  const asg = b.pads.find((p) => p.number === (padAssign[sel.base] || b.atcPad)) || b.pads[0];
  $('np-coord').textContent = b.name + ' \u00B7 ' + Math.abs(b.lat).toFixed(1) + '\u00B0' + (b.lat < 0 ? 'S ' : 'N ') + Math.abs(b.lon).toFixed(1) + '\u00B0' + (b.lon < 0 ? 'W' : 'E') + ' \u00B7 HDG ' + b.hdg + '\u00B0 \u00B7 ' + b.pads.length + ' PADS \u00B7 ASSIGNED ' + asg.id + ' (DECK ' + asg.deck + ' m)';
  const I = ORDER.indexOf(nav2.s), landed = nav2.s === 'LANDED', ab = $('np-abort');
  go.disabled = !c || I >= 0; go.textContent = I >= 0 ? LBL[nav2.s] : 'ENGAGE AUTOPILOT';
  ab.style.display = I >= 0 ? 'block' : 'none'; ab.textContent = landed ? 'LIFT OFF (MANUAL)' : 'ABORT AUTOPILOT'; ab.disabled = I >= 8 && !landed; $('np-hangar').style.display = landed ? 'block' : 'none';
  if (c) { // flight-path geometry from real planetary vectors
    const R = c.userData.radius, rx = P.x - c.position.x, ry = P.y - c.position.y, rz = P.z - c.position.z, d = Math.hypot(rx, ry, rz) || 1, h = d - R, v = ap.on ? ap.dir : (() => { const f = new THREE.Vector3(0, 0, -1).applyQuaternion(state.shipQuat); return [f.x, f.y, f.z]; })();
    const vr = (v[0] * rx + v[1] * ry + v[2] * rz) / d;
    $('np-fp').textContent = h < 3 * R ? 'ALT ' + Math.round(h * 0.1).toLocaleString() + ' km \u00B7 \u03B3 ' + (Math.asin(Math.max(-1, Math.min(1, vr))) * 57.2958).toFixed(1) + '\u00B0 \u00B7 i ' + (Math.acos(Math.max(-1, Math.min(1, -vr))) * 57.2958).toFixed(1) + '\u00B0 \u00B7 HORIZON DIP ' + (Math.acos(R / d) * 57.2958).toFixed(1) + '\u00B0' : '';
  }
}

// DOM insertion and listeners for this section, run once by main.js at boot.
export function initNav() {
  document.body.appendChild(mk);
  bindFlightKeys(window, { flying: () => state.mode === 'flight' || state.mode === 'hyperspace', flight: () => state.flight, cue: (n) => audio.cue && audio.cue(n) });
  window.addEventListener('pointermove', e => { if (nav2.s === 'LANDED' && e.buttons && e.target.tagName === 'CANVAS') { ap.yaw -= e.movementX * 0.008; ap.ph = clamp(ap.ph + e.movementY * 0.06, 1.5, 28); } });
  window.addEventListener('wheel', e => { if (nav2.s === 'LANDED') ap.dist = clamp(ap.dist + e.deltaY * 0.03, 12, 80); }, { passive: true });
  document.head.appendChild(css);
  document.body.appendChild(nav);
  track = $('np-track');
  BASES.forEach((b, i) => {
    const el = document.createElement('div'); el.className = 'np-card'; el.dataset.i = i;
    const h = c => '#' + ('000000' + c.toString(16)).slice(-6);
    el.innerHTML = '<div class="pv" style="background:linear-gradient(#17507e,#7ab0d4 48%,' + h(b.water || b.ground) + ' 50%,' + h(b.ground) + ');box-shadow:inset 0 -6px 0 ' + h(b.light) + '55"></div><b>' + b.name + '</b><small>' + b.region + ' \u00B7 ' + b.terrain + '</small><small>' + b.desc + '</small><small class="tag">' + b.avail + '</small><small class="cd">--</small>';
    track.appendChild(el);
  });
  track.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') drag = { x: e.clientX, l: track.scrollLeft, m: false }; });
  window.addEventListener('pointermove', e => { if (drag) { const dx = e.clientX - drag.x; if (Math.abs(dx) > 5) drag.m = true; if (drag.m) { track.style.scrollBehavior = 'auto'; track.scrollLeft = drag.l - dx; } } });
  window.addEventListener('pointerup', () => { if (drag) { track.style.scrollBehavior = 'smooth'; setTimeout(() => { drag = null; }, 0); } });
  track.addEventListener('click', e => { if (drag && drag.m) return; const cd = e.target.closest('.np-card'); if (cd) pick(+cd.dataset.i, true); });
  $('np-prev').onclick = () => pick(sel.base - 1, true);
  $('np-next').onclick = () => pick(sel.base + 1, true);
  $('np-sel').onclick = () => { sel.open = !sel.open; $('np-list').classList.toggle('o', sel.open); };
  $('np-min').onclick = () => { const bd = $('np-body'); bd.style.display = bd.style.display === 'none' ? '' : 'none'; };
  $('np-go').onclick = apEngage;
  $('np-abort').onclick = () => (nav2.s === 'LANDED' ? apLift() : apAbort());
  $('np-hangar').onclick = () => { go('SPACEFLIGHT'); ap.on = false; nav2.s = 'SPACEFLIGHT'; setMode('hangar'); };
  let saved = 0;
  try { saved = +localStorage.getItem('stellaris.nav.base') || 0; } catch (e) {}
  pick(saved, true);
}
