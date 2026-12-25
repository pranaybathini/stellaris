// Pure geometry for staging events in context (no DOM, no engine): where a beacon or pod appears relative to the
// player, the race course off a station, a freighter's crossing line, gate passage and the hold-steady checks.
// Positions are metres; frames are plain [x,y,z] arrays.

const len = (v) => Math.hypot(v[0], v[1], v[2]);
const norm = (v) => { const l = len(v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * A point `dist` metres from `origin` in a direction at least `minAngleDeg` away from `forward` (so it never
 * appears in front of the player out of nowhere) and within 35 degrees of the horizon given by `up`.
 */
export function offAxisPoint(rng, origin, forward, dist, minAngleDeg = 50, up = [0, 1, 0]) {
  const f = norm(forward), u = norm(up), cosMax = Math.cos(minAngleDeg * Math.PI / 180);
  let d = null;
  for (let i = 0; i < 64; i++) {
    const az = rng.float() * Math.PI * 2, el = (rng.float() * 2 - 1) * 35 * Math.PI / 180;
    let e1 = cross(u, [1, 0, 0]); if (len(e1) < 0.1) e1 = cross(u, [0, 0, 1]); e1 = norm(e1);
    const e2 = cross(u, e1);
    const c = [
      Math.cos(el) * (Math.cos(az) * e1[0] + Math.sin(az) * e2[0]) + Math.sin(el) * u[0],
      Math.cos(el) * (Math.cos(az) * e1[1] + Math.sin(az) * e2[1]) + Math.sin(el) * u[1],
      Math.cos(el) * (Math.cos(az) * e1[2] + Math.sin(az) * e2[2]) + Math.sin(el) * u[2],
    ];
    if (dot(c, f) <= cosMax) { d = c; break; }
  }
  if (!d) d = norm(cross(f, u).every((x) => x === 0) ? [1, 0, 0] : cross(f, u)); // perpendicular fallback
  return [origin[0] + d[0] * dist, origin[1] + d[1] * dist, origin[2] + d[2] * dist];
}

/** Angle in degrees between `forward` and the direction from `from` to `to`. */
export function angleOffNose(from, forward, to) {
  const d = norm([to[0] - from[0], to[1] - from[1], to[2] - from[2]]), f = norm(forward);
  return Math.acos(Math.max(-1, Math.min(1, dot(d, f)))) * 180 / Math.PI;
}

/**
 * A freighter's straight crossing line in a station frame: passes `miss` metres to one side of the player, starts
 * and ends `half` metres along its track. The track runs across the player's motion (or across the station's
 * approach axis when the player is slow), never through the station's own lanes.
 */
export function crossingLine(rng, player, playerVel, miss = 3000, half = 25000) {
  let along = [playerVel[0], 0, playerVel[2]];
  if (len(along) < 20) along = [0, 0, -1];
  along = norm(along);
  let track = [-along[2], 0, along[0]];              // horizontal, across the player's motion
  if (rng.chance(0.5)) track = [-track[0], 0, -track[2]];
  const side = rng.chance(0.5) ? 1 : -1;
  const c = [player[0] + along[0] * miss * side, player[1] + (rng.float() - 0.5) * 600, player[2] + along[2] * miss * side];
  return [[c[0] - track[0] * half, c[1], c[2] - track[2] * half], [c[0] + track[0] * half, c[1], c[2] + track[2] * half]];
}

/** Closest distance from point p to the infinite line through a and b. */
export function distToLine(p, a, b) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  return len(cross(ab, ap)) / (len(ab) || 1);
}

/**
 * Race course in a station frame: `n` gates on a loop west of the station (x <= -700), clear of the docking ports
 * (x = +-176) and the departure lane (x = 0), climbing and falling a little. Returns { gates: [[x,y,z]...], lengthM }.
 */
export function raceCourse(rng, n = 6) {
  const cx = -2600 - rng.float() * 600, cz = -3200 - rng.float() * 800, rx = 1500, rz = 2300;
  const gates = [], phase = rng.float() * 0.6;
  for (let i = 0; i < n; i++) {
    const a = phase + (i / n) * Math.PI * 2;
    gates.push([Math.min(-700, cx + Math.cos(a) * rx), Math.sin(a * 2) * 260 + 120, cz + Math.sin(a) * rz]);
  }
  let lengthM = 0;
  for (let i = 1; i < n; i++) lengthM += Math.hypot(gates[i][0] - gates[i - 1][0], gates[i][1] - gates[i - 1][1], gates[i][2] - gates[i - 1][2]);
  return { gates, lengthM };
}

/** Did a move from p0 to p1 pass within `radius` of gate centre g? (segment-point distance) */
export function passedGate(p0, p1, g, radius) {
  const d = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], w = [g[0] - p0[0], g[1] - p0[1], g[2] - p0[2]];
  const dd = dot(d, d);
  const t = dd > 0 ? Math.max(0, Math.min(1, dot(w, d) / dd)) : 0;
  return Math.hypot(p0[0] + d[0] * t - g[0], p0[1] + d[1] * t - g[1], p0[2] + d[2] * t - g[2]) <= radius;
}

/**
 * Hold-steady check used for rescue and salvage: returns the updated timer. Inside `range` metres and slower than
 * `maxRel` m/s relative to the target, the timer runs; outside, it resets.
 */
export function holdTimer(timer, dt, dist, relSpeed, range, maxRel) {
  return dist <= range && relSpeed <= maxRel ? timer + dt : 0;
}
