// Landing gear: one spring-damper per leg along the body down axis, Coulomb friction (viscously regularised) at
// each foot, a stiff hull contact when the gear is up, touchdown capture and scoring.
import { v3, qRotate, clamp } from './vec.js';
import { pointVelocity, addForceAtBodyPoint } from './rigid-body.js';

// ---- ground providers: sample(out, worldPoint) writes {dist (height above surface), nx,ny,nz, vx,vy,vz (surface velocity)} ----
export function createGroundSample() { return { dist: Infinity, nx: 0, ny: 1, nz: 0, vx: 0, vy: 0, vz: 0, friction: 0.8 }; }

/** Sphere surface (a planet), optionally spinning about `axis` with angular speed `spin`. */
export function sphereGround(center, radius, spin = 0, axis = { x: 0, y: 1, z: 0 }, friction = 0.8) {
  return {
    center, radius, spin, axis, friction,
    sample(out, p) {
      const rx = p.x - this.center.x, ry = p.y - this.center.y, rz = p.z - this.center.z, r = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;
      out.dist = r - this.radius; out.nx = rx / r; out.ny = ry / r; out.nz = rz / r; out.friction = this.friction;
      const w = this.spin, a = this.axis;
      out.vx = w * (a.y * rz - a.z * ry); out.vy = w * (a.z * rx - a.x * rz); out.vz = w * (a.x * ry - a.y * rx);
      return out;
    },
  };
}

/** Infinite plane through `point` with unit `normal`, moving with `velocity` (a pad on a moving surface). */
export function planeGround(point, normal, velocity = { x: 0, y: 0, z: 0 }, friction = 0.9) {
  return {
    point, normal, velocity, friction,
    sample(out, p) {
      const n = this.normal;
      out.dist = (p.x - this.point.x) * n.x + (p.y - this.point.y) * n.y + (p.z - this.point.z) * n.z;
      out.nx = n.x; out.ny = n.y; out.nz = n.z; out.friction = this.friction;
      out.vx = this.velocity.x; out.vy = this.velocity.y; out.vz = this.velocity.z;
      return out;
    },
  };
}

export function createGear(gearParams, dims) {
  const legs = gearParams.legs.map((a) => ({ attach: v3(a.x, a.y, a.z), compression: 0, contact: false, bottomed: false, force: 0, foot: v3() }));
  // hull contact points: the 8 corners of the hull box (90 %), always active, very stiff, no suspension
  const hx = dims[0] * 0.45, hy = dims[1] * 0.45, hz = dims[2] * 0.45, hull = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) hull.push({ p: v3(sx * hx, sy * hy, sz * hz), contact: false });
  const refMass = gearParams.ratedMassKg, kh = refMass * 9.81 / (4 * 0.05);
  return {
    params: gearParams, legs, hull, hullK: kh, hullC: 2 * 0.5 * Math.sqrt(kh * refMass / 4),
    deployed: true, anyContact: false, allContact: false,
    touchdown: false,           // true on the step where contact begins (gear or hull)
    touchdownOnHull: false,     // the first contact of this touchdown was the hull, not the gear
    bottomedThisContact: false, // any leg hit the end of its travel since contact began
    settledTime: 0, settled: false,
    impactVel: v3(), impactNormal: v3(0, 1, 0), impactSurfaceVel: v3(),
    hullContact: false,
    hullImpact: 0,              // normal speed of hull points that newly touched this step (m/s), for damage
  };
}

const _s = createGroundSample(), _a = v3(), _d = v3(), _vp = v3(), _F = v3(), _rb = v3(), _down = { x: 0, y: -1, z: 0 };

/**
 * Apply gear and hull contact forces to `body` for one step. Returns the gear object.
 * Ground velocity is used so the ship can rest on a spinning world.
 */
export function gearStep(gear, body, ground, dt) {
  const gp = gear.params, nLegs = gear.legs.length, dep = gear.deployed;
  const L = gp.legLength, travel = gp.travel, k = gp.stiffness, c = gp.damping, kb = k * 20;
  const ct = body.mass / nLegs * 12; // tangential regularisation (1/s · kg)
  qRotate(_d, body.q, _down);
  let anyLeg = false, all = dep;
  const wasContact = gear.anyContact;
  for (let i = 0; i < nLegs; i++) {
    const leg = gear.legs[i];
    leg.contact = false; leg.bottomed = false; leg.force = 0; leg.compression = 0;
    if (!dep) continue;
    qRotate(_a, body.q, leg.attach); _a.x += body.pos.x; _a.y += body.pos.y; _a.z += body.pos.z;
    ground.sample(_s, _a);
    const cos = -(_d.x * _s.nx + _d.y * _s.ny + _d.z * _s.nz);
    const x = cos > 0.25 ? L - _s.dist / cos : 0; // a leg far from vertical cannot take load; the hull corners do
    if (x <= 0) { all = false; continue; }
    leg.contact = true; anyLeg = true;
    const ext = Math.max(0, L - x);
    _rb.x = leg.attach.x; _rb.y = leg.attach.y - ext; _rb.z = leg.attach.z; // foot, body coordinates
    pointVelocity(_vp, body, _rb);
    _vp.x -= _s.vx; _vp.y -= _s.vy; _vp.z -= _s.vz;
    const vn = _vp.x * _s.nx + _vp.y * _s.ny + _vp.z * _s.nz;
    const xdot = -vn / cos;
    let Fn = k * Math.min(x, travel) + c * xdot;
    if (x > travel) { Fn += kb * (x - travel) + c * 2 * Math.max(0, xdot); leg.bottomed = true; gear.bottomedThisContact = true; }
    if (Fn < 0) Fn = 0;
    leg.compression = x; leg.force = Fn;
    applyContact(body, _rb, vn, Fn, ct);
    leg.foot.x = _a.x + _d.x * ext; leg.foot.y = _a.y + _d.y * ext; leg.foot.z = _a.z + _d.z * ext;
  }
  // hull corners
  let anyHull = false, newHullSpeed = 0;
  for (let i = 0; i < gear.hull.length; i++) {
    const h = gear.hull[i];
    qRotate(_a, body.q, h.p); _a.x += body.pos.x; _a.y += body.pos.y; _a.z += body.pos.z;
    ground.sample(_s, _a);
    const was = h.contact;
    h.contact = _s.dist < 0;
    if (!h.contact) continue;
    anyHull = true;
    pointVelocity(_vp, body, h.p);
    _vp.x -= _s.vx; _vp.y -= _s.vy; _vp.z -= _s.vz;
    const vn = _vp.x * _s.nx + _vp.y * _s.ny + _vp.z * _s.nz;
    if (!was && -vn > newHullSpeed) newHullSpeed = -vn;
    let Fn = gear.hullK * -_s.dist - gear.hullC * vn;
    if (Fn < 0) Fn = 0;
    applyContact(body, h.p, vn, Fn, ct);
  }
  gear.hullImpact = newHullSpeed;
  const any = anyLeg || anyHull;
  gear.touchdown = any && !wasContact;
  if (gear.touchdown) {
    gear.touchdownOnHull = anyHull && !anyLeg;
    gear.bottomedThisContact = false;
    for (let i = 0; i < nLegs; i++) if (gear.legs[i].bottomed) gear.bottomedThisContact = true;
    gear.impactVel.x = body.vel.x; gear.impactVel.y = body.vel.y; gear.impactVel.z = body.vel.z;
    gear.impactNormal.x = _s.nx; gear.impactNormal.y = _s.ny; gear.impactNormal.z = _s.nz;
    gear.impactSurfaceVel.x = _s.vx; gear.impactSurfaceVel.y = _s.vy; gear.impactSurfaceVel.z = _s.vz;
  }
  gear.anyContact = any; gear.allContact = anyLeg && all && !anyHull; gear.hullContact = anyHull;
  // settled: resting on all legs (or on the hull), slow relative to the surface, not rotating
  if (gear.allContact || anyHull) {
    const rvx = body.vel.x - _s.vx, rvy = body.vel.y - _s.vy, rvz = body.vel.z - _s.vz;
    const slow = rvx * rvx + rvy * rvy + rvz * rvz < 0.04 && body.w.x * body.w.x + body.w.y * body.w.y + body.w.z * body.w.z < 0.0025;
    gear.settledTime = slow ? gear.settledTime + dt : 0;
  } else gear.settledTime = 0;
  gear.settled = gear.settledTime > 0.5;
  return gear;
}

// normal force Fn along the sampled normal plus regularised Coulomb friction, applied at body point r
function applyContact(body, r, vn, Fn, ct) {
  const tx = _vp.x - vn * _s.nx, ty = _vp.y - vn * _s.ny, tz = _vp.z - vn * _s.nz, ts = Math.sqrt(tx * tx + ty * ty + tz * tz);
  const fk = ts > 1e-9 ? Math.min(_s.friction * Fn / ts, ct) : 0;
  _F.x = Fn * _s.nx - tx * fk; _F.y = Fn * _s.ny - ty * fk; _F.z = Fn * _s.nz - tz * fk;
  addForceAtBodyPoint(body, _F, r);
}

/** Hull damage fraction from a hull-point impact at normal speed v (m/s): none below 2 m/s, total at ~40 m/s. */
export const hullImpactDamage = (v) => (v <= 2 ? 0 : Math.min(1, ((v - 2) / 38) ** 1.5));

// ---- touchdown scoring ----
export const LANDING_THRESHOLDS = {
  // vertical sink rate, as fractions of the gear's rated sink speed (damage starts at 1.0)
  vertical: { perfect: 0.15, good: 0.45, hard: 1.0, crash: 2.0 },
  drift: { perfect: 0.3, good: 1.0, hard: 2.5, crash: 5.0 },        // m/s across the surface
  tiltDeg: { perfect: 3, good: 8, hard: 15, crash: 25 },             // ship up vs surface normal
  headingDeg: { perfect: 5, good: 15, hard: 45, crash: 180 },        // vs pad heading (only with a pad)
  centre: { perfect: 0.1, good: 0.35, hard: 0.7, crash: 1.0 },      // distance from pad centre / pad radius
  weights: { vertical: 0.35, drift: 0.2, tilt: 0.2, centre: 0.2, heading: 0.05 },
};

function sub(v, t) { // piecewise-linear subscore: 1 at perfect, 0.8 at good, 0.4 at hard, 0 at crash
  if (v <= t.perfect) return 1;
  if (v <= t.good) return 1 - 0.2 * (v - t.perfect) / (t.good - t.perfect);
  if (v <= t.hard) return 0.8 - 0.4 * (v - t.good) / (t.hard - t.good);
  if (v <= t.crash) return 0.4 - 0.4 * (v - t.hard) / (t.crash - t.hard);
  return 0;
}

export function createLandingReport() {
  return { score: 0, grade: 'F', outcome: 'NONE', damage: 0, verticalSpeed: 0, drift: 0, tiltDeg: 0, headingDeg: 0, centre: 0, gearDown: true, verticalLimit: 0, sub: { vertical: 0, drift: 0, tilt: 0, centre: 0, heading: 0 } };
}

/**
 * Score a touchdown. Inputs: verticalSpeed (m/s, positive = sinking), drift (m/s), tiltRad, headingErrRad (or null),
 * centreDist (m, or null when not on a pad), padRadius, gearDown, bottomed, massKg, ratedMassKg, ratedVs.
 * Heavier ships (cargo) get proportionally lower sink-rate limits: gear energy capacity is fixed, ½mv² = const.
 */
export function evaluateTouchdown(out, t) {
  const T = LANDING_THRESHOLDS, W = T.weights;
  const massScale = clamp(Math.sqrt(t.ratedMassKg / t.massKg), 0.6, 1.2), vr = t.ratedVs * massScale;
  const vs = Math.max(0, t.verticalSpeed), tilt = t.tiltRad * 180 / Math.PI;
  const head = t.headingErrRad == null ? null : Math.abs(t.headingErrRad) * 180 / Math.PI;
  const centre = t.centreDist == null || !t.padRadius ? null : t.centreDist / t.padRadius;
  const vt = { perfect: T.vertical.perfect * vr, good: T.vertical.good * vr, hard: T.vertical.hard * vr, crash: T.vertical.crash * vr };
  const s = out.sub;
  s.vertical = sub(vs, vt); s.drift = sub(t.drift, T.drift); s.tilt = sub(tilt, T.tiltDeg);
  s.centre = centre == null ? 1 : sub(centre, T.centre); s.heading = head == null ? 1 : sub(head, T.headingDeg);
  let wsum = W.vertical + W.drift + W.tilt, score = W.vertical * s.vertical + W.drift * s.drift + W.tilt * s.tilt;
  if (centre != null) { wsum += W.centre; score += W.centre * s.centre; }
  if (head != null) { wsum += W.heading; score += W.heading * s.heading; }
  score = 100 * score / wsum;
  // damage as a fraction of hull
  let dmg = 0;
  if (vs > vt.hard) dmg += 0.6 * Math.min(1, (vs - vt.hard) / (vt.crash - vt.hard));
  if (t.drift > T.drift.hard) dmg += 0.2 * Math.min(1, (t.drift - T.drift.hard) / (T.drift.crash - T.drift.hard));
  if (t.bottomed) dmg += 0.05;
  if (!t.gearDown) dmg += 0.15 + 0.1 * Math.min(1, vs / Math.max(vr, 0.1));
  const crash = vs >= vt.crash || t.drift >= T.drift.crash || tilt >= T.tiltDeg.crash;
  if (crash) dmg = Math.max(dmg, 0.6);
  dmg = Math.min(1, dmg);
  if (!t.gearDown) score = Math.min(score, 40);
  let outcome;
  if (crash) { outcome = 'CRASH'; score = Math.min(score, 15); }
  else if (dmg > 0) outcome = 'DAMAGED';
  else if (centre != null && centre > T.centre.crash) outcome = 'OFF_PAD';
  else if (score >= 95) outcome = 'PERFECT';
  else if (score < 70) outcome = 'HARD';
  else outcome = 'LANDED';
  const grade = crash ? 'F' : score >= 95 && dmg === 0 ? 'S' : score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 35 ? 'D' : 'F';
  out.score = Math.round(score * 10) / 10; out.grade = grade; out.outcome = outcome; out.damage = dmg;
  out.verticalSpeed = vs; out.drift = t.drift; out.tiltDeg = tilt; out.headingDeg = head == null ? 0 : head;
  out.centre = centre == null ? 0 : centre; out.gearDown = !!t.gearDown; out.verticalLimit = vt.hard;
  return out;
}
