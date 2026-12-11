// The player's fighter: arcade 6DOF flight with mouse aim, guns with heat, lock-on missiles,
// shields that recharge, and boost.
import * as THREE from 'three';
import { buildShip, gunMounts } from '../world/shipBuilder.js';
import { computeCombatStats } from '../data/combat.js';
import { leadPoint } from './math.js';
import { BOLT_SPEED } from './weapons.js';

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const FWD = new THREE.Vector3(0, 0, -1);

export class Player {
  constructor(scene) {
    this.scene = scene;
    this.mesh = null;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.fwd = new THREE.Vector3(0, 0, -1);
    this.angVel = new THREE.Vector3(); // pitch, yaw, roll (rad/s, ship space)
    this.alive = false;
    this.hitRadius = 2.6;
    this.radius = 2.6;
    this.visualRoll = 0;
  }

  setConfig(cfg) {
    this.cfg = cfg;
    this.stats = computeCombatStats(cfg);
    if (this.mesh) this.scene.remove(this.mesh);
    this.mesh = buildShip(cfg, { individualPlumes: true });
    this.plumes = this.mesh.userData.plumes;
    this.mounts = gunMounts(cfg, this.stats.guns).map((m) => new THREE.Vector3(...m));
    this.scene.add(this.mesh);
    this.mesh.visible = false;
  }

  /** Reset for a new sector, keeping hull damage only if `carryHull` is given. */
  spawn(pos, lookDir) {
    const s = this.stats;
    this.pos.copy(pos);
    _w.copy(pos).add(lookDir);
    const m = new THREE.Matrix4().lookAt(pos, _w, new THREE.Vector3(0, 1, 0));
    this.quat.setFromRotationMatrix(m);
    this.fwd.copy(FWD).applyQuaternion(this.quat);
    this.angVel.set(0, 0, 0);
    this.throttle = 0.65;
    this.speed = s.cruiseSpeed * 0.65;
    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.hull = s.hull; this.maxHull = s.hull;
    this.shield = s.shield; this.maxShield = s.shield;
    this.boost = s.boostCap; this.maxBoost = s.boostCap;
    this.heat = 0; this.overheated = false;
    this.missiles = s.missiles; this.maxMissiles = s.missiles;
    this.fireTimer = 0; this.missileTimer = 0;
    this.gunIndex = 0;
    this.sinceHit = 10;
    this.target = null; this.lock = 0; this.locked = false;
    this.boosting = false;
    this.alive = true;
    this.mesh.visible = true;
    this.outOfBounds = 0;
  }

  /**
   * Flight controls. `ctl` = { aimX, aimY, roll, throttleDelta, boost, fire, missile, yawKeys, pitchKeys }
   */
  fly(dt, ctl, arena) {
    const s = this.stats;
    // Aim cursor -> angular rate, with a soft dead zone and an expo curve for fine aiming.
    const curve = (v) => { const a = Math.max(0, Math.abs(v) - 0.03) / 0.97; return Math.sign(v) * Math.min(1, a * (0.35 + 0.65 * a)) ; };
    let pitchIn = -curve(ctl.aimY) * 1.25 + ctl.pitchKeys;
    let yawIn = -curve(ctl.aimX) * 1.25 + ctl.yawKeys;
    pitchIn = THREE.MathUtils.clamp(pitchIn, -1, 1);
    yawIn = THREE.MathUtils.clamp(yawIn, -1, 1);
    const rate = s.turnRate * (this.boosting ? 0.75 : 1);

    // Outside the arena the autopilot turns you back around.
    const d = this.pos.length();
    this.outOfBounds = d > arena ? (d - arena) : 0;
    if (d > arena + 120) {
      _v.copy(this.pos).multiplyScalar(-1 / d).applyQuaternion(_q.copy(this.quat).invert());
      yawIn = THREE.MathUtils.clamp(-_v.x * 3, -1, 1);
      pitchIn = THREE.MathUtils.clamp(_v.y * 3, -1, 1);
      if (_v.z > 0) yawIn = 1;
    }

    const target = _v.set(pitchIn * rate, yawIn * rate * 0.85, ctl.roll * 2.8);
    const resp = 1 - Math.exp(-dt * (4 + s.stability / 25));
    this.angVel.lerp(target, resp);
    _e.set(this.angVel.x * dt, this.angVel.y * dt, this.angVel.z * dt, 'YXZ');
    this.quat.multiply(_q.setFromEuler(_e)).normalize();
    this.fwd.copy(FWD).applyQuaternion(this.quat);

    // Throttle and boost.
    this.throttle = THREE.MathUtils.clamp(this.throttle + ctl.throttleDelta * dt * 0.8, 0, 1);
    this.boosting = ctl.boost && this.boost > 2;
    if (this.boosting) this.boost = Math.max(0, this.boost - 28 * dt);
    else this.boost = Math.min(this.maxBoost, this.boost + 14 * dt);
    const targetSpeed = this.boosting ? s.boostSpeedU : s.cruiseSpeed * (0.2 + 0.8 * this.throttle);
    const accel = (s.accel / 100) * (this.boosting ? 60 : 32);
    this.speed += THREE.MathUtils.clamp(targetSpeed - this.speed, -accel * 1.5 * dt, accel * dt);
    // Velocity swings toward the nose: a little drift in hard turns, tighter with better stability.
    const grip = 1 - Math.exp(-dt * (2.2 + s.stability / 30));
    this.vel.lerp(_w.copy(this.fwd).multiplyScalar(this.speed), grip);
    this.pos.addScaledVector(this.vel, dt);

    // Cosmetic bank so turns read clearly from the chase camera.
    this.visualRoll += ((-yawIn * 0.55) - this.visualRoll) * Math.min(1, dt * 5);

    // Shields recharge after a short pause without damage.
    this.sinceHit += dt;
    if (this.sinceHit > 3 && this.shield < this.maxShield) this.shield = Math.min(this.maxShield, this.shield + s.shieldRegen * dt);
    // Guns cool down.
    this.heat = Math.max(0, this.heat - (this.overheated ? 22 : 34) * dt);
    if (this.overheated && this.heat < 35) this.overheated = false;
    this.fireTimer -= dt;
    this.missileTimer -= dt;
  }

  /** Fire the guns if possible. Bolts converge on the aim assist point. Returns number fired. */
  shoot(weapons, fx, audio, aimPoint) {
    const s = this.stats;
    if (this.fireTimer > 0 || this.overheated) return 0;
    this.fireTimer = 1 / s.fireRate;
    // Alternate guns in pairs: two per shot for four-gun ships.
    const per = s.guns === 4 ? 2 : 1;
    for (let i = 0; i < per; i++) {
      const mount = this.mounts[this.gunIndex % this.mounts.length];
      this.gunIndex++;
      _v.copy(mount).applyQuaternion(this.quat).add(this.pos);
      _w.copy(aimPoint).sub(_v).normalize();
      // Never fire sideways: if the aim point is far off the nose, fire straight.
      if (_w.dot(this.fwd) < 0.97) _w.copy(this.fwd);
      weapons.fireBolt(_v, _w, this.vel, 0, s.gunDamage, this.cfg.accentColor);
      fx.flashPoint(_v, this.cfg.accentColor, 1.1);
    }
    this.heat += s.heatPerShot * per * (per === 2 ? 0.75 : 1);
    if (this.heat >= 100) { this.heat = 100; this.overheated = true; audio.warning(); }
    audio.laser(false);
    return per;
  }

  fireMissile(weapons, audio) {
    if (this.missiles <= 0 || this.missileTimer > 0) return false;
    this.missileTimer = 0.45;
    this.missiles--;
    const side = this.missiles % 2 ? 1 : -1;
    _v.set(side * 0.9, -0.5, -0.5).applyQuaternion(this.quat).add(this.pos);
    const tgt = this.locked ? this.target : null;
    weapons.fireMissile(_v, this.fwd, this.vel, 0, tgt, 55);
    audio.missile();
    return true;
  }

  /** Update lock-on progress against the current target. Returns 'locked' on the frame lock completes. */
  updateLock(dt, audio) {
    const s = this.stats;
    const t = this.target;
    if (!t || !t.alive) { this.target = null; this.lock = 0; this.locked = false; return null; }
    _v.copy(t.pos).sub(this.pos);
    const dist = _v.length();
    const inCone = _v.normalize().dot(this.fwd) > Math.cos(THREE.MathUtils.degToRad(14));
    if (inCone && dist < s.lockRange && this.missiles > 0) {
      const before = this.lock;
      this.lock = Math.min(1, this.lock + dt / s.lockTime);
      if (this.lock >= 1 && !this.locked) { this.locked = true; audio.lockTone(true); return 'locked'; }
      if (Math.floor(before * 5) !== Math.floor(this.lock * 5) && !this.locked) audio.lockTone(false);
    } else {
      this.lock = Math.max(0, this.lock - dt * 1.5);
      if (this.lock < 0.999) this.locked = false;
    }
    return null;
  }

  /** Aim assist: if a target's lead point sits near the nose, aim the guns there. */
  aimPoint(out, enemies) {
    let best = null, bestDot = Math.cos(THREE.MathUtils.degToRad(4.5));
    for (const e of enemies) {
      if (!e.alive) continue;
      leadPoint(_w, this.pos, e.pos, e.vel, BOLT_SPEED);
      _v.copy(_w).sub(this.pos);
      const dist = _v.length();
      if (dist > 650) continue;
      const dot = _v.divideScalar(dist).dot(this.fwd);
      if (dot > bestDot) { bestDot = dot; best = e; out.copy(_w); }
    }
    if (!best) out.copy(this.fwd).multiplyScalar(320).add(this.pos);
    return best;
  }

  syncMesh(time, cockpit) {
    this.mesh.position.copy(this.pos);
    this.mesh.quaternion.copy(this.quat).multiply(_q.setFromAxisAngle(FWD, -this.visualRoll));
    this.mesh.visible = this.alive && !cockpit;
    const glow = this.boosting ? 1.9 : 0.5 + this.throttle * 0.7;
    for (const p of this.plumes) {
      p.scale.z = glow * (0.9 + Math.random() * 0.12);
      p.material.uniforms.uIntensity.value = glow;
      p.material.uniforms.uTime.value = time;
    }
  }
}
