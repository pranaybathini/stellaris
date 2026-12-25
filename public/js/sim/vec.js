// Allocation-free vec3 / quaternion helpers for the flight simulation.
// Vectors are plain {x, y, z} objects and quaternions {x, y, z, w}, the same shapes the
// renderer's Vector3 / Quaternion use, so values can be copied across without conversion.
// Every operation writes into an `out` argument and returns it; only v3()/quat() allocate,
// and those are meant for setup code, never for the per-step hot path.
// Every function is alias-safe: `out` may be the same object as an input.
//
// Body frame convention (matches game.html): +x right, +y up, -z forward (nose), +z aft.

export const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z });
export const quat = (x = 0, y = 0, z = 0, w = 1) => ({ x, y, z, w });

export function set(out, x, y, z) { out.x = x; out.y = y; out.z = z; return out; }
export function copy(out, a) { out.x = a.x; out.y = a.y; out.z = a.z; return out; }
export function zero(out) { out.x = 0; out.y = 0; out.z = 0; return out; }
export function add(out, a, b) { out.x = a.x + b.x; out.y = a.y + b.y; out.z = a.z + b.z; return out; }
export function sub(out, a, b) { out.x = a.x - b.x; out.y = a.y - b.y; out.z = a.z - b.z; return out; }
export function scale(out, a, s) { out.x = a.x * s; out.y = a.y * s; out.z = a.z * s; return out; }
export function addScaled(out, a, b, s) { out.x = a.x + b.x * s; out.y = a.y + b.y * s; out.z = a.z + b.z * s; return out; }
export function dot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
export function lenSq(a) { return a.x * a.x + a.y * a.y + a.z * a.z; }
export function len(a) { return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z); }
export function dist(a, b) { const x = a.x - b.x, y = a.y - b.y, z = a.z - b.z; return Math.sqrt(x * x + y * y + z * z); }
export function distSq(a, b) { const x = a.x - b.x, y = a.y - b.y, z = a.z - b.z; return x * x + y * y + z * z; }
export function cross(out, a, b) {
  const x = a.y * b.z - a.z * b.y, y = a.z * b.x - a.x * b.z, z = a.x * b.y - a.y * b.x;
  out.x = x; out.y = y; out.z = z; return out;
}
export function normalize(out, a) {
  const l = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
  if (l > 1e-300) { out.x = a.x / l; out.y = a.y / l; out.z = a.z / l; } else { out.x = 0; out.y = 0; out.z = 0; }
  return out;
}
export function lerp(out, a, b, t) {
  out.x = a.x + (b.x - a.x) * t; out.y = a.y + (b.y - a.y) * t; out.z = a.z + (b.z - a.z) * t; return out;
}
export function clampLen(out, a, maxLen) {
  const l = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
  if (l > maxLen && l > 0) { const k = maxLen / l; out.x = a.x * k; out.y = a.y * k; out.z = a.z * k; } else copy(out, a);
  return out;
}
export const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

// ---- quaternions ----
export function qSet(out, x, y, z, w) { out.x = x; out.y = y; out.z = z; out.w = w; return out; }
export function qCopy(out, q) { out.x = q.x; out.y = q.y; out.z = q.z; out.w = q.w; return out; }
export function qIdentity(out) { out.x = 0; out.y = 0; out.z = 0; out.w = 1; return out; }
export function qLen(q) { return Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w); }
export function qNormalize(out, q) {
  const l = Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
  if (l < 1e-300) return qIdentity(out);
  out.x = q.x / l; out.y = q.y / l; out.z = q.z / l; out.w = q.w / l; return out;
}
export function qConj(out, q) { out.x = -q.x; out.y = -q.y; out.z = -q.z; out.w = q.w; return out; }
// out = a * b (apply b first, then a)
export function qMul(out, a, b) {
  const x = a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y;
  const y = a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x;
  const z = a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w;
  const w = a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z;
  out.x = x; out.y = y; out.z = z; out.w = w; return out;
}
export function qFromAxisAngle(out, axis, angle) {
  const h = angle * 0.5, s = Math.sin(h), l = Math.sqrt(axis.x * axis.x + axis.y * axis.y + axis.z * axis.z) || 1;
  out.x = axis.x / l * s; out.y = axis.y / l * s; out.z = axis.z / l * s; out.w = Math.cos(h); return out;
}
// Rotate vector v by q (body -> world when q is the body orientation).
export function qRotate(out, q, v) {
  const qx = q.x, qy = q.y, qz = q.z, qw = q.w, vx = v.x, vy = v.y, vz = v.z;
  const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
  out.x = vx + qw * tx + (qy * tz - qz * ty);
  out.y = vy + qw * ty + (qz * tx - qx * tz);
  out.z = vz + qw * tz + (qx * ty - qy * tx);
  return out;
}
// Rotate vector v by the inverse of q (world -> body).
export function qRotateInv(out, q, v) {
  const qx = -q.x, qy = -q.y, qz = -q.z, qw = q.w, vx = v.x, vy = v.y, vz = v.z;
  const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
  out.x = vx + qw * tx + (qy * tz - qz * ty);
  out.y = vy + qw * ty + (qz * tx - qx * tz);
  out.z = vz + qw * tz + (qx * ty - qy * tx);
  return out;
}
// Body axes in world space, without building a vector first.
export function qForward(out, q) { // body -z
  out.x = -2 * (q.x * q.z + q.w * q.y); out.y = -2 * (q.y * q.z - q.w * q.x); out.z = -(1 - 2 * (q.x * q.x + q.y * q.y)); return out;
}
export function qUp(out, q) { // body +y
  out.x = 2 * (q.x * q.y - q.w * q.z); out.y = 1 - 2 * (q.x * q.x + q.z * q.z); out.z = 2 * (q.y * q.z + q.w * q.x); return out;
}
export function qRight(out, q) { // body +x
  out.x = 1 - 2 * (q.y * q.y + q.z * q.z); out.y = 2 * (q.x * q.y + q.w * q.z); out.z = 2 * (q.x * q.z - q.w * q.y); return out;
}
// q <- q * exp(0.5 * w * dt), w = angular velocity in the BODY frame (rad/s). Exact for constant w; renormalised.
export function qIntegrateBody(q, w, dt) {
  const wl = Math.sqrt(w.x * w.x + w.y * w.y + w.z * w.z), ang = wl * dt;
  if (ang < 1e-12) return q;
  const h = ang * 0.5, s = Math.sin(h) / wl, dx = w.x * s, dy = w.y * s, dz = w.z * s, dw = Math.cos(h);
  const x = q.w * dx + q.x * dw + q.y * dz - q.z * dy;
  const y = q.w * dy - q.x * dz + q.y * dw + q.z * dx;
  const z = q.w * dz + q.x * dy - q.y * dx + q.z * dw;
  const ww = q.w * dw - q.x * dx - q.y * dy - q.z * dz;
  const l = Math.sqrt(x * x + y * y + z * z + ww * ww);
  q.x = x / l; q.y = y / l; q.z = z / l; q.w = ww / l;
  return q;
}
export function qDot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w; }
// Normalised lerp along the shortest arc; good enough for interpolating between two 1/120 s steps.
export function qNlerp(out, a, b, t) {
  const s = qDot(a, b) < 0 ? -1 : 1;
  out.x = a.x + (b.x * s - a.x) * t; out.y = a.y + (b.y * s - a.y) * t;
  out.z = a.z + (b.z * s - a.z) * t; out.w = a.w + (b.w * s - a.w) * t;
  return qNormalize(out, out);
}
export function qSlerp(out, a, b, t) {
  let cos = qDot(a, b), bx = b.x, by = b.y, bz = b.z, bw = b.w;
  if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  if (cos > 0.9995) return qNlerp(out, a, b, t);
  const th = Math.acos(cos), sn = Math.sin(th), ka = Math.sin((1 - t) * th) / sn, kb = Math.sin(t * th) / sn;
  out.x = a.x * ka + bx * kb; out.y = a.y * ka + by * kb; out.z = a.z * ka + bz * kb; out.w = a.w * ka + bw * kb;
  return out;
}
// YXZ Euler (pitch x, yaw y, roll z), the order game.html uses for shipEuler.
export function qFromEulerYXZ(out, x, y, z) {
  const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2), s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
  out.x = s1 * c2 * c3 + c1 * s2 * s3; out.y = c1 * s2 * c3 - s1 * c2 * s3;
  out.z = c1 * c2 * s3 - s1 * s2 * c3; out.w = c1 * c2 * c3 + s1 * s2 * s3;
  return out;
}
// Rotation that turns the body forward axis (-z) toward world direction `dir`, keeping `up` as close as possible.
export function qLookDir(out, dir, up) {
  // basis: zAxis = -dir, xAxis = up x zAxis, yAxis = zAxis x xAxis
  let zx = -dir.x, zy = -dir.y, zz = -dir.z;
  const zl = Math.sqrt(zx * zx + zy * zy + zz * zz) || 1; zx /= zl; zy /= zl; zz /= zl;
  let xx = up.y * zz - up.z * zy, xy = up.z * zx - up.x * zz, xz = up.x * zy - up.y * zx;
  let xl = Math.sqrt(xx * xx + xy * xy + xz * xz);
  if (xl < 1e-9) { xx = 1; xy = 0; xz = 0; xl = 1; }
  xx /= xl; xy /= xl; xz /= xl;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  const m00 = xx, m11 = yy, m22 = zz, tr = m00 + m11 + m22;
  if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); out.w = 0.25 / s; out.x = (yz - zy) * s; out.y = (zx - xz) * s; out.z = (xy - yx) * s; }
  else if (m00 > m11 && m00 > m22) { const s = 2 * Math.sqrt(1 + m00 - m11 - m22); out.w = (yz - zy) / s; out.x = 0.25 * s; out.y = (yx + xy) / s; out.z = (zx + xz) / s; }
  else if (m11 > m22) { const s = 2 * Math.sqrt(1 + m11 - m00 - m22); out.w = (zx - xz) / s; out.x = (yx + xy) / s; out.y = 0.25 * s; out.z = (zy + yz) / s; }
  else { const s = 2 * Math.sqrt(1 + m22 - m00 - m11); out.w = (xy - yx) / s; out.x = (zx + xz) / s; out.y = (zy + yz) / s; out.z = 0.25 * s; }
  return qNormalize(out, out);
}
