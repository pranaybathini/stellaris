// Pilot input -> thruster forces/torques, plus per-thruster activations for the renderer.
//
// Flight Assist ON: the stick commands a VELOCITY (throttle = forward speed set-point, strafe = lateral speed) relative
// to a reference frame (open space: zero; near a world: its rotating surface) and body RATES. A controller drives the
// velocity there with the real thrusters, cancels gravity and drag it is told about (counter-thrust), and damps rotation.
// Releasing the stick stops the ship (as fast as the retro/lateral thrusters allow) and stops rotation.
//
// Flight Assist OFF: the stick commands THRUST and TORQUE directly. Nothing decays: momentum persists, lateral velocity
// stays, gravity bends the path, rotation continues until counter-torqued. Brake fires the retro thruster only.
//
// Every limit is a real thruster limit, so cargo mass changes the response automatically.
import { v3, qRotateInv } from './vec.js';

export function createInput() {
  return {
    throttle: 0,   // FA-on: forward speed set-point fraction (−1..1, reverse capped at 25 %); FA-off: thrust fraction
    strafeX: 0,    // +right
    strafeY: 0,    // +up
    pitch: 0,      // +nose up
    yaw: 0,        // +nose left
    roll: 0,       // +left wing down
    boost: false, brake: false, flightAssist: true, precision: false,
  };
}

export function createThrusterState() {
  return {
    main: 0,        // main engine force / base main thrust (0..boostMult; >1 only while boosting)
    retro: 0,       // 0..1
    boost: false,
    pitchUp: 0, pitchDown: 0, yawLeft: 0, yawRight: 0, rollLeft: 0, rollRight: 0, // RCS by resulting torque, 0..1
    strafeLeft: 0, strafeRight: 0, strafeUp: 0, strafeDown: 0,                     // by resulting force direction, 0..1
  };
}

export function createController() {
  return { forceBody: v3(), torqueBody: v3(), thrusters: createThrusterState(), fuelFlow: 0, boosting: false, saturated: false };
}

/** Extra inputs from the simulation for one control step (preallocate once, update fields each step). */
export function createControlContext() {
  return {
    frameVel: v3(),          // world velocity the FA controller treats as "stopped" (rotating surface near a world)
    disturbance: v3(),       // world accel the FA controller should cancel (gravity + drag/m)
    torqueDisturbance: v3(), // body torque to cancel in FA-on (aero)
    attitudeTarget: null,    // world unit direction to point the nose at (autopilot / cruise alignment) or null
    levelUp: null,           // world up for auto-levelling roll in FA-on, or null
    boostAllowed: true, fuelAvailable: true, thrustScale: 1,
  };
}

const _v = v3(), _d = v3(), _t = v3();
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

/**
 * One control step. `p` = derived ship parameters (withLoadout), `body` = rigid body.
 * Writes ctrl.forceBody (N, body frame), ctrl.torqueBody (N·m, body frame), activations and fuel flow.
 */
export function controlStep(ctrl, input, p, body, ctx, dt) {
  const T = p.thrustN, m = body.mass, f = ctrl.forceBody, tq = ctrl.torqueBody;
  const s = ctx.fuelAvailable ? ctx.thrustScale : 0;
  const boosting = !!(input.boost && ctx.boostAllowed && s > 0);
  const mainMax = T.main * s * (boosting ? p.boostMult : 1), retroMax = T.retro * s, latMax = T.lateral * s, upMax = T.up * s, downMax = T.down * s;
  const tMax = p.rcsTorque;

  if (input.flightAssist) {
    const prec = input.precision;
    const cap = prec ? Math.min(50, p.localMaxSpeed) : boosting ? p.boostMaxSpeed : p.localMaxSpeed;
    const latCap = prec ? Math.min(15, p.lateralMaxSpeed) : p.lateralMaxSpeed;
    const tau = Math.max(dt * 2, prec ? p.faTau * 0.6 : p.faTau);
    let thr = clamp(input.throttle, -1, 1); if (thr < 0) thr *= 0.25;
    // commanded velocity in body frame
    let cx = clamp(input.strafeX, -1, 1) * latCap, cy = clamp(input.strafeY, -1, 1) * latCap, cz = -thr * cap;
    if (input.brake) cx = cy = cz = 0;
    _v.x = body.vel.x - ctx.frameVel.x; _v.y = body.vel.y - ctx.frameVel.y; _v.z = body.vel.z - ctx.frameVel.z;
    qRotateInv(_v, body.q, _v);
    qRotateInv(_d, body.q, ctx.disturbance);
    f.x = m * ((cx - _v.x) / tau - _d.x);
    f.y = m * ((cy - _v.y) / tau - _d.y);
    f.z = m * ((cz - _v.z) / tau - _d.z);
  } else {
    const thr = clamp(input.throttle, -1, 1);
    f.z = thr >= 0 ? -thr * mainMax : -thr * retroMax;
    if (input.brake) f.z = retroMax;
    const sx = clamp(input.strafeX, -1, 1), sy = clamp(input.strafeY, -1, 1);
    f.x = sx * latMax; f.y = sy >= 0 ? sy * upMax : sy * downMax;
  }
  const fx0 = f.x, fy0 = f.y, fz0 = f.z;
  f.x = clamp(f.x, -latMax, latMax); f.y = clamp(f.y, -downMax, upMax); f.z = clamp(f.z, -mainMax, retroMax);
  ctrl.saturated = fx0 !== f.x || fy0 !== f.y || fz0 !== f.z;

  // ---- rotation ----
  const w = body.w, I = body.inertia;
  if (input.flightAssist) {
    const rs = input.precision ? 0.5 : 1, R = p.maxRate;
    let wx = clamp(input.pitch, -1, 1) * R[0] * rs, wy = clamp(input.yaw, -1, 1) * R[1] * rs, wz = clamp(input.roll, -1, 1) * R[2] * rs;
    const rt = Math.max(dt * 2, input.precision ? p.faRotTau * 0.7 : p.faRotTau);
    if (ctx.attitudeTarget) { // point the nose at the target on the axes the pilot is not steering
      qRotateInv(_t, body.q, ctx.attitudeTarget);
      const ax = _t.y, ay = -_t.x, sn = Math.sqrt(ax * ax + ay * ay), ang = Math.atan2(sn, -_t.z);
      let ux = 0, uy = 0;
      if (sn > 1e-9) { ux = ax / sn; uy = ay / sn; } else if (ang > 1) ux = 1; // exactly reversed: pitch over
      const alpha = Math.min(tMax[0] / I.x, tMax[1] / I.y) * s;
      const om = Math.min(Math.sqrt(alpha * ang), ang * 0.25 / rt); // decelerating profile, linear near zero
      if (input.pitch === 0) wx = clamp(ux * om, -R[0], R[0]);
      if (input.yaw === 0) wy = clamp(uy * om, -R[1], R[1]);
    }
    if (ctx.levelUp && input.roll === 0) {
      qRotateInv(_t, body.q, ctx.levelUp);
      if (_t.y > 0.2) wz = clamp(Math.atan2(-_t.x, _t.y) * 1.5, -R[2], R[2]);
    }
    // I·(ω_cmd − ω)/τ + ω×(Iω) (cancels gyroscopic coupling) − external torque
    const lx = I.x * w.x, ly = I.y * w.y, lz = I.z * w.z;
    tq.x = I.x * (wx - w.x) / rt + (w.y * lz - w.z * ly) - ctx.torqueDisturbance.x;
    tq.y = I.y * (wy - w.y) / rt + (w.z * lx - w.x * lz) - ctx.torqueDisturbance.y;
    tq.z = I.z * (wz - w.z) / rt + (w.x * ly - w.y * lx) - ctx.torqueDisturbance.z;
  } else {
    tq.x = clamp(input.pitch, -1, 1) * tMax[0]; tq.y = clamp(input.yaw, -1, 1) * tMax[1]; tq.z = clamp(input.roll, -1, 1) * tMax[2];
  }
  const tx = tMax[0] * s, ty = tMax[1] * s, tz = tMax[2] * s;
  tq.x = clamp(tq.x, -tx, tx); tq.y = clamp(tq.y, -ty, ty); tq.z = clamp(tq.z, -tz, tz);

  // ---- activations from the forces/torques actually applied ----
  const th = ctrl.thrusters;
  th.main = f.z < 0 && T.main > 0 ? -f.z / T.main : 0;
  th.retro = f.z > 0 && T.retro > 0 ? f.z / T.retro : 0;
  th.boost = boosting && f.z < -T.main * s * 0.999;
  th.strafeRight = f.x > 0 ? f.x / T.lateral : 0; th.strafeLeft = f.x < 0 ? -f.x / T.lateral : 0;
  th.strafeUp = f.y > 0 ? f.y / T.up : 0; th.strafeDown = f.y < 0 ? -f.y / T.down : 0;
  th.pitchUp = tq.x > 0 ? tq.x / tMax[0] : 0; th.pitchDown = tq.x < 0 ? -tq.x / tMax[0] : 0;
  th.yawLeft = tq.y > 0 ? tq.y / tMax[1] : 0; th.yawRight = tq.y < 0 ? -tq.y / tMax[1] : 0;
  th.rollLeft = tq.z > 0 ? tq.z / tMax[2] : 0; th.rollRight = tq.z < 0 ? -tq.z / tMax[2] : 0;
  ctrl.boosting = th.boost;

  // fuel: thrust / exhaust velocity; RCS torque converted to force with a 0.4·length moment arm
  const arm = 0.4 * p.cls.dims[2];
  ctrl.fuelFlow = (Math.abs(f.x) + Math.abs(f.y) + Math.abs(f.z) + (Math.abs(tq.x) + Math.abs(tq.y) + Math.abs(tq.z)) / arm) / p.exhaustVel;
  return ctrl;
}
