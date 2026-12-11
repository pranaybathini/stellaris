// Materials shared by ships and effects.
import * as THREE from 'three';

/**
 * PBR hull material with the original simulator's livery decals (racing stripes, chevron, wingtip
 * trim, squadron band) and micro panel seams, evaluated in ship space.
 */
export function createHullMaterial({ color, accent, secondary, metalness, roughness, decal }) {
  const mat = new THREE.MeshStandardMaterial({ color, metalness, roughness });
  const uniforms = {
    uAccent: { value: new THREE.Color(accent) },
    uSecondary: { value: new THREE.Color(secondary) },
    uDecal: { value: decal }
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjPos;\nuniform vec3 uAccent;\nuniform vec3 uSecondary;\nuniform int uDecal;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 lp = vObjPos;
        vec3 baseCol = diffuseColor.rgb;
        if (uDecal == 1) {
          float s = step(0.18, abs(lp.x)) * (1.0 - step(0.34, abs(lp.x)));
          baseCol = mix(baseCol, uAccent, s * 0.85);
        } else if (uDecal == 2) {
          float k = abs(lp.x) * 0.8 - lp.z * 0.35;
          float chev = step(k, 0.25) * step(-0.25, k);
          baseCol = mix(baseCol, uAccent, chev * 0.9);
        } else if (uDecal == 3) {
          baseCol = mix(baseCol, uAccent, step(1.6, abs(lp.x)) * 0.9);
        } else if (uDecal == 4) {
          baseCol = mix(baseCol, uSecondary, step(0.35, lp.x) * step(lp.x, 1.05) * 0.95);
        }
        float seam = smoothstep(0.48, 0.5, abs(fract(lp.z * 1.5) - 0.5));
        baseCol *= (1.0 - seam * 0.14);
        diffuseColor.rgb = baseCol;`);
  };
  mat.customProgramCacheKey = () => 'hull';
  mat.userData.uniforms = uniforms;
  return mat;
}

/** Engine exhaust: hot white core fading to the plasma colour and out along the plume. */
export function createPlumeMaterial(color, exhaustType = 'plasma') {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uIntensity: { value: 1 },
      uTime: { value: 0 },
      uPulse: { value: exhaustType === 'antimatter' ? 1 : 0 }
    },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      varying float vFres;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normal);
        vFres = abs(dot(n, normalize(-mv.xyz)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uTime;
      uniform float uPulse;
      varying vec2 vUv;
      varying float vFres;
      void main() {
        float along = 1.0 - vUv.y;               // 1 at the nozzle, 0 at the tip
        float flicker = 0.85 + 0.15 * sin(uTime * 41.0 + vUv.y * 20.0);
        float pulse = mix(1.0, 0.6 + 0.4 * sin(vUv.y * 30.0 - uTime * 30.0), uPulse);
        float core = pow(along, 2.2) * pow(vFres, 1.5);
        vec3 col = mix(uColor, vec3(1.0), core * 0.7) * (1.2 + 2.2 * core) * uIntensity * flicker * pulse;
        float a = pow(along, 1.3) * (0.35 + 0.65 * vFres);
        gl_FragColor = vec4(col * a, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
}

/** Soft additive glow sprite texture, generated once. */
let glowTex = null;
export function glowTexture() {
  if (glowTex) return glowTex;
  const s = 128, c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.2, 'rgba(255,255,255,0.65)');
  grd.addColorStop(0.5, 'rgba(255,255,255,0.15)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}
