// Small allocation-free helpers used by combat code. Plain objects with x/y/z work as well as THREE vectors.

/**
 * Time for a projectile of speed `bulletSpeed`, fired from `shooter`, to meet a target that moves
 * at a constant velocity. Returns -1 when there is no solution.
 */
export function interceptTime(shooter, target, targetVel, bulletSpeed) {
  const dx = target.x - shooter.x, dy = target.y - shooter.y, dz = target.z - shooter.z;
  const a = targetVel.x * targetVel.x + targetVel.y * targetVel.y + targetVel.z * targetVel.z - bulletSpeed * bulletSpeed;
  const b = 2 * (dx * targetVel.x + dy * targetVel.y + dz * targetVel.z);
  const c = dx * dx + dy * dy + dz * dz;
  if (Math.abs(a) < 1e-6) {
    if (Math.abs(b) < 1e-6) return -1;
    const t = -c / b;
    return t > 0 ? t : -1;
  }
  const disc = b * b - 4 * a * c;
  if (disc < 0) return -1;
  const s = Math.sqrt(disc);
  const t1 = (-b - s) / (2 * a), t2 = (-b + s) / (2 * a);
  const t = Math.min(t1, t2) > 0 ? Math.min(t1, t2) : Math.max(t1, t2);
  return t > 0 ? t : -1;
}

/** Writes the lead point (where to aim) into `out`. Falls back to the target position. */
export function leadPoint(out, shooter, target, targetVel, bulletSpeed) {
  const t = interceptTime(shooter, target, targetVel, bulletSpeed);
  if (t < 0) { out.x = target.x; out.y = target.y; out.z = target.z; return out; }
  out.x = target.x + targetVel.x * t;
  out.y = target.y + targetVel.y * t;
  out.z = target.z + targetVel.z * t;
  return out;
}

/**
 * Does the segment from p0 to p1 pass within `r` of center c?
 * Returns the fraction along the segment of the closest approach (0..1) or -1 for a miss.
 */
export function segmentSphere(p0x, p0y, p0z, p1x, p1y, p1z, cx, cy, cz, r) {
  const dx = p1x - p0x, dy = p1y - p0y, dz = p1z - p0z;
  const fx = cx - p0x, fy = cy - p0y, fz = cz - p0z;
  const len2 = dx * dx + dy * dy + dz * dz;
  let t = len2 > 1e-9 ? (fx * dx + fy * dy + fz * dz) / len2 : 0;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  const qx = p0x + dx * t - cx, qy = p0y + dy * t - cy, qz = p0z + dz * t - cz;
  return qx * qx + qy * qy + qz * qz <= r * r ? t : -1;
}

/** Damage goes to shields first, the remainder to the hull. Mutates and returns the entity. */
export function applyDamage(entity, amount) {
  let rest = amount;
  if (entity.shield > 0) {
    const absorbed = Math.min(entity.shield, rest);
    entity.shield -= absorbed;
    rest -= absorbed;
  }
  entity.hull = Math.max(0, entity.hull - rest);
  return entity;
}

export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

export function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

/** Deterministic PRNG from the original simulator (mulberry32). */
export function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export function hashString(s, seed = 7) {
  let h = seed;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return h;
}
