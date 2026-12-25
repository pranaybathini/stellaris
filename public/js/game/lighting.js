// Lighting and exposure director. Called once per frame by loop.js before render.
// ctx = { mode: 'hangar'|'flight'|'hyperspace'|'galaxy'|'systems', dt, state, renderer, scene, camera, env? }
// Every field may be missing: the function then does what it can and returns.
//
// Each frame it builds one lighting record (engine/light.js createLighting) and hands it to renderer.setLighting,
// then adapts exposure toward the context target and calls renderer.setExposure.
// The key light comes from the live star mesh, so the visible star and the lit side always agree.
import {
  AMBIENT_FRACTION, AMBIENT_TINT, EXPOSURE, adaptExposure, blendExposure, createLighting, kelvinToSrgb, luminance,
  planetShine, starLightColor, sunIntensity,
} from '../engine/light.js';
import { HANGAR_DECK_Y } from './hangar.js';
import { PLANET_DATA, STAR_CATALOGUE } from '../sim/systems.js';
import { hyperFlashOpacity, HYPER_STREAK_GAIN } from './hyperspace.js';
import { STAR_SYSTEMS } from './systems-data.js';

const rec = createLighting();
let exposure = EXPOSURE.hangar;
let calls = 0;
let lastTarget = EXPOSURE.hangar;
let lastContext = 'hangar';

/** Diagnostics for tests and tooling. */
export function lightingStats() {
  return { calls, exposure, target: lastTarget, context: lastContext };
}

/** The legacy engine-coloured point light is retired: loop.js should drop it. */
export function hangarEngineLightIntensity() { return 0; }

// ---------------------------------------------------------------------------------------------------------
// Small vector helpers on [x, y, z] arrays (no allocation in the per-frame path beyond a few scratch arrays)
// ---------------------------------------------------------------------------------------------------------
const sub = (a, b, o) => { o[0] = a[0] - b[0]; o[1] = a[1] - b[1]; o[2] = a[2] - b[2]; return o; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; a[0] /= l; a[1] /= l; a[2] /= l; return a; };
const sat = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const hexLin = (hex) => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255].map((v) => Math.pow(v, 2.2));
const colorLin = (c) => (c && typeof c.r === 'number' ? [c.r, c.g, c.b].map((v) => Math.pow(v, 2.2)) : [0.5, 0.5, 0.5]);

// World position of a celestial body: its ancestors carry translation only (system group, space group).
function worldPos(obj, out) {
  out[0] = out[1] = out[2] = 0;
  for (let o = obj; o; o = o.parent) { out[0] += o.position.x; out[1] += o.position.y; out[2] += o.position.z; }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Scene discovery and one-time material dressing
// ---------------------------------------------------------------------------------------------------------
const dressed = new WeakSet();
const PANEL_SIZE_M = { WRAITH: 0.55, PHANTOM: 0.8, NOVA: 0.7, TITAN: 1.4, SPECTRE: 0.9, VOYAGER: 0.8 };

// Atmosphere tint from the composition string: Rayleigh blue for N2/O2, warmer and paler for CO2, dust and haze.
function atmoTintFor(atm) {
  if (!atm) return null;
  const c = String(atm.comp || '');
  let hex = 0x6fa8ff;                                   // N2/O2 Rayleigh blue
  if (/haze/i.test(c)) hex = 0xd9a066;
  else if (/dust/i.test(c)) hex = 0xd8b88c;
  else if (/SO|CO₂\/SO/i.test(c)) hex = 0xe0c49a;
  else if (/CO₂/.test(c) && !/N₂/.test(c)) hex = 0xe8c8a8;
  else if (/H₂/.test(c)) hex = 0xbcd4ff;
  else if (/exotic/i.test(c)) hex = 0xc8a8ff;
  return { hex, strength: Math.min(1, Math.max(0.12, (atm.bar || 1) * 0.6)) };
}

function dress(obj) {
  if (dressed.has(obj)) return;
  dressed.add(obj);
  const u = obj.userData || {};
  if (u.kind === 'STAR' && obj.material) {
    const cat = STAR_CATALOGUE[u.name];
    if (cat && obj.material.temperatureK === undefined) obj.material.temperatureK = cat.teff;
  } else if (u.kind === 'PLANET' && u.sphere && u.sphere.material) {
    const d = PLANET_DATA[u.name];
    const t = d ? atmoTintFor(d.atm) : null;
    const m = u.sphere.material;
    if (t && m.atmoColor === undefined) { m.atmoColor = t.hex; m.atmoStrength = t.strength; }
  } else if (u.shipClass) {
    const size = PANEL_SIZE_M[String(u.shipClass).toUpperCase()] || 0.8;
    const walk = (o) => {
      const m = o.material;
      if (m && (m.type === 'standard' || !m.type) && m.panelSize === undefined && !(m.emissiveStrength > 1.5)) m.panelSize = size;
      for (let i = 0; i < o.children.length; i++) walk(o.children[i]);
    };
    walk(obj);
  }
}

// Collect stars, planets, the hangar, the ship and the tunnel. The scene is shallow where these live.
const found = { stars: [], planets: [], hangar: null, ship: null, tunnel: null };
function discover(scene) {
  found.stars.length = 0; found.planets.length = 0; found.hangar = null; found.ship = null; found.tunnel = null;
  const visit = (o, depth) => {
    const u = o.userData;
    if (u) {
      if (u.kind === 'STAR') { found.stars.push(o); dress(o); return; }
      if (u.kind === 'PLANET') { found.planets.push(o); dress(o); return; }
      if (u.shafts && !found.hangar) found.hangar = o;
      if (u.shipClass && !found.ship) { found.ship = o; dress(o); return; }
    }
    if (o.material && o.material.type === 'tunnel') found.tunnel = o;
    if (depth > 3) return;
    for (let i = 0; i < o.children.length; i++) visit(o.children[i], depth + 1);
  };
  visit(scene, 0);
}

// ---------------------------------------------------------------------------------------------------------
// Flight / space lighting
// ---------------------------------------------------------------------------------------------------------
const _cam = [0, 0, 0], _p = [0, 0, 0], _s = [0, 0, 0], _d = [0, 0, 0], _L = [0, 0, 0], _fwd = [0, 0, -1];
const _bodies = [];   // { c:[x,y,z], r, atmoH, planet }

function keyStar(cam) {
  let best = null, bestScore = -1;
  for (const st of found.stars) {
    const c = worldPos(st, [0, 0, 0]);
    const R = st.userData.radius || 1;
    const T = (STAR_CATALOGUE[st.userData.name] || {}).teff || 5800;
    const d2 = Math.max(1, (c[0] - cam[0]) ** 2 + (c[1] - cam[1]) ** 2 + (c[2] - cam[2]) ** 2);
    const score = (R * R * Math.pow(T / 5800, 4)) / d2;
    if (score > bestScore) { bestScore = score; best = { c, R, T, obj: st }; }
  }
  return best;
}

function spaceLighting(ctx, cam) {
  const star = keyStar(cam);
  _bodies.length = 0;
  for (const pl of found.planets) {
    const u = pl.userData;
    _bodies.push({ c: worldPos(pl, [0, 0, 0]), r: u.radius || 1, atmoH: u.atmoH || 0, planet: pl });
  }
  if (star) {
    rec.sunPos[0] = star.c[0]; rec.sunPos[1] = star.c[1]; rec.sunPos[2] = star.c[2]; rec.sunPos[3] = 1;
    rec.sunRadius = star.R;
    // Reference distance: mean planet orbit around this star, so the ship near a planet sees about 1.0.
    let dRef = 0;
    for (const b of _bodies) dRef += len(sub(b.c, star.c, _d));
    dRef = _bodies.length ? dRef / _bodies.length : len(sub(cam, star.c, _d));
    const k = sunIntensity(len(sub(cam, star.c, _d)), dRef);
    const col = starLightColor(star.T, 0.25);
    rec.sunColor = [col[0] * k, col[1] * k, col[2] * k];
  } else {
    const sd = ctx.env && ctx.env.sunDir ? [ctx.env.sunDir.x, ctx.env.sunDir.y, ctx.env.sunDir.z] : [0.5, 0.7, -0.5];
    rec.sunPos[0] = sd[0]; rec.sunPos[1] = sd[1]; rec.sunPos[2] = sd[2]; rec.sunPos[3] = 0;
    rec.sunRadius = 0;
    rec.sunColor = [1, 1, 1];
  }
  const keyL = luminance(rec.sunColor);
  rec.ambient = [AMBIENT_FRACTION * AMBIENT_TINT[0] * keyL, AMBIENT_FRACTION * AMBIENT_TINT[1] * keyL, AMBIENT_FRACTION * AMBIENT_TINT[2] * keyL];
  rec.points.length = 0;
  rec.bandColor = [0, 0, 0];

  // Nearest body (by surface distance): eclipse occluder, planet-shine and the environment hemisphere.
  let near = null, nearAlt = Infinity;
  for (const b of _bodies) { const alt = len(sub(cam, b.c, _d)) - b.r; if (alt < nearAlt) { nearAlt = alt; near = b; } }
  sunDirAt(cam, _L);
  if (near) {
    rec.occluder[0] = near.c[0]; rec.occluder[1] = near.c[1]; rec.occluder[2] = near.c[2]; rec.occluder[3] = near.r;
    const toPlanet = norm(sub(near.c, cam, [0, 0, 0]));
    const dist = len(sub(near.c, cam, _d));
    const phase = 0.5 * (1 - dot(toPlanet, _L));          // 1 when we look at the fully lit face
    const shine = planetShine(dist, near.r, phase);
    const alb = near.planet.userData.sphere && near.planet.userData.sphere.material ? colorLin(near.planet.userData.sphere.material.color) : [0.3, 0.3, 0.3];
    rec.fillDir = toPlanet;
    rec.fillColor = [alb[0] * rec.sunColor[0] * shine * 2, alb[1] * rec.sunColor[1] * shine * 2, alb[2] * rec.sunColor[2] * shine * 2];
    // Inside an atmosphere on the day side the sky itself lights the hull.
    const up = [-toPlanet[0], -toPlanet[1], -toPlanet[2]];
    const m = near.planet.userData.sphere && near.planet.userData.sphere.material;
    const inAtmo = near.atmoH > 0 ? 1 - smooth(near.atmoH * 0.6, near.atmoH * 1.2, nearAlt) : 0;
    const sunUp = dot(up, _L);
    const day = smooth(-0.1, 0.25, sunUp);
    const tint = m && m.atmoColor !== undefined ? hexLin(m.atmoColor) : [0.4, 0.55, 0.8];
    const sky = 0.18 * inAtmo * day * keyL * (m && m.atmoStrength ? m.atmoStrength : 0.5);
    rec.envAxis = up;
    rec.envUp = [0.002 + tint[0] * sky, 0.002 + tint[1] * sky, 0.003 + tint[2] * sky];
    rec.envHorizon = [0.002 + tint[0] * sky * 0.7, 0.002 + tint[1] * sky * 0.7, 0.003 + tint[2] * sky * 0.7];
    rec.envDown = [rec.fillColor[0] * 0.5 + alb[0] * sky, rec.fillColor[1] * 0.5 + alb[1] * sky, rec.fillColor[2] * 0.5 + alb[2] * sky];
  } else {
    rec.occluder[3] = 0;
    rec.fillColor = [0, 0, 0];
    rec.envAxis = [0, 1, 0]; rec.envUp = [0.002, 0.002, 0.003]; rec.envHorizon = [0.002, 0.002, 0.003]; rec.envDown = [0.001, 0.001, 0.001];
  }
  return { star, near, nearAlt };
}

function sunDirAt(p, out) {
  if (rec.sunPos[3] > 0.5) { sub(rec.sunPos, p, out); return norm(out); }
  out[0] = rec.sunPos[0]; out[1] = rec.sunPos[1]; out[2] = rec.sunPos[2];
  return norm(out);
}

// Ray against a sphere: distance to the first hit, or -1.
function raySphere(o, d, c, r) {
  sub(o, c, _p);
  const b = dot(_p, d), q = dot(_p, _p) - r * r;
  const h = b * b - q;
  if (h < 0) return -1;
  const t = -b - Math.sqrt(h);
  return t > 0 ? t : (q < 0 ? 0 : -1);
}

// View sample directions: centre plus two rings inside the frustum (camera-space, normalised later).
const SAMPLES = [[0, 0]];
for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; SAMPLES.push([Math.cos(a) * 0.35, Math.sin(a) * 0.35]); }
for (let i = 0; i < 8; i++) { const a = ((i + 0.5) / 8) * Math.PI * 2; SAMPLES.push([Math.cos(a) * 0.8, Math.sin(a) * 0.8]); }

// What the camera sees, as an exposure target: deep space, day side, night side, atmosphere, a star near the view.
function flightExposureTarget(camera, info) {
  const e = camera.viewMatrix && camera.viewMatrix.elements;
  if (!e) return EXPOSURE.deepSpace;
  // camera basis from the view matrix rows
  const right = [e[0], e[4], e[8]], up = [e[1], e[5], e[9]], back = [e[2], e[6], e[10]];
  _fwd[0] = -back[0]; _fwd[1] = -back[1]; _fwd[2] = -back[2];
  const tanY = Math.tan(((camera.fov || 60) * Math.PI) / 360), tanX = tanY * (camera.aspect || 1.78);
  let miss = 0, day = 0, night = 0, atmoDay = 0;
  const dir = [0, 0, 0], hit = [0, 0, 0], n = [0, 0, 0];
  for (const [sx, sy] of SAMPLES) {
    for (let k = 0; k < 3; k++) dir[k] = _fwd[k] + right[k] * sx * tanX + up[k] * sy * tanY;
    norm(dir);
    let tBest = Infinity, bBest = null;
    for (const b of _bodies) { const t = raySphere(_cam, dir, b.c, b.r); if (t >= 0 && t < tBest) { tBest = t; bBest = b; } }
    if (!bBest) { miss++; continue; }
    for (let k = 0; k < 3; k++) hit[k] = _cam[k] + dir[k] * tBest;
    norm(sub(hit, bBest.c, n));
    const lit = dot(n, sunDirAt(hit, _L));
    if (lit > 0.05) day++; else night++;
  }
  // Inside an atmosphere the sky fills the frame: day side 0.9, night side 2.4.
  const near = info.near;
  if (near && near.atmoH > 0 && info.nearAlt < near.atmoH) {
    const upv = norm(sub(_cam, near.c, [0, 0, 0]));
    const sunUp = dot(upv, sunDirAt(_cam, _L));
    const k = 1 - smooth(near.atmoH * 0.5, near.atmoH, info.nearAlt);
    const dayK = smooth(-0.12, 0.12, sunUp);
    atmoDay = k * dayK * SAMPLES.length;
    night += k * (1 - dayK) * SAMPLES.length * 0.5;
    miss *= 1 - k;
  }
  let target = blendExposure([[EXPOSURE.deepSpace, miss], [EXPOSURE.daySide, day * 1.6], [EXPOSURE.night, night], [EXPOSURE.atmosphereDay, atmoDay]]);
  // A star close to the view axis stops the exposure down (within 40 degrees, full at 10).
  if (info.star) {
    sub(info.star.c, _cam, _s);
    const dist = len(_s); norm(_s);
    const c = dot(_s, _fwd);
    const ang = Math.asin(Math.min(1, info.star.R / dist));
    let w = smooth(Math.cos((40 * Math.PI) / 180), Math.cos((10 * Math.PI) / 180), c);
    w *= smooth(0.0015, 0.02, ang);                          // only when the disc is big enough to dominate
    // an occluding planet in front of the star cancels it
    for (const b of _bodies) { const t = raySphere(_cam, _s, b.c, b.r); if (t >= 0 && t < dist) { w = 0; break; } }
    if (w > 0) target = blendExposure([[target, 1 - w], [EXPOSURE.nearStar, w]]);
  }
  return target;
}

// ---------------------------------------------------------------------------------------------------------
// Hangar rig: six 3200 K work-light spots, a cool 6500 K spill through the back-wall window
// ---------------------------------------------------------------------------------------------------------
const WARM = (() => { const c = hexLin(0xffc98a), l = luminance(c); return c.map((v) => 0.5 + 0.5 * (v / l)); })();
const COOL = (() => { const c = kelvinToSrgb(6500).map((v) => Math.pow(v, 2.2)), l = luminance(c); return c.map((v) => v / l); })();
const LAMP_XZ = [[-6, -8], [-6, 0], [-6, 8], [6, -8], [6, 0], [6, 8]];
const LAMP_Y = HANGAR_DECK_Y + 12.6;
const LAMP_POWER = 95;      // irradiance x d^2 (render units): about 0.6 on the deck under one lamp

function hangarLighting(state) {
  const on = !state || state.hangarLightsOn !== false;
  const g = found.hangar;
  const ox = g ? g.position.x : 0, oy = g ? g.position.y : 0, oz = g ? g.position.z : 0;
  const rig = g && g.userData.lightRig;     // optional explicit rig from the hangar owner: [{ pos, dir, color, range, cosOuter }]
  rec.points.length = 0;
  if (rig && rig.length) {
    for (const l of rig.slice(0, 6)) rec.points.push(on ? l : { ...l, color: [0, 0, 0] });
  } else if (on) {
    for (const [x, z] of LAMP_XZ) {
      rec.points.push({ pos: [x + ox, LAMP_Y + oy, z + oz], range: 34, color: [WARM[0] * LAMP_POWER, WARM[1] * LAMP_POWER, WARM[2] * LAMP_POWER], dir: [0, -1, 0], cosOuter: 0.42 });
    }
  }
  // nearest the display ship first: a tier that evaluates fewer lights keeps the ones that light the ship
  const sp = found.ship ? found.ship.position : null;
  if (sp && rec.points.length > 1) {
    const d2 = (l) => (l.pos[0] - sp.x) ** 2 + (l.pos[1] - sp.y) ** 2 + (l.pos[2] - sp.z) ** 2;
    rec.points.sort((a, b) => d2(a) - d2(b));
  }
  // Door spill as the directional key: from the window side (-z), a little above the deck.
  const spill = on ? 0.22 : 0.3;
  rec.sunPos[0] = 0; rec.sunPos[1] = 0.3; rec.sunPos[2] = -1; rec.sunPos[3] = 0;
  rec.sunRadius = 0;
  rec.sunColor = [COOL[0] * spill, COOL[1] * spill, COOL[2] * spill];
  rec.occluder[3] = 0;
  const bounce = on ? 0.035 : 0.01;
  rec.ambient = [bounce * 0.9, bounce * 0.85, bounce * 0.8];
  rec.envAxis = [0, 1, 0];
  rec.envUp = [0.01, 0.01, 0.012];
  rec.envHorizon = [bounce * 0.8, bounce * 0.7, bounce * 0.6];
  rec.envDown = [bounce * 0.5, bounce * 0.45, bounce * 0.4];
  rec.fillColor = [0, 0, 0];
  rec.bandColor = [0, 0, 0];
}

// ---------------------------------------------------------------------------------------------------------
// Hyperspace: bands down the corridor, the key star off in transit, fixed exposure, calm exit
// ---------------------------------------------------------------------------------------------------------
const BAND = hexLin(0x8fa6c2);

function hyperspaceLayer(state, rm) {
  const stage = state.hsStage | 0, t = state.hsElapsed || 0;
  const q = state.shipQuat, P = state.shipPos;
  const fwd = q ? rotateFwd(q) : [0, 0, -1];
  rec.travelDir = fwd;
  rec.aberration = 0;
  rec.streakGain = stage === 0 ? 0 : HYPER_STREAK_GAIN;
  rec.starFade = 1;
  if (stage <= 0) return;
  // transit weight: 0 before the threshold, 1 inside the corridor, back to 0 through the exit
  const transit = stage === 4 ? sat((t - 7.0) / 1.6) : stage === 5 ? 1 : stage === 6 ? 1 - 0.5 * sat((t - 13.8) / 2.2) : stage === 7 ? 0.5 * (1 - sat((t - 16.0) / 1.5)) : 0;
  if (stage === 3 && !rm) rec.aberration = 0.55 * sat((t - 4.5) / 2.5);
  if (stage === 4 && !rm) rec.aberration = 0.55 * (1 - transit);
  const k = 1 - transit;
  rec.sunColor = [rec.sunColor[0] * k, rec.sunColor[1] * k, rec.sunColor[2] * k];
  rec.ambient = [rec.ambient[0] * k + 0.004 * transit, rec.ambient[1] * k + 0.005 * transit, rec.ambient[2] * k + 0.006 * transit];
  rec.fillColor = [rec.fillColor[0] * k, rec.fillColor[1] * k, rec.fillColor[2] * k];
  rec.starFade = 1 - 0.85 * transit;
  const bandK = transit * (rm ? 0.25 : 0.6);
  rec.bandAxis = fwd;
  rec.bandOrigin = P ? [P.x, P.y, P.z] : [0, 0, 0];
  rec.bandColor = [BAND[0] * bandK, BAND[1] * bandK, BAND[2] * bandK];
  // tunnel: seed carries the stage (the meniscus ring shows at the threshold), accent is the destination star
  const tun = found.tunnel;
  if (tun && tun.material) {
    tun.material.seed = stage;
    const dest = destTemperature(state);
    if (dest && tun.material.accentColor && tun.material.accentColor.setRGB) {
      const c = kelvinToSrgb(dest);
      tun.material.accentColor.setRGB(c[0], c[1], c[2]);
    }
  }
}

function rotateFwd(q) {
  // (0, 0, -1) rotated by q
  const x = q.x, y = q.y, z = q.z, w = q.w;
  return [-(2 * (x * z + w * y)), -(2 * (y * z - w * x)), -(1 - 2 * (x * x + y * y))];
}

// Temperature of the destination system's primary star, from the catalogue (by the system data's star names).
let _destCache = { id: null, T: 0 };
function destTemperature(state) {
  const id = state.hsDestId || state.targetSystemId;
  if (_destCache.id === id) return _destCache.T;
  let T = 0;
  const sys = STAR_SYSTEMS.find((x) => x.id === id);
  if (sys && sys.stars) for (const st of sys.stars) { const c = STAR_CATALOGUE[st.name]; if (c && c.teff > T) T = c.teff; }
  _destCache = { id, T: T || 6500 };
  return _destCache.T;
}

function exposureForHyperspace(state) {
  const stage = state.hsStage | 0;
  return stage >= 3 && stage <= 7 ? EXPOSURE.hyperspace : 0;
}

// The DOM exit flash: keep it a soft veil (mean frame brightness stays well under 90/255).
function clampFlash(state, rm) {
  if (typeof document === 'undefined') return;
  const el = document.getElementById('hyperspace-flash');
  if (!el) return;
  const stage = state.hsStage | 0, t = state.hsElapsed || 0;
  const p = stage === 4 ? (t - 7.0) / 1.6 : stage === 7 ? (t - 16.0) / 1.5 : 0;
  const v = String(hyperFlashOpacity(stage, p, rm));
  if (el.style.opacity !== v) el.style.opacity = v;
}

// ---------------------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------------------
export function updateLighting(ctx) {
  calls++;
  if (!ctx) return;
  const { renderer, scene, camera } = ctx;
  const state = ctx.state || {};
  const mode = ctx.mode || state.mode || 'flight';
  const dt = Number.isFinite(ctx.dt) ? Math.min(0.25, Math.max(0, ctx.dt)) : 0;
  const rm = !!state.reducedMotion || !!(state.settings && state.settings.reducedMotion);
  if (scene) discover(scene);
  if (camera && camera.position) { _cam[0] = camera.position.x; _cam[1] = camera.position.y; _cam[2] = camera.position.z; }

  let target, fixed = 0;
  rec.travelDir = [0, 0, -1]; rec.aberration = 0; rec.starFade = 1; rec.streakGain = 0;
  rec.bandColor = [0, 0, 0];
  if (mode === 'hangar' || mode === 'systems') {
    hangarLighting(state);
    target = EXPOSURE.hangar;
    lastContext = 'hangar';
  } else {
    const info = spaceLighting(ctx, _cam);
    target = camera ? flightExposureTarget(camera, info) : EXPOSURE.deepSpace;
    lastContext = 'flight';
    hyperspaceLayer(state, rm);
    fixed = exposureForHyperspace(state);
    if (fixed) lastContext = 'hyperspace';
  }

  // Background: black space. Generic (non-Thalassa) atmospheres keep loop.js's simple sky tint toward atmoCol.
  const env = ctx.env;
  const ak = env && env.atmoK > 0.01 && env.atmoCol ? Math.min(1, env.atmoK * 1.8) : 0;
  if (!rec.clearColor) rec.clearColor = [0, 0, 0];
  rec.clearColor[0] = ak ? env.atmoCol.r * 0.9 * ak : 0;
  rec.clearColor[1] = ak ? env.atmoCol.g * 0.9 * ak : 0;
  rec.clearColor[2] = ak ? env.atmoCol.b * 0.9 * ak : 0;

  lastTarget = fixed || target;
  if (fixed) exposure = fixed;
  else exposure = adaptExposure(exposure, target, dt || (calls === 1 ? 10 : 0));
  // Reduced motion replaces the exit flash with a short exposure lift instead of a white veil.
  let shown = exposure;
  if (rm && (state.hsStage | 0) === 7) shown *= 1 + 0.6 * Math.sin(Math.PI * sat(((state.hsElapsed || 0) - 16.0) / 1.5));
  if (mode === 'hyperspace' || (state.hsStage | 0) > 0) clampFlash(state, rm);

  if (renderer) {
    if (typeof renderer.setLighting === 'function') renderer.setLighting(rec);
    if (typeof renderer.setExposure === 'function') renderer.setExposure(shown);
  }
}

/** Reset the adapted exposure (for a cut, such as loading a save). */
export function resetExposure(value = EXPOSURE.hangar) { exposure = value; }
