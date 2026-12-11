// Asteroid field: the original's lumpy cratered rocks, drawn as one instanced mesh per shape
// (5 draw calls for the whole field instead of one per rock). Rocks can be shot apart.
import * as THREE from 'three';
import { mulberry32, hashString } from '../game/math.js';

/** Port of the original rockGeo: fractal displacement, craters and a non-uniform base shape. */
function rockGeo(seed) {
  const r = mulberry32(seed);
  const g = new THREE.SphereGeometry(1, 16, 12);
  const p = g.attributes.position.array;
  const ph = [0, 1, 2, 3].map(() => r() * 6.28), sc = [0.72 + r() * 0.5, 0.65 + r() * 0.5, 0.72 + r() * 0.5];
  const cr = [0, 1, 2, 3, 4, 5].map(() => { const v = [r() - 0.5, r() - 0.5, r() - 0.5], l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l, 0.28 + r() * 0.3, 0.3 + r() * 0.3]; });
  let sum = 0;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    let d = 1 + 0.16 * Math.sin(x * 2.1 + ph[0]) * Math.cos(y * 2.7 + ph[1]) + 0.1 * Math.sin(z * 4.3 + x * 3.1 + ph[2]) + 0.04 * Math.sin(x * 9 + y * 7 + z * 8 + ph[3]);
    for (const c of cr) { const a = Math.acos(Math.max(-1, Math.min(1, x * c[0] + y * c[1] + z * c[2]))); if (a < c[3]) { const q = 1 - a / c[3]; d -= c[4] * 0.35 * q * q; } }
    p[i] = x * d * sc[0]; p[i + 1] = y * d * sc[1]; p[i + 2] = z * d * sc[2];
    sum += Math.hypot(p[i], p[i + 1], p[i + 2]);
  }
  g.computeVertexNormals();
  g.userData.meanR = sum / (p.length / 3);
  return g;
}

// rock, iron-rich, system colour, ice, metal (the original's five materials) as instance tints
const TINTS = [0x4a4540, 0x7a5c44, null, 0xbfe3f2, 0x8b8f96];

export class AsteroidField {
  constructor() {
    this.group = new THREE.Group();
    this.rocks = [];
    this.meshes = [];
    this.material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0.15, envMapIntensity: 0.35 });
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
  }

  clear() {
    for (const m of this.meshes) { this.group.remove(m); m.geometry.dispose(); m.dispose(); }
    this.meshes = [];
    this.rocks = [];
  }

  /** Scatter rocks for a system inside the arena, keeping the spawn lane clear. */
  build(sys, arenaRadius) {
    this.clear();
    const hs = hashString(sys.id);
    const rnd = mulberry32(hs);
    const shapes = [11, 23, 37, 41, 59].map((k) => rockGeo(k + hs));
    const total = Math.min(170, Math.round((sys.asteroidCount || 50) * 2.2));
    const perShape = shapes.map(() => []);
    for (let i = 0, tries = 0; i < total && tries < total * 10; tries++) {
      const ang = rnd() * Math.PI * 2, dist = 90 + Math.pow(rnd(), 0.8) * (arenaRadius * 0.85);
      const x = Math.cos(ang) * dist, y = (rnd() - 0.5) * 220, z = Math.sin(ang) * dist;
      const big = rnd() < 0.12;
      const sz = big ? 14 + rnd() * 18 : 2 + Math.pow(rnd(), 2.2) * 9;
      const shape = Math.floor(rnd() * shapes.length);
      const sc = [sz * (0.8 + rnd() * 0.5), sz * (0.7 + rnd() * 0.5), sz];
      const radius = shapes[shape].userData.meanR * (sc[0] + sc[1] + sc[2]) / 3 * 1.02;
      if (Math.hypot(x, y, z - 150) < radius + 70) continue; // player spawn lane
      if (this.rocks.some((o) => Math.hypot(o.pos.x - x, o.pos.y - y, o.pos.z - z) < o.radius + radius + 4)) continue;
      const m = rnd();
      const tint = TINTS[m < 0.32 ? 0 : m < 0.57 ? 1 : m < 0.76 ? 2 : m < 0.9 ? 3 : 4] ?? (sys.asteroidColor || 0x64748b);
      const rock = {
        pos: new THREE.Vector3(x, y, z), scale: new THREE.Vector3(...sc), radius,
        rot: new THREE.Euler(rnd() * 3, rnd() * 3, rnd() * 3), spin: new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(0.4),
        vel: new THREE.Vector3((rnd() - 0.5) * 2, (rnd() - 0.5) * 0.6, (rnd() - 0.5) * 2),
        hp: Math.round(radius * radius * 1.6 + 20), alive: true, shape, index: perShape[shape].length,
        color: new THREE.Color(tint).multiplyScalar(0.8 + rnd() * 0.4), big
      };
      perShape[shape].push(rock);
      this.rocks.push(rock);
      i++;
    }
    shapes.forEach((geo, s) => {
      const list = perShape[s];
      const mesh = new THREE.InstancedMesh(geo, this.material, Math.max(1, list.length));
      mesh.count = list.length;
      list.forEach((rock) => mesh.setColorAt(rock.index, rock.color));
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.userData.rocks = list;
      this.meshes.push(mesh);
      this.group.add(mesh);
    });
    this.update(0);
    for (const m of this.meshes) m.frustumCulled = false; // the field fills the arena; per-rock culling is not worth it
  }

  update(dt) {
    for (const mesh of this.meshes) {
      const list = mesh.userData.rocks;
      for (const r of list) {
        if (r.alive) {
          r.pos.addScaledVector(r.vel, dt);
          r.rot.x += r.spin.x * dt; r.rot.y += r.spin.y * dt; r.rot.z += r.spin.z * dt;
          this._q.setFromEuler(r.rot);
          this._m.compose(r.pos, this._q, r.scale);
        } else {
          this._m.makeScale(0, 0, 0);
        }
        mesh.setMatrixAt(r.index, this._m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** Returns true when the rock broke apart. */
  damage(rock, amount) {
    if (!rock.alive) return false;
    rock.hp -= amount;
    if (rock.hp <= 0) { rock.alive = false; return true; }
    return false;
  }
}
