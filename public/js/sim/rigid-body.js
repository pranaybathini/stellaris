// Rigid body with float64 position in system coordinates (metres), linear velocity (m/s, world),
// orientation quaternion (body -> world), angular velocity (rad/s, BODY frame) and diagonal inertia.
// Forces are accumulated in world space, torques in body space, then integrated with
// semi-implicit (symplectic) Euler: v += a·dt, x += v·dt; ω += I⁻¹(τ − ω×Iω)·dt, q ← q·exp(ω·dt/2).
import { v3, quat, qRotate, qRotateInv, qIntegrateBody } from './vec.js';

const _t = v3();

export function createBody({ mass = 1, inertia = [1, 1, 1], pos, vel, q, w, maxAngVel = 12 } = {}) {
  const b = {
    pos: v3(), vel: v3(), q: quat(), w: v3(),
    mass: 1, invMass: 1, inertia: { x: 1, y: 1, z: 1 }, invInertia: { x: 1, y: 1, z: 1 },
    force: v3(), torque: v3(), gyro: true,
    maxAngVel, // rad/s structural spin limit; also keeps the explicit gyroscopic term stable
  };
  if (pos) { b.pos.x = pos.x; b.pos.y = pos.y; b.pos.z = pos.z; }
  if (vel) { b.vel.x = vel.x; b.vel.y = vel.y; b.vel.z = vel.z; }
  if (q) { b.q.x = q.x; b.q.y = q.y; b.q.z = q.z; b.q.w = q.w; }
  if (w) { b.w.x = w.x; b.w.y = w.y; b.w.z = w.z; }
  setMass(b, mass, inertia);
  return b;
}

export function setMass(b, mass, inertia) {
  b.mass = mass; b.invMass = 1 / mass;
  b.inertia.x = inertia[0]; b.inertia.y = inertia[1]; b.inertia.z = inertia[2];
  b.invInertia.x = 1 / inertia[0]; b.invInertia.y = 1 / inertia[1]; b.invInertia.z = 1 / inertia[2];
}

export function clearForces(b) { b.force.x = b.force.y = b.force.z = 0; b.torque.x = b.torque.y = b.torque.z = 0; }
export function addForceWorld(b, f) { b.force.x += f.x; b.force.y += f.y; b.force.z += f.z; }
export function addForceBody(b, f) { qRotate(_t, b.q, f); b.force.x += _t.x; b.force.y += _t.y; b.force.z += _t.z; }
export function addAccelWorld(b, a) { b.force.x += a.x * b.mass; b.force.y += a.y * b.mass; b.force.z += a.z * b.mass; }
export function addTorqueBody(b, t) { b.torque.x += t.x; b.torque.y += t.y; b.torque.z += t.z; }

/** Integrate one fixed step. Forces/torques are NOT cleared here; call clearForces before accumulating. */
export function integrate(b, dt) {
  const im = b.invMass, v = b.vel, p = b.pos;
  v.x += b.force.x * im * dt; v.y += b.force.y * im * dt; v.z += b.force.z * im * dt;
  p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
  const w = b.w, I = b.inertia, iI = b.invInertia;
  let tx = b.torque.x, ty = b.torque.y, tz = b.torque.z;
  if (b.gyro) { // τ − ω × (Iω)
    const lx = I.x * w.x, ly = I.y * w.y, lz = I.z * w.z;
    tx -= w.y * lz - w.z * ly; ty -= w.z * lx - w.x * lz; tz -= w.x * ly - w.y * lx;
  }
  w.x += tx * iI.x * dt; w.y += ty * iI.y * dt; w.z += tz * iI.z * dt;
  const ws = w.x * w.x + w.y * w.y + w.z * w.z, wm = b.maxAngVel;
  if (ws > wm * wm) { const k = wm / Math.sqrt(ws); w.x *= k; w.y *= k; w.z *= k; }
  qIntegrateBody(b.q, w, dt);
}

/** World-space angular momentum (for tests / diagnostics). */
export function angularMomentumWorld(out, b) {
  _t.x = b.inertia.x * b.w.x; _t.y = b.inertia.y * b.w.y; _t.z = b.inertia.z * b.w.z;
  return qRotate(out, b.q, _t);
}

/** Velocity of a body-fixed point (world): v + R(ω × r_body). r is in BODY coordinates. */
export function pointVelocity(out, b, rBody) {
  const w = b.w;
  _t.x = w.y * rBody.z - w.z * rBody.y; _t.y = w.z * rBody.x - w.x * rBody.z; _t.z = w.x * rBody.y - w.y * rBody.x;
  qRotate(out, b.q, _t);
  out.x += b.vel.x; out.y += b.vel.y; out.z += b.vel.z;
  return out;
}

/** Apply a world-space force at a body-space point: adds force and the resulting body torque r × F_body. */
const _fb = v3();
export function addForceAtBodyPoint(b, fWorld, rBody) {
  b.force.x += fWorld.x; b.force.y += fWorld.y; b.force.z += fWorld.z;
  qRotateInv(_fb, b.q, fWorld);
  b.torque.x += rBody.y * _fb.z - rBody.z * _fb.y;
  b.torque.y += rBody.z * _fb.x - rBody.x * _fb.z;
  b.torque.z += rBody.x * _fb.y - rBody.y * _fb.x;
}
