// Player-ship simulation facade: wires rigid body + flight control + gravity + atmosphere + gear + cruise + stepper.
// This is the integration surface for the game loop.
//
//   const sim = createShipSim({ classId: 'NOVA', loadout: { cargoKg: 4000 }, bodies, pos, q });
//   each frame:  write sim.input.*  ->  const f = updateShipSim(sim, frameSeconds)  ->  render f.pos / f.q,
//                drive engine/RCS effects from f.thrusters, HUD from f.telemetry and f.warnings.
import { v3, quat, copy, qCopy, qRotate, qRotateInv, qForward, qUp, qNlerp, lerp, clamp } from './vec.js';
import { withLoadout, updateMass } from './ship-classes.js';
import { createBody, setMass, clearForces, addForceBody, addAccelWorld, addTorqueBody, integrate } from './rigid-body.js';
import { createInput, createController, createControlContext, controlStep } from './flight-control.js';
import { gravityAccel, gravitySource, GRAVITY_NOTICE, altitude, surfaceVelocity, createPrediction, predictTrajectory } from './gravity.js';
import { density, windAt, dragBody, aeroTorqueBody, heatFlux, dynamicPressure } from './atmosphere.js';
import { createGear, gearStep, sphereGround, planeGround, createLandingReport, evaluateTouchdown, hullImpactDamage, createGroundSample } from './landing.js';
import { createCruise, cruiseEngage, cruiseCancel, cruiseEmergencyDrop, cruiseUpdate, cruiseReset, CRUISE } from './cruise.js';
import { createStepper, advance } from './stepper.js';
import { brakingDistance, regimeForSpeed } from './navigation.js';

const HEAT_FLUX_PER_PERCENT = 3e4; // W/m² of stagnation heating that adds 1 % heat per second (×entryHeatK)

export function createShipSim({ classId = 'NOVA', loadout = {}, bodies = [], stepDt = 1 / 120, maxSubsteps = 8, pos, vel, q, w } = {}) {
  const params = withLoadout(classId, loadout);
  const body = createBody({ mass: params.massKg, inertia: params.inertia, pos, vel, q, w, maxAngVel: 6 });
  const sim = {
    params, body, bodies, input: createInput(), ctrl: createController(), ctx: createControlContext(),
    gear: createGear(params.gear, params.cls.dims), cruise: createCruise(), stepper: createStepper({ dt: stepDt, maxSubsteps }),
    prediction: createPrediction(600),
    external: false, // true while another system (hyperspace sequence, scripted cutscene) owns the ship's motion
    pad: null,       // { pos, normal, heading (world unit), radius, velocity? } for landing scoring and a flat contact
    groundOverride: null,
    state: {
      time: 0, fuelKg: params.fuelKg, heat: 0, overheated: false, hull: params.hull, hullMax: params.hull,
      dominant: -1, gravitySource: -1, altitude: Infinity, gravity: v3(), drag: v3(), aeroTorque: v3(), frameVel: v3(), up: v3(0, 1, 0),
      rho: 0, heatFlux: 0, landed: false, touchdowns: 0, cruiseExits: 0, lastExitReason: '',
    },
    landingReport: createLandingReport(),
    prevPos: v3(), prevQ: quat(),
    frame: null,
  };
  copy(sim.prevPos, body.pos); qCopy(sim.prevQ, body.q);
  sim.frame = createFrame(sim);
  sim._step = (dt) => stepShipSim(sim, dt); // bound once: no per-frame closure
  return sim;
}

function createFrame(sim) {
  return {
    pos: v3(), q: quat(), vel: v3(), angVel: v3(), alpha: 0, steps: 0,
    thrusters: sim.ctrl.thrusters, // live reference, values from the last step
    telemetry: {
      speed: 0, speedAbs: 0, verticalSpeed: 0, altitude: Infinity, altitudeCentre: Infinity, groundHeight: Infinity, onPad: false, dominant: -1, dominantName: '', gravity: 0, gravitySource: '',
      regime: 'PRECISION', brakingDistance: 0, timeToStop: 0, massKg: 0, fuelKg: 0, fuelFrac: 1, heat: 0, hull: 0, hullFrac: 1,
      hoverTWR: Infinity, dynamicPressure: 0, heatFlux: 0, flightAssist: true, landed: false, gearContact: false, gearDeployed: true,
      cruiseState: 'IDLE', cruiseSpeed: 0, cruiseEta: Infinity, cruiseDistance: 0, cruiseSpool: 0, cruiseReason: '',
    },
    warnings: {
      overheat: false, lowFuel: false, hullCritical: false, massLocked: false, overshoot: false, obstruction: false,
      lowTWR: false, gearUp: false, entryHeat: false, impact: false, impactTime: Infinity, saturated: false,
    },
  };
}

/** Change cargo / modules / fuel. Allocates; call on loadout change, not per frame. */
export function setLoadout(sim, loadout) {
  const fuel = loadout.fuelKg === undefined ? sim.state.fuelKg : loadout.fuelKg;
  sim.params = withLoadout(sim.params.classId, { ...loadout, fuelKg: fuel });
  sim.state.fuelKg = sim.params.fuelKg;
  setMass(sim.body, sim.params.massKg, sim.params.inertia);
}

/**
 * Payload (cargo) mass in kg, clamped to the hold. Fuel and modules stay as they are. Thrust and RCS torque are fixed
 * forces, so a loaded ship accelerates, brakes and turns slower (a = F/m, α = τ/I), burns more fuel per m/s of Δv,
 * hovers with less margin and must touch down softer (landing limits scale with √(rated mass / mass)).
 * Returns the payload actually carried. Allocates (setLoadout); call when cargo is loaded or delivered.
 */
export function setPayload(sim, kg) {
  const want = Math.max(0, Number(kg) || 0);
  if (Math.abs(Math.min(want, sim.params.cargoCapKg) - sim.params.cargoKg) < 1e-6) return sim.params.cargoKg;
  setLoadout(sim, { cargoKg: want, modules: sim.params.modules, fuelKg: sim.state.fuelKg });
  return sim.params.cargoKg;
}
/** Payload aboard (kg). */
export const payloadKg = (sim) => sim.params.cargoKg;

export function engageCruise(sim, targetIndex) {
  return cruiseEngage(sim.cruise, cruiseCtx(sim), targetIndex);
}
export const cancelCruise = (sim) => cruiseCancel(sim.cruise);
export const emergencyDrop = (sim) => cruiseEmergencyDrop(sim.cruise);
export function setPad(sim, pad) { sim.pad = pad; sim.groundOverride = pad ? planeGround(pad.pos, pad.normal, pad.velocity || { x: 0, y: 0, z: 0 }) : null; }
export function setGear(sim, deployed) { sim.gear.deployed = !!deployed; }

/** Place the ship without interpolation smear (hyperspace arrival, respawn). */
export function teleport(sim, pos, vel, q) {
  const b = sim.body;
  if (pos) copy(b.pos, pos); if (vel) copy(b.vel, vel); if (q) qCopy(b.q, q);
  copy(sim.prevPos, b.pos); qCopy(sim.prevQ, b.q);
}

/** External collision response (e.g. the game's swept asteroid test): remove velocity into the normal, with bounce. */
export function resolveContact(sim, nx, ny, nz, restitution = 0.2, surfVel = null) {
  const v = sim.body.vel, rvx = v.x - (surfVel ? surfVel.x : 0), rvy = v.y - (surfVel ? surfVel.y : 0), rvz = v.z - (surfVel ? surfVel.z : 0);
  const vn = rvx * nx + rvy * ny + rvz * nz;
  if (vn < 0) { const k = (1 + restitution) * vn; v.x -= nx * k; v.y -= ny * k; v.z -= nz * k; }
  return -vn; // impact speed
}

const _cctx = { pos: null, forward: v3(), bodies: null, params: null, shipSpeed: 0 };
function cruiseCtx(sim) {
  _cctx.pos = sim.body.pos; qForward(_cctx.forward, sim.body.q); _cctx.bodies = sim.bodies; _cctx.params = sim.params;
  _cctx.shipSpeed = Math.sqrt(sim.body.vel.x ** 2 + sim.body.vel.y ** 2 + sim.body.vel.z ** 2);
  return _cctx;
}

const _vb = v3(), _f = v3(), _sv = v3(), _wind = v3(), _rel = v3(), _tmp = v3(), _fwd = v3();
let _sphere = sphereGround(v3(), 1);

/** One fixed simulation step. */
export function stepShipSim(sim, dt) {
  const b = sim.body, st = sim.state, p = sim.params, inp = sim.input, ctx = sim.ctx, cr = sim.cruise;
  copy(sim.prevPos, b.pos); qCopy(sim.prevQ, b.q);
  st.time += dt;
  if (sim.external) return;
  clearForces(b);

  // ---- environment ----
  const dom = gravityAccel(st.gravity, sim.bodies, b.pos);
  st.dominant = dom; st.gravitySource = gravitySource();
  const D = dom >= 0 ? sim.bodies[dom] : null;
  st.altitude = D ? altitude(D, b.pos) : Infinity;
  if (D) {
    const r = st.altitude + D.radius;
    st.up.x = (b.pos.x - D.pos.x) / r; st.up.y = (b.pos.y - D.pos.y) / r; st.up.z = (b.pos.z - D.pos.z) / r;
  }
  // reference frame for Flight Assist: blend from inertial to the rotating surface below ~2 atmosphere heights
  st.frameVel.x = st.frameVel.y = st.frameVel.z = 0;
  let nearW = 0;
  if (D && D.kind !== 'STAR') {
    const frameAlt = Math.max(D.atmosphere ? D.atmosphere.top * 2 : 0, 0.02 * D.radius);
    nearW = clamp((frameAlt - st.altitude) / (0.5 * frameAlt), 0, 1);
    if (nearW > 0 && D.spin) { surfaceVelocity(_sv, D, b.pos); st.frameVel.x = _sv.x * nearW; st.frameVel.y = _sv.y * nearW; st.frameVel.z = _sv.z * nearW; }
  }
  // atmosphere (the cruise drive's field shields the hull from it while cruising: deliberate arcade constraint)
  const driveOn = cr.state === CRUISE.CRUISING || cr.state === CRUISE.DECELERATING;
  st.rho = D && D.atmosphere && !driveOn ? density(D.atmosphere, st.altitude) : 0;
  st.drag.x = st.drag.y = st.drag.z = 0; st.aeroTorque.x = st.aeroTorque.y = st.aeroTorque.z = 0; st.heatFlux = 0;
  if (st.rho > 0) {
    surfaceVelocity(_sv, D, b.pos);
    _rel.x = b.pos.x - D.pos.x; _rel.y = b.pos.y - D.pos.y; _rel.z = b.pos.z - D.pos.z;
    windAt(_wind, D.atmosphere, _rel, st.time);
    _vb.x = b.vel.x - _sv.x - _wind.x; _vb.y = b.vel.y - _sv.y - _wind.y; _vb.z = b.vel.z - _sv.z - _wind.z;
    const sAir = Math.sqrt(_vb.x * _vb.x + _vb.y * _vb.y + _vb.z * _vb.z);
    qRotateInv(_vb, b.q, _vb);
    dragBody(_f, _vb, st.rho, p.cdA);
    qRotate(st.drag, b.q, _f);
    const dm = p.cls.dims;
    aeroTorqueBody(st.aeroTorque, _vb, b.w, st.rho, dm[0] * dm[1], dm[2]);
    st.heatFlux = heatFlux(st.rho, sAir, p.noseRadius);
  }

  // ---- cruise drive ----
  const cs = cr.state;
  if (cs !== CRUISE.IDLE) {
    cruiseUpdate(cr, cruiseCtx(sim), dt);
    if (cr.state === CRUISE.EXIT) {
      qForward(_fwd, b.q);
      b.vel.x = _fwd.x * cr.speed; b.vel.y = _fwd.y * cr.speed; b.vel.z = _fwd.z * cr.speed;
      if (cr.emergency) { st.heat += 45; st.hull = Math.max(1, st.hull - 0.03 * st.hullMax); }
      st.cruiseExits++; st.lastExitReason = cr.reason;
      cruiseReset(cr);
    }
  }
  const cruising = cr.state === CRUISE.CRUISING || cr.state === CRUISE.DECELERATING;
  const rotIn = inp.pitch !== 0 || inp.yaw !== 0;
  ctx.attitudeTarget = cr.state !== CRUISE.IDLE && cr.autoDecel && !rotIn ? cr.dir : null;

  // ---- flight control ----
  copy(ctx.frameVel, st.frameVel);
  const groundIdle = sim.gear.allContact && Math.abs(inp.throttle) < 0.01 && Math.abs(inp.strafeX) < 0.01 && inp.strafeY <= 0.01;
  if (groundIdle) { ctx.disturbance.x = ctx.disturbance.y = ctx.disturbance.z = 0; }
  else {
    ctx.disturbance.x = st.gravity.x + st.drag.x * b.invMass; ctx.disturbance.y = st.gravity.y + st.drag.y * b.invMass; ctx.disturbance.z = st.gravity.z + st.drag.z * b.invMass;
    if (nearW > 0) { // leave the share of gravity that curves a constant-altitude path round the world (v_t²/r)
      const u = st.up, vu = b.vel.x * u.x + b.vel.y * u.y + b.vel.z * u.z;
      const vt2 = b.vel.x * b.vel.x + b.vel.y * b.vel.y + b.vel.z * b.vel.z - vu * vu, ac = nearW * vt2 / (st.altitude + D.radius);
      ctx.disturbance.x += u.x * ac; ctx.disturbance.y += u.y * ac; ctx.disturbance.z += u.z * ac;
    }
  }
  copy(ctx.torqueDisturbance, st.aeroTorque);
  ctx.levelUp = nearW > 0.5 ? st.up : null;
  ctx.boostAllowed = !st.overheated; ctx.fuelAvailable = st.fuelKg > 0;
  if (cruising) { // translation belongs to the drive; only rotation is controlled
    const sx = inp.throttle, sy = inp.strafeX, sz = inp.strafeY, fa = inp.flightAssist, bo = inp.boost;
    inp.throttle = 0; inp.strafeX = 0; inp.strafeY = 0; inp.flightAssist = true; inp.boost = false;
    controlStep(sim.ctrl, inp, p, b, ctx, dt);
    inp.throttle = sx; inp.strafeX = sy; inp.strafeY = sz; inp.flightAssist = fa; inp.boost = bo;
    sim.ctrl.forceBody.x = sim.ctrl.forceBody.y = sim.ctrl.forceBody.z = 0;
    sim.ctrl.thrusters.main = 0; sim.ctrl.thrusters.retro = 0;
    addTorqueBody(b, sim.ctrl.torqueBody);
    qForward(_fwd, b.q);
    b.vel.x = _fwd.x * cr.speed; b.vel.y = _fwd.y * cr.speed; b.vel.z = _fwd.z * cr.speed;
    integrate(b, dt); // zero force: x += v·dt exactly; rotation from RCS torque
    st.fuelKg = Math.max(0, st.fuelKg - p.cruise.fuelPerSecPer100t * b.mass / 1e5 * dt - sim.ctrl.fuelFlow * dt);
  } else {
    controlStep(sim.ctrl, inp, p, b, ctx, dt);
    addForceBody(b, sim.ctrl.forceBody);
    addTorqueBody(b, sim.ctrl.torqueBody);
    addAccelWorld(b, st.gravity);
    b.force.x += st.drag.x; b.force.y += st.drag.y; b.force.z += st.drag.z;
    addTorqueBody(b, st.aeroTorque);
    // ---- gear / hull contact ----
    let ground = sim.groundOverride;
    if (!ground && D && D.kind !== 'STAR' && st.altitude < 2000) {
      _sphere.center = D.pos; _sphere.radius = D.radius; _sphere.spin = D.spin; _sphere.axis = D.spinAxis; ground = _sphere;
    }
    if (ground) gearStep(sim.gear, b, ground, dt);
    else { sim.gear.anyContact = false; sim.gear.allContact = false; sim.gear.touchdown = false; sim.gear.settled = false; sim.gear.settledTime = 0; }
    integrate(b, dt);
    st.fuelKg = Math.max(0, st.fuelKg - sim.ctrl.fuelFlow * dt);
    if (sim.gear.touchdown) scoreTouchdown(sim);
    else if (sim.gear.hullImpact > 0) st.hull = Math.max(0, st.hull - hullImpactDamage(sim.gear.hullImpact) * st.hullMax);
    st.landed = sim.gear.settled;
  }
  updateMass(p, st.fuelKg);
  setMass(b, p.massKg, p.inertia);

  // ---- heat ----
  let dh = -p.heatDissipation;
  if (sim.ctrl.boosting) dh += p.boostHeatPerSec;
  dh += st.heatFlux / HEAT_FLUX_PER_PERCENT * p.entryHeatK;
  st.heat = Math.max(0, Math.min(130, st.heat + dh * dt));
  if (st.heat >= 100) st.overheated = true; else if (st.heat < 60) st.overheated = false;
  if (st.heat > 100) st.hull = Math.max(0, st.hull - (st.heat - 100) * 0.005 * st.hullMax * dt);
}

const _imp = { verticalSpeed: 0, drift: 0, tiltRad: 0, headingErrRad: null, centreDist: null, padRadius: 0, gearDown: true, bottomed: false, massKg: 0, ratedMassKg: 0, ratedVs: 0 };
function scoreTouchdown(sim) {
  const g = sim.gear, b = sim.body, n = g.impactNormal, sv = g.impactSurfaceVel;
  const rvx = g.impactVel.x - sv.x, rvy = g.impactVel.y - sv.y, rvz = g.impactVel.z - sv.z;
  const vn = rvx * n.x + rvy * n.y + rvz * n.z;
  const tx = rvx - vn * n.x, ty = rvy - vn * n.y, tz = rvz - vn * n.z;
  qUp(_tmp, b.q);
  _imp.verticalSpeed = -vn; _imp.drift = Math.sqrt(tx * tx + ty * ty + tz * tz);
  _imp.tiltRad = Math.acos(clamp(_tmp.x * n.x + _tmp.y * n.y + _tmp.z * n.z, -1, 1));
  _imp.headingErrRad = null; _imp.centreDist = null; _imp.padRadius = 0;
  if (sim.pad) {
    const pd = sim.pad, dx = b.pos.x - pd.pos.x, dy = b.pos.y - pd.pos.y, dz = b.pos.z - pd.pos.z, dn = dx * pd.normal.x + dy * pd.normal.y + dz * pd.normal.z;
    const cx = dx - dn * pd.normal.x, cy = dy - dn * pd.normal.y, cz = dz - dn * pd.normal.z;
    _imp.centreDist = Math.sqrt(cx * cx + cy * cy + cz * cz); _imp.padRadius = pd.radius;
    if (pd.heading) {
      qForward(_fwd, b.q);
      const fn = _fwd.x * pd.normal.x + _fwd.y * pd.normal.y + _fwd.z * pd.normal.z;
      const fx = _fwd.x - fn * pd.normal.x, fy = _fwd.y - fn * pd.normal.y, fz = _fwd.z - fn * pd.normal.z, fl = Math.sqrt(fx * fx + fy * fy + fz * fz);
      _imp.headingErrRad = fl > 1e-6 ? Math.acos(clamp((fx * pd.heading.x + fy * pd.heading.y + fz * pd.heading.z) / fl, -1, 1)) : 0;
    }
  }
  _imp.gearDown = g.deployed && !g.touchdownOnHull; _imp.bottomed = g.bottomedThisContact;
  _imp.massKg = b.mass; _imp.ratedMassKg = sim.params.gear.ratedMassKg; _imp.ratedVs = sim.params.gear.ratedVs;
  evaluateTouchdown(sim.landingReport, _imp);
  sim.state.hull = Math.max(0, sim.state.hull - sim.landingReport.damage * sim.state.hullMax);
  sim.state.touchdowns++;
}

/** Advance by real frame time, then fill sim.frame (interpolated pose, telemetry, warnings). Allocation-free. */
export function updateShipSim(sim, frameSeconds) {
  const n = advance(sim.stepper, frameSeconds, sim._step);
  return readFrame(sim, n);
}

function readFrame(sim, n) {
  const f = sim.frame, b = sim.body, st = sim.state, p = sim.params, cr = sim.cruise, a = sim.stepper.alpha;
  lerp(f.pos, sim.prevPos, b.pos, a); qNlerp(f.q, sim.prevQ, b.q, a);
  copy(f.vel, b.vel); copy(f.angVel, b.w); f.alpha = a; f.steps = n;
  const T = f.telemetry, W = f.warnings;
  const rvx = b.vel.x - st.frameVel.x, rvy = b.vel.y - st.frameVel.y, rvz = b.vel.z - st.frameVel.z;
  const speed = Math.sqrt(rvx * rvx + rvy * rvy + rvz * rvz), aRetro = p.thrustN.retro / b.mass;
  const D = st.dominant >= 0 ? sim.bodies[st.dominant] : null, gmag = Math.sqrt(st.gravity.x ** 2 + st.gravity.y ** 2 + st.gravity.z ** 2);
  // vertical speed and clearance are measured against the ground under the ship: the pad deck when one is the
  // sim's ground (groundOverride), else the body's sphere
  const G = sim.groundOverride;
  let vv = D ? rvx * st.up.x + rvy * st.up.y + rvz * st.up.z : 0, centreH = st.altitude;
  if (G) {
    G.sample(_gs, b.pos); centreH = _gs.dist;
    vv = (b.vel.x - _gs.vx) * _gs.nx + (b.vel.y - _gs.vy) * _gs.ny + (b.vel.z - _gs.vz) * _gs.nz;
  }
  const clearance = Number.isFinite(centreH) ? Math.max(0, centreH - restHeight(sim)) : Infinity;
  T.speed = speed; T.speedAbs = Math.sqrt(b.vel.x ** 2 + b.vel.y ** 2 + b.vel.z ** 2); T.verticalSpeed = vv;
  T.altitude = clearance; T.altitudeCentre = st.altitude; T.groundHeight = centreH; T.onPad = !!G; T.dominant = st.dominant; T.dominantName = D ? D.name : ''; T.gravity = gmag;
  // why the ship's path bends: the body whose well it is in ('' in free space between the worlds)
  T.gravitySource = gmag > GRAVITY_NOTICE && st.gravitySource >= 0 ? sim.bodies[st.gravitySource].name : '';
  const cruising = cr.state === CRUISE.CRUISING || cr.state === CRUISE.DECELERATING;
  T.regime = regimeForSpeed(speed, cruising);
  T.brakingDistance = brakingDistance(speed, aRetro); T.timeToStop = speed / aRetro;
  T.massKg = b.mass; T.fuelKg = st.fuelKg; T.fuelFrac = p.fuelCapKg > 0 ? st.fuelKg / p.fuelCapKg : 0;
  T.heat = st.heat; T.hull = st.hull; T.hullFrac = st.hull / st.hullMax;
  T.hoverTWR = gmag > 1e-6 ? p.thrustN.up / (b.mass * gmag) : Infinity;
  T.dynamicPressure = dynamicPressure(st.rho, speed); T.heatFlux = st.heatFlux;
  T.flightAssist = sim.input.flightAssist; T.landed = st.landed; T.gearContact = sim.gear.anyContact; T.gearDeployed = sim.gear.deployed;
  T.cruiseState = cr.state; T.cruiseSpeed = cr.speed; T.cruiseEta = cr.eta; T.cruiseDistance = cr.distance; T.cruiseSpool = cr.spool; T.cruiseReason = cr.reason;
  W.overheat = st.heat >= 85; W.lowFuel = T.fuelFrac < 0.1; W.hullCritical = T.hullFrac < 0.25;
  W.massLocked = cr.warn.massLocked; W.overshoot = cr.warn.overshoot; W.obstruction = cr.warn.obstruction;
  const nearSurface = D && D.kind !== 'STAR' && st.altitude < Math.max(5000, (D.atmosphere ? D.atmosphere.top : 0));
  W.lowTWR = !!(nearSurface && T.hoverTWR < 1.1);
  W.gearUp = !!(nearSurface && !sim.gear.deployed && clearance < 500 && vv < -0.5);
  W.entryHeat = st.heatFlux > HEAT_FLUX_PER_PERCENT * 5;
  // impact: descending (relative to the ground) faster than the vertical thrusters can arrest in the remaining clearance
  const grounded = st.landed || sim.gear.anyContact;
  W.impactTime = vv < -0.1 && D && !cruising && !grounded ? clearance / -vv : Infinity;
  const aUp = p.thrustN.up / b.mass;
  const stopDist = vv < 0 ? (aUp > gmag ? vv * vv / (2 * (aUp - gmag)) : Infinity) : 0;
  W.impact = !!(D && !cruising && !grounded && vv < -1 && stopDist > clearance * 0.8 && W.impactTime < 30);
  W.saturated = sim.ctrl.saturated;
  return f;
}

const _gs = createGroundSample();
/** Height of the ship's centre above flat ground when it rests there: on its gear (static compression) or its hull. */
export function restHeight(sim) {
  const g = sim.params.gear, h = sim.params.cls.dims[1];
  return sim.gear.deployed ? h * 0.5 + g.legLength - 0.35 * g.travel : h * 0.45;
}

/** Ballistic prediction from the current state into sim.prediction (call at HUD rate, e.g. 4 Hz). */
export function predict(sim, dt = 1, points = 600) {
  return predictTrajectory(sim.prediction, sim.bodies, sim.body.pos, sim.body.vel, dt, points);
}


