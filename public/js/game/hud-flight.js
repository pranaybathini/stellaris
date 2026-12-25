// state.flight (read-only, contract in ARCHITECTURE.md) -> a flat view model for the HUD. Pure: no DOM, no imports.
// Every field is optional upstream; missing data becomes null/NaN so the HUD hides that readout instead of throwing.

const num = (x, d = NaN) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
const vec = (a) => (Array.isArray(a) && a.length === 3 && a.every(Number.isFinite) ? a : null);

/** Ordered by priority. level: 'danger' (red, diamond) or 'caution' (amber, triangle). */
const WARNINGS = [
  ['impact', 'danger', (w) => (Number.isFinite(w.impactTime) ? 'IMPACT ' + w.impactTime.toFixed(1) + ' s' : 'IMPACT')],
  ['hullCritical', 'danger', () => 'HULL CRITICAL'],
  ['overheat', 'danger', () => 'OVERHEAT'],
  ['entryHeat', 'caution', () => 'ENTRY HEAT'],
  ['gearUp', 'caution', () => 'GEAR UP'],
  ['lowTWR', 'caution', () => 'LOW THRUST'],
  ['obstruction', 'caution', () => 'OBSTRUCTION'],
  ['overshoot', 'caution', () => 'OVERSHOOT'],
  ['lowFuel', 'caution', () => 'LOW FUEL'],
];
// Shown only in SIMULATION: useful to an engineer, noise to a pilot.
const SIM_WARNINGS = [['saturated', 'caution', () => 'THRUST SATURATED']];

export function warningList(w, simulation = false) {
  if (!w || typeof w !== 'object') return [];
  const out = [];
  for (const [id, level, label] of simulation ? WARNINGS.concat(SIM_WARNINGS) : WARNINGS) if (w[id]) out.push({ id, level, label: label(w) });
  return out;
}

/** Heading (0 = reference north, clockwise) and pitch, in degrees, from the ship quaternion and the local up. */
export function headingPitch(q, up) {
  if (!q || !Number.isFinite(q.w)) return { heading: NaN, pitch: NaN };
  const fx = -2 * (q.x * q.z + q.w * q.y), fy = -2 * (q.y * q.z - q.w * q.x), fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
  let ux = 0, uy = 1, uz = 0;
  if (up && Number.isFinite(up.x)) { const l = Math.hypot(up.x, up.y, up.z) || 1; ux = up.x / l; uy = up.y / l; uz = up.z / l; }
  const fu = fx * ux + fy * uy + fz * uz;
  const pitch = Math.asin(Math.max(-1, Math.min(1, fu))) * 180 / Math.PI;
  // North: the system +Y pole projected on the horizon; at the poles (and in flat space, where up is +Y) use -Z instead.
  let nx = 0, ny = 1, nz = 0;
  if (Math.abs(uy) > 0.95) { nx = 0; ny = 0; nz = -1; }
  const nu = nx * ux + ny * uy + nz * uz; nx -= nu * ux; ny -= nu * uy; nz -= nu * uz;
  const hx = fx - fu * ux, hy = fy - fu * uy, hz = fz - fu * uz; // forward on the horizon
  const ex = ny * uz - nz * uy, ey = nz * ux - nx * uz, ez = nx * uy - ny * ux; // east = north x up
  const n = hx * nx + hy * ny + hz * nz, e = hx * ex + hy * ey + hz * ez;
  const heading = (Math.hypot(n, e) < 1e-6 ? NaN : ((Math.atan2(e, n) * 180 / Math.PI) + 360) % 360);
  return { heading, pitch };
}

/** Returns null when there is no live flight (state.flight missing or inactive): the HUD then draws nothing. */
export function flightView(F, hudMode = 'FLIGHT') {
  if (!F || typeof F !== 'object' || !F.active) return null;
  const t = F.telemetry || (F.frame && F.frame.telemetry) || {};
  const d = F.derived || {};
  const input = (F.sim && F.sim.input) || null;
  const up = F.sim && F.sim.state && F.sim.state.up;
  const q = F.frame && F.frame.q;
  const { heading, pitch } = headingPitch(q, up);
  const thr = F.thrusters || (F.frame && F.frame.thrusters) || null;
  const cs = typeof t.cruiseState === 'string' ? t.cruiseState : 'IDLE';
  const gear = F.gear && typeof F.gear === 'object' ? { deployed: !!F.gear.deployed, t: num(F.gear.t, F.gear.deployed ? 1 : 0) } : null;
  return {
    speed: num(t.speed), verticalSpeed: num(t.verticalSpeed), altitude: num(t.altitude, Infinity),
    bodyName: d.bodyName || t.dominantName || '', regime: t.regime || '',
    flightAssist: t.flightAssist !== false, landed: !!t.landed, onPad: !!t.onPad,
    throttle: input ? num(input.throttle) : NaN, boost: !!(input && input.boost) || (thr ? num(thr.boost, 0) > 0.05 : false),
    brakingDistance: num(t.brakingDistance), timeToStop: num(t.timeToStop),
    heading, pitch,
    hullFrac: num(t.hullFrac), fuelFrac: num(t.fuelFrac), heat: num(t.heat), gravity: num(t.gravity),
    hoverTWR: num(t.hoverTWR), massKg: num(t.massKg), dynamicPressure: num(t.dynamicPressure), heatFlux: num(t.heatFlux),
    angVel: F.frame && F.frame.angVel ? F.frame.angVel : null,
    cruise: cs === 'IDLE' ? null : {
      state: cs, spool: num(t.cruiseSpool, 0), speed: num(t.cruiseSpeed), eta: num(t.cruiseEta), distance: num(t.cruiseDistance),
      reason: t.cruiseReason || '', massLocked: !!(F.warnings && F.warnings.massLocked),
    },
    landing: d.landing && typeof d.landing === 'object' ? d.landing : null,
    target: d.target && typeof d.target === 'object' ? d.target : null,
    gear,
    prograde: vec(d.prograde), retrograde: vec(d.retrograde),
    thrusters: thr,
    warnings: warningList(F.warnings, hudMode === 'SIMULATION'),
  };
}

/** Gear square state for the landing panel. */
export function gearStatus(gear) {
  if (!gear) return { label: '--', level: 'off' };
  if (gear.t >= 0.999 && gear.deployed) return { label: 'DOWN', level: 'safe' };
  if (gear.t <= 0.001 && !gear.deployed) return { label: 'UP', level: 'off' };
  return { label: 'TRANSIT', level: 'caution' };
}
