// Laser bolts and homing missiles. Every bolt in flight is one instance of a single mesh, so a
// screen full of fire is still one draw call. Hits are swept segment tests, so fast bolts never
// tunnel through a target between frames.
import * as THREE from 'three';
import { segmentSphere } from './math.js';

const MAX_BOLTS = 600;
const MAX_MISSILES = 64;
export const BOLT_SPEED = 420;
export const MISSILE_SPEED = 95;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _z = new THREE.Vector3(0, 0, 1);
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _hidden = new THREE.Matrix4().makeScale(0, 0, 0);

export class Weapons {
  constructor(scene, effects) {
    this.fx = effects;
    // Bolts: a slim glowing capsule stretched along its flight direction.
    const geo = new THREE.CapsuleGeometry(0.16, 4.2, 3, 8).rotateX(Math.PI / 2);
    this.boltMesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1, 1), toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), MAX_BOLTS);
    this.boltMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.boltMesh.frustumCulled = false;
    this.boltMesh.count = 0;
    scene.add(this.boltMesh);
    this.bolts = [];
    for (let i = 0; i < MAX_BOLTS; i++) this.bolts.push({ active: false, pos: new THREE.Vector3(), prev: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, owner: 0, damage: 0, color: new THREE.Color() });
    this.boltCursor = 0;

    const mgeo = new THREE.ConeGeometry(0.28, 1.8, 8).rotateX(Math.PI / 2); // tip along +z
    this.missileMesh = new THREE.InstancedMesh(mgeo, new THREE.MeshStandardMaterial({ color: 0xb8c4d6, metalness: 0.7, roughness: 0.35, emissive: 0x331100 }), MAX_MISSILES);
    this.missileMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.missileMesh.frustumCulled = false;
    this.missileMesh.count = 0;
    scene.add(this.missileMesh);
    this.missiles = [];
    for (let i = 0; i < MAX_MISSILES; i++) this.missiles.push({ active: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), target: null, life: 0, owner: 0, damage: 0, trail: 0, arm: 0 });
    this.shots = 0;
  }

  reset() {
    for (const b of this.bolts) b.active = false;
    for (const m of this.missiles) m.active = false;
  }

  fireBolt(pos, dir, inheritVel, owner, damage, color, speed = BOLT_SPEED, life = 1.6) {
    const b = this.bolts[this.boltCursor];
    this.boltCursor = (this.boltCursor + 1) % MAX_BOLTS;
    b.active = true;
    b.pos.copy(pos); b.prev.copy(pos);
    b.vel.copy(dir).multiplyScalar(speed);
    if (inheritVel) b.vel.add(inheritVel);
    b.life = life; b.owner = owner; b.damage = damage;
    b.color.set(color).multiplyScalar(owner === 0 ? 3.2 : 3.6);
    if (owner === 0) this.shots++;
    return b;
  }

  fireMissile(pos, dir, inheritVel, owner, target, damage) {
    const m = this.missiles.find((x) => !x.active);
    if (!m) return null;
    m.active = true;
    m.pos.copy(pos);
    m.vel.copy(dir).multiplyScalar(MISSILE_SPEED * 0.45);
    if (inheritVel) m.vel.add(inheritVel);
    m.target = target; m.owner = owner; m.damage = damage;
    m.life = owner === 0 ? 7 : 8;
    m.arm = 0.25; m.trail = 0;
    m.turn = owner === 0 ? 2.6 : 1.5;
    m.speed = owner === 0 ? MISSILE_SPEED * 1.15 : MISSILE_SPEED * 0.82;
    return m;
  }

  /**
   * Move everything and resolve hits.
   * world: { player, enemies, rocks, onBoltHit(bolt, target, kind, point), onMissileHit(missile, target, kind) }
   */
  update(dt, world) {
    let n = 0;
    const { player, enemies, rocks } = world;
    for (const b of this.bolts) {
      if (!b.active) continue;
      b.life -= dt;
      if (b.life <= 0) { b.active = false; continue; }
      b.prev.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      const p0 = b.prev, p1 = b.pos;
      let hit = null, kind = null, best = 2;
      if (b.owner === 0) {
        for (const e of enemies) {
          if (!e.alive) continue;
          const t = segmentSphere(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, e.pos.x, e.pos.y, e.pos.z, e.radius);
          if (t >= 0 && t < best) { best = t; hit = e; kind = 'enemy'; }
        }
      } else if (player.alive) {
        const t = segmentSphere(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, player.pos.x, player.pos.y, player.pos.z, player.hitRadius);
        if (t >= 0 && t < best) { best = t; hit = player; kind = 'player'; }
      }
      // Rocks: cheap distance reject first.
      const reach = b.vel.length() * dt;
      for (const r of rocks) {
        if (!r.alive) continue;
        const dx = r.pos.x - p1.x, dy = r.pos.y - p1.y, dz = r.pos.z - p1.z;
        const lim = r.radius + reach;
        if (dx * dx + dy * dy + dz * dz > lim * lim) continue;
        const t = segmentSphere(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, r.pos.x, r.pos.y, r.pos.z, r.radius * 0.92);
        if (t >= 0 && t < best) { best = t; hit = r; kind = 'rock'; }
      }
      if (hit) {
        _v.copy(p0).lerp(p1, best);
        b.active = false;
        world.onBoltHit(b, hit, kind, _v);
        continue;
      }
      // Orient the bolt along its velocity and stretch it a little with speed.
      _q.setFromUnitVectors(_z, _w.copy(b.vel).normalize());
      _s.set(1, 1, 1);
      _m.compose(b.pos, _q, _s);
      this.boltMesh.setMatrixAt(n, _m);
      this.boltMesh.setColorAt(n, b.color);
      n++;
    }
    this.boltMesh.count = n;
    this.boltMesh.instanceMatrix.needsUpdate = true;
    if (this.boltMesh.instanceColor) this.boltMesh.instanceColor.needsUpdate = true;

    let k = 0;
    for (const m of this.missiles) {
      if (!m.active) continue;
      m.life -= dt;
      m.arm -= dt;
      const tgt = m.target && m.target.alive ? m.target : null;
      // Accelerate toward cruise speed and turn toward the target, limited by turn rate.
      const speed = m.vel.length();
      const newSpeed = Math.min(m.speed, speed + m.speed * 1.4 * dt);
      _v.copy(m.vel).normalize();
      if (tgt && m.arm <= 0) {
        // Simple lead: aim at where the target will be when we get there.
        const dist = m.pos.distanceTo(tgt.pos);
        _w.copy(tgt.pos).addScaledVector(tgt.vel, Math.min(2, dist / Math.max(newSpeed, 1)) * 0.8).sub(m.pos).normalize();
        const ang = _v.angleTo(_w);
        const maxTurn = m.turn * dt;
        if (ang > 1e-4) {
          const k2 = Math.min(1, maxTurn / ang);
          _v.lerp(_w, k2).normalize();
        }
      }
      m.vel.copy(_v).multiplyScalar(newSpeed);
      m.pos.addScaledVector(m.vel, dt);
      m.trail -= dt;
      if (m.trail <= 0) {
        m.trail = 0.025;
        _w.copy(m.vel).multiplyScalar(-0.15);
        this.fx.puff(_s.copy(m.pos).addScaledVector(_v, -1), _w, m.owner === 0 ? 0xffc27a : 0xff6040, 0.55, 0.6);
      }
      let detonate = m.life <= 0;
      let victim = null, kind = null;
      if (tgt && m.arm <= 0 && m.pos.distanceTo(tgt.pos) < (tgt.hitRadius || tgt.radius) + 2.5) { detonate = true; victim = tgt; kind = m.owner === 0 ? 'enemy' : 'player'; }
      if (!detonate) {
        for (const r of rocks) {
          if (r.alive && m.pos.distanceToSquared(r.pos) < r.radius * r.radius) { detonate = true; victim = r; kind = 'rock'; break; }
        }
      }
      if (detonate) {
        m.active = false;
        world.onMissileHit(m, victim, kind);
        continue;
      }
      _q.setFromUnitVectors(_z, _v);
      _m.compose(m.pos, _q, _s.set(1, 1, 1));
      this.missileMesh.setMatrixAt(k++, _m);
    }
    this.missileMesh.count = k;
    this.missileMesh.instanceMatrix.needsUpdate = true;
  }

  /** Missiles currently chasing the player (for the warning light). */
  incoming(player) {
    let n = 0;
    for (const m of this.missiles) if (m.active && m.owner === 1 && m.target === player) n++;
    return n;
  }
}

export { _hidden };
