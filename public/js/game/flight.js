// Flight integration: owns the player ship-sim and state.flight (ARCHITECTURE.md).
//
// DOM-free and WebGL-free so it runs under Node for tests: the game passes in its state object and origin shift.
// Per frame (loop.js): syncFromGame -> controls/autopilot write sim.input -> stepFlight -> writeToGame.
//
// Coordinates: the sim is metres in the star-system frame. The scene is render units (100 m) relative to the floating
// origin `originShift` (render units). So  simPos = (renderPos + originShift) * 100.
import {
  createShipSim, updateShipSim, setGear, engageCruise, cancelCruise, emergencyDrop, teleport, buildSimBodies,
  CLASS_IDS, CRUISE, createCruise, prograde, closestApproach, closingSpeed, density, gravityAccel, planeGround,
  surfaceVelocity, qForward, qRotateInv, v3, quat, METERS_PER_RENDER_UNIT as MPU,
} from '../sim/index.js';

export const GEAR_TIME = 2.5;          // s for the gear animation 0 -> 1
const THROTTLE_UP = 0.45, THROTTLE_DOWN = 0.55; // lever rates per second (legacy feel)
const EPS_POS = 1e-6, EPS_VEL = 1e-6, EPS_Q = 1e-7;

// ---------------------------------------------------------------------------------------------------------------
// state.flight (shape is the contract in ARCHITECTURE.md)
export function createFlightState() {
  return {
    active: false, sim: null, frame: null, telemetry: null, thrusters: null, warnings: null,
    derived: {
      prograde: [0, 0, 0], retrograde: [0, 0, 0], target: null, landing: null,
      bodyName: '', bodyRadiusM: 0, atmosphere: null,
    },
    gear: { deployed: false, t: 0 },
    camera: { mode: 'CHASE', fov: 60, hudHidden: false },
    targetIndex: -1, // selected navigation target (index into sim.bodies), -1 = none
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Input mapping (pure)

/** Raw pilot controls from the keyboard map, touch stick and mouse aim. Writes into `out` and returns it. */
export function readControls(out, keys, opts = {}) {
  const k = keys || {}, on = (c) => (k[c] ? 1 : 0);
  let pitch = on('ArrowUp') || on('KeyI') ? 1 : 0; if (on('ArrowDown') || on('KeyK')) pitch -= 1;
  let yaw = on('KeyA') - on('KeyD');
  let roll = (on('KeyQ') || on('ArrowLeft') ? 1 : 0) - (on('KeyE') || on('ArrowRight') ? 1 : 0);
  const ts = opts.touchStick;
  if (ts && ts.active) { yaw -= ts.x * 1.1; pitch -= ts.y * 1.1; }
  if (opts.mouseSteer && opts.mouseNorm) { const k = 0.85 * (Number(opts.mouseSensitivity) > 0 ? Number(opts.mouseSensitivity) : 1); yaw -= opts.mouseNorm.x * k; pitch -= opts.mouseNorm.y * k; }
  if (opts.invertPitch) pitch = -pitch;
  out.pitch = clamp1(pitch); out.yaw = clamp1(yaw); out.roll = clamp1(roll);
  out.strafeX = on('KeyX') - on('KeyZ');
  out.strafeY = on('KeyR') - on('KeyF');
  out.brake = !!k.KeyB;
  out.boost = !!(k.ShiftLeft || k.ShiftRight);
  out.throttleUp = !!k.KeyW;
  out.throttleDown = !!(k.KeyS || opts.touchBrake);
  out.throttleCut = !!k.Backspace;
  return out;
}
export const createControls = () => ({ pitch: 0, yaw: 0, roll: 0, strafeX: 0, strafeY: 0, brake: false, boost: false, throttleUp: false, throttleDown: false, throttleCut: false });
const ZERO_CONTROLS = Object.freeze(createControls());

/**
 * Move the throttle lever (−0.25 .. 1, legacy range) by the W/S keys over dt. Returns the new lever.
 * With a detent state `lv` ({ detent }) the lever stops at zero when it crosses it; the key must be released and
 * pressed again to go on into reverse (or forward), so an FA-off coast can be set exactly.
 */
export function updateLever(lever, c, dt, lv = null) {
  let l = lever;
  if (c.throttleCut) l = 0;
  const dir = c.throttleUp && !c.throttleDown ? 1 : c.throttleDown && !c.throttleUp ? -1 : 0;
  if (lv && dir === 0) lv.detent = false;
  if (lv && lv.detent && dir !== 0) l = 0;
  else if (dir > 0) l = l < 0 && lv ? Math.min(0, l + dt * THROTTLE_UP) : Math.min(1, l + dt * THROTTLE_UP);
  else if (dir < 0) l = l > 0 && lv ? Math.max(0, l - dt * THROTTLE_DOWN) : Math.max(-0.25, l - dt * THROTTLE_DOWN);
  if (lv && dir !== 0 && l === 0 && lever !== 0) lv.detent = true;
  if (c.brake) l = Math.max(0, l - dt * 1.2);
  return l;
}

const _bv = v3(), _bw = v3();
/**
 * FA-off full stop (B held): every thruster opposes the motion relative to the FA frame, and the RCS
 * cancels rotation. Proportional near zero so the ship settles instead of chattering. Overwrites the translation and
 * rotation inputs and clears input.brake (which would fire the retro alone).
 */
export function fullStopInputs(input, sim, tau = 0.25) {
  const b = sim.body, fv = sim.state.frameVel, p = sim.params, T = p.thrustN, m = b.mass || 1;
  _bv.x = b.vel.x - fv.x; _bv.y = b.vel.y - fv.y; _bv.z = b.vel.z - fv.z;
  qRotateInv(_bv, b.q, _bv);
  const ax = T.lateral / m, ay = (_bv.y > 0 ? T.down : T.up) / m, az = (_bv.z < 0 ? T.retro : T.main) / m;
  input.strafeX = clamp1(-_bv.x / Math.max(1e-6, ax * tau));
  input.strafeY = clamp1(-_bv.y / Math.max(1e-6, ay * tau));
  input.throttle = clamp1(_bv.z / Math.max(1e-6, az * tau)); // forward is −z: moving forward gives a reverse (retro) command
  const w = b.w, I = b.inertia, tq = p.rcsTorque;
  _bw.x = tq[0] / (I.x || 1); _bw.y = tq[1] / (I.y || 1); _bw.z = tq[2] / (I.z || 1);
  input.pitch = clamp1(-w.x / Math.max(1e-6, _bw.x * tau));
  input.yaw = clamp1(-w.y / Math.max(1e-6, _bw.y * tau));
  input.roll = clamp1(-w.z / Math.max(1e-6, _bw.z * tau));
  input.brake = false; input.boost = false;
  return input;
}

/**
 * Write the sim input from controls + lever + assist mode. `forwardSpeed` is the ship's speed along its nose
 * (m/s, relative to the FA frame): with assist off the brake fires the retro thruster only while still moving forward,
 * so holding B stops the ship instead of reversing it.
 */
export function applyControls(input, c, lever, flightAssist, forwardSpeed = 0, precision = false) {
  input.throttle = lever < 0 ? Math.max(-1, lever * 4) : Math.min(1, lever); // full lever reverse = full reverse set-point
  input.strafeX = c.strafeX; input.strafeY = c.strafeY;
  input.pitch = c.pitch; input.yaw = c.yaw; input.roll = c.roll;
  input.boost = !!c.boost; input.flightAssist = !!flightAssist; input.precision = !!precision;
  input.brake = !!c.brake && (flightAssist || forwardSpeed > 0.3);
  if (c.brake && !flightAssist) input.throttle = 0;
  return input;
}

/** Body rates (pitch, yaw, roll inputs −1..1) that turn quaternion q toward qT, for the autopilot. */
export function attitudeInputs(out, q, qT, maxRate, gain = 2.5) {
  // error rotation in the body frame: e = q⁻¹ · qT
  const x = -q.x, y = -q.y, z = -q.z, w = q.w;
  let ex = w * qT.x + x * qT.w + y * qT.z - z * qT.y;
  let ey = w * qT.y - x * qT.z + y * qT.w + z * qT.x;
  let ez = w * qT.z + x * qT.y - y * qT.x + z * qT.w;
  let ew = w * qT.w - x * qT.x - y * qT.y - z * qT.z;
  if (ew < 0) { ex = -ex; ey = -ey; ez = -ez; ew = -ew; } // shortest way round
  const s = Math.sqrt(ex * ex + ey * ey + ez * ez), ang = 2 * Math.atan2(s, ew);
  const k = s > 1e-9 ? ang / s : 2;
  out.pitch = clamp1(ex * k * gain / maxRate[0]); out.yaw = clamp1(ey * k * gain / maxRate[1]); out.roll = clamp1(ez * k * gain / maxRate[2]);
  return ang;
}

// ---------------------------------------------------------------------------------------------------------------
// Derived telemetry (pure, allocation-free after the first call)
const _pg = v3(), _ca = { time: 0, distance: 0 }, _zero = v3(), _fw = v3();

/** Fill derived.target for sim body `index` (null when index < 0). */
export function targetInfo(derived, sim, pos, vel, index) {
  const b = index >= 0 ? sim.bodies[index] : null;
  if (!b) { derived.target = null; return null; }
  const t = derived._target || (derived._target = { name: '', distanceM: 0, closingSpeed: 0, eta: Infinity, closestApproachM: 0, closestApproachT: 0, bearing: [0, 0, 0] });
  const rx = b.pos.x - pos.x, ry = b.pos.y - pos.y, rz = b.pos.z - pos.z, d = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;
  t.name = b.name; t.distanceM = d - b.radius;
  t.closingSpeed = closingSpeed(pos, vel, b.pos, _zero);
  const cr = sim.cruise, cruising = cr.state !== CRUISE.IDLE && cr.targetIndex === index;
  t.eta = cruising ? cr.eta : t.closingSpeed > 1e-6 ? t.distanceM / t.closingSpeed : Infinity;
  closestApproach(_ca, pos, vel, b.pos, _zero);
  t.closestApproachM = _ca.distance - b.radius; t.closestApproachT = _ca.time;
  t.bearing[0] = rx / d; t.bearing[1] = ry / d; t.bearing[2] = rz / d;
  derived.target = t;
  return t;
}

/** Fill derived.landing for a pad { name, pos, normal, heading, radius, velocity } (null clears it). */
export function landingInfo(derived, sim, pos, vel, q, pad, clearance = 'NONE') {
  if (!pad) { derived.landing = null; return null; }
  const L = derived._landing || (derived._landing = { padName: '', padId: '', distanceM: 0, lateralM: 0, verticalSpeed: 0, lateralSpeed: 0, headingErrDeg: 0, gearDeployed: false, clearance: 'NONE' });
  const n = pad.normal, rx = pos.x - pad.pos.x, ry = pos.y - pad.pos.y, rz = pos.z - pad.pos.z, h = rx * n.x + ry * n.y + rz * n.z;
  const lx = rx - h * n.x, ly = ry - h * n.y, lz = rz - h * n.z;
  const pv = pad.velocity || _zero, vx = vel.x - pv.x, vy = vel.y - pv.y, vz = vel.z - pv.z, vs = vx * n.x + vy * n.y + vz * n.z;
  const hx = vx - vs * n.x, hy = vy - vs * n.y, hz = vz - vs * n.z;
  L.padName = pad.name || ''; L.padId = pad.id || ''; L.distanceM = Math.sqrt(rx * rx + ry * ry + rz * rz); L.lateralM = Math.sqrt(lx * lx + ly * ly + lz * lz);
  L.verticalSpeed = vs; L.lateralSpeed = Math.sqrt(hx * hx + hy * hy + hz * hz);
  qForward(_fw, q);
  const fn = _fw.x * n.x + _fw.y * n.y + _fw.z * n.z, fx = _fw.x - fn * n.x, fy = _fw.y - fn * n.y, fz = _fw.z - fn * n.z, fl = Math.sqrt(fx * fx + fy * fy + fz * fz);
  const hd = pad.heading;
  L.headingErrDeg = hd && fl > 1e-6 ? Math.acos(clamp((fx * hd.x + fy * hd.y + fz * hd.z) / fl, -1, 1)) * 180 / Math.PI : 0;
  L.gearDeployed = !!sim.gear.deployed; L.clearance = clearance;
  derived.landing = L;
  return L;
}

/** Prograde/retrograde (relative to the FA frame) and the dominant body block. */
export function bodyInfo(derived, sim, vel) {
  prograde(_pg, vel, sim.state.frameVel);
  derived.prograde[0] = _pg.x; derived.prograde[1] = _pg.y; derived.prograde[2] = _pg.z;
  derived.retrograde[0] = -_pg.x; derived.retrograde[1] = -_pg.y; derived.retrograde[2] = -_pg.z;
  const D = sim.state.dominant >= 0 ? sim.bodies[sim.state.dominant] : null;
  derived.bodyName = D ? D.name : ''; derived.bodyRadiusM = D ? D.radius : 0;
  if (D && D.atmosphere) {
    const a = derived._atmo || (derived._atmo = { rho: 0, top: 0 });
    a.rho = density(D.atmosphere, sim.state.altitude); a.top = D.atmosphere.top; derived.atmosphere = a;
  } else derived.atmosphere = null;
}

/** Gear animation: t moves toward deployed at 1/GEAR_TIME per second. */
export function updateGearAnim(gear, deployed, dt) {
  gear.deployed = !!deployed;
  const target = deployed ? 1 : 0, step = dt / GEAR_TIME;
  gear.t = gear.t < target ? Math.min(target, gear.t + step) : Math.max(target, gear.t - step);
  return gear.t;
}

// ---------------------------------------------------------------------------------------------------------------
// Runtime: one player ship. FL is module state (only this module reassigns its fields' objects).
export const FL = {
  sim: null, classId: '', sysId: '',
  controls: createControls(),
  last: { pos: v3(), vel: v3(), q: quat(), valid: false }, // what writeToGame put into state last frame
  pad: null,            // landing pad target { name, pos, normal, heading, radius, velocity, baseIndex }
  padContact: false,    // the pad plane is the sim's ground
  clearance: 'NONE',
  liftTimer: 0,         // s of automatic vertical lift after a manual lift-off
  precision: false,
  prevBody: v3(),       // sim body position at the start of the frame (for the game's own swept collisions)
  lever: { detent: false }, // throttle lever detent state (updateLever)
};
const _padGround = { pos: v3(), normal: v3(0, 1, 0), heading: v3(0, 0, -1), velocity: v3(), radius: 30, name: '' };
let _padPlane = null;

/** m from render units (+origin shift). */
export function renderToSim(out, r, originShift) {
  out.x = (r.x + originShift.x) * MPU; out.y = (r.y + originShift.y) * MPU; out.z = (r.z + originShift.z) * MPU; return out;
}
/** render units from sim metres (−origin shift). Allocation-free. */
export function simToRenderPos(out, p, originShift) {
  out.x = p.x / MPU - originShift.x; out.y = p.y / MPU - originShift.y; out.z = p.z / MPU - originShift.z; return out;
}

const validClass = (id) => (CLASS_IDS.includes(id) ? id : 'NOVA');
const _p = v3(), _v = v3(), _q = quat();

/** Create (or recreate on class change) the sim at the game's current ship pose. */
export function ensureSim(state, sysData, originShift) {
  const cls = validClass(state.shipConfig && state.shipConfig.shipClass);
  if (FL.sim && FL.classId === cls && FL.sysId === sysData.id) return FL.sim;
  if (FL.sim && FL.classId === cls) { setSystem(sysData); return FL.sim; }
  renderToSim(_p, state.shipPos, originShift);
  const sq = state.shipQuat;
  const sim = createShipSim({
    classId: cls, bodies: buildSimBodies(sysData),
    pos: { x: _p.x, y: _p.y, z: _p.z },
    vel: { x: state.shipVel.x * MPU, y: state.shipVel.y * MPU, z: state.shipVel.z * MPU },
    q: { x: sq.x, y: sq.y, z: sq.z, w: sq.w },
  });
  setGear(sim, FL.sim ? FL.sim.gear.deployed : false); // in space the gear starts stowed
  FL.sim = sim; FL.classId = cls; FL.sysId = sysData.id; FL.last.valid = false; FL.pad = null; FL.padContact = false;
  return sim;
}

/** New star system (hyperspace arrival, loadStarSystem): new bodies, fresh cruise drive, no target or pad. */
export function setSystem(sysData) {
  if (!FL.sim) return;
  FL.sim.bodies = buildSimBodies(sysData); FL.sim.cruise = createCruise(); FL.sim.pad = null; FL.sim.groundOverride = null;
  FL.sysId = sysData.id; FL.pad = null; FL.padContact = false;
}

/** The scene origin moved under an unchanged state.shipPos (system load): treat shipPos as a fresh write. */
export function resyncPosition() { if (FL.sim && FL.last.valid) FL.last.pos.x = Infinity; }

/** Pick up direct writes to state.shipPos / shipVel / shipQuat (missions, tests, legacy code) since last frame. */
export function syncFromGame(state, originShift) {
  const sim = FL.sim, L = FL.last; if (!sim) return false;
  if (!L.valid) return false;
  const b = sim.body, P = state.shipPos, V = state.shipVel, Q = state.shipQuat;
  let moved = false;
  if (Math.abs(P.x - L.pos.x) > EPS_POS || Math.abs(P.y - L.pos.y) > EPS_POS || Math.abs(P.z - L.pos.z) > EPS_POS) {
    renderToSim(_p, P, originShift); teleport(sim, _p, null, null); moved = true;
  }
  if (Math.abs(V.x - L.vel.x) > EPS_VEL || Math.abs(V.y - L.vel.y) > EPS_VEL || Math.abs(V.z - L.vel.z) > EPS_VEL) {
    b.vel.x = V.x * MPU; b.vel.y = V.y * MPU; b.vel.z = V.z * MPU; moved = true;
  }
  if (Math.abs(Q.x - L.q.x) > EPS_Q || Math.abs(Q.y - L.q.y) > EPS_Q || Math.abs(Q.z - L.q.z) > EPS_Q || Math.abs(Q.w - L.q.w) > EPS_Q) {
    const l = Math.hypot(Q.x, Q.y, Q.z, Q.w) || 1;
    _q.x = Q.x / l; _q.y = Q.y / l; _q.z = Q.z / l; _q.w = Q.w / l;
    teleport(sim, null, null, _q); b.w.x = b.w.y = b.w.z = 0; moved = true;
  }
  return moved;
}

/** Write the interpolated pose back to the legacy state fields (render units) and remember it for syncFromGame. */
export function writeToGame(state, originShift, frame) {
  simToRenderPos(state.shipPos, frame.pos, originShift);
  state.shipVel.set(frame.vel.x / MPU, frame.vel.y / MPU, frame.vel.z / MPU);
  state.shipQuat.set(frame.q.x, frame.q.y, frame.q.z, frame.q.w);
  rememberWritten(state);
}
export function rememberWritten(state) {
  const L = FL.last, P = state.shipPos, V = state.shipVel, Q = state.shipQuat;
  L.pos.x = P.x; L.pos.y = P.y; L.pos.z = P.z; L.vel.x = V.x; L.vel.y = V.y; L.vel.z = V.z;
  L.q.x = Q.x; L.q.y = Q.y; L.q.z = Q.z; L.q.w = Q.w; L.valid = true;
}

/** Forward speed relative to the FA frame (m/s). */
export function forwardSpeed(sim) {
  qForward(_fw, sim.body.q);
  const fv = sim.state.frameVel, b = sim.body.vel;
  return (b.x - fv.x) * _fw.x + (b.y - fv.y) * _fw.y + (b.z - fv.z) * _fw.z;
}

const _ro = { touchStick: null, touchBrake: false, mouseSteer: false, mouseNorm: null, invertPitch: false, mouseSensitivity: 1 };
/** Player controls -> sim.input (not used while the autopilot flies or the ship cannot steer). */
export function pilotInput(state, dt, canSteer) {
  const sim = FL.sim, c = FL.controls;
  if (canSteer) {
    const st = state.settings;
    _ro.touchStick = state.touchStick; _ro.touchBrake = state.touchBrake; _ro.mouseSteer = state.mouseSteer; _ro.mouseNorm = state.mouseNorm;
    _ro.invertPitch = !!(st && st.invertPitch); _ro.mouseSensitivity = st ? st.mouseSensitivity : 1;
    readControls(c, state.keys, _ro);
  } else Object.assign(c, ZERO_CONTROLS);
  state.throttle = updateLever(state.throttle, c, dt, FL.lever);
  if (FL.liftTimer > 0) { FL.liftTimer -= dt; c.strafeY = Math.max(c.strafeY, 1); }
  applyControls(sim.input, c, state.throttle, state.flightAssist, forwardSpeed(sim), FL.precision);
  if (c.brake && !state.flightAssist) fullStopInputs(sim.input, sim);
}

/** Landing pad bookkeeping: the plane contact is the sim's ground only close to the pad, so the curved world stays round. */
export function setPadTarget(pad) {
  const sim = FL.sim; if (!sim) return;
  FL.pad = pad;
  let contact = false;
  if (pad) {
    const n = pad.normal, rx = sim.body.pos.x - pad.pos.x, ry = sim.body.pos.y - pad.pos.y, rz = sim.body.pos.z - pad.pos.z, h = rx * n.x + ry * n.y + rz * n.z;
    const lat = Math.sqrt(Math.max(0, rx * rx + ry * ry + rz * rz - h * h));
    contact = lat < pad.radius * 1.6 && h < 1500 && h > -50;
  }
  if (contact) {
    const g = _padGround;
    g.pos.x = pad.pos.x; g.pos.y = pad.pos.y; g.pos.z = pad.pos.z; g.normal.x = pad.normal.x; g.normal.y = pad.normal.y; g.normal.z = pad.normal.z;
    g.heading.x = pad.heading.x; g.heading.y = pad.heading.y; g.heading.z = pad.heading.z;
    g.velocity.x = pad.velocity.x; g.velocity.y = pad.velocity.y; g.velocity.z = pad.velocity.z; g.radius = pad.radius; g.name = pad.name;
    if (!_padPlane) _padPlane = planeGround(g.pos, g.normal, g.velocity);
    sim.pad = g; sim.groundOverride = _padPlane;
  } else if (FL.padContact) { sim.pad = null; sim.groundOverride = null; }
  FL.padContact = contact;
}

/** Step the sim by real frame time (0 pauses it) and return the frame. */
export function stepFlight(dt) {
  const sim = FL.sim, b = sim.body;
  FL.prevBody.x = b.pos.x; FL.prevBody.y = b.pos.y; FL.prevBody.z = b.pos.z;
  return updateShipSim(sim, dt);
}

/** Refresh state.flight from the sim after a step. */
export function publishFlight(flight, frame, dt, cameraMode, fov) {
  const sim = FL.sim;
  flight.active = true; flight.sim = sim; flight.frame = frame; flight.telemetry = frame.telemetry;
  flight.thrusters = frame.thrusters; flight.warnings = frame.warnings;
  const d = flight.derived;
  bodyInfo(d, sim, frame.vel);
  const ti = sim.cruise.state !== CRUISE.IDLE ? sim.cruise.targetIndex : flight.targetIndex;
  targetInfo(d, sim, frame.pos, frame.vel, ti);
  landingInfo(d, sim, frame.pos, frame.vel, frame.q, FL.pad, FL.clearance);
  updateGearAnim(flight.gear, sim.gear.deployed, dt);
  flight.camera.mode = cameraMode; flight.camera.fov = fov; flight.camera.hudHidden = cameraMode === 'PHOTO';
}

// ---------------------------------------------------------------------------------------------------------------
// Commands (keyboard + API)
export function toggleGear() { if (!FL.sim) return false; setGear(FL.sim, !FL.sim.gear.deployed); return FL.sim.gear.deployed; }
export function setGearDown(down) { if (FL.sim) setGear(FL.sim, !!down); }

/** Body the nose points at most closely (excluding a body we are already sitting near). */
export function bodyAhead(sim) {
  qForward(_fw, sim.body.q);
  const p = sim.body.pos; let best = -1, bestDot = -2;
  for (let i = 0; i < sim.bodies.length; i++) {
    const b = sim.bodies[i], dx = b.pos.x - p.x, dy = b.pos.y - p.y, dz = b.pos.z - p.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    if (d - b.radius < 50e3) continue;
    const c = (dx * _fw.x + dy * _fw.y + dz * _fw.z) / d;
    if (c > bestDot) { bestDot = c; best = i; }
  }
  return best;
}

/** Cycle the navigation target through the system's bodies (−1 after the last). */
export function cycleTarget(flight) {
  const n = FL.sim ? FL.sim.bodies.length : 0;
  flight.targetIndex = flight.targetIndex + 1 >= n ? -1 : flight.targetIndex + 1;
  return flight.targetIndex;
}

/** J: engage cruise toward the selected target (or the body ahead); J again cancels. Returns the drive state/reason. */
export function toggleCruise(flight) {
  const sim = FL.sim; if (!sim) return 'NO_SIM';
  const cs = sim.cruise.state;
  if (cs !== CRUISE.IDLE && cs !== CRUISE.EXIT) { cancelCruise(sim); return 'CANCELLED'; }
  const ti = flight.targetIndex >= 0 ? flight.targetIndex : bodyAhead(sim);
  if (ti < 0) return 'NO_TARGET';
  if (flight.targetIndex < 0) flight.targetIndex = ti;
  return engageCruise(sim, ti) ? 'ENGAGED' : sim.cruise.reason;
}
export function dropCruise() { if (FL.sim) emergencyDrop(FL.sim); }

/** Gravity (m/s²) at a sim position, for the legacy gravityAt() API. */
export function gravityAtSim(out, p) { if (!FL.sim) { out.x = out.y = out.z = 0; return out; } gravityAccel(out, FL.sim.bodies, p); return out; }
export { surfaceVelocity };

/**
 * Flight keys (capture phase, so they run before the legacy handlers): G gear, J cruise (Shift+J emergency drop),
 * Y next nav target (N is the HUD's nav panel), P precision mode. `ctx.flying()` gates them; `ctx.cue(name)` plays a sound.
 */
/** A dialog or the command menu is open: flight keys belong to it. */
export function overlayOpen(doc = globalThis.document) {
  return !!(doc && (doc.querySelector('.modal.open') || doc.documentElement.classList.contains('menu-open')));
}
export function bindFlightKeys(target, ctx) {
  target.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.repeat || !ctx.flying() || overlayOpen()) return;
    const fl = ctx.flight();
    if (e.code === 'KeyG') { toggleGear(); e.stopImmediatePropagation(); } // G is the gear here; see report
    else if (e.code === 'KeyJ') { if (e.shiftKey) dropCruise(); else ctx.cue(toggleCruise(fl) === 'ENGAGED' ? 'uiClick' : 'uiBack'); }
    else if (e.code === 'KeyY') { cycleTarget(fl); ctx.cue('uiClick'); }
    else if (e.code === 'KeyP') { FL.precision = !FL.precision; ctx.cue('uiClick'); }
  }, true);
}

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function clamp1(x) { return x < -1 ? -1 : x > 1 ? 1 : x; }
