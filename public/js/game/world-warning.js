// Collision warning logic (pure, metres and m/s, unit-tested under Node). collision.js feeds it the sim state.
//
// a planet warning comes only from the sim's ground model: clearance to the real ground under the ship (the pad
// deck when the pad plane is the ground) and the vertical speed relative to that ground (the rotating surface or
// the moving pad), never the inertial speed. Nothing is shown while landed, while the gear touches, or while the
// autopilot is landing on purpose.

/** Seconds until a planet impact, or Infinity. frame: sim frame (telemetry, warnings); autoLanding: the autopilot owns the descent. */
export function planetImpactTime(frame, autoLanding) {
  const tel = frame && frame.telemetry, w = frame && frame.warnings;
  if (!tel || !w || autoLanding || tel.landed || tel.gearContact) return Infinity;
  return w.impact ? w.impactTime : Infinity;
}

/**
 * Time until a sphere of radius R (metres, ship radius included) is reached by a point at relative position
 * (px, py, pz) moving with relative velocity (vx, vy, vz) m/s. 0 when already inside, Infinity when it misses.
 */
export function sphereTimeToContact(px, py, pz, vx, vy, vz, R) {
  const c = px * px + py * py + pz * pz - R * R;
  if (c <= 0) return 0;
  const a = vx * vx + vy * vy + vz * vz, b = px * vx + py * vy + pz * vz;
  if (a < 1e-9 || b >= 0) return Infinity;
  const disc = b * b - a * c;
  return disc < 0 ? Infinity : (-b - Math.sqrt(disc)) / a;
}

/** Look-ahead (s) and margin (m) per obstacle kind: stars are big and hot, rocks and structures are close-quarters. */
export const WARN = {
  STAR: { horizon: 12, margin: 2000 },
  ROCK: { horizon: 5, margin: 15 },
  STRUCTURE: { horizon: 4, margin: 10 },
};
/** Should a time-to-contact t for an obstacle of `kind` raise the banner? Slow drifts (< 2 m/s) never do. */
export function warnFor(kind, t, closingSpeed) {
  const w = WARN[kind] || WARN.ROCK;
  return t < w.horizon && closingSpeed > 2;
}
