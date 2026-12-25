// Ship-sphere vs. station box colliders (pure math, metres). Stations are static in the system frame, so a structure
// is a pose (position + unit quaternion) plus box colliders in its local frame (world-kit boxCollider).

const _l = [0, 0, 0], _d = [0, 0, 0];

function toLocal(out, st, x, y, z) { // system metres -> structure frame (inverse rotation by st.q)
  const dx = x - st.pos.x, dy = y - st.pos.y, dz = z - st.pos.z, q = st.q;
  // v' = q⁻¹ v q
  const qx = -q.x, qy = -q.y, qz = -q.z, qw = q.w;
  const tx = 2 * (qy * dz - qz * dy), ty = 2 * (qz * dx - qx * dz), tz = 2 * (qx * dy - qy * dx);
  out[0] = dx + qw * tx + qy * tz - qz * ty; out[1] = dy + qw * ty + qz * tx - qx * tz; out[2] = dz + qw * tz + qx * ty - qy * tx;
  return out;
}
function rotate(out, q, v) { // structure frame direction -> system frame
  const tx = 2 * (q.y * v[2] - q.z * v[1]), ty = 2 * (q.z * v[0] - q.x * v[2]), tz = 2 * (q.x * v[1] - q.y * v[0]);
  out.x = v[0] + q.w * tx + q.y * tz - q.z * ty; out.y = v[1] + q.w * ty + q.z * tx - q.x * tz; out.z = v[2] + q.w * tz + q.x * ty - q.y * tx;
  return out;
}

/**
 * Penetration of a sphere (local centre p, radius r) into box b. Returns depth (> 0 when touching) and writes the
 * outward normal (structure frame) into n.
 */
export function sphereBox(n, p, r, b) {
  const rx = p[0] - b.c[0], ry = p[1] - b.c[1], rz = p[2] - b.c[2];
  const u = rx * b.ax[0] + ry * b.ax[1] + rz * b.ax[2], v = rx * b.ay[0] + ry * b.ay[1] + rz * b.ay[2], w = rx * b.az[0] + ry * b.az[1] + rz * b.az[2];
  const cu = Math.max(-b.h[0], Math.min(b.h[0], u)), cv = Math.max(-b.h[1], Math.min(b.h[1], v)), cw = Math.max(-b.h[2], Math.min(b.h[2], w));
  let du = u - cu, dv = v - cv, dw = w - cw;
  const d2 = du * du + dv * dv + dw * dw;
  if (d2 > r * r) return 0;
  let depth;
  if (d2 > 1e-12) { const d = Math.sqrt(d2); du /= d; dv /= d; dw /= d; depth = r - d; }
  else { // centre inside: leave through the nearest face
    const eu = b.h[0] - Math.abs(u), ev = b.h[1] - Math.abs(v), ew = b.h[2] - Math.abs(w);
    du = dv = dw = 0;
    if (eu <= ev && eu <= ew) { du = u < 0 ? -1 : 1; depth = eu + r; } else if (ev <= ew) { dv = v < 0 ? -1 : 1; depth = ev + r; } else { dw = w < 0 ? -1 : 1; depth = ew + r; }
  }
  n[0] = du * b.ax[0] + dv * b.ay[0] + dw * b.az[0];
  n[1] = du * b.ax[1] + dv * b.ay[1] + dw * b.az[1];
  n[2] = du * b.ax[2] + dv * b.ay[2] + dw * b.az[2];
  return depth;
}

const _n = [0, 0, 0], _bn = [0, 0, 0];
/**
 * Sweep a sphere of radius r from a to b (system metres) through the structures. Sampled at no more than r/2 per
 * step, so a hull cannot tunnel through a wall at local-flight speeds. Returns null, or the first contact:
 * { t (0..1 along the move), pos {x,y,z} pushed clear of the box, normal {x,y,z} (system frame), name }.
 */
export function sweepStructures(structures, a, b, r, out) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const n = Math.min(400, Math.max(1, Math.ceil(len / Math.max(0.5, r * 0.5))));
  for (const st of structures) { // cheap reject: the whole move far outside the structure's bounding sphere
    st._near = segPointDist(a, dx, dy, dz, st.pos) < st.bound + r;
  }
  for (let i = 1; i <= n; i++) {
    const t = i / n, x = a.x + dx * t, y = a.y + dy * t, z = a.z + dz * t;
    for (const st of structures) {
      if (!st._near) continue;
      toLocal(_l, st, x, y, z);
      let best = 0, bi = null;
      for (const c of st.colliders) {
        const depth = sphereBox(_bn, _l, r, c);
        if (depth > best) { best = depth; bi = c; _n[0] = _bn[0]; _n[1] = _bn[1]; _n[2] = _bn[2]; }
      }
      if (bi) {
        const o = out || {};
        o.t = t; o.name = st.name;
        o.normal = rotate(o.normal || {}, st.q, _n);
        o.pos = { x: x + o.normal.x * (best + 0.05), y: y + o.normal.y * (best + 0.05), z: z + o.normal.z * (best + 0.05) };
        o.depth = best;
        return o;
      }
    }
  }
  return null;
}

function segPointDist(a, dx, dy, dz, p) {
  const l2 = dx * dx + dy * dy + dz * dz;
  let t = l2 > 0 ? ((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  _d[0] = a.x + dx * t - p.x; _d[1] = a.y + dy * t - p.y; _d[2] = a.z + dz * t - p.z;
  return Math.sqrt(_d[0] * _d[0] + _d[1] * _d[1] + _d[2] * _d[2]);
}

/** Time (s) until a sphere moving at v (m/s) from p first touches a structure, sampled ahead up to `horizon` s. */
export function timeToStructure(structures, p, v, r, horizon = 5) {
  const end = { x: p.x + v.x * horizon, y: p.y + v.y * horizon, z: p.z + v.z * horizon };
  const hit = sweepStructures(structures, p, end, r);
  if (!hit) return null;
  return { t: hit.t * horizon, name: hit.name };
}
