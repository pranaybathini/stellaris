// Flight environment: atmosphere depth/entry glow, gravity readout, floating-origin rebase.
// Physics (drag, heating, gravity) lives in the ship-sim; this module only presents it.
import { THREE } from '../engine/three.js';
import { BASES, THALASSA } from './universe.js';
import { camera, originShift, state } from './core.js';
import { currentSystem3D } from './state.js';
import { FL, gravityAtSim, renderToSim, resyncPosition } from './flight.js';
import { thalassa } from './nav.js';

export const thalB = new Float32Array(BASES.length * 3), TH_HS = THALASSA.denseKm * 10 / 2.5; // scale height from the central config
BASES.forEach((b, i) => { const la = b.lat * Math.PI / 180, lo = b.lon * Math.PI / 180; thalB[i * 3] = Math.cos(la) * Math.sin(lo); thalB[i * 3 + 1] = Math.sin(la); thalB[i * 3 + 2] = Math.cos(la) * Math.cos(lo); });
const _thal = { tc: [0, 0, 0], tp: [0, 0, 0], trot: [1, 0] };
/** Fill the renderer env's Thalassa fields in place (cleared when Thalassa is not in this system). */
export function thalEnvInto(env) {
  const c = thalassa();
  if (!c) { env.bases = undefined; env.tc = undefined; env.tp = undefined; env.trot = undefined; return env; }
  const th = c.userData.sphere.rotation.y, T = _thal;
  T.tc[0] = c.position.x; T.tc[1] = c.position.y; T.tc[2] = c.position.z;
  T.tp[0] = c.userData.radius; T.tp[1] = THALASSA.atmoKm * 10; T.tp[2] = TH_HS;
  T.trot[0] = Math.cos(th); T.trot[1] = Math.sin(th);
  env.bases = thalB; env.tc = T.tc; env.tp = T.tp; env.trot = T.trot;
  return env;
}
export function thalEnv() { const c = thalassa(); if (!c) return {}; const th = c.userData.sphere.rotation.y; return { bases: thalB, tc: [c.position.x, c.position.y, c.position.z], tp: [c.userData.radius, THALASSA.atmoKm * 10, TH_HS], trot: [Math.cos(th), Math.sin(th)] }; }
export let entryGlow = 0;
export const atmo = { k: 0, H: 1, dens: 0, fade: 1, alt: 0, col: new THREE.Color(0x000000) };
export const atmoEl = document.createElement('div');
atmoEl.style.cssText = 'position:fixed;top:12%;left:50%;transform:translateX(-50%);padding:3px 12px;font:600 11px monospace;letter-spacing:.1em;color:#7dd3fc;border:1px solid rgba(125,211,252,.5);border-radius:3px;background:rgba(4,12,26,.7);display:none;z-index:40;pointer-events:none;white-space:nowrap';
export const entryEl = document.createElement('div');
entryEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:38;opacity:0;box-shadow:inset 0 0 170px 45px rgba(255,120,40,.75)';
// Depth into the nearest atmosphere (0 at its upper edge -> 1 at the surface): drives sky colour, haze, star fade, entry glow
export function updateAtmosphere(dt, sunDir) {
  const P = state.shipPos, flying = (state.mode === 'flight' || state.mode === 'hyperspace') && state.hsStage === 0;
  let best = null, bk = 0, balt = 0;
  if (flying && currentSystem3D) for (const c of currentSystem3D.userData.celestials) {
    const u = c.userData; if (!u.atmoH) continue;
    const alt = Math.hypot(P.x - c.position.x, P.y - c.position.y, P.z - c.position.z) - u.radius, k = 1 - alt / u.atmoH;
    if (k > bk) { bk = k; best = c; balt = alt; }
  }
  if (best) {
    const u = best.userData, ux = P.x - best.position.x, uy = P.y - best.position.y, uz = P.z - best.position.z, ul = Math.hypot(ux, uy, uz) || 1;
    const sh = (ux * sunDir[0] + uy * sunDir[1] + uz * sunDir[2]) / ul, m = 0.1 + 0.9 * Math.max(0, Math.min(1, (sh + 0.1) / 0.6));
    atmo.H = u.atmoH; atmo.alt = balt * 0.1; atmo.phys = u.name.startsWith('Thalassa'); atmo.day = Math.max(0, Math.min(1, (sh + 0.1) / 0.6)); atmo.col.r = u.sky[0] * m; atmo.col.g = u.sky[1] * m; atmo.col.b = u.sky[2] * m;
  }
  atmo.k += (bk - atmo.k) * Math.min(1, dt * 4); if (atmo.k < 0.01) atmo.phys = false;
  atmo.sf = atmo.phys ? Math.exp(-(1 - Math.exp(-0.55 * Math.exp(-Math.max(0, atmo.alt * 10) / TH_HS) * 2.2)) * (atmo.day || 0) * 8) : 1; // stars vanish as the scattered sky brightens
  atmo.dens = atmo.k * atmo.k * 1.6 / atmo.H; atmo.fade = 1 - Math.min(1, atmo.k * 2.2);
  // entry glow follows the sim's stagnation heating (W/m²), so it appears only with real speed through real air
  const flux = FL.sim && flying ? FL.sim.state.heatFlux : 0;
  entryGlow += (Math.min(1, flux / 6e5) - entryGlow) * Math.min(1, dt * 5);
  entryEl.style.opacity = String(entryGlow * 0.85);
  const show = flying && best && atmo.k > 0.02;
  atmoEl.style.display = show ? 'block' : 'none';
  if (show) atmoEl.textContent = 'ATMOSPHERE // ' + best.userData.name.split(' (')[0] + ' // ALT ' + Math.round(atmo.alt).toLocaleString() + ' km';
}
// Gravity at a render-space point, in render units/s² (the sim's field; legacy STELLARIS.gravityAt API)
export const _g = new THREE.Vector3();
const _gp = { x: 0, y: 0, z: 0 }, _ga = { x: 0, y: 0, z: 0 };
export function gravityAt(P) {
  renderToSim(_gp, P, originShift);
  gravityAtSim(_ga, _gp);
  return _g.set(_ga.x / 100, _ga.y / 100, _ga.z / 100);
}
// YXZ Euler angles from a quaternion (inverse of Quaternion.setFromEuler above)
export function eulerFromQuat(q, e) {
  const x = q.x, y = q.y, z = q.z, w = q.w;
  const m13 = 2 * (x * z + w * y), m21 = 2 * (x * y + w * z), m22 = 1 - 2 * (x * x + z * z), m23 = 2 * (y * z - w * x), m31 = 2 * (x * z - w * y), m33 = 1 - 2 * (x * x + y * y), m11 = 1 - 2 * (y * y + z * z);
  e.x = Math.asin(-Math.max(-1, Math.min(1, m23)));
  if (Math.abs(m23) < 0.9999999) { e.y = Math.atan2(m13, m33); e.z = Math.atan2(m21, m22); } else { e.y = Math.atan2(-m31, m11); e.z = 0; }
  return e;
}
// Floating origin: keep the ship near (0,0,0) so float32 rendering stays precise at planetary distances
const _shift = [0, 0, 0];
export function rebase() { // returns the [x, y, z] shift subtracted from every scene position
  const P = state.shipPos, ox = P.x, oy = P.y, oz = P.z;
  _shift[0] = ox; _shift[1] = oy; _shift[2] = oz;
  if (currentSystem3D) for (const c of currentSystem3D.children) { c.position.x -= ox; c.position.y -= oy; c.position.z -= oz; }
  camera.position.x -= ox; camera.position.y -= oy; camera.position.z -= oz; camera.target.x -= ox; camera.target.y -= oy; camera.target.z -= oz;
  originShift.x += ox; originShift.y += oy; originShift.z += oz; P.x = P.y = P.z = 0;
  return _shift;
}
export function unrebase() {
  if (currentSystem3D) for (const c of currentSystem3D.children) { c.position.x += originShift.x; c.position.y += originShift.y; c.position.z += originShift.z; }
  originShift.x = originShift.y = originShift.z = 0;
  resyncPosition(); // the ship-sim takes state.shipPos as written in the restored frame
}

// DOM insertion and listeners for this section, run once by main.js at boot.
export function initEnvironment() {
  document.body.appendChild(atmoEl);
  document.body.appendChild(entryEl);
}
