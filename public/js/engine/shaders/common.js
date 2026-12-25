// Program assembly shared by every shader: GLSL ES 3.00 translation for WebGL2, logarithmic depth,
// and the colour pipeline (exposure -> AgX or Reinhard -> sRGB encode -> ordered dither).
//
// Source shaders stay plain GLSL ES 1.00 that write gl_FragColor. assembleProgram() wraps them:
//   - the shader's main() becomes stellarisMain(), and gl_FragColor becomes a private vec4;
//   - a new main() runs it, tone-maps the result and writes log depth;
//   - SRGB(c) is available to shaders for colour literals authored in sRGB.
// Shaders produce linear radiance. Material and light colours are linearised on the CPU.

/** Floating-point precision header that also works on GPUs without fragment highp. */
export const PRECISION = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

const STRIP_PRECISION = /^\s*precision\s+(highp|mediump|lowp)\s+float\s*;\s*$/gm;

/** AgX base look (polynomial fit, Benjamin Wrensch), sRGB conversions, ordered dither. */
export const COLOR_GLSL = `
#define SRGB(c) pow(c, vec3(2.2))
vec3 stAgxContrast(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
// Linear Rec.709 radiance -> linear display value in [0, 1].
vec3 stAgx(vec3 c) {
  const mat3 inset = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051,
                          0.0784335999999992, 0.878468636469772, 0.0784336,
                          0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  const mat3 outset = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438,
                           -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
                           -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  const float minEv = -12.47393;
  const float maxEv = 4.026069;
  c = inset * c;
  c = clamp(log2(max(c, vec3(1.0e-10))), minEv, maxEv);
  c = (c - minEv) / (maxEv - minEv);
  c = outset * stAgxContrast(c);
  return pow(clamp(c, 0.0, 1.0), vec3(2.2));
}
vec3 stLinearToSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
float stBayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float stBayer4(vec2 a) { return stBayer2(0.5 * a) * 0.25 + stBayer2(a); }
`;

/**
 * Wrap a vertex and a fragment shader into a complete program.
 * @param {{vs:string, fs:string, glsl3?:boolean, logDepth?:boolean, fragDepthExt?:boolean, defines?:object}} o
 *   glsl3: emit "#version 300 es" (WebGL2); logDepth: write log depth (needs glsl3 or fragDepthExt).
 * @returns {{vs:string, fs:string, logDepth:boolean}}
 */
export function assembleProgram({ vs, fs, glsl3 = false, logDepth = true, fragDepthExt = false, defines = {} }) {
  const useLog = !!logDepth && (glsl3 || fragDepthExt);
  const defs = Object.entries(defines).map(([k, v]) => `#define ${k} ${v}\n`).join('') + (useLog ? '#define ST_LOG_DEPTH 1\n' : '');

  const vsHead = glsl3
    ? '#version 300 es\n#define attribute in\n#define varying out\n'
    : '';
  const vsBody = String(vs).replace(/\bvoid\s+main\s*\(\s*(void)?\s*\)/, 'void stellarisVertMain()');
  const vsOut = `${vsHead}${defs}${vsBody}
#ifdef ST_LOG_DEPTH
varying float vStLogDepth;
#endif
void main() {
  stellarisVertMain();
#ifdef ST_LOG_DEPTH
  vStLogDepth = 1.0 + gl_Position.w;
#endif
}
`;

  const fsHead = glsl3
    ? '#version 300 es\n#define varying in\n'
    : (useLog ? '#extension GL_EXT_frag_depth : enable\n' : '');
  const fsBody = String(fs)
    .replace(STRIP_PRECISION, '')
    .replace(/\bgl_FragColor\b/g, 'stColor')
    .replace(/\bvoid\s+main\s*\(\s*(void)?\s*\)/, 'void stellarisMain()');
  const depthOut = glsl3 ? 'gl_FragDepth' : 'gl_FragDepthEXT';
  const colorOut = glsl3 ? 'stOutColor' : 'gl_FragColor';
  const fsOut = `${fsHead}${PRECISION}${glsl3 ? 'out vec4 stOutColor;\n' : ''}${defs}${COLOR_GLSL}
uniform float uExposure;
uniform float uToneMode;   // 0: AgX, 1: Reinhard (additive passes, so stacked layers cannot pass 1.0)
#ifdef ST_LOG_DEPTH
uniform float uLogDepthFC; // 2 / log2(far + 1)
varying float vStLogDepth;
#endif
vec4 stColor;
${fsBody}
void main() {
  stColor = vec4(0.0, 0.0, 0.0, 1.0);
  stellarisMain();
  vec3 hdr = max(stColor.rgb, vec3(0.0)) * uExposure;
  vec3 lin = uToneMode > 0.5 ? hdr / (1.0 + hdr) : stAgx(hdr);
  vec3 disp = stLinearToSrgb(lin) + (stBayer4(gl_FragCoord.xy) - 0.46875) / 255.0;
  ${colorOut} = vec4(clamp(disp, 0.0, 1.0), clamp(stColor.a, 0.0, 1.0));
#ifdef ST_LOG_DEPTH
  ${depthOut} = log2(max(vStLogDepth, 1.0e-6)) * uLogDepthFC * 0.5;
#endif
}
`;
  return { vs: vsOut, fs: fsOut, logDepth: useLog };
}

/** uLogDepthFC for a camera far plane (matches the vertex varying 1 + w). */
export function logDepthFC(far) {
  const f = Number(far) > 0 ? Number(far) : 1e6;
  return 2.0 / Math.log2(f + 1.0);
}

/** sRGB byte/float colour component (0..1) to linear, the same pow 2.2 curve as SRGB() in GLSL. */
export function srgbToLinear(c) { return c > 0 ? Math.pow(c, 2.2) : 0; }
