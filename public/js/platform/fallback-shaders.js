// Fallback mesh shaders. Colour literals are wrapped in SRGB() (linear workflow): the renderer
// assembles these through engine/shaders/common.js, which defines SRGB() and tone-maps the result.
//
// Small, robust GLSL ES 1.00 versions of the six modes of the full mesh shader
// (engine/shaders/mesh.js). Use them when the full
// shader fails to compile/link, when the frame probe reports blank frames, or on the Low preset.
//
// They run on WebGL1 and WebGL2, on devices without fragment highp, and contain no data-dependent
// loops, no dynamic indexing and no unguarded pow/sqrt/normalize/division.
//
// ------------------------------------------------------------------------------------------------
// UNIFORM / ATTRIBUTE CONTRACT (same names and types as the full mesh shader, so the
// renderer looks them up by name unchanged)
//
// Attributes:   vec3 aPosition, vec3 aNormal, vec2 aUv
// Vertex stage: mat4 uModelWorld, mat4 uView, mat4 uProj,
//               vec3 uCameraPos, vec3 uPointLightPos, vec3 uTC, vec3 uTP
//               (the original declared uCameraPos, uPointLightPos, uTC and uTP in the fragment
//               stage. Here everything that involves large world-space values is done in the
//               vertex stage, which is always highp, and only small normalised values are passed
//               on. A uniform used in both stages must have the same precision in GLSL ES 1.00,
//               so these are deliberately declared in the vertex stage only.)
// Fragment:     vec3  uSunDir, uSunColor, uPointLightColor, uColor, uSecondaryColor, uAccentColor,
//                     uEmissive, uAtmoCol
//               float uPointLightIntensity, uEmissiveIntensity, uMetalness, uRoughness, uOpacity,
//                     uSeed, uTime, uAtmoK, uAtmoDens, uHyperIntensity
//               int   uShaderMode (unified-lite program only), uDecalPattern, uPlanetType
// Lighting: uSunDir is the key light direction from the mesh origin and uKeyLit its lit fraction
//               after the eclipse by the dominant body, both computed per mesh on the CPU (cheaper than
//               per vertex, and exact enough for ship-sized meshes). uAmbient is the flat space ambient.
//               uPointLightPos/Color/Intensity carry the renderer's summed local lights (hangar work lights).
// Not used:     vec3 uBases[5], vec2 uTRot (Thalassa's regional terrain). gl.uniform*() with the
//               null location getUniformLocation returns for them is a no-op in WebGL, so the
//               renderer may keep setting them.
//
// Modes (uShaderMode): 0 hull/architecture, 1 planet or star (uPlanetType 0 rocky, 1 ocean,
// 2 gas giant, 3 star, 4 Thalassa), 2 ring, 3 hyperspace tunnel, 4 hangar floor, 5 atmosphere shell.
// Blending, depth state and draw order stay as the renderer sets them for the original shader.
// ------------------------------------------------------------------------------------------------

export const MODE_IDS = { hull: 0, planet: 1, ring: 2, tunnel: 3, floor: 4, atmosphere: 5 };
export const MODE_NAMES = ['hull', 'planet', 'ring', 'tunnel', 'floor', 'atmosphere'];

export const UNIFORM_CONTRACT = {
  attributes: ['aPosition', 'aNormal', 'aUv'],
  vertexUniforms: ['uModelWorld', 'uView', 'uProj', 'uCameraPos', 'uPointLightPos', 'uTC', 'uTP'],
  fragmentUniforms: ['uSunDir', 'uKeyLit', 'uSunColor', 'uAmbient', 'uPointLightColor', 'uPointLightIntensity', 'uShaderMode', 'uColor', 'uSecondaryColor', 'uAccentColor', 'uEmissive', 'uEmissiveIntensity', 'uMetalness', 'uRoughness', 'uOpacity', 'uDecalPattern', 'uPlanetType', 'uSeed', 'uTime', 'uAtmoK', 'uAtmoDens', 'uAtmoCol', 'uHyperIntensity'],
  unused: ['uBases', 'uTRot'],
};

export const FALLBACK_VS = `
attribute vec3 aPosition;
attribute vec3 aNormal;
attribute vec2 aUv;
uniform mat4 uModelWorld;
uniform mat4 uView;
uniform mat4 uProj;
uniform vec3 uCameraPos;
uniform vec3 uPointLightPos;
uniform vec3 uTC;
uniform vec3 uTP;
varying vec3 vWorldPos;   // clamped to +-16000 so it stays exact enough in a mediump varying (hangar floor only)
varying vec3 vLocalPos;   // clamped likewise (hull decals, tunnel angle)
varying vec3 vNormal;     // world normal, normalised
varying vec3 vViewDir;    // fragment -> camera, normalised
varying vec3 vSphereN;    // normalize(aPosition): sphere direction for planets
varying vec3 vPlVec;      // fragment -> point light, length capped at 1000
varying vec4 vUvD;        // xy: uv, z: camera distance / 1000, w: 1.0 if camera is outside the atmosphere
void main() {
  vec4 wp = uModelWorld * vec4(aPosition, 1.0);
  vec3 toCam = uCameraPos - wp.xyz;
  float camD = length(toCam);
  vViewDir = toCam / max(camD, 0.001);
  vec3 n = mat3(uModelWorld[0].xyz, uModelWorld[1].xyz, uModelWorld[2].xyz) * aNormal;
  float nn = dot(n, n);
  vNormal = nn > 1.0e-20 ? n * inversesqrt(nn) : vec3(0.0, 1.0, 0.0);
  float pp = dot(aPosition, aPosition);
  vSphereN = pp > 1.0e-20 ? aPosition * inversesqrt(pp) : vec3(0.0, 1.0, 0.0);
  vec3 plv = uPointLightPos - wp.xyz;
  float pld = length(plv);
  vPlVec = pld > 0.001 ? plv * (min(pld, 1000.0) / pld) : vec3(0.0, 0.001, 0.0);
  vWorldPos = clamp(wp.xyz, vec3(-16000.0), vec3(16000.0));
  vLocalPos = clamp(aPosition, vec3(-16000.0), vec3(16000.0));
  float outside = length(uCameraPos - uTC) > uTP.x + uTP.y ? 1.0 : 0.0;
  vUvD = vec4(aUv, camD * 0.001, outside);
  gl_Position = uProj * uView * wp;
}
`;

const HEADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vNormal;
varying vec3 vViewDir;
varying vec3 vSphereN;
varying vec3 vPlVec;
varying vec4 vUvD;
uniform vec3 uSunDir;
uniform float uKeyLit;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform vec3 uPointLightColor;
uniform float uPointLightIntensity;
uniform vec3 uColor;
uniform vec3 uSecondaryColor;
uniform vec3 uAccentColor;
uniform vec3 uEmissive;
uniform float uEmissiveIntensity;
uniform float uMetalness;
uniform float uRoughness;
uniform float uOpacity;
uniform int uDecalPattern;
uniform int uPlanetType;
uniform float uSeed;
uniform float uTime;
uniform float uAtmoK;
uniform float uAtmoDens;
uniform vec3 uAtmoCol;
uniform float uHyperIntensity;

#ifndef SRGB
#define SRGB(c) pow(c, vec3(2.2))
#endif
const float EPS = 1.0e-4;
// NaN-safe helpers: never normalise a zero vector, never pow() a negative base.
vec3 nrm(vec3 v) { return v * inversesqrt(max(dot(v, v), EPS)); }
float powc(float x, float k) { return pow(clamp(x, 0.0, 1.0), k); }
float hash3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1.0, 0.0, 0.0)), f.x),
                 mix(hash3(i + vec3(0.0, 1.0, 0.0)), hash3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
             mix(mix(hash3(i + vec3(0.0, 0.0, 1.0)), hash3(i + vec3(1.0, 0.0, 1.0)), f.x),
                 mix(hash3(i + vec3(0.0, 1.0, 1.0)), hash3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}
`;

const FN = {
  hull: `
vec4 shadeHull() {
  vec3 N = nrm(vNormal);
  vec3 V = nrm(vViewDir);
  vec3 L = nrm(uSunDir);
  vec3 base = uColor;
  if (uDecalPattern == 1) {
    float s = step(0.18, abs(vLocalPos.x)) * (1.0 - step(0.34, abs(vLocalPos.x)));
    base = mix(base, uAccentColor, s * 0.85);
  } else if (uDecalPattern == 2) {
    float k = abs(vLocalPos.x) * 0.8 - vLocalPos.z * 0.35;
    base = mix(base, uAccentColor, step(k, 0.25) * step(-0.25, k) * 0.9);
  } else if (uDecalPattern == 3) {
    base = mix(base, uAccentColor, step(1.6, abs(vLocalPos.x)) * 0.9);
  } else if (uDecalPattern == 4) {
    base = mix(base, uSecondaryColor, step(0.35, vLocalPos.x) * step(vLocalPos.x, 1.05) * 0.95);
  }
  float shin = mix(96.0, 8.0, clamp(uRoughness, 0.05, 0.95));
  float NdotL = max(dot(N, L), 0.0) * uKeyLit;
  vec3 H = nrm(L + V);
  float F = 0.04 + 0.96 * powc(1.0 - max(dot(H, V), 0.0), 5.0);
  float spec = pow(max(dot(N, H), 0.0), shin) * (shin + 8.0) * 0.04;     // normalised Blinn-Phong
  vec3 F0 = mix(vec3(0.04), base, uMetalness);
  float pld = length(vPlVec);
  vec3 plDir = vPlVec / max(pld, EPS);
  float pq = min(pld, 1000.0);
  float att = uPointLightIntensity / (pq * pq + 0.25);
  float plDiff = max(dot(N, plDir), 0.0) * att;
  float plSpec = pow(max(dot(N, nrm(plDir + V)), 0.0), shin) * (shin + 8.0) * 0.04 * att;
  vec3 diff = base * (1.0 - uMetalness);
  vec3 col = diff * uAmbient * 3.0
           + (diff * NdotL + F0 * F * spec * NdotL) * uSunColor
           + (diff * plDiff + F0 * plSpec) * uPointLightColor
           + uEmissive * uEmissiveIntensity;
  return vec4(col, uOpacity);
}
`,
  planet: `
vec4 shadePlanet() {
  vec3 S = nrm(vSphereN);
  vec3 N = nrm(vNormal);
  vec3 V = nrm(vViewDir);
  vec3 L = nrm(uSunDir);
  float lat = S.y;
  vec2 lq = abs(S.x) + abs(S.z) < EPS ? vec2(1.0, 0.0) : S.xz;   // atan(0,0) is undefined at the poles
  float lon = atan(lq.y, lq.x);
  float n = vnoise(S * 3.0 + vec3(uSeed * 3.1, 0.0, uSeed));
  float n2 = vnoise(S * 7.0 + vec3(0.0, uSeed, 0.0));
  float m = 0.65 * n + 0.35 * n2;
  vec3 surf = mix(uColor, uSecondaryColor, smoothstep(0.35, 0.65, m));
  float wet = 0.0;
  if (uPlanetType == 3) {
    float mu = max(dot(N, V), 0.0);
    float limb = 1.0 - 0.6 * (1.0 - mu);                         // linear limb darkening
    vec3 tint = mix(vec3(1.0), uColor, 0.45 + 0.55 * (1.0 - mu));
    return vec4(tint * 26.0 * limb * limb * (0.92 + 0.16 * n), 1.0);
  } else if (uPlanetType == 1 || uPlanetType == 4) {
    float land = smoothstep(0.50, 0.54, m);
    wet = 1.0 - land;
    vec3 ocean = uPlanetType == 4 ? mix(SRGB(vec3(0.02, 0.09, 0.22)), SRGB(vec3(0.06, 0.38, 0.5)), smoothstep(0.35, 0.5, m)) : uColor;
    vec3 ground = uPlanetType == 4 ? mix(SRGB(vec3(0.27, 0.34, 0.2)), SRGB(vec3(0.52, 0.46, 0.36)), n2) : uSecondaryColor;
    surf = mix(ocean, ground, land);
    surf = mix(surf, SRGB(vec3(0.92, 0.95, 1.0)), smoothstep(0.82, 0.95, abs(lat)) * 0.85);
    float cl = vnoise(S * 5.0 + vec3(mod(uTime * 0.00008, 64.0), uSeed, 0.0));
    surf = mix(surf, SRGB(vec3(0.95, 0.98, 1.0)), smoothstep(0.6, 0.8, cl) * 0.55);
  } else if (uPlanetType == 2) {
    float bands = sin(lat * 18.0 + sin(lon * 3.0 + uSeed) * 0.35 + n * 3.0) * 0.5 + 0.5;
    surf = mix(uColor, uSecondaryColor, bands);
    surf = mix(surf, uAccentColor, smoothstep(0.7, 0.85, n2) * 0.35);
  } else {
    surf *= 0.8 + 0.35 * smoothstep(0.4, 0.6, n2);
    surf *= 0.92 + 0.08 * sin(lat * 40.0);
  }
  float NdotL = max(dot(N, L), 0.0) * uKeyLit;
  float dayNight = smoothstep(-0.15, 0.25, dot(N, L));
  float specK = uPlanetType == 1 || uPlanetType == 4 ? 0.45 * wet : 0.04;
  float spec = pow(max(dot(N, nrm(L + V)), 0.0), 48.0) * specK;
  vec3 col = (surf * NdotL + vec3(spec * dayNight)) * uSunColor + surf * uAmbient * 0.25;
  float haze = clamp((1.0 - exp(-vUvD.z * uAtmoDens * 1000.0)) * uAtmoK, 0.0, 1.0);
  col = mix(col, uAtmoCol * (0.55 + 0.45 * dayNight), haze);
  return vec4(col, uOpacity);
}
`,
  ring: `
vec4 shadeRing() {
  vec3 L = nrm(uSunDir);
  float r = vUvD.y;
  float edgeFade = smoothstep(0.0, 0.09, r) * smoothstep(1.0, 0.90, r);
  float bands = sin(r * 16.0 + uSeed * 2.0) * 0.5 + 0.5;
  float fine = sin(r * 36.0) * 0.5 + 0.5;
  float gap = smoothstep(0.015, 0.045, abs(r - 0.62));
  vec3 col = mix(uColor, uSecondaryColor, fine * 0.55);
  col = mix(SRGB(vec3(0.79, 0.76, 0.71)), SRGB(vec3(0.56, 0.54, 0.51)), fine) * 0.88 + col * 0.12;
  float lit = (0.15 + 0.85 * abs(L.y)) * uKeyLit;
  return vec4(col * lit * uSunColor + col * uAmbient, edgeFade * gap * (0.38 + 0.48 * bands) * uOpacity);
}
`,
  tunnel: `
vec4 shadeTunnel() {
  float t = mod(uTime, 6.2831853);   // every time frequency below is an integer, so wrapping is seamless
  vec2 q = dot(vLocalPos.xy, vLocalPos.xy) < EPS ? vec2(1.0, 0.0) : vLocalPos.xy;
  float ang = atan(q.y, q.x);
  float z = vUvD.y * 18.0 - t * 10.0;
  float w = sin(z * 0.5 + sin(ang * 3.0) * 1.5) * 0.5 + 0.5;
  float streaks = powc(sin(ang * 28.0 + w * 6.0) * 0.5 + 0.5, 4.0);
  float pulse = sin(vUvD.y * 40.0 - t * 24.0) * 0.5 + 0.5;
  // calm corridor: dark walls, faint filaments and slow bands of light (no neon)
  vec3 col = uColor * (0.035 + 0.09 * streaks + 0.22 * pulse * pulse * w) + uAccentColor * 0.06 * w;
  float edge = smoothstep(0.0, 0.18, vUvD.y) * smoothstep(1.0, 0.78, vUvD.y);
  float k = min(uHyperIntensity, 1.0);
  return vec4(col * k, edge * uOpacity * k);
}
`,
  floor: `
vec4 shadeFloor() {
  vec3 N = nrm(vNormal);
  vec3 V = nrm(vViewDir);
  vec2 grid = abs(fract(vWorldPos.xz * 0.25 - 0.5) - 0.5) / 0.02;
  float line = 1.0 - min(min(grid.x, grid.y), 1.0);
  float dist = length(vWorldPos.xz);
  float ring1 = smoothstep(0.18, 0.0, abs(dist - 8.2));
  float ring2 = smoothstep(0.12, 0.0, abs(dist - 11.5));
  float fade = exp(-dist * 0.045);
  float pld = length(vPlVec);
  vec3 pl = vPlVec / max(pld, EPS);
  float att = uPointLightIntensity / (pld * pld + 0.25);
  vec3 col = uColor * (uAmbient * 3.0 + max(dot(N, pl), 0.0) * att * uPointLightColor + max(dot(N, L), 0.0) * uKeyLit * uSunColor)
           * (1.0 - 0.15 * line * fade) * (1.0 - 0.2 * (ring1 + ring2) * fade);
  return vec4(col, uOpacity);
}
`,
  atmosphere: `
vec4 shadeAtmosphere() {
  vec3 N = nrm(vNormal);
  vec3 V = nrm(vViewDir);
  vec3 L = nrm(uSunDir);
  float facing = dot(N, V);
  bool outside = vUvD.w > 0.5;
  if (outside != (facing > 0.0)) discard;
  float edge = 1.0 - abs(facing);
  float day = smoothstep(-0.2, 0.3, dot(N, L));
  float a = outside ? powc(edge, 2.5) * 0.85 : 0.35 + 0.4 * powc(edge, 1.5);
  a *= 0.15 + 0.85 * day;
  if (a < 0.003) discard;
  vec3 col = mix(SRGB(vec3(0.30, 0.58, 1.0)), SRGB(vec3(1.0, 0.6, 0.35)), powc(edge, 6.0) * (1.0 - day) * 0.6);
  float kI = dot(uSunColor, vec3(0.2126, 0.7152, 0.0722));
  return vec4(col * (0.05 + 0.95 * day) * kI, clamp(a, 0.0, 1.0));
}
`,
};

const CALL = { hull: 'shadeHull()', planet: 'shadePlanet()', ring: 'shadeRing()', tunnel: 'shadeTunnel()', floor: 'shadeFloor()', atmosphere: 'shadeAtmosphere()' };

/**
 * Build a fragment shader. One mode -> a specialised program with no mode branch;
 * several modes -> a "unified lite" program that dispatches on uShaderMode like the original.
 * @param {string[]} modes   subset of MODE_NAMES
 * @param {{forceMediump?:boolean}} [opts]  forceMediump drops the highp branch (for testing the mediump path)
 */
export function buildFragmentShader(modes = MODE_NAMES, opts = {}) {
  const list = modes.filter((m) => FN[m]);
  if (!list.length) throw new Error('buildFragmentShader: no known modes in ' + JSON.stringify(modes));
  let src = HEADER;
  if (opts.forceMediump) src = src.replace(/#ifdef GL_FRAGMENT_PRECISION_HIGH[\s\S]*?#endif/, 'precision mediump float;');
  if (list.length > 1) src = src.replace('uniform int uDecalPattern;', 'uniform int uShaderMode;\nuniform int uDecalPattern;');
  src += list.map((m) => FN[m]).join('');
  if (list.length === 1) {
    src += `\nvoid main() { gl_FragColor = ${CALL[list[0]]}; }\n`;
  } else {
    const fallbackMode = list.includes('hull') ? 'hull' : list[0];
    const branches = list.filter((m) => m !== fallbackMode).map((m) => `if (uShaderMode == ${MODE_IDS[m]}) { gl_FragColor = ${CALL[m]}; return; }`);
    src += `\nvoid main() {\n  ${branches.join('\n  ')}\n  gl_FragColor = ${CALL[fallbackMode]};\n}\n`;
  }
  return src;
}

/** Drop-in replacement for the full mesh fragment shader (same uniforms, uShaderMode dispatch). */
export const FALLBACK_MESH_FS = buildFragmentShader(MODE_NAMES);

/** Specialised fragment shaders, one per mode. */
export const FALLBACK_FRAGMENTS = Object.fromEntries(MODE_NAMES.map((m) => [m, buildFragmentShader([m])]));

/** Ready-to-compile {vs, fs} pairs: the unified-lite program plus one per mode. */
export const FALLBACK_PROGRAMS = {
  unifiedLite: { vs: FALLBACK_VS, fs: FALLBACK_MESH_FS },
  ...Object.fromEntries(MODE_NAMES.map((m) => [m, { vs: FALLBACK_VS, fs: FALLBACK_FRAGMENTS[m] }])),
};

/** Program key for a material type as the renderer names them ('planet', 'ring', ...; anything else is hull). */
export function programForMaterialType(type) {
  return { planet: 'planet', ring: 'ring', tunnel: 'tunnel', floor: 'floor', atmosphere: 'atmosphere' }[type] || 'hull';
}
