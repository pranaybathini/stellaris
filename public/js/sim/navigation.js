// Navigation maths for the HUD and autopilots. Pure functions; vector results go into `out`.

/** Distance to stop from speed v with constant deceleration a: d = v² / (2a). */
export const brakingDistance = (v, a) => (a > 0 ? v * v / (2 * a) : Infinity);
/** Time to stop: t = v / a. */
export const stoppingTime = (v, a) => (a > 0 ? v / a : Infinity);
/** Vertical braking distance against gravity g (thrust accel a must exceed g). */
export const brakingDistanceAgainstGravity = (v, a, g) => (a > g ? v * v / (2 * (a - g)) : Infinity);
/** Highest speed from which you can still stop within distance d: v = √(2ad). */
export const safeApproachSpeed = (d, a) => Math.sqrt(Math.max(0, 2 * a * d));

/** Time to cover `d` at constant closing speed (Infinity if not closing). */
export const timeToArrival = (d, closing) => (closing > 1e-9 ? d / closing : Infinity);

/**
 * Minimum time to travel d from rest to rest with accel a and speed cap vMax
 * (accelerate, optionally cruise, brake). Starting speed v0 ≥ 0 along the route is supported.
 */
export function timeToArrivalProfile(d, a, vMax, v0 = 0) {
  if (d <= 0) return 0;
  const dStopNow = v0 * v0 / (2 * a);
  if (dStopNow >= d) return 2 * d / Math.max(v0, 1e-9); // must brake right away: average speed v0/2
  const vPeak = Math.min(vMax, Math.sqrt(a * d + v0 * v0 / 2));
  const tUp = Math.max(0, vPeak - v0) / a, dUp = (vPeak * vPeak - v0 * v0) / (2 * a);
  const tDown = vPeak / a, dDown = vPeak * vPeak / (2 * a);
  return tUp + tDown + Math.max(0, d - dUp - dDown) / vPeak;
}

export function relativeVelocity(out, velA, velB) {
  out.x = velA.x - velB.x; out.y = velA.y - velB.y; out.z = velA.z - velB.z; return out;
}

/** Closing speed of A toward B: −d|r|/dt, positive when approaching. */
export function closingSpeed(posA, velA, posB, velB) {
  const rx = posB.x - posA.x, ry = posB.y - posA.y, rz = posB.z - posA.z;
  const vx = velB.x - velA.x, vy = velB.y - velA.y, vz = velB.z - velA.z;
  const r = Math.sqrt(rx * rx + ry * ry + rz * rz);
  return r > 1e-12 ? -(rx * vx + ry * vy + rz * vz) / r : 0;
}

/**
 * Closest approach of two straight-line trajectories. Writes {time, distance} (time ≥ 0, so a pair that is already
 * separating reports time 0 and the current distance).
 */
export function closestApproach(out, posA, velA, posB, velB) {
  const rx = posB.x - posA.x, ry = posB.y - posA.y, rz = posB.z - posA.z;
  const vx = velB.x - velA.x, vy = velB.y - velA.y, vz = velB.z - velA.z;
  const vv = vx * vx + vy * vy + vz * vz;
  let t = vv > 1e-18 ? -(rx * vx + ry * vy + rz * vz) / vv : 0;
  if (t < 0) t = 0;
  const dx = rx + vx * t, dy = ry + vy * t, dz = rz + vz * t;
  out.time = t; out.distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  return out;
}

/** Unit prograde direction of vel relative to a reference frame velocity (zero vector when at rest). */
export function prograde(out, vel, frameVel) {
  const x = vel.x - (frameVel ? frameVel.x : 0), y = vel.y - (frameVel ? frameVel.y : 0), z = vel.z - (frameVel ? frameVel.z : 0);
  const l = Math.sqrt(x * x + y * y + z * z);
  if (l < 1e-9) { out.x = out.y = out.z = 0; return out; }
  out.x = x / l; out.y = y / l; out.z = z / l; return out;
}
export function retrograde(out, vel, frameVel) {
  prograde(out, vel, frameVel); out.x = -out.x; out.y = -out.y; out.z = -out.z; return out;
}

/** Travel regime by speed relative to the local frame. */
export const REGIME = { PRECISION: 'PRECISION', LOCAL: 'LOCAL', CRUISE: 'CRUISE', HYPERSPACE: 'HYPERSPACE' };
export const PRECISION_MAX = 50, LOCAL_MAX = 600;
export function regimeForSpeed(speed, cruising = false) {
  if (cruising) return REGIME.CRUISE;
  return speed <= PRECISION_MAX ? REGIME.PRECISION : REGIME.LOCAL;
}
