// Particles and flashes. One GPU particle system holds every spark, fireball and trail puff:
// particles are written once when spawned and then move in the vertex shader, so a big explosion
// costs a few small buffer uploads and one draw call.
import * as THREE from 'three';
import { glowTexture } from '../world/materials.js';

const FIELDS = 14; // start xyz, vel xyz, birth, life, size0, size1, rgb, drag... packed below

export class Particles {
  constructor(capacity = 6000) {
    this.capacity = capacity;
    this.cursor = 0;
    this.time = 0;
    const g = new THREE.BufferGeometry();
    this.aStart = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aVel = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aLife = new THREE.BufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage); // birth, life, size0, size1
    this.aColor = new THREE.BufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage); // rgb, drag
    // Start every slot long dead.
    for (let i = 0; i < capacity; i++) this.aLife.array[i * 4] = -1e6;
    g.setAttribute('position', this.aStart);
    g.setAttribute('aVel', this.aVel);
    g.setAttribute('aLife', this.aLife);
    g.setAttribute('aColor', this.aColor);
    this.uniforms = { uTime: { value: 0 }, uScale: { value: 600 }, uMap: { value: glowTexture() } };
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        attribute vec3 aVel; attribute vec4 aLife; attribute vec4 aColor;
        uniform float uTime, uScale; varying vec3 vColor; varying float vA;
        void main() {
          float age = uTime - aLife.x;
          float t = age / aLife.y;
          if (t < 0.0 || t > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vA = 0.0; return; }
          float drag = aColor.w;
          float travel = drag > 0.0 ? (1.0 - exp(-drag * age)) / drag : age;
          vec3 p = position + aVel * travel;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float size = mix(aLife.z, aLife.w, t);
          gl_PointSize = clamp(size * uScale / max(-mv.z, 0.1), 0.0, 256.0);
          vColor = aColor.rgb;
          vA = pow(1.0 - t, 1.4) * smoothstep(0.0, 0.04, t + 0.02);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uMap; varying vec3 vColor; varying float vA;
        void main() { vec4 tex = texture2D(uMap, gl_PointCoord); gl_FragColor = vec4(vColor * tex.r * vA, 1.0); }`
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.dirtyFrom = -1;
    this.dirtyCount = 0;
    this.wrapped = false;
  }

  emit(x, y, z, vx, vy, vz, life, size0, size1, r, g, b, drag = 0) {
    const i = this.cursor;
    this.aStart.array.set([x, y, z], i * 3);
    this.aVel.array.set([vx, vy, vz], i * 3);
    this.aLife.array.set([this.time, life, size0, size1], i * 4);
    this.aColor.array.set([r, g, b, drag], i * 4);
    if (this.dirtyFrom < 0) this.dirtyFrom = i;
    this.dirtyCount++;
    this.cursor = (i + 1) % this.capacity;
    if (this.cursor === 0) this.wrapped = true;
  }

  update(time, scale) {
    this.time = time;
    this.uniforms.uTime.value = time;
    this.uniforms.uScale.value = scale;
    if (this.dirtyCount === 0) return;
    const attrs = [[this.aStart, 3], [this.aVel, 3], [this.aLife, 4], [this.aColor, 4]];
    const from = this.dirtyFrom, count = Math.min(this.dirtyCount, this.capacity);
    for (const [a, n] of attrs) {
      a.clearUpdateRanges();
      if (from + count <= this.capacity) a.addUpdateRange(from * n, count * n);
      else { a.addUpdateRange(from * n, (this.capacity - from) * n); a.addUpdateRange(0, (from + count - this.capacity) * n); }
      a.needsUpdate = true;
    }
    this.dirtyFrom = -1; this.dirtyCount = 0;
  }
}

const _c = new THREE.Color();
const rand = (a, b) => a + Math.random() * (b - a);

/** Expanding shockwave rings and the short-lived lights that make explosions light up nearby hulls. */
export class Effects {
  constructor(scene, capacity) {
    this.p = new Particles(capacity);
    scene.add(this.p.points);
    this.lights = [];
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xffaa55, 0, 120, 1.6);
      l.userData.decay = 0;
      scene.add(l);
      this.lights.push(l);
    }
    this.lightIndex = 0;
    this.rings = [];
    const ringTex = ringTexture();
    for (let i = 0; i < 8; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
      s.visible = false;
      s.userData = { t: 1, life: 1, size: 1 };
      scene.add(s);
      this.rings.push(s);
    }
    this.ringIndex = 0;
    this.shake = 0;
  }

  /** Burst of hot sparks, e.g. a laser hitting armour. */
  sparks(pos, dir, count, color, speed = 40, spread = 0.6) {
    _c.set(color);
    for (let i = 0; i < count; i++) {
      const vx = (dir ? dir.x : 0) * speed + rand(-1, 1) * speed * spread;
      const vy = (dir ? dir.y : 0) * speed + rand(-1, 1) * speed * spread;
      const vz = (dir ? dir.z : 0) * speed + rand(-1, 1) * speed * spread;
      this.p.emit(pos.x, pos.y, pos.z, vx, vy, vz, rand(0.25, 0.6), rand(0.5, 0.9), 0.05, _c.r * 2, _c.g * 2, _c.b * 2, 2.5);
    }
  }

  flashPoint(pos, color, size, life = 0.12) {
    _c.set(color);
    this.p.emit(pos.x, pos.y, pos.z, 0, 0, 0, life, size, size * 1.6, _c.r * 3, _c.g * 3, _c.b * 3, 0);
  }

  /** A ship or rock blowing up. `size` ~1 for a fighter, 4+ for capital ships. */
  explosion(pos, size = 1, tint = 0xff7a2a, vel = null) {
    const vx0 = vel ? vel.x * 0.3 : 0, vy0 = vel ? vel.y * 0.3 : 0, vz0 = vel ? vel.z * 0.3 : 0;
    const n = Math.min(260, Math.round(70 * Math.sqrt(size)));
    _c.set(tint);
    // white-hot core
    this.p.emit(pos.x, pos.y, pos.z, vx0, vy0, vz0, 0.35, 8 * size, 22 * size, 4, 3.6, 3, 0);
    // fireball
    for (let i = 0; i < n; i++) {
      const d = randDir(), s = rand(4, 22) * Math.sqrt(size);
      const heat = Math.random();
      this.p.emit(pos.x, pos.y, pos.z, vx0 + d.x * s, vy0 + d.y * s, vz0 + d.z * s, rand(0.5, 1.3) * Math.sqrt(size),
        rand(2.5, 5) * size, rand(5, 10) * size, _c.r * (1 + heat * 1.5), _c.g * (0.6 + heat), _c.b * (0.4 + heat * 0.5), 2.2);
    }
    // sparks flung far
    for (let i = 0; i < n * 0.8; i++) {
      const d = randDir(), s = rand(30, 90) * Math.sqrt(size);
      this.p.emit(pos.x, pos.y, pos.z, vx0 + d.x * s, vy0 + d.y * s, vz0 + d.z * s, rand(0.5, 1.6), rand(0.5, 1.1) * Math.sqrt(size), 0.1, 2.6, 1.7, 0.8, 1.4);
    }
    // dark smoke that lingers
    for (let i = 0; i < n * 0.4; i++) {
      const d = randDir(), s = rand(2, 8) * Math.sqrt(size);
      this.p.emit(pos.x, pos.y, pos.z, vx0 + d.x * s, vy0 + d.y * s, vz0 + d.z * s, rand(1.4, 2.8) * Math.sqrt(size), 3 * size, 9 * size, 0.12, 0.1, 0.1, 0.9);
    }
    this.ring(pos, 30 * size, 0.6 + 0.15 * size, tint);
    this.light(pos, tint, 30 * size, 0.5 + 0.2 * size, 60 + 60 * size);
  }

  ring(pos, size, life, color) {
    const s = this.rings[this.ringIndex++ % this.rings.length];
    s.position.copy(pos);
    s.material.color.set(color).multiplyScalar(2);
    s.userData.t = 0; s.userData.life = life; s.userData.size = size;
    s.visible = true;
  }

  light(pos, color, intensity, life, range) {
    const l = this.lights[this.lightIndex++ % this.lights.length];
    l.position.copy(pos);
    l.color.set(color);
    l.distance = range;
    l.userData.peak = intensity * 40;
    l.userData.life = life;
    l.userData.t = 0;
    l.intensity = l.userData.peak;
  }

  /** Engine or missile exhaust puff. */
  puff(pos, vel, color, size = 1, life = 0.5) {
    _c.set(color);
    this.p.emit(pos.x, pos.y, pos.z, vel.x + rand(-1, 1), vel.y + rand(-1, 1), vel.z + rand(-1, 1), life, size, size * 2.4, _c.r, _c.g, _c.b, 1.5);
  }

  update(dt, time, scale) {
    this.p.update(time, scale);
    for (const l of this.lights) {
      if (l.intensity <= 0) continue;
      l.userData.t += dt;
      const k = 1 - l.userData.t / l.userData.life;
      l.intensity = k > 0 ? l.userData.peak * k * k : 0;
    }
    for (const s of this.rings) {
      if (!s.visible) continue;
      s.userData.t += dt;
      const k = s.userData.t / s.userData.life;
      if (k >= 1) { s.visible = false; continue; }
      s.scale.setScalar(s.userData.size * (0.2 + Math.sqrt(k)));
      s.material.opacity = (1 - k) * 0.8;
    }
    this.shake = Math.max(0, this.shake - dt * 2.5);
  }
}

const _d = new THREE.Vector3();
function randDir() {
  _d.set(rand(-1, 1), rand(-1, 1), rand(-1, 1));
  const l = _d.length() || 1;
  return _d.multiplyScalar(1 / l);
}

function ringTexture() {
  const s = 256, c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(s / 2, s / 2, s * 0.3, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,255,255,0)');
  grd.addColorStop(0.75, 'rgba(255,255,255,0.7)');
  grd.addColorStop(0.9, 'rgba(255,255,255,0.25)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export { FIELDS };
