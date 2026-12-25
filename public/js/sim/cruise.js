// System cruise drive: IDLE -> ALIGNING -> SPOOLING -> CRUISING -> DECELERATING -> EXIT.
//
// Cruise is a kinematic drive (deliberate arcade constraint): while engaged the ship's speed is set by the drive, not by
// Newtonian thrust, and gravity is ignored. Speed is limited by three things at once:
//   1. the class top speed (× cruise throttle),
//   2. a gravity-well limit: v ≤ v_exit + k·(distance to the nearest surface − lock distance), so the drive slows
//      exponentially near any mass and departs / arrives in a predictable ~10-20 s,
//   3. the destination profile: v ≤ v_exit + k·(distance to the approach point), which ends the trip in the safe
//      approach zone at local speed.
// It refuses to engage when mass-locked (too close to a surface), terminates automatically if the path drops into a
// foreign gravity well, warns about obstructions and overshoot, and can be cancelled (controlled) or dropped (emergency).
import { v3, dot, clamp } from './vec.js';
import { closestApproach } from './navigation.js';

export const CRUISE = { IDLE: 'IDLE', ALIGNING: 'ALIGNING', SPOOLING: 'SPOOLING', CRUISING: 'CRUISING', DECELERATING: 'DECELERATING', EXIT: 'EXIT' };

export const CRUISE_TUNING = {
  wellK: 0.5,              // 1/s: speed allowed per metre of clearance (sets the e-folding time of departure/arrival)
  lockMin: 10e3,           // m: minimum mass-lock distance above any surface
  lockFrac: 0.002,         // mass-lock distance as a fraction of the body radius
  approachMin: 20e3,       // m: minimum altitude of the safe approach zone at the destination
  approachFrac: 0.004,     // approach altitude as a fraction of the destination radius
  exitDynamicPressure: 5e3, // Pa: in an atmosphere, the approach zone is where ½ρv_exit² stays below this
  exitSpeedFrac: 0.8,      // exit speed as a fraction of the class local max speed
  accelTime: 4,            // s to reach top speed from zero, ignoring well limits
  cancelRate: 2.0,         // 1/s exponential speed decay after a manual cancel
  obstructionHorizon: 30,  // s of straight-line look-ahead for obstruction warnings
  overshootHorizon: 20,    // s look-ahead for overshoot warnings
};

export const lockDistance = (b, T = CRUISE_TUNING) => Math.max(T.lockMin, T.lockFrac * b.radius);
export function approachAltitude(b, T = CRUISE_TUNING, exitSpeed = 300) {
  let h = Math.max(T.approachMin, T.approachFrac * b.radius, lockDistance(b, T) * 1.5);
  const a = b.atmosphere;
  if (a) { // thin enough air to hand the ship back at local speed: ρ ≤ 2q/v²
    const rhoMax = 2 * T.exitDynamicPressure / (exitSpeed * exitSpeed);
    if (a.rho0 > rhoMax) h = Math.max(h, Math.min(a.top, a.scaleHeight * Math.log(a.rho0 / rhoMax)));
  }
  return h;
}

export function createCruise(tuning = CRUISE_TUNING) {
  return {
    T: tuning, state: CRUISE.IDLE, timeInState: 0, elapsed: 0,
    targetIndex: -1, targetPos: v3(), targetRadius: 0, approachAlt: 0,
    speed: 0, spool: 0, throttle: 1, autoDecel: true,
    distance: 0, eta: Infinity, alignError: 0, exitSpeed: 0,
    reason: '', emergency: false, events: 0, // events increments on each state change (cheap change detection)
    warn: { massLocked: false, obstruction: false, obstructionBody: -1, overshoot: false, wellLimited: false },
    dir: v3(), // world direction to the target
  };
}

function go(cr, s, reason = '') {
  if (cr.state === s) return;
  cr.state = s; cr.timeInState = 0; cr.events++; if (reason) cr.reason = reason;
}

const _ca = { time: 0, distance: 0 }, _zero = { x: 0, y: 0, z: 0 }, _vel = v3();

/** Distance to the nearest surface (hazard radius) and that body's lock distance; returns lock margin (negative = locked). */
function lockMargin(cr, bodies, pos, skipTarget) {
  let worst = Infinity, idx = -1;
  for (let i = 0; i < bodies.length; i++) {
    if (skipTarget && i === cr.targetIndex) continue;
    const b = bodies[i], dx = pos.x - b.pos.x, dy = pos.y - b.pos.y, dz = pos.z - b.pos.z;
    const m = Math.sqrt(dx * dx + dy * dy + dz * dz) - b.hazardRadius - lockDistance(b, cr.T);
    if (m < worst) { worst = m; idx = i; }
  }
  cr._lockBody = idx;
  return worst;
}

/**
 * Engage toward body `targetIndex`. ctx = { pos, forward, bodies, params }. Returns false with cr.reason when refused.
 */
export function cruiseEngage(cr, ctx, targetIndex) {
  const b = ctx.bodies[targetIndex];
  if (!b) { cr.reason = 'NO_TARGET'; return false; }
  if (cr.state !== CRUISE.IDLE && cr.state !== CRUISE.EXIT) { cr.reason = 'BUSY'; return false; }
  cr.targetIndex = targetIndex; cr.targetPos.x = b.pos.x; cr.targetPos.y = b.pos.y; cr.targetPos.z = b.pos.z;
  cr.exitSpeed = ctx.params.localMaxSpeed * cr.T.exitSpeedFrac;
  cr.targetRadius = b.hazardRadius; cr.approachAlt = approachAltitude(b, cr.T, cr.exitSpeed);
  const dx = b.pos.x - ctx.pos.x, dy = b.pos.y - ctx.pos.y, dz = b.pos.z - ctx.pos.z;
  if (Math.sqrt(dx * dx + dy * dy + dz * dz) - cr.targetRadius <= cr.approachAlt * 1.5) { cr.reason = 'ALREADY_THERE'; return false; }
  if (lockMargin(cr, ctx.bodies, ctx.pos, false) < 0) { cr.reason = 'MASS_LOCKED'; cr.warn.massLocked = true; return false; }
  cr.speed = 0; cr.spool = 0; cr.emergency = false; cr.reason = ''; cr.elapsed = 0;
  go(cr, CRUISE.ALIGNING);
  return true;
}

/** Controlled cancel: before cruising returns to IDLE; while cruising decelerates to local speed, then EXIT. */
export function cruiseCancel(cr) {
  if (cr.state === CRUISE.ALIGNING || cr.state === CRUISE.SPOOLING) { go(cr, CRUISE.IDLE, 'CANCELLED'); cr.spool = 0; return; }
  if (cr.state === CRUISE.CRUISING || cr.state === CRUISE.DECELERATING) { cr.cancelled = true; go(cr, CRUISE.DECELERATING, 'CANCELLED'); }
}

/** Emergency drop: immediate exit at (at most) local speed. The ship sim applies the heat/hull penalty. */
export function cruiseEmergencyDrop(cr) {
  if (cr.state === CRUISE.CRUISING || cr.state === CRUISE.DECELERATING) {
    cr.emergency = true; cr.speed = Math.min(cr.speed, cr.exitSpeed * 1.25); go(cr, CRUISE.EXIT, 'EMERGENCY_DROP');
  } else if (cr.state === CRUISE.ALIGNING || cr.state === CRUISE.SPOOLING) { go(cr, CRUISE.IDLE, 'CANCELLED'); cr.spool = 0; }
}

/** Acknowledge an EXIT (the ship sim does this after handing velocity back to normal flight). */
export function cruiseReset(cr) { if (cr.state === CRUISE.EXIT) go(cr, CRUISE.IDLE); cr.speed = 0; cr.spool = 0; cr.cancelled = false; }

/** Remaining-time estimate for the well-limited profile (cheap closed form). */
export function cruiseEta(D, vMax, vExit, k) {
  if (D <= 0) return 0;
  const x1 = (vMax - vExit) / k; // distance at which the arrival limit starts to bind
  if (D <= x1) return Math.log((vExit + k * D) / vExit) / k;
  return (D - x1) / vMax + Math.log(vMax / vExit) / k;
}

/**
 * Advance the cruise state machine. ctx = { pos, forward (unit, world), bodies, params, steering (bool: pilot turning) }.
 * While CRUISING/DECELERATING/EXIT, cr.speed is the drive speed along ctx.forward that the ship sim must apply.
 */
export function cruiseUpdate(cr, ctx, dt) {
  const T = cr.T, P = ctx.pos, F = ctx.forward, pc = ctx.params.cruise;
  cr.timeInState += dt; if (cr.state !== CRUISE.IDLE) cr.elapsed += dt;
  cr.warn.obstruction = false; cr.warn.obstructionBody = -1; cr.warn.overshoot = false; cr.warn.wellLimited = false;
  if (cr.state === CRUISE.IDLE || cr.state === CRUISE.EXIT) { cr.warn.massLocked = lockMargin(cr, ctx.bodies, P, false) < 0; return cr; }
  const dx = cr.targetPos.x - P.x, dy = cr.targetPos.y - P.y, dz = cr.targetPos.z - P.z, dc = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
  cr.dir.x = dx / dc; cr.dir.y = dy / dc; cr.dir.z = dz / dc;
  cr.distance = dc - cr.targetRadius;
  const D = cr.distance - cr.approachAlt; // to the approach point
  cr.alignError = Math.acos(clamp(dot(F, cr.dir), -1, 1));
  const margin = lockMargin(cr, ctx.bodies, P, true);
  cr.warn.massLocked = margin < 0;

  if (cr.state === CRUISE.ALIGNING || cr.state === CRUISE.SPOOLING) {
    if (margin < 0) { go(cr, CRUISE.IDLE, 'MASS_LOCKED'); cr.spool = 0; return cr; }
    if (cr.state === CRUISE.ALIGNING) {
      if (cr.alignError <= pc.alignTolRad) go(cr, CRUISE.SPOOLING);
    } else {
      if (cr.alignError > pc.alignTolRad * 3) go(cr, CRUISE.ALIGNING); // spool progress is kept, just paused
      else { cr.spool = Math.min(1, cr.spool + dt / pc.spoolS); if (cr.spool >= 1) { cr.speed = ctx.shipSpeed || 0; go(cr, CRUISE.CRUISING); } }
    }
    cr.eta = (cr.state === CRUISE.SPOOLING ? (1 - cr.spool) * pc.spoolS : pc.spoolS) + cruiseEta(D, pc.maxSpeed, cr.exitSpeed, T.wellK);
    return cr;
  }

  // ---- CRUISING / DECELERATING ----
  if (margin < 0) { // the path dropped into a foreign gravity well: safe automatic drop
    cr.speed = Math.min(cr.speed, cr.exitSpeed); go(cr, CRUISE.EXIT, 'MASS_LOCK'); return cr;
  }
  const vMaxT = pc.maxSpeed * clamp(cr.throttle, 0.05, 1);
  const vWell = cr.exitSpeed + T.wellK * Math.max(0, margin);
  const vDest = cr.exitSpeed + T.wellK * Math.max(0, D);
  let vLim = Math.min(vMaxT, vWell);
  if (cr.autoDecel) vLim = Math.min(vLim, vDest);
  cr.warn.wellLimited = vWell < vMaxT;
  if (cr.cancelled) {
    cr.speed = Math.max(cr.exitSpeed, cr.speed * Math.exp(-T.cancelRate * dt));
    if (cr.speed <= cr.exitSpeed * 1.0001) { go(cr, CRUISE.EXIT, 'CANCELLED'); return cr; }
  } else {
    const up = pc.maxSpeed / T.accelTime * dt;
    cr.speed = cr.speed + up < vLim ? cr.speed + up : vLim; // instant reduction (kinematic drive), limited rise
    if (cr.state === CRUISE.CRUISING && cr.autoDecel && vDest < vMaxT && vDest <= vWell && D < cr.speed * 30) go(cr, CRUISE.DECELERATING);
  }
  // arrival: inside the approach zone (or about to enter it this step)
  if (D <= cr.speed * dt && !cr.cancelled) {
    if (cr.alignError < 0.5) { cr.speed = Math.min(cr.speed, cr.exitSpeed); go(cr, CRUISE.EXIT, 'ARRIVED'); return cr; }
  }
  cr.eta = cr.cancelled ? Infinity : cruiseEta(D, vMaxT, cr.exitSpeed, T.wellK);

  // warnings: obstruction (straight-line closest approach to foreign bodies) and overshoot (passing the target)
  _vel.x = F.x * cr.speed; _vel.y = F.y * cr.speed; _vel.z = F.z * cr.speed;
  for (let i = 0; i < ctx.bodies.length; i++) {
    if (i === cr.targetIndex) continue;
    const b = ctx.bodies[i];
    closestApproach(_ca, P, _vel, b.pos, _zero);
    if (_ca.time < T.obstructionHorizon && _ca.distance < b.hazardRadius + lockDistance(b, T) * 2) { cr.warn.obstruction = true; cr.warn.obstructionBody = i; break; }
  }
  closestApproach(_ca, P, _vel, cr.targetPos, _zero);
  const missBy = _ca.distance - cr.targetRadius - cr.approachAlt;
  const passing = _ca.time < T.overshootHorizon && missBy > cr.approachAlt * 2 && D > 0;
  const tooFast = !cr.autoDecel && cr.speed > vDest * 1.05;
  cr.warn.overshoot = passing || tooFast;
  return cr;
}
