// Hostile ships and their pilots. Each enemy is built by the same procedural builder as the player's
// ship, in a hostile livery, and flown by a small state machine: attack runs, break-offs to set up
// the next pass, rock avoidance, and turrets on the heavy ships.
import * as THREE from 'three';
import { buildShip } from '../world/shipBuilder.js';
import { ENEMY_TYPES, HOSTILE_LIVERY } from '../data/combat.js';
import { leadPoint } from './math.js';
import { BOLT_SPEED } from './weapons.js';

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _u = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _o = new THREE.Vector3();
const _dir = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const ORIGIN = new THREE.Vector3();

let nextId = 1;

export function enemyConfig(type) {
  const def = ENEMY_TYPES[type];
  return { ...def.ship, ...HOSTILE_LIVERY, shipName: def.name };
}

export class Enemy {
  constructor(type, scaling) {
    const def = ENEMY_TYPES[type];
    this.id = nextId++;
    this.type = type;
    this.def = def;
    this.name = def.name;
    this.mesh = buildShip(enemyConfig(type), { individualPlumes: false });
    this.mesh.scale.setScalar(def.scale);
    this.plumes = this.mesh.userData.plumes;
    this.radius = def.radius;
    this.hitRadius = def.radius;
    this.maxHull = Math.round(def.hull * scaling.hp);
    this.maxShield = Math.round(def.shield * scaling.hp);
    this.hull = this.maxHull;
    this.shield = this.maxShield;
    this.damage = def.damage * scaling.damage;
    this.spread = def.spread * scaling.accuracy;
    this.cooldown = def.fireCooldown / scaling.fireRate;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.fwd = new THREE.Vector3(0, 0, -1);
    this.up = new THREE.Vector3(0, 1, 0);
    this.bank = 0;
    this.speed = def.speed;
    this.alive = true;
    this.state = 'attack';
    this.stateTimer = 2 + Math.random() * 3;
    this.fireTimer = 1 + Math.random() * 1.5;
    this.burstLeft = 0;
    this.missileTimer = def.missileCooldown ? def.missileCooldown * (0.5 + Math.random() * 0.5) : Infinity;
    this.launchTimer = def.launchCooldown ? def.launchCooldown * 0.5 : Infinity;
    this.breakPoint = new THREE.Vector3();
    this.jink = new THREE.Vector3();
    this.jinkTimer = 0;
    this.smokeTimer = 0;
    this.lastHit = 0;
    this.gunSide = 1;
  }

  place(pos, lookAt) {
    this.pos.copy(pos);
    this.fwd.copy(lookAt).sub(pos).normalize();
    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.syncMesh(0);
  }

  syncMesh() {
    // Banked "up" vector, then a look-at basis. Ship models face -z.
    _u.copy(UP).addScaledVector(this.fwd, -this.fwd.dot(UP));
    if (_u.lengthSq() < 1e-4) _u.copy(this.up); else _u.normalize();
    _u.applyAxisAngle(this.fwd, this.bank);
    this.up.copy(_u);
    _m.lookAt(ORIGIN, this.fwd, this.up);
    this.mesh.quaternion.setFromRotationMatrix(_m);
    this.mesh.position.copy(this.pos);
  }

  /** Rotate forward toward `dir` by at most turn*dt, banking into the turn. */
  steer(dir, dt, turnMul = 1) {
    const maxTurn = this.def.turn * turnMul * dt;
    const ang = this.fwd.angleTo(dir);
    _w.copy(this.fwd);
    if (ang > 1e-4) this.fwd.lerp(dir, Math.min(1, maxTurn / ang)).normalize();
    // Bank by how hard we are turning sideways.
    _o.crossVectors(_w, this.fwd);
    const yawRate = _o.dot(this.up) / Math.max(dt, 1e-4);
    const target = THREE.MathUtils.clamp(-yawRate * 0.9, -1.1, 1.1);
    this.bank += (target - this.bank) * Math.min(1, dt * 3);
  }
}

export class EnemyManager {
  constructor(scene) {
    this.scene = scene;
    this.list = [];
  }

  clear() {
    for (const e of this.list) this.scene.remove(e.mesh);
    this.list = [];
  }

  get alive() {
    let n = 0;
    for (const e of this.list) if (e.alive) n++;
    return n;
  }

  spawn(type, scaling, pos, lookAt) {
    const e = new Enemy(type, scaling);
    e.place(pos, lookAt);
    this.scene.add(e.mesh);
    this.list.push(e);
    return e;
  }

  remove(e) {
    e.alive = false;
    this.scene.remove(e.mesh);
  }

  /**
   * ctx: { player, rocks, weapons, fx, audio, scaling, arena, spawnFighter(type, pos) }
   */
  update(dt, ctx) {
    const { player } = ctx;
    for (const e of this.list) {
      if (!e.alive) continue;
      if (e.def.boss) this.flyCapital(e, dt, ctx);
      else if (e.def.turret) this.flyGunship(e, dt, ctx);
      else this.flyFighter(e, dt, ctx);

      // Hull damage trails smoke and sparks.
      if (e.hull < e.maxHull * 0.4) {
        e.smokeTimer -= dt;
        if (e.smokeTimer <= 0) {
          e.smokeTimer = 0.05;
          ctx.fx.puff(e.pos, _v.copy(e.vel).multiplyScalar(0.2), e.hull < e.maxHull * 0.2 ? 0xff6a2a : 0x333338, 1.2 * e.def.scale, 0.9);
        }
      }
      e.pos.addScaledVector(e.vel, dt);
      e.syncMesh();
      // Keep plumes glowing harder when moving fast.
      for (const p of e.plumes) p.material.uniforms.uTime.value = ctx.time;
      // Separation from other enemies.
      for (const o of this.list) {
        if (o === e || !o.alive) continue;
        const d = e.pos.distanceTo(o.pos), min = e.radius + o.radius + 6;
        if (d < min && d > 1e-3) e.pos.addScaledVector(_v.copy(e.pos).sub(o.pos).normalize(), (min - d) * 0.5);
      }
    }
    void player;
  }

  avoidRocks(e, dir, rocks) {
    // Look ahead along our heading and push the desired direction away from rocks in the way.
    const look = 40 + e.speed * 1.2;
    let pushed = false;
    for (const r of rocks) {
      if (!r.alive) continue;
      _o.copy(r.pos).sub(e.pos);
      const along = _o.dot(e.fwd);
      if (along < 0 || along > look + r.radius) continue;
      const lateral2 = _o.lengthSq() - along * along;
      const clear = r.radius + e.radius + 8;
      if (lateral2 > clear * clear) continue;
      // Steer to the side of the rock we are already on.
      _w.copy(e.fwd).multiplyScalar(along).sub(_o);
      if (_w.lengthSq() < 1e-3) _w.copy(e.up);
      dir.addScaledVector(_w.normalize(), 2.2 * (1 - along / (look + r.radius)) + 0.6);
      pushed = true;
    }
    if (pushed) dir.normalize();
    return pushed;
  }

  keepInArena(e, dir, arena) {
    const d = e.pos.length();
    if (d > arena * 0.9) dir.lerp(_w.copy(e.pos).multiplyScalar(-1 / d), Math.min(1, (d - arena * 0.9) / (arena * 0.2))).normalize();
  }

  flyFighter(e, dt, ctx) {
    const { player } = ctx;
    e.stateTimer -= dt;
    const toPlayer = _v.copy(player.pos).sub(e.pos);
    const dist = toPlayer.length();
    const dir = _dir.set(0, 0, 0);
    let throttle = 1;

    if (!player.alive) {
      e.state = 'patrol';
    }
    if (e.state === 'attack') {
      // Lead the target so shots arrive where the player will be.
      leadPoint(dir, e.pos, player.pos, player.vel, BOLT_SPEED * 0.9);
      dir.sub(e.pos).normalize();
      // Jinking keeps them from flying perfectly straight into the player's guns.
      e.jinkTimer -= dt;
      if (e.jinkTimer <= 0) { e.jinkTimer = 0.6 + Math.random() * 0.9; e.jink.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.35); }
      dir.add(e.jink).normalize();
      if (dist < 70 || e.stateTimer <= 0) {
        e.state = 'break';
        e.stateTimer = 2.2 + Math.random() * 1.8;
        // Break away perpendicular to the player's nose, then come back around.
        e.breakPoint.copy(e.pos).add(_w.set(Math.random() - 0.5, (Math.random() - 0.5) * 0.6, Math.random() - 0.5).normalize().multiplyScalar(220));
      }
      if (dist > 300) throttle = 1.35;
    } else if (e.state === 'break') {
      dir.copy(e.breakPoint).sub(e.pos).normalize();
      throttle = 1.25;
      if (e.stateTimer <= 0 || e.pos.distanceTo(e.breakPoint) < 30) { e.state = 'attack'; e.stateTimer = 4 + Math.random() * 4; }
    } else {
      dir.copy(e.fwd);
      if (player.alive) e.state = 'attack';
    }
    this.avoidRocks(e, dir, ctx.rocks);
    this.keepInArena(e, dir, ctx.arena);
    e.steer(dir, dt);
    const target = e.def.speed * throttle;
    e.speed += (target - e.speed) * Math.min(1, dt * 1.5);
    e.vel.copy(e.fwd).multiplyScalar(e.speed);

    // Guns: fire when the player sits inside a narrow cone ahead.
    e.fireTimer -= dt;
    if (e.state === 'attack' && player.alive && dist < e.def.range) {
      leadPoint(_w, e.pos, player.pos, player.vel, BOLT_SPEED * 0.9);
      _w.sub(e.pos).normalize();
      const cone = e.fwd.dot(_w);
      if (cone > 0.985 && e.fireTimer <= 0) {
        if (e.burstLeft <= 0) e.burstLeft = e.def.burst;
        this.shoot(e, _w, ctx, dist);
        e.burstLeft--;
        e.fireTimer = e.burstLeft > 0 ? 0.11 : e.cooldown * (0.8 + Math.random() * 0.5);
      }
    }
    // Lancers carry missiles.
    e.missileTimer -= dt;
    if (e.missileTimer <= 0 && player.alive && dist < 520 && dist > 90) {
      e.missileTimer = e.def.missileCooldown * (0.8 + Math.random() * 0.6);
      ctx.weapons.fireMissile(e.pos, e.fwd, e.vel, 1, player, 16 * ctx.scaling.damage);
      ctx.audio.missile();
      ctx.onEnemyMissile && ctx.onEnemyMissile(e);
    }
  }

  flyGunship(e, dt, ctx) {
    const { player } = ctx;
    // Hold an orbit around the player at mid range and let the turret do the work.
    const toPlayer = _v.copy(player.pos).sub(e.pos);
    const dist = toPlayer.length();
    const dir = _dir.set(0, 0, 0);
    if (dist > 320) dir.copy(toPlayer).normalize();
    else if (dist < 160) dir.copy(toPlayer).normalize().negate();
    else dir.crossVectors(toPlayer, UP).normalize().addScaledVector(toPlayer.normalize(), 0.15).normalize();
    this.avoidRocks(e, dir, ctx.rocks);
    this.keepInArena(e, dir, ctx.arena);
    e.steer(dir, dt);
    e.vel.copy(e.fwd).multiplyScalar(e.def.speed);
    this.turret(e, dt, ctx, dist);
  }

  flyCapital(e, dt, ctx) {
    const { player } = ctx;
    const toPlayer = _v.copy(player.pos).sub(e.pos);
    const dist = toPlayer.length();
    const dir = _dir.set(0, 0, 0);
    if (dist > 420) dir.copy(toPlayer).normalize();
    else dir.crossVectors(toPlayer, UP).normalize();
    this.keepInArena(e, dir, ctx.arena);
    e.steer(dir, dt);
    e.vel.copy(e.fwd).multiplyScalar(e.def.speed);
    this.turret(e, dt, ctx, dist);
    // Launch fighters from the hangar and fire missile salvoes.
    e.launchTimer -= dt;
    if (e.launchTimer <= 0 && ctx.countAlive() < 8) {
      e.launchTimer = e.def.launchCooldown;
      for (let i = 0; i < 2; i++) {
        const p = _w.copy(e.pos).addScaledVector(e.up, -6).addScaledVector(e.fwd, 10 + i * 8);
        ctx.spawnFighter('raider', p, player.pos);
      }
    }
    e.missileTimer -= dt;
    if (e.missileTimer <= 0 && player.alive && dist < 700) {
      e.missileTimer = e.def.missileCooldown;
      for (let i = 0; i < 2; i++) {
        _w.copy(e.up).multiplyScalar(i ? 1 : -1).add(e.fwd).normalize();
        ctx.weapons.fireMissile(_o.copy(e.pos).addScaledVector(e.up, 5), _w, e.vel, 1, player, 16 * ctx.scaling.damage);
      }
      ctx.audio.missile();
      ctx.onEnemyMissile && ctx.onEnemyMissile(e);
    }
  }

  turret(e, dt, ctx, dist) {
    const { player } = ctx;
    e.fireTimer -= dt;
    if (!player.alive || dist > e.def.range || e.fireTimer > 0) return;
    leadPoint(_w, e.pos, player.pos, player.vel, BOLT_SPEED * 0.9);
    _w.sub(e.pos).normalize();
    this.shoot(e, _w, ctx, dist);
    e.fireTimer = e.cooldown * (0.8 + Math.random() * 0.4);
  }

  shoot(e, aimDir, ctx, dist) {
    const s = e.spread;
    _u.set(aimDir.x + (Math.random() - 0.5) * s * 2, aimDir.y + (Math.random() - 0.5) * s * 2, aimDir.z + (Math.random() - 0.5) * s * 2).normalize();
    e.gunSide *= -1;
    _o.crossVectors(e.fwd, e.up).normalize().multiplyScalar(e.gunSide * 1.1 * e.def.scale).add(e.pos).addScaledVector(e.fwd, e.radius * 0.6);
    ctx.weapons.fireBolt(_o, _u, null, 1, e.damage, 0xff3355, 380, 1.8);
    ctx.fx.flashPoint(_o, 0xff4060, 1.4 * Math.sqrt(e.def.scale));
    ctx.audio.laser(true, dist);
  }
}
