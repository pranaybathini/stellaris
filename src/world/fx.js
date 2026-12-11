// Space dust for a sense of speed, and the hyperspace tunnel. Both are animated entirely on the GPU:
// the CPU only updates a handful of uniforms per frame (the original rewrote ~1,900 line vertices).
import * as THREE from 'three';
import { mulberry32 } from '../game/math.js';

const BOX = 160;

export class SpaceDust {
  constructor(count = 1800) {
    const rnd = mulberry32(99);
    const pos = new Float32Array(count * 3), seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos.set([(rnd() - 0.5) * BOX, (rnd() - 0.5) * BOX, (rnd() - 0.5) * BOX], i * 3);
      seed[i] = rnd();
    }
    // Points for the motes, plus a second copy as line segments that stretch with velocity.
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.uniforms = {
      uCam: { value: new THREE.Vector3() },
      uVel: { value: new THREE.Vector3() },
      uStretch: { value: 0 },
      uPixel: { value: 1 },
      uColor: { value: new THREE.Color(0x9fdcff) }
    };
    const wrap = /* glsl */`
      uniform vec3 uCam; uniform vec3 uVel; uniform float uStretch; uniform float uPixel;
      vec3 wrapPos(vec3 p) { return mod(p - uCam + ${(BOX / 2).toFixed(1)}, ${BOX.toFixed(1)}) - ${(BOX / 2).toFixed(1)} + uCam; }`;
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: wrap + /* glsl */`
        attribute float seed; varying float vA;
        void main() {
          vec3 p = wrapPos(position);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float d = length(p - uCam);
          vA = smoothstep(${(BOX / 2).toFixed(1)}, 20.0, d) * (0.35 + 0.65 * seed);
          gl_PointSize = clamp(90.0 / -mv.z, 1.0, 5.0) * uPixel;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uColor; varying float vA;
        void main() { float a = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5)); gl_FragColor = vec4(uColor * a * vA * 0.7, 1.0); }`
    }));
    const lpos = new Float32Array(count * 6), tail = new Float32Array(count * 2), lseed = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      lpos.set([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], i * 6);
      tail[i * 2 + 1] = 1;
      lseed[i * 2] = lseed[i * 2 + 1] = seed[i];
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(lpos, 3));
    lg.setAttribute('tail', new THREE.BufferAttribute(tail, 1));
    lg.setAttribute('seed', new THREE.BufferAttribute(lseed, 1));
    this.lines = new THREE.LineSegments(lg, new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: wrap + /* glsl */`
        attribute float tail; attribute float seed; varying float vA;
        void main() {
          vec3 p = wrapPos(position) - uVel * tail * uStretch * (0.6 + seed);
          float d = length(p - uCam);
          vA = smoothstep(${(BOX / 2).toFixed(1)}, 10.0, d) * (1.0 - tail) * min(uStretch * 8.0, 1.0);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uColor; varying float vA;
        void main() { gl_FragColor = vec4(uColor * vA * 0.9, 1.0); }`
    }));
    for (const o of [this.points, this.lines]) o.frustumCulled = false;
    this.group = new THREE.Group();
    this.group.add(this.points, this.lines);
  }

  update(camPos, vel, speedFactor, pixelRatio) {
    this.uniforms.uCam.value.copy(camPos);
    this.uniforms.uVel.value.copy(vel);
    this.uniforms.uStretch.value = speedFactor;
    this.uniforms.uPixel.value = pixelRatio;
  }
}

/** The original tunnel shader plus GPU streak filaments. Lives in camera space. */
export class Hyperspace {
  constructor() {
    this.group = new THREE.Group();
    this.uniforms = {
      uTime: { value: 0 }, uIntensity: { value: 0 }, uSpeed: { value: 0 },
      uColor: { value: new THREE.Color(0x0055ff) }, uAccent: { value: new THREE.Color(0x00e5ff) }
    };
    this.tunnelUniforms = { ...this.uniforms, uIntensity: { value: 0 } };
    const tunnel = new THREE.Mesh(new THREE.CylinderGeometry(26, 18, 420, 48, 1, true), new THREE.ShaderMaterial({
      uniforms: this.tunnelUniforms, side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        varying vec3 vLocal; varying vec2 vUv;
        void main() { vLocal = position; vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        uniform float uTime, uIntensity; uniform vec3 uColor, uAccent; varying vec3 vLocal; varying vec2 vUv;
        float hash(vec3 p) { p = fract(p * 0.3183099 + .1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float noise(vec3 x) { vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z); }
        float fbm(vec3 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.05; a *= 0.5; } return v; }
        void main() {
          float angle = atan(vLocal.z, vLocal.x);
          float z = vUv.y * 18.0 + uTime * 9.5;
          float n1 = fbm(vec3(cos(angle) * 3.0, sin(angle) * 3.0, z * 0.35));
          float streaks = pow(max(0.0, sin(angle * 28.0 + n1 * 8.0) * 0.5 + 0.5), 4.0);
          float pulse = sin(vUv.y * 40.0 + uTime * 24.0) * 0.5 + 0.5;
          vec3 c1 = mix(uColor, uAccent, n1);
          vec3 col = c1 * (0.35 + streaks * 1.6 + pulse * 0.45) + vec3(0.8, 0.96, 1.0) * pow(streaks * pulse, 2.0);
          float edge = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.78, vUv.y);
          gl_FragColor = vec4(col * edge * 0.85 * uIntensity, 1.0);
        }`
    }));
    tunnel.rotation.x = Math.PI / 2;
    tunnel.frustumCulled = false;
    this.tunnel = tunnel;

    // Streak filaments: two vertices per streak, positions computed from a seed and time.
    const count = 950, rnd = mulberry32(7);
    const pos = new Float32Array(count * 6), data = new Float32Array(count * 8);
    for (let i = 0; i < count; i++) {
      const a = rnd() * Math.PI * 2, r = 4.5 + Math.pow(rnd(), 1.3) * 85;
      const z0 = rnd() * 320, sp = 0.65 + rnd() * 0.9, cyan = rnd() > 0.25 ? 1 : 0;
      for (let k = 0; k < 2; k++) {
        pos.set([Math.cos(a) * r, Math.sin(a) * r, 0], (i * 2 + k) * 3);
        data.set([z0, sp, k, cyan], (i * 2 + k) * 4);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('data', new THREE.BufferAttribute(data, 4));
    const streaks = new THREE.LineSegments(g, new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        attribute vec4 data; uniform float uTime, uSpeed, uIntensity; varying vec3 vC;
        void main() {
          float z = mod(data.x + uTime * 120.0 * uSpeed * data.y, 320.0) - 260.0;
          float len = (6.0 + 90.0 * uSpeed) * data.y;
          vec3 p = vec3(position.xy, z - data.z * len);
          vec3 head = data.w > 0.5 ? vec3(0.45, 0.92, 1.0) : vec3(0.85, 0.96, 1.0);
          vC = mix(head, head * vec3(0.15, 0.35, 0.65), data.z) * uIntensity;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */`varying vec3 vC; void main() { gl_FragColor = vec4(vC, 1.0); }`
    }));
    streaks.frustumCulled = false;
    this.streaks = streaks;
    this.group.add(tunnel, streaks);
    this.group.visible = false;
  }

  /** intensity 0..1 for the streaks, tunnel 0..1 for the corridor, speed 0..1. */
  update(t, streakIntensity, tunnelIntensity, speed) {
    this.group.visible = streakIntensity > 0.01 || tunnelIntensity > 0.01;
    this.uniforms.uTime.value = t;
    this.uniforms.uSpeed.value = speed;
    this.uniforms.uIntensity.value = streakIntensity;
    this.tunnel.visible = tunnelIntensity > 0.01;
    this.tunnelUniforms.uIntensity.value = tunnelIntensity;
  }
}
