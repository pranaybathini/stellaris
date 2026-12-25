// Flight cameras: CHASE (spring-damped, speed-based FOV), COCKPIT, ORBIT (mouse drag), PHOTO (free camera, world
// paused, HUD hidden), CINEMATIC (slow drifting shots). Distances scale with the ship's bounding radius, so the same
// framing works for the legacy ~5 unit meshes and the true-scale (0.01) ships.
import { THREE } from '../engine/three.js';
import { safeRectFromPixels } from './hangar.js';

export const CAMERA_MODES = ['CHASE', 'COCKPIT', 'ORBIT', 'PHOTO', 'CINEMATIC'];
const LEGACY_MODE = { CHASE: 'CHASE', CINEMATIC: 'CINEMATIC', COCKPIT: 'COCKPIT', ORBIT: 'ORBIT', FREE: 'PHOTO', PHOTO: 'PHOTO' };
export const normalizeMode = (m) => LEGACY_MODE[m] || 'CHASE';

const _v = new THREE.Vector3(), _u = new THREE.Vector3(), _f = new THREE.Vector3(), _look = new THREE.Vector3();

export function createCameraRig() {
  return {
    mode: '', cockpit: false, rel: new THREE.Vector3(0, 1, 6), relVel: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0),
    fov: 60, shake: 0, shakeT: 0,
    photo: { pos: new THREE.Vector3(), yaw: 0, pitch: 0, lastYaw: null, lastPitch: null },
    cine: { t: 99, n: 0, rel: new THREE.Vector3(), drift: new THREE.Vector3(), fov: 40 },
  };
}

/** Render units per metre the flight camera uses for a ship group (the builder swaps in a hangar scale while docked). */
export function flightScaleOf(ship) {
  const s = ship && ship.userData && ship.userData.ship;
  return s && s.flightScale > 0 ? s.flightScale : (ship && ship.scale && ship.scale.x) || 1;
}

/**
 * Bounding radius of a ship group in render units at flight scale. The radius is measured once in the group's own
 * (unscaled) frame, through the inverse of its world matrix, so neither the hangar presentation scale nor a parent
 * transform leaks into it; then it is multiplied by the flight scale exactly once.
 */
export function shipRadius(ship) {
  if (!ship) return 2.5;
  const k = flightScaleOf(ship);
  if (!(ship.userData._radiusM > 0)) {
    ship.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(ship.matrixWorld).invert(), m = new THREE.Matrix4();
    let r = 0;
    const visit = (o) => {
      const pos = o.geometry && o.geometry.positions;
      if (pos && pos.length) {
        const e = m.multiplyMatrices(inv, o.matrixWorld).elements;
        for (let i = 0; i < pos.length; i += 3) {
          const x = pos[i], y = pos[i + 1], z = pos[i + 2];
          const wx = e[0] * x + e[4] * y + e[8] * z + e[12], wy = e[1] * x + e[5] * y + e[9] * z + e[13], wz = e[2] * x + e[6] * y + e[10] * z + e[14];
          const d = wx * wx + wy * wy + wz * wz; if (d > r) r = d;
        }
      }
      for (const c of o.children) if (c.visible !== false) visit(c);
    };
    visit(ship);
    r = Math.sqrt(r);
    ship.userData._radiusM = r > 1e-6 ? r : 2.5 / k; // group-local units (metres for the true-scale ships)
  }
  return ship.userData._radiusM * k;
}

/**
 * Cockpit eye in ship-local metres. The ships author userData.ship.cockpitEye at the canopy and list the meshes that
 * would sit in front of the lens (glass, an enclosing bridge block) in userData.ship.cockpitHide; COCKPIT hides those
 * (setCockpitView) and keeps the instruments and the canopy frame. The authored eye is used when rays cast forward
 * (and a little up, left and right) from it clear every other opaque triangle of the ship. Otherwise, as a safety
 * net, the eye rises up to 3 m until the rays are clear, or moves forward past the last surface they
 * hit. Cached per ship group. Positions are taken through the inverse of the ship's own matrix, so the result is
 * the same in the hangar presentation and in flight.
 */
const EYE_RAYS = [[0, 0, -1], [0, 0.1, -1], [-0.17, 0, -1], [0.17, 0, -1]].map((d) => { const l = Math.hypot(d[0], d[1], d[2]); return [d[0] / l, d[1] / l, d[2] / l]; });
const RAY_RANGE_M = 60;

/** Meshes hidden in COCKPIT: the ship's authored cockpitHide list, else glass and small parts within 1.2 m of the eye. */
export function cockpitHiddenSet(ship) {
  const u = ship.userData, s = u.ship;
  if (u._cockpitHide) return u._cockpitHide;
  const set = new Set();
  if (s && Array.isArray(s.cockpitHide) && s.cockpitHide.length) for (const o of s.cockpitHide) set.add(o);
  else if (s) {
    const eye = s.cockpitEye || [0, 0, 0];
    ship.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(ship.matrixWorld).invert(), m = new THREE.Matrix4();
    const visit = (o) => { if (o !== ship && o.geometry && nearEye(o, eye, inv, m)) set.add(o); for (const ch of o.children) visit(ch); };
    visit(ship);
  }
  u._cockpitHide = set;
  return set;
}

/** Ship-local triangles (metres) of every opaque mesh that stays visible in COCKPIT, as a flat Float32Array (9 per tri). */
function cockpitBlockers(ship, hidden) {
  ship.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(ship.matrixWorld).invert(), m = new THREE.Matrix4();
  const tris = [];
  const visit = (o) => {
    if (hidden.has(o)) return; // a hidden part hides its children too
    const g = o.geometry, p = g && g.positions, mat = o.material;
    if (o !== ship && p && p.length >= 9 && !(mat && mat.transparent)) {
      m.multiplyMatrices(inv, o.matrixWorld);
      const e = m.elements, idx = g.indices;
      const n = idx ? idx.length : p.length / 3;
      for (let i = 0; i < n; i++) {
        const j = (idx ? idx[i] : i) * 3, x = p[j], y = p[j + 1], z = p[j + 2];
        tris.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
      }
    }
    for (const c of o.children) if (c.visible !== false) visit(c);
  };
  visit(ship);
  return Float32Array.from(tris);
}

/** Glass, mullions and instrument glow within 1.2 m of the eye (fallback when a ship lists no cockpitHide). */
function nearEye(o, eye, inv, m) {
  const p = o.geometry && o.geometry.positions, mat = o.material;
  if (!p || !((mat && mat.transparent) || p.length < 900)) return false;
  m.multiplyMatrices(inv, o.matrixWorld);
  const e = m.elements;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    const wx = e[0] * x + e[4] * y + e[8] * z + e[12], wy = e[1] * x + e[5] * y + e[9] * z + e[13], wz = e[2] * x + e[6] * y + e[10] * z + e[14];
    if (Math.hypot(wx - eye[0], wy - eye[1], wz - eye[2]) < 1.2) return true;
  }
  return false;
}

/** Nearest hit distance of the ray o + t·d (0.05 < t < RAY_RANGE_M) with any triangle in `tris`, or Infinity. */
export function rayHit(tris, ox, oy, oz, dx, dy, dz) {
  let best = Infinity;
  for (let i = 0; i < tris.length; i += 9) {
    const ax = tris[i], ay = tris[i + 1], az = tris[i + 2];
    const e1x = tris[i + 3] - ax, e1y = tris[i + 4] - ay, e1z = tris[i + 5] - az;
    const e2x = tris[i + 6] - ax, e2y = tris[i + 7] - ay, e2z = tris[i + 8] - az;
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) continue; // both faces block: the view is the same from inside a part
    const f = 1 / det, sx = ox - ax, sy = oy - ay, sz = oz - az;
    const u = f * (sx * px + sy * py + sz * pz); if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const v = f * (dx * qx + dy * qy + dz * qz); if (v < 0 || u + v > 1) continue;
    const t = f * (e2x * qx + e2y * qy + e2z * qz);
    if (t > 0.05 && t < RAY_RANGE_M && t < best) best = t;
  }
  return best;
}

/** True when every probe ray from (x, y, z) leaves the ship without hitting a blocker triangle. */
export function eyeIsClear(tris, x, y, z) { return EYE_RAYS.every((d) => rayHit(tris, x, y, z, d[0], d[1], d[2]) === Infinity); }

/** Pure part of clearCockpitEye (exported for tests): authored eye + blocker triangles -> clear eye (the fallback search). */
export function clearEyeFrom(eye, tris) {
  const clear = (x, y, z) => eyeIsClear(tris, x, y, z);
  for (let dy = 0.1; dy <= 3.0001; dy += 0.25) if (clear(eye[0], eye[1] + dy, eye[2])) return [eye[0], eye[1] + dy, eye[2]];
  let z = eye[2];
  const y = eye[1] + 0.1;
  for (let pass = 0; pass < 6; pass++) {
    let front = Infinity;
    for (const d of EYE_RAYS) {
      const t = rayHit(tris, eye[0], y, z, d[0], d[1], d[2]);
      if (t !== Infinity) front = Math.min(front, z + t * d[2]);
    }
    if (front === Infinity) break;
    z = front - 0.35;
  }
  return [eye[0], y, z];
}

export function clearCockpitEye(ship) {
  const u = ship && ship.userData, s = u && u.ship;
  if (!s) return null;
  if (u._eye) return u._eye;
  const eye = s.cockpitEye || [0, 0, 0], tris = cockpitBlockers(ship, cockpitHiddenSet(ship));
  u._eyeAuthored = eyeIsClear(tris, eye[0], eye[1], eye[2]);
  u._eye = u._eyeAuthored ? eye.slice() : clearEyeFrom(eye, tris);
  return u._eye;
}

/** Cockpit eye in ship-local render units: the clear-view eye (metres) × group scale, else an offset from R. */
export function cockpitEye(out, ship, R) {
  const e = clearCockpitEye(ship);
  if (e) { const k = flightScaleOf(ship); return out.set(e[0] * k, e[1] * k, e[2] * k); }
  return out.set(0, 0.2 * R, -0.3 * R);
}

/**
 * COCKPIT hides the ship's own cockpitHide meshes (canopy glass, an enclosing bridge block) so nothing sits in front
 * of the lens; leaving restores each to the visibility it had before. Idempotent per frame.
 */
export function setCockpitView(ship, on) {
  const u = ship && ship.userData;
  if (!u || !!u._cockpitOn === !!on) return;
  u._cockpitOn = !!on;
  const set = cockpitHiddenSet(ship);
  if (on) {
    u._cockpitWas = new Map();
    for (const o of set) { u._cockpitWas.set(o, o.visible !== false); o.visible = false; }
  } else {
    const was = u._cockpitWas;
    for (const o of set) o.visible = was && was.has(o) ? was.get(o) : true;
    u._cockpitWas = null;
  }
}

/** Camera shake impulse (degrees-ish amplitude), e.g. boost onset 0.15, collisions by impulse. */
export function cameraImpulse(rig, amount, seconds = 0.25) { rig.shake = Math.max(rig.shake, amount); rig.shakeT = Math.max(rig.shakeT, seconds); }

/** Critically damped spring toward `target`, stable for any dt (per component, allocation-free). */
export function smoothDamp(cur, target, vel, smoothTime, dt) {
  const omega = 2 / Math.max(1e-4, smoothTime), x = omega * dt, ex = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  let change = cur.x - target.x, temp = (vel.x + omega * change) * dt;
  vel.x = (vel.x - omega * temp) * ex; cur.x = target.x + (change + temp) * ex;
  change = cur.y - target.y; temp = (vel.y + omega * change) * dt;
  vel.y = (vel.y - omega * temp) * ex; cur.y = target.y + (change + temp) * ex;
  change = cur.z - target.z; temp = (vel.z + omega * change) * dt;
  vel.z = (vel.z - omega * temp) * ex; cur.z = target.z + (change + temp) * ex;
}

/**
 * Place the camera for this frame. ctx: { mode, ship, shipPos, shipQuat, R, speedFrac, boosting, cruising, hsStage,
 * hyperIntensity, reducedMotion, orbitYaw, orbitPitch, orbitDist, keys }. Returns the FOV in use.
 */
export function updateCamera(camera, rig, ctx, dt) {
  const mode = ctx.mode, R = ctx.R, P = ctx.shipPos, Q = ctx.shipQuat;
  if (!(dt >= 0 && dt < 1e3)) dt = 0;
  // A non-finite spring state would stick forever (NaN in, NaN out): drop it and re-enter the mode.
  if (!Number.isFinite(rig.rel.x + rig.rel.y + rig.rel.z + rig.relVel.x + rig.relVel.y + rig.relVel.z + rig.fov)) {
    rig.mode = ''; rig.rel.set(0, 1, 6); rig.relVel.set(0, 0, 0); rig.fov = 60;
  }
  const entering = rig.mode !== mode; rig.mode = mode;
  const hyper = ctx.hsStage >= 1 && ctx.hsStage <= 7;
  let fov = 60, look = _look, upTarget = _u.set(0, 1, 0).applyQuaternion(Q);
  const fwd = _f.set(0, 0, -1).applyQuaternion(Q);
  rig.cockpit = mode === 'COCKPIT' && !hyper;
  if (rig.cockpit) {
    cockpitEye(_v, ctx.ship, R).applyQuaternion(Q);
    camera.position.set(P.x + _v.x, P.y + _v.y, P.z + _v.z);
    rig.rel.copy(_v); rig.relVel.set(0, 0, 0); rig.up.copy(upTarget);
    look.copy(camera.position).addScaledVector(fwd, 100 * R);
    fov = 72 + 6 * ctx.speedFrac + (ctx.boosting ? 5 : 0);
  } else if (mode === 'ORBIT' && !hyper) {
    const d = R * ctx.orbitDist * 0.4, cp = Math.cos(ctx.orbitPitch);
    _v.set(Math.sin(ctx.orbitYaw) * cp * d, Math.sin(ctx.orbitPitch) * d, Math.cos(ctx.orbitYaw) * cp * d);
    if (entering) rig.relVel.set(0, 0, 0);
    smoothDamp(rig.rel, _v, rig.relVel, 0.15, dt);
    camera.position.set(P.x + rig.rel.x, P.y + rig.rel.y, P.z + rig.rel.z);
    look.copy(P); upTarget.set(0, 1, 0); fov = 55;
  } else if (mode === 'PHOTO') {
    const ph = rig.photo;
    if (entering) { // start from wherever the camera is
      ph.pos.copy(camera.position);
      _v.copy(ph.pos).sub(P); const dl = _v.length(); // never start inside the hull
      if (dl < 1.5 * R) ph.pos.copy(P).addScaledVector(dl > 1e-9 ? _v.multiplyScalar(1 / dl) : _v.set(0, 0.3, 1).normalize(), 1.5 * R);
      _v.copy(P).sub(ph.pos).normalize();
      ph.yaw = Math.atan2(-_v.x, -_v.z); ph.pitch = Math.asin(Math.max(-1, Math.min(1, _v.y)));
      ph.lastYaw = ctx.orbitYaw; ph.lastPitch = ctx.orbitPitch;
    }
    const k = ctx.keys || {}, on = (c) => (k[c] ? 1 : 0), sp = R * 2 * (k.ShiftLeft || k.ShiftRight ? 5 : 1);
    ph.yaw += (ctx.orbitYaw - ph.lastYaw) + (on('ArrowLeft') - on('ArrowRight')) * dt * 0.9;
    ph.pitch = Math.max(-1.5, Math.min(1.5, ph.pitch - (ctx.orbitPitch - ph.lastPitch) + (on('ArrowUp') - on('ArrowDown')) * dt * 0.9));
    ph.lastYaw = ctx.orbitYaw; ph.lastPitch = ctx.orbitPitch;
    const cy = Math.cos(ph.yaw), sy = Math.sin(ph.yaw), cpp = Math.cos(ph.pitch);
    const fx = -sy * cpp, fy = Math.sin(ph.pitch), fz = -cy * cpp, rx = cy, rz = -sy;
    const mf = on('KeyW') - on('KeyS'), mr = on('KeyD') - on('KeyA'), mu = on('KeyR') - on('KeyF');
    ph.pos.x += (fx * mf + rx * mr) * sp * dt; ph.pos.y += (fy * mf + mu) * sp * dt; ph.pos.z += (fz * mf + rz * mr) * sp * dt;
    camera.position.copy(ph.pos); look.set(ph.pos.x + fx, ph.pos.y + fy, ph.pos.z + fz); upTarget.set(0, 1, 0);
    rig.rel.copy(ph.pos).sub(P); fov = 50;
  } else if (mode === 'CINEMATIC' && !hyper) {
    const c = rig.cine;
    c.t += dt;
    if (c.t > 8 || entering) { // a new slow shot: deterministic sequence of angles around the ship
      c.t = 0; c.n++;
      const a = c.n * 2.399, el = 0.15 + 0.35 * Math.sin(c.n * 1.7), dist = R * (3.2 + 2.5 * ((c.n * 0.618) % 1));
      c.rel.set(Math.sin(a) * Math.cos(el) * dist, Math.sin(el) * dist, Math.cos(a) * Math.cos(el) * dist).applyQuaternion(Q);
      c.drift.set(Math.cos(a), 0.2, -Math.sin(a)).multiplyScalar(R * 0.12);
      c.fov = 34 + 10 * ((c.n * 0.37) % 1);
      if (entering) rig.rel.copy(c.rel);
    }
    _v.copy(c.rel).addScaledVector(c.drift, c.t);
    smoothDamp(rig.rel, _v, rig.relVel, 0.9, dt);
    camera.position.set(P.x + rig.rel.x, P.y + rig.rel.y, P.z + rig.rel.z);
    look.copy(P); fov = c.fov;
  } else { // CHASE (and every mode during the hyperspace sequence)
    const hi = ctx.hyperIntensity || 0;
    if (hyper) _v.set(0.45 * R, 0.55 * R, (2.6 - 0.37 * hi) * R); else _v.set(0, 0.62 * R, 3.1 * R);
    _v.applyQuaternion(Q);
    if (entering) { rig.rel.copy(_v); rig.relVel.set(0, 0, 0); }
    smoothDamp(rig.rel, _v, rig.relVel, hyper ? 0.25 : 0.12, dt);
    const lim = 6 * R, l = rig.rel.length(); if (l > lim) rig.rel.multiplyScalar(lim / l); // never lose the ship
    camera.position.set(P.x + rig.rel.x, P.y + rig.rel.y, P.z + rig.rel.z);
    look.copy(P).addScaledVector(fwd, (hyper ? 9 : 6) * R);
    fov = 60 + 10 * Math.min(1, ctx.speedFrac) + (ctx.boosting ? 6 : 0) + (ctx.cruising ? 8 : 0);
  }
  if (ctx.hsStage >= 3 && ctx.hsStage <= 6) fov += ctx.reducedMotion ? 8 : 24;
  // the camera's up follows the ship's up (smoothly), so loops and rolls keep the horizon of the ship
  const ku = 1 - Math.exp(-dt * 6);
  rig.up.lerp(upTarget, entering ? 1 : ku).normalize();
  // shake: decays over shakeT; never with reduced motion
  if (rig.shakeT > 0 && !ctx.reducedMotion) {
    const a = rig.shake * Math.PI / 180 * camera.position.distanceTo(look);
    look.x += (Math.random() - 0.5) * a; look.y += (Math.random() - 0.5) * a;
  }
  rig.shakeT = Math.max(0, rig.shakeT - dt); if (rig.shakeT === 0) rig.shake = 0;
  rig.fov += (fov - rig.fov) * (entering ? 1 : 1 - Math.exp(-dt * 5));
  camera.fov = rig.fov; camera.updateProjectionMatrix();
  camera.up.copy(rig.up);
  camera.lookAt(look);
  return rig.fov;
}

// ---------------------------------------------------------------------------------------------------------
// Hangar presentation camera: framed from the ship's own presets (ship-builder hangarFramingFor), so every class
// sits in the free band between the top bar and the camera button bar at any viewport.
// ---------------------------------------------------------------------------------------------------------
export const HANGAR_PRESETS = ['orbit', 'front', 'side', 'rear', 'top'];
const ZOOM_IN = 0.72, ZOOM_OUT = 1.18; // zoom limits as a fraction of the auto-rotate (orbit) distance
/** Legacy fixed orbit distance the module-inspection angles (panels.js) were tuned for. */
export const HANGAR_LEGACY_DIST = 10.5;

/** Pixel band between the top bar's bottom and the camera bar's top (whole viewport when a bar is hidden). */
export function hangarBand(w, h, doc = typeof document !== 'undefined' ? document : null) {
  const rect = (sel) => { const e = doc && doc.querySelector(sel); return e && e.getClientRects().length ? e.getBoundingClientRect() : null; };
  const tb = rect('.top-bar'), cb = rect('.camera-bar');
  const top = tb ? Math.max(0, tb.bottom) : 0;
  const bottom = cb && cb.top > top + 80 ? cb.top : h;
  return { top: Math.round(top), bottom: Math.round(bottom) };
}

/**
 * The hangar view for a ship at a viewport: { key, framing, orbit, min, max }. Cached on the ship group per
 * viewport and band, so a resize or a new ship refreshes it. `band` is { top, bottom } in CSS pixels.
 */
export function hangarView(ship, w, h, band) {
  const s = ship && ship.userData && ship.userData.ship;
  if (!s || typeof s.hangarFramingFor !== 'function' || !(w > 0 && h > 0)) return null;
  const b = band || { top: 0, bottom: h };
  const key = `${w}x${h}:${b.top}-${b.bottom}`;
  const c = ship.userData._hangarView;
  if (c && c.key === key) return c;
  const safe = safeRectFromPixels({ width: w, height: h, top: b.top, bottom: b.bottom });
  const framing = s.hangarFramingFor(w / h, safe);
  const P = framing.presets, orbit = P.orbit.dist;
  let closest = orbit;
  for (const k of HANGAR_PRESETS) if (P[k]) closest = Math.min(closest, P[k].dist);
  const view = { key, framing, orbit, min: Math.min(ZOOM_IN * orbit, closest), max: ZOOM_OUT * orbit };
  ship.userData._hangarView = view;
  return view;
}

/** Point the hangar orbit at one of the framing presets (FRONT looks at the nose, ENGINES at the tail). */
export function applyHangarPreset(st, view, preset, keepYaw = false) {
  if (!view) return false;
  const p = view.framing.presets[preset] || view.framing.presets.orbit;
  if (!keepYaw) st.orbitYaw = p.yaw;
  st.orbitPitch = p.pitch; st.orbitDist = p.dist;
  return true;
}

/** Hangar camera position and target for the current orbit angles, distance clamped to the view's zoom limits. */
export function hangarCameraPose(view, yaw, pitch, dist, outPos, outTarget) {
  const d = Math.max(view.min, Math.min(view.max, dist));
  const t = view.framing.targetAt(d), cp = Math.cos(pitch);
  outTarget.set(t[0], t[1], t[2]);
  outPos.set(t[0] + Math.sin(yaw) * cp * d, t[1] + Math.sin(pitch) * d, t[2] + Math.cos(yaw) * cp * d);
  return d;
}
