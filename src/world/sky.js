// The backdrop of a star system: nebula, stars, the system's suns, planets and rings.
// It is drawn by a rotation-only camera, so it never needs huge world coordinates, and the nebula is
// rendered once into a cubemap (also used for ship reflections) instead of every frame.
import * as THREE from 'three';
import { glowTexture } from './materials.js';
import { mulberry32, hashString } from '../game/math.js';

const SKY_K = 60; // original system units -> sky units (only angular size matters)

const NOISE = /* glsl */`
  float hash(vec3 p) { p = fract(p * 0.3183099 + .1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.05; a *= 0.5; } return v; }
`;

function nebulaMaterial(sys) {
  const bg = new THREE.Color(sys.bgColor);
  const sun = new THREE.Color(sys.sunColor);
  const accent = new THREE.Color(sys.planets[0] ? sys.planets[0].accent : 0x00e5ff);
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uBg: { value: bg }, uSun: { value: sun }, uAccent: { value: accent },
      uSunDir: { value: new THREE.Vector3(...sys.sunDir).normalize() },
      uSeed: { value: (hashString(sys.id) % 1000) / 97 }
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform vec3 uBg, uSun, uAccent, uSunDir; uniform float uSeed; varying vec3 vDir;
      ${NOISE}
      void main() {
        vec3 d = normalize(vDir);
        vec3 q = d * 2.2 + vec3(uSeed);
        float warp = fbm(q * 1.3);
        float n = fbm(q + warp * 1.6);
        float n2 = fbm(q * 3.1 - warp);
        float band = exp(-pow(dot(d, normalize(vec3(0.3, 1.0, 0.2))) * 2.4, 2.0)); // a galactic plane
        vec3 col = uBg * 1.6 + vec3(0.004, 0.006, 0.012);
        col += mix(uAccent, uSun, n2) * pow(n, 3.2) * 0.55 * (0.4 + band);
        col += uSun * pow(max(n2 - 0.35, 0.0), 2.0) * 0.35 * band;
        col += vec3(0.7, 0.8, 1.0) * pow(fbm(q * 9.0), 6.0) * band * 0.25;
        float s = max(dot(d, uSunDir), 0.0);
        col += uSun * (pow(s, 64.0) * 0.6 + pow(s, 6.0) * 0.08);
        gl_FragColor = vec4(col, 1.0);
      }`
  });
}

function planetMaterial(pl, sunDir, isStar) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(pl.color) },
      uSecondary: { value: new THREE.Color(pl.secondary ?? pl.color) },
      uAccent: { value: new THREE.Color(pl.accent ?? pl.color) },
      uType: { value: isStar ? 3 : pl.type },
      uSeed: { value: pl.seed || 1.5 },
      uTime: { value: 0 },
      uSunDir: { value: sunDir }
    },
    vertexShader: /* glsl */`
      varying vec3 vLocal; varying vec3 vN; varying vec3 vView;
      void main() {
        vLocal = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vView = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor, uSecondary, uAccent, uSunDir; uniform int uType; uniform float uSeed, uTime;
      varying vec3 vLocal; varying vec3 vN; varying vec3 vView;
      ${NOISE}
      void main() {
        vec3 N = normalize(vN), V = normalize(vView), L = normalize(uSunDir);
        vec3 s = normalize(vLocal);
        float n = fbm(s * 3.8 + vec3(uSeed * 3.1, 0.0, uSeed));
        float n2 = fbm(s * 9.5 - vec3(uTime * 0.004, uSeed, 0.0));
        vec3 surf = mix(uColor, uSecondary, smoothstep(0.32, 0.68, n));
        if (uType == 3) {
          float flare = fbm(s * 6.0 + vec3(uTime * 0.4));
          float rim = pow(1.0 - max(0.0, dot(N, V)), 2.2);
          vec3 c = mix(uColor, vec3(1.0, 0.98, 0.92), flare * 0.7) + uAccent * rim * 1.4;
          gl_FragColor = vec4(c * 2.2, 1.0);
          return;
        }
        if (uType == 1) {
          float land = smoothstep(0.47, 0.52, n);
          vec3 ocean = mix(uColor * 0.55, mix(uColor, vec3(0.2, 0.55, 0.7), 0.45), smoothstep(0.3, 0.5, n));
          vec3 ground = mix(uSecondary * 0.8, vec3(0.45, 0.40, 0.30), smoothstep(0.55, 0.75, n));
          surf = mix(ocean, ground, land);
          surf = mix(surf, vec3(0.95, 0.98, 1.0), smoothstep(0.52, 0.76, n2) * 0.65);
        } else if (uType == 2) {
          float bands = sin(s.y * 18.0 + n * 4.5) * 0.5 + 0.5;
          float fine = sin(s.y * 52.0 + n2 * 3.0) * 0.5 + 0.5;
          surf = mix(uColor, uSecondary, bands);
          surf = mix(surf, uAccent, smoothstep(0.65, 0.85, n2) * 0.45) * (0.9 + 0.12 * fine);
        } else {
          float craters = smoothstep(0.4, 0.6, n2);
          surf = mix(surf * 0.72, surf * 1.15, craters);
        }
        float NdotL = max(0.0, dot(N, L));
        float day = smoothstep(-0.15, 0.25, dot(N, L));
        vec3 H = normalize(L + V);
        float spec = pow(max(0.0, dot(N, H)), 32.0) * (uType == 1 ? 0.55 : 0.12);
        float rim = pow(1.0 - max(0.0, dot(N, V)), 3.2);
        vec3 c = surf * (0.03 + 0.97 * NdotL) + vec3(spec * day) + uAccent * rim * (0.25 + 0.75 * day);
        gl_FragColor = vec4(c, 1.0);
      }`
  });
}

function ringMaterial(ring, seed, sunDir) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(ring.color) }, uSecondary: { value: new THREE.Color(ring.sec) },
      uSeed: { value: seed }, uSunDir: { value: sunDir }, uInner: { value: ring.inner * SKY_K }, uOuter: { value: ring.outer * SKY_K }
    },
    vertexShader: /* glsl */`
      varying float vR;
      void main() { vR = length(position.xy); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor, uSecondary, uSunDir; uniform float uSeed, uInner, uOuter; varying float vR;
      void main() {
        float r = (vR - uInner) / (uOuter - uInner);
        float edge = smoothstep(0.0, 0.09, r) * smoothstep(1.0, 0.9, r);
        float bands = sin(r * 16.0 + uSeed * 2.0) * 0.5 + 0.5;
        float fine = sin(r * 36.0) * 0.5 + 0.5;
        float gap = smoothstep(0.015, 0.045, abs(r - 0.62));
        vec3 col = mix(uColor, uSecondary, fine * 0.55) * max(0.35, uSunDir.y * 0.5 + 0.5);
        gl_FragColor = vec4(col, edge * gap * (0.38 + 0.48 * bands) * 0.82);
      }`
  });
}

function starPoints(count, seed) {
  const rnd = mulberry32(seed);
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3), size = new Float32Array(count);
  const palette = [[0.65, 0.82, 1], [0.92, 0.96, 1], [1, 0.95, 0.82], [1, 0.8, 0.58], [1, 0.62, 0.52]];
  for (let i = 0; i < count; i++) {
    // Uniform on the sphere, with a denser band like the original's galactic plane.
    let z = rnd() * 2 - 1, a = rnd() * Math.PI * 2;
    if (rnd() < 0.35) z *= 0.18;
    const r = Math.sqrt(1 - z * z), R = 90000;
    pos.set([Math.cos(a) * r * R, z * R, Math.sin(a) * r * R], i * 3);
    const c = palette[Math.floor(rnd() * palette.length)], b = 0.5 + rnd() * 0.5;
    col.set([c[0] * b, c[1] * b, c[2] * b], i * 3);
    size[i] = 1 + Math.pow(rnd(), 4) * 3.4;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: { uPixel: { value: 1 } },
    vertexShader: /* glsl */`
      attribute float size; attribute vec3 color; uniform float uPixel; varying vec3 vColor;
      void main() { vColor = color; gl_PointSize = size * uPixel; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      varying vec3 vColor;
      void main() { vec2 p = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.1, length(p)); gl_FragColor = vec4(vColor * 1.6 * a, 1.0); }`,
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  pts.renderOrder = -1;
  return pts;
}

export class Sky {
  constructor(renderer) {
    this.r = renderer;
    this.group = new THREE.Group();
    this.r.skyScene.add(this.group);
    this.cube = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.cubeCamera = new THREE.CubeCamera(1, 100, this.cube);
    this.pmrem = new THREE.PMREMGenerator(this.r.renderer);
    this.envRT = null;
    this.timed = [];
    this.system = null;
  }

  load(sys) {
    this.system = sys;
    for (const c of [...this.group.children]) {
      this.group.remove(c);
      c.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material !== this.sharedGlow) o.material.dispose(); });
    }
    this.timed = [];
    const sunDir = new THREE.Vector3(...sys.sunDir).normalize();
    this.sunDir = sunDir;

    // 1. Nebula baked into a cubemap: background and image-based lighting from one render.
    const bake = new THREE.Scene();
    const neb = new THREE.Mesh(new THREE.SphereGeometry(50, 64, 32), nebulaMaterial(sys));
    bake.add(neb);
    this.cubeCamera.update(this.r.renderer, bake);
    neb.geometry.dispose(); neb.material.dispose();
    this.r.skyScene.background = this.cube.texture;
    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromCubemap(this.cube.texture);
    this.r.scene.environment = this.envRT.texture;
    this.r.scene.environmentIntensity = 0.9;

    // 2. Stars.
    this.stars = starPoints(6500, hashString(sys.id));
    this.group.add(this.stars);

    // 3. Suns with a soft glow.
    for (const st of sys.stars) {
      const mat = planetMaterial({ color: st.color, accent: st.accent, seed: 1.5 }, sunDir, true);
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(st.radius * SKY_K, 48, 32), mat);
      mesh.position.set(...st.pos.map((v) => v * SKY_K));
      this.group.add(mesh);
      this.timed.push(mat);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: new THREE.Color(st.color).lerp(new THREE.Color(0xffffff), 0.4), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.85 }));
      glow.scale.setScalar(st.radius * SKY_K * 6);
      glow.position.copy(mesh.position);
      this.group.add(glow);
    }

    // 4. Planets and rings.
    for (const pl of sys.planets) {
      const mat = planetMaterial(pl, sunDir, false);
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(pl.radius * SKY_K, 64, 48), mat);
      mesh.position.set(...pl.pos.map((v) => v * SKY_K));
      this.group.add(mesh);
      this.timed.push(mat);
      if (pl.rings) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(pl.rings.inner * SKY_K, pl.rings.outer * SKY_K, 128, 1), ringMaterial(pl.rings, pl.seed || 2, sunDir));
        ring.rotation.order = 'YXZ';
        ring.rotation.x = pl.rings.tilt || 0.35;
        ring.rotation.z = 0.2;
        ring.position.copy(mesh.position);
        this.group.add(ring);
      }
    }
  }

  /** Closest celestial body to show in the HUD. */
  update(t, pixelRatio) {
    for (const m of this.timed) m.uniforms.uTime.value = t;
    if (this.stars) this.stars.material.uniforms.uPixel.value = pixelRatio;
  }
}
