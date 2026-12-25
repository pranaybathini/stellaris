// Docking readout (pure): distance, closing speed, alignment and axis offset to the nearest station docking port.
// Stations are not rotated in the system frame, so a port's metre points and facing are
// world directions once the station group's position (render units, 100 m each) is subtracted.
export const DOCK_RANGE_M = 2500; // the docking panel replaces the target/cruise panels inside this range
const M_PER_U = 100;

/** Unit forward (−Z) of quaternion q. */
export function forwardOf(q) {
  const { x, y, z, w } = q;
  return [-(2 * (x * z + w * y)), -(2 * (y * z - w * x)), -(1 - 2 * (x * x + y * y))];
}

/**
 * Docking numbers for one port. `rel` = ship position in the station frame (m), `vel` (m/s), `fwd` unit nose
 * direction, `port` = { dock: [m], facing: [unit] } (the facing points out of the port, the ship flies against it).
 */
export function dockingInfo(rel, vel, fwd, port) {
  const d = port.dock, f = port.facing;
  const dx = d[0] - rel[0], dy = d[1] - rel[1], dz = d[2] - rel[2];
  const dist = Math.hypot(dx, dy, dz);
  const closing = dist > 1e-6 ? (vel[0] * dx + vel[1] * dy + vel[2] * dz) / dist : 0;
  const along = -(dx * f[0] + dy * f[1] + dz * f[2]); // ship distance out along the port axis
  const offset = Math.sqrt(Math.max(0, dist * dist - along * along));
  const c = -(fwd[0] * f[0] + fwd[1] * f[1] + fwd[2] * f[2]);
  const alignDeg = Math.acos(Math.max(-1, Math.min(1, c))) * 180 / Math.PI;
  return { distanceM: dist, closingSpeed: closing, alignDeg, offsetM: offset };
}

/**
 * Nearest port of any station within DOCK_RANGE_M, or null. `stations` is currentSystem3D.userData.stations;
 * shipPos is in render units (same frame as the station groups), shipVel in render units per second.
 */
export function nearestDock(stations, shipPos, shipVel, shipQuat, range = DOCK_RANGE_M) {
  if (!stations || !shipPos) return null;
  let best = null;
  const fwd = forwardOf(shipQuat);
  const vel = [shipVel.x * M_PER_U, shipVel.y * M_PER_U, shipVel.z * M_PER_U];
  for (const k in stations) {
    const st = stations[k], g = st.group && st.group.position;
    if (!g || !st.ports) continue;
    const rel = [(shipPos.x - g.x) * M_PER_U, (shipPos.y - g.y) * M_PER_U, (shipPos.z - g.z) * M_PER_U];
    for (const p of st.ports) {
      const info = dockingInfo(rel, vel, fwd, p);
      if (info.distanceM <= range && (!best || info.distanceM < best.distanceM)) best = { ...info, port: p.id, station: st.name || k };
    }
  }
  return best;
}
