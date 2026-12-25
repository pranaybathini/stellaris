// Azure Approach geometry (pure, no DOM, no THREE): frames, the cruise markers, the atmospheric corridor and the
// glide slope. All positions are sim metres in the star-system frame; quaternions are plain {x, y, z, w}.
//
// Base frame (world-pads.js): origin on Thalassa's sphere at Azure's lat/lon, +y the surface normal, -z the heading a
// landing ship faces, +x to its right. Ships approach from +z, so "uprange" is +z.

export const v = (x = 0, y = 0, z = 0) => ({ x, y, z });
export const add = (a, b) => v(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a, b) => v(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a, s) => v(a.x * s, a.y * s, a.z * s);
export const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a, b) => v(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export const len = (a) => Math.sqrt(dot(a, a));
export const dist = (a, b) => len(sub(a, b));
export const norm = (a) => { const l = len(a) || 1; return v(a.x / l, a.y / l, a.z / l); };
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const DEG = Math.PI / 180;

/** Rotate v by unit quaternion q. */
export function qRot(q, a) {
  const tx = 2 * (q.y * a.z - q.z * a.y), ty = 2 * (q.z * a.x - q.x * a.z), tz = 2 * (q.x * a.y - q.y * a.x);
  return v(a.x + q.w * tx + q.y * tz - q.z * ty, a.y + q.w * ty + q.z * tx - q.x * tz, a.z + q.w * tz + q.x * ty - q.y * tx);
}
export const qConj = (q) => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });
export const qRotInv = (q, a) => qRot(qConj(q), a);
export function qMul(a, b) {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w, w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}
export const qNorm = (q) => { const l = Math.hypot(q.x, q.y, q.z, q.w) || 1; return { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l }; };
/** Ship forward (body -z) in world axes. */
export const forwardOf = (q) => qRot(q, v(0, 0, -1));

/** frame = { pos, q }: world point -> local, local -> world. */
export const toLocal = (frame, p) => qRotInv(frame.q, sub(p, frame.pos));
export const toWorld = (frame, l) => add(frame.pos, qRot(frame.q, l));
export const dirToLocal = (frame, d) => qRotInv(frame.q, d);
export const dirToWorld = (frame, d) => qRot(frame.q, d);

/** Velocity of the rotating surface at p for a body { pos, spin, spinAxis }. */
export function surfaceVel(body, p) {
  const w = body.spin || 0, ax = body.spinAxis || v(0, 1, 0), r = sub(p, body.pos);
  return scale(cross(ax, r), w);
}

/** Axes of a base frame in world space. */
export function baseAxes(base) {
  return { up: qRot(base.q, v(0, 1, 0)), heading: qRot(base.q, v(0, 0, -1)), right: qRot(base.q, v(1, 0, 0)), uprange: qRot(base.q, v(0, 0, 1)) };
}

/**
 * A point `d` metres uprange of the base (along the surface, great circle) at altitude `h` above the sphere, offset
 * `x` metres to the right. planet = { pos, radius }.
 */
export function corridorPoint(base, planet, d, h, x = 0) {
  const ax = baseAxes(base), R = planet.radius;
  const c = sub(base.pos, planet.pos), cl = len(c), up0 = scale(c, 1 / cl);
  const a = d / R, n = norm(add(scale(up0, Math.cos(a)), scale(ax.uprange, Math.sin(a))));
  return add(add(planet.pos, scale(n, R + h)), scale(ax.right, x));
}

/** Altitude above the sphere, and the horizontal (great-circle) distance from the base, signed uprange. */
export function corridorCoords(base, planet, p) {
  const ax = baseAxes(base), R = planet.radius, r = sub(p, planet.pos), rl = len(r);
  const up0 = norm(sub(base.pos, planet.pos)), n = scale(r, 1 / rl);
  const along = Math.atan2(dot(n, ax.uprange), dot(n, up0)) * R;
  const crossM = Math.atan2(dot(n, ax.right), dot(n, up0)) * R;
  return { alt: rl - R, along, cross: crossM };
}

// ---------------------------------------------------------------------------------------------------------------
// Route: two cruise markers. CM1 is a staging point off Thalassa on Azure's side, placed so the straight line from the
// ship's start clears the planet; ENTRY sits above the start of the atmospheric corridor. From CM1 the line down to
// ENTRY is within ~14° of the local vertical, so the cruise drive's own arrival logic ends the trip there.

export const ROUTE = {
  entryRange: 60e3,   // m uprange of the pad: the entry interface
  entryAlt: 24e3,     // m: just under the cruise drive's safe approach altitude (25.6 km), so the drive arrives on the way in
  clearance: 4000e3,  // m: the line to CM1 passes at least this far from the planet's surface
  leanFrac: 0.25,     // CM1 sideways offset as a fraction of its height above ENTRY (tan ~14°)
  cm1Tolerance: 2000e3, // m: passing within this of CM1 counts
  entryTolerance: 45e3, // m horizontal: a cruise exit within this of ENTRY counts
};

/** CM1 and ENTRY for a ship starting at `start`. Returns { cm1, entry, phiDeg }. */
export function cruiseRoute(base, planet, start, opt = ROUTE) {
  const R = planet.radius, entry = corridorPoint(base, planet, opt.entryRange, opt.entryAlt);
  const nE = norm(sub(entry, planet.pos)), uK = norm(sub(start, planet.pos));
  const phi = Math.acos(clamp(dot(nE, uK), -1, 1));
  let w = sub(nE, scale(uK, dot(nE, uK))); // sideways, perpendicular to the planet-start axis
  if (len(w) < 1e-6) w = cross(uK, Math.abs(uK.y) < 0.9 ? v(0, 1, 0) : v(1, 0, 0));
  w = norm(w);
  const s1 = Math.sin(phi);
  // offset of CM1 from the axis = h·sinφ + lean·(h − R) ≥ R + clearance
  let h = (R + opt.clearance + opt.leanFrac * R) / (Math.max(0, s1) + opt.leanFrac);
  if (phi < Math.PI / 2) h = Math.min(h, 2.5 * R); // CM1 is in front of the planet: no long detour needed
  h = Math.max(h, 2 * R);
  const cm1 = add(add(planet.pos, scale(nE, h)), scale(w, opt.leanFrac * (h - R)));
  return { cm1, entry, phiDeg: phi / DEG };
}

/** Closest distance from point c to the segment a-b. */
export function segmentDistance(a, b, c) {
  const ab = sub(b, a), l2 = dot(ab, ab);
  const t = l2 > 0 ? clamp(dot(sub(c, a), ab) / l2, 0, 1) : 0;
  return dist(add(a, scale(ab, t)), c);
}

/** Does the segment a-b pass within r of centre c? */
export const segmentHits = (a, b, c, r) => segmentDistance(a, b, c) < r;

// ---------------------------------------------------------------------------------------------------------------
// Atmospheric corridor gates (uprange distance d, altitude h above the sphere, radius) and the 9° glide slope.

export const GLIDE_DEG = 9;
export const GATES = [
  { id: 'G1', label: 'CLOUD TOP', d: 40e3, h: 17e3, r: 4000 },
  { id: 'G2', label: 'CLOUD BASE', d: 20e3, h: 5e3, r: 2500 },
  { id: 'G3', label: 'HARBOUR', d: 9e3, h: 1.8e3, r: 1200 },
];
/** Final approach gates on the glide slope to the pad (heights above the deck). */
export const FINAL_GATES = [
  { id: 'F1', label: 'FINAL 1', d: 4000, r: 220 },
  { id: 'F2', label: 'FINAL 2', d: 1500, r: 110 },
];
export const glideHeight = (d, deg = GLIDE_DEG) => d * Math.tan(deg * DEG);

/** Gate centre in the world: corridor gates in the base frame along the pad's x; final gates on the glide slope. */
export function gatePoint(base, planet, gate, padX = 0, deck = 0) {
  const h = gate.h !== undefined ? gate.h : deck + glideHeight(gate.d);
  return corridorPoint(base, planet, gate.d, h, padX);
}

/** Elevation (deg) of point p above the pad deck as seen from the touchdown point, and its range along the ground. */
export function glideElevation(pad, p) {
  const l = sub(p, pad.pos), h = dot(l, pad.normal), lat = Math.sqrt(Math.max(0, dot(l, l) - h * h));
  return { elev: Math.atan2(h, Math.max(1, lat)) / DEG, range: lat, height: h };
}

/** PAPI: 4 lights (outer to inner); white when above that light's angle. 2 white + 2 red = on the slope. */
export function papi(elevDeg, glideDeg = GLIDE_DEG) {
  return [-0.5, -0.17, 0.17, 0.5].map((dd) => elevDeg > glideDeg + dd);
}
/** Word for the PAPI picture. */
export function papiWord(lights) {
  const w = lights.filter(Boolean).length;
  return w >= 4 ? 'HIGH' : w === 3 ? 'SLIGHTLY HIGH' : w === 2 ? 'ON SLOPE' : w === 1 ? 'SLIGHTLY LOW' : 'LOW';
}

/** Angle (rad) between the ship's nose and the direction to point p. */
export function noseAngle(shipPos, q, p) {
  return Math.acos(clamp(dot(forwardOf(q), norm(sub(p, shipPos))), -1, 1));
}

/** Flight path angle (deg, negative = descending) of velocity `vel` relative to the local horizontal at `pos`. */
export function flightPathAngle(planet, pos, vel) {
  const up = norm(sub(pos, planet.pos)), s = len(vel);
  return s > 1e-3 ? Math.asin(clamp(dot(vel, up) / s, -1, 1)) / DEG : 0;
}

/** Quaternion whose body axes are x = right, y = up, z = back (orthonormal, world). */
export function qFromAxes(right, up, back) {
  const m00 = right.x, m01 = up.x, m02 = back.x, m10 = right.y, m11 = up.y, m12 = back.y, m20 = right.z, m21 = up.z, m22 = back.z;
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); w = 0.25 / s; x = (m21 - m12) * s; y = (m02 - m20) * s; z = (m10 - m01) * s; }
  else if (m00 > m11 && m00 > m22) { const s = 2 * Math.sqrt(1 + m00 - m11 - m22); w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s; }
  else if (m11 > m22) { const s = 2 * Math.sqrt(1 + m11 - m00 - m22); w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s; }
  else { const s = 2 * Math.sqrt(1 + m22 - m00 - m11); w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s; }
  return qNorm({ x, y, z, w });
}
/** Quaternion with the nose (body -z) along `fwd` and the body up as close to `up` as possible. */
export function qLook(fwd, up) {
  const back = norm(scale(fwd, -1));
  let right = cross(up, back); if (len(right) < 1e-6) right = cross(v(1, 0, 0), back);
  right = norm(right);
  return qFromAxes(right, cross(back, right), back);
}
