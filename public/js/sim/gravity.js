// Gravity: inverse-square attraction in finite wells (patched conics for planets and moons, summed for stars).
// Bodies are static in system coordinates (deliberate arcade constraint: worlds do not orbit).
//
// A body: { name, kind: 'STAR'|'PLANET'|'MOON', pos: {x,y,z} (m), mu (m³/s², = G·M), radius (m),
//           soi (m, sphere of influence; Infinity for the system primary), spin (rad/s about spinAxis),
//           spinAxis: {x,y,z} unit (default +y), atmosphere (see atmosphere.js) or null,
//           wellRadius (m, default: soi): beyond it the body's pull is exactly zero }
//
// Gravity wells are finite. Each body pulls with mu/r² out to 60 % of its well radius, then the pull fades smoothly
// (smoothstep) to exactly zero at the well radius. Planets and moons use their sphere of influence as the well; stars
// use STAR_WELL_FACTOR × their hazard radius (systems.js). The force stays central and depends on r only, so it is
// conservative: a coasting ship's speed changes only while it is inside a well, by exactly the potential difference,
// and between the worlds (Kestrel Relay, deep space) it is zero.
import { v3 } from './vec.js';

/** Inner fraction of the well radius with the full inverse-square pull; the fade runs from here to the edge. */
export const WELL_FADE_START = 0.6;
/** Pull below which telemetry treats gravity as absent (m/s²); above it telemetry names the source for the HUD. */
export const GRAVITY_NOTICE = 0.005;

export const muFromSurfaceGravity = (g, radius) => g * radius * radius;
export const surfaceGravity = (mu, radius) => mu / (radius * radius);
export const orbitalVelocity = (mu, r) => Math.sqrt(mu / r);
export const escapeVelocity = (mu, r) => Math.sqrt(2 * mu / r);
export const orbitalPeriod = (mu, r) => 2 * Math.PI * Math.sqrt(r * r * r / mu);
/** Laplace sphere of influence of a body of gravitational parameter mu orbiting a parent muParent at distance a. */
export const soiRadius = (a, mu, muParent) => a * Math.pow(mu / muParent, 0.4);
/** Radius at which the body's pull drops to `gMin` (useful SOI for compressed, non-orbiting layouts). */
export const radiusForAccel = (mu, gMin) => Math.sqrt(mu / gMin);

export function makeBody(o) {
  return {
    name: o.name || '', kind: o.kind || 'PLANET',
    pos: v3(o.pos ? o.pos.x : 0, o.pos ? o.pos.y : 0, o.pos ? o.pos.z : 0),
    mu: o.mu, radius: o.radius, soi: o.soi === undefined ? Infinity : o.soi,
    spin: o.spin || 0, spinAxis: o.spinAxis ? v3(o.spinAxis.x, o.spinAxis.y, o.spinAxis.z) : v3(0, 1, 0),
    atmosphere: o.atmosphere || null, hazardRadius: o.hazardRadius || o.radius,
    wellRadius: o.wellRadius === undefined ? (o.soi === undefined ? Infinity : o.soi) : o.wellRadius,
    parent: o.parent === undefined ? -1 : o.parent, // index of the parent body (-1: none); same shape for every body
  };
}

/**
 * Index of the dominant body at `pos`: the smallest sphere of influence that contains it.
 * Falls back to the body with an infinite SOI (system primary), else -1.
 */
export function dominantBody(bodies, pos) {
  let best = -1, bestSoi = Infinity, root = -1;
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.soi === Infinity) { if (root < 0) root = i; continue; }
    const dx = pos.x - b.pos.x, dy = pos.y - b.pos.y, dz = pos.z - b.pos.z;
    if (dx * dx + dy * dy + dz * dz < b.soi * b.soi && b.soi < bestSoi) { best = i; bestSoi = b.soi; }
  }
  return best >= 0 ? best : root;
}

/** Smooth fade of a body's pull: 1 inside WELL_FADE_START × well radius, 0 at and beyond the well radius. */
export function wellFactor(b, r) {
  const W = b.wellRadius;
  if (!(W < Infinity)) return 1;
  const r0 = W * WELL_FADE_START;
  if (r <= r0) return 1;
  if (r >= W) return 0;
  const t = (W - r) / (W - r0);
  return t * t * (3 - 2 * t);
}

/**
 * Inverse-square acceleration toward body b, written into out. Inside the body it falls off linearly (uniform sphere);
 * near the edge of its gravity well it fades to zero (wellFactor).
 */
export function accelFromBody(out, b, pos) {
  const dx = b.pos.x - pos.x, dy = b.pos.y - pos.y, dz = b.pos.z - pos.z;
  const r2 = dx * dx + dy * dy + dz * dz, r = Math.sqrt(r2);
  if (r < 1e-9) { out.x = out.y = out.z = 0; return out; }
  const a = (r >= b.radius ? b.mu / r2 : b.mu * r / (b.radius * b.radius * b.radius)) * wellFactor(b, r);
  out.x = dx / r * a; out.y = dy / r * a; out.z = dz / r * a;
  return out;
}

const _a = v3();
let _source = -1;
/**
 * Gravitational acceleration at pos. Returns the dominant body index (the HUD's reference body).
 * mode 'patched' (default): inside a planet's or moon's sphere of influence, that body alone; elsewhere the sum of the
 * stars (a binary pulls from both). Star wells end before any planet's sphere of influence (systems.js), so every
 * boundary a ship can cross has zero pull on both sides and the field stays conservative.
 * mode 'sum': every body (for diagnostics). gravitySource() then names the strongest contributor.
 */
export function gravityAccel(out, bodies, pos, mode = 'patched') {
  out.x = out.y = out.z = 0;
  const dom = dominantBody(bodies, pos);
  _source = -1;
  if (dom >= 0 && mode !== 'sum' && bodies[dom].kind !== 'STAR') {
    accelFromBody(out, bodies[dom], pos);
    if (out.x !== 0 || out.y !== 0 || out.z !== 0) _source = dom;
    return dom;
  }
  let best = 0;
  for (let i = 0; i < bodies.length; i++) {
    if (mode !== 'sum' && bodies[i].kind !== 'STAR') continue;
    accelFromBody(_a, bodies[i], pos);
    const a2 = _a.x * _a.x + _a.y * _a.y + _a.z * _a.z;
    if (a2 > best) { best = a2; _source = i; }
    out.x += _a.x; out.y += _a.y; out.z += _a.z;
  }
  return dom;
}
/** Index of the body that contributed most to the last gravityAccel() result, or -1 when there was no pull. */
export const gravitySource = () => _source;

/** Distance from pos to the surface of body b (negative inside). */
export function altitude(b, pos) {
  const dx = pos.x - b.pos.x, dy = pos.y - b.pos.y, dz = pos.z - b.pos.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - b.radius;
}

/** Nearest surface over all bodies (uses hazardRadius, so stars count from their exclusion boundary). */
export function nearestSurface(bodies, pos, skip = -1) {
  let best = -1, bd = Infinity;
  for (let i = 0; i < bodies.length; i++) {
    if (i === skip) continue;
    const b = bodies[i], dx = pos.x - b.pos.x, dy = pos.y - b.pos.y, dz = pos.z - b.pos.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) - b.hazardRadius;
    if (d < bd) { bd = d; best = i; }
  }
  _near.index = best; _near.distance = bd;
  return _near;
}
const _near = { index: -1, distance: Infinity };

/** Velocity of the co-rotating surface/atmosphere of b at world point pos: ω × r. */
export function surfaceVelocity(out, b, pos) {
  const w = b.spin, ax = b.spinAxis;
  const rx = pos.x - b.pos.x, ry = pos.y - b.pos.y, rz = pos.z - b.pos.z;
  out.x = w * (ax.y * rz - ax.z * ry); out.y = w * (ax.z * rx - ax.x * rz); out.z = w * (ax.x * ry - ax.y * rx);
  return out;
}

/** Preallocated trajectory prediction (positions every `dt`, patched-conic gravity, ballistic). */
export function createPrediction(maxPoints) {
  return { points: new Float64Array(maxPoints * 3), maxPoints, count: 0, impact: false, impactBody: -1, impactTime: 0, minAltitude: Infinity, minAltitudeIndex: 0 };
}

const _pp = v3(), _pv = v3(), _pa = v3();
/** Fill pred.points with a ballistic coast from (pos, vel). Stops at the first surface impact. Allocation-free. */
export function predictTrajectory(pred, bodies, pos, vel, dt, points = pred.maxPoints) {
  const n = Math.min(points, pred.maxPoints), P = pred.points;
  _pp.x = pos.x; _pp.y = pos.y; _pp.z = pos.z; _pv.x = vel.x; _pv.y = vel.y; _pv.z = vel.z;
  pred.count = 0; pred.impact = false; pred.impactBody = -1; pred.impactTime = 0; pred.minAltitude = Infinity; pred.minAltitudeIndex = 0;
  for (let i = 0; i < n; i++) {
    const dom = gravityAccel(_pa, bodies, _pp);
    _pv.x += _pa.x * dt; _pv.y += _pa.y * dt; _pv.z += _pa.z * dt;
    _pp.x += _pv.x * dt; _pp.y += _pv.y * dt; _pp.z += _pv.z * dt;
    P[i * 3] = _pp.x; P[i * 3 + 1] = _pp.y; P[i * 3 + 2] = _pp.z; pred.count = i + 1;
    if (dom >= 0) {
      const alt = altitude(bodies[dom], _pp);
      if (alt < pred.minAltitude) { pred.minAltitude = alt; pred.minAltitudeIndex = i; }
      if (alt <= 0) { pred.impact = true; pred.impactBody = dom; pred.impactTime = (i + 1) * dt; break; }
    }
  }
  return pred;
}

/** Specific orbital energy and simple orbit elements about body b (allocation-free into out). */
export function orbitInfo(out, b, pos, vel) {
  const rx = pos.x - b.pos.x, ry = pos.y - b.pos.y, rz = pos.z - b.pos.z, r = Math.sqrt(rx * rx + ry * ry + rz * rz);
  const v2 = vel.x * vel.x + vel.y * vel.y + vel.z * vel.z, eps = v2 / 2 - b.mu / r;
  const hx = ry * vel.z - rz * vel.y, hy = rz * vel.x - rx * vel.z, hz = rx * vel.y - ry * vel.x, h2 = hx * hx + hy * hy + hz * hz;
  const e = Math.sqrt(Math.max(0, 1 + 2 * eps * h2 / (b.mu * b.mu)));
  out.energy = eps; out.eccentricity = e; out.bound = eps < 0;
  out.semiMajor = eps < 0 ? -b.mu / (2 * eps) : Infinity;
  const p = h2 / b.mu;
  out.periapsis = p / (1 + e) - b.radius;                       // altitude
  out.apoapsis = e < 1 ? p / (1 - e) - b.radius : Infinity;      // altitude
  return out;
}
