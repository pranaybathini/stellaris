// Pure lighting helpers (no WebGL, no DOM): blackbody colour, exposure adaptation, the per-frame lighting
// record the renderer consumes. Units: sunlit white paint = 1.0 before exposure.

/** Space ambient: 0.012 x key in cool #9FB4D8 (linear). */
export const AMBIENT_FRACTION = 0.012;
export const AMBIENT_TINT = [0.3467, 0.4564, 0.6867];   // #9FB4D8 linearised (pow 2.2)
export const MAX_POINT_LIGHTS = 6;

/**
 * Approximate blackbody colour (Tanner Helland fit) as sRGB components in 0..1. T in kelvin, clamped to 1000-600000.
 * @returns {[number, number, number]}
 */
export function kelvinToSrgb(T) {
  const t = Math.min(6000, Math.max(10, (Number(T) || 5772) / 100));
  let r, g, b;
  if (t <= 66) { r = 255; g = 99.4708025861 * Math.log(t) - 161.1195681661; }
  else { r = 329.698727446 * Math.pow(t - 60, -0.1332047592); g = 288.1221695283 * Math.pow(t - 60, -0.0755148492); }
  if (t >= 66) b = 255; else if (t <= 19) b = 0; else b = 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const c = (v) => Math.min(1, Math.max(0, v / 255));
  return [c(r), c(g), c(b)];
}

const lin = (c) => (c > 0 ? Math.pow(c, 2.2) : 0);
export const luminance = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/**
 * Linear light colour for a star of temperature T with unit luminance. `saturation` (0..1) blends from white:
 * the eye white-balances to its sun, so a light at full blackbody saturation tints every white hull.
 */
export function starLightColor(T, saturation = 0.35) {
  const s = kelvinToSrgb(T).map(lin);
  const L = luminance(s) || 1;
  const n = s.map((v) => v / L);
  return n.map((v) => 1 + (v - 1) * saturation);
}

/**
 * Exposure targets (linear multipliers) per context.
 * Blend: about 1.2 s to settle, opening up at most 1.5 EV/s, closing down at most 3 EV/s.
 */
export const EXPOSURE = {
  deepSpace: 1.8,
  nearStar: 0.55,
  daySide: 0.8,
  atmosphereDay: 0.9,
  night: 2.4,
  hangar: 1.2,
  hyperspace: 1.0,
};
export const EXPOSURE_TAU = 0.4;          // s; 1 - e^(-1.2/0.4) = 95 % settled after 1.2 s
export const EXPOSURE_OPEN_EV_S = 1.5;
export const EXPOSURE_CLOSE_EV_S = 3.0;

/** One adaptation step in EV space. Returns the new linear exposure. dt <= 0 or a bad value keeps the current one. */
export function adaptExposure(current, target, dt) {
  const cur = Number.isFinite(current) && current > 0 ? current : target;
  if (!(Number.isFinite(target) && target > 0)) return cur;
  if (!(dt > 0)) return cur;
  const ev = Math.log2(cur), tev = Math.log2(target);
  let step = (tev - ev) * (1 - Math.exp(-dt / EXPOSURE_TAU));
  step = Math.min(EXPOSURE_OPEN_EV_S * dt, Math.max(-EXPOSURE_CLOSE_EV_S * dt, step));
  return Math.pow(2, ev + step);
}

/**
 * Mix exposure targets in EV space by weight. entries: [[exposure, weight], ...]. Weights need not sum to 1.
 */
export function blendExposure(entries) {
  let w = 0, ev = 0;
  for (const [e, k] of entries) if (k > 0 && e > 0) { ev += Math.log2(e) * k; w += k; }
  return w > 0 ? Math.pow(2, ev / w) : EXPOSURE.deepSpace;
}

/** Sun intensity from the star's distance relative to a reference distance (1/d^2, clamped 0.6-1.6). */
export function sunIntensity(d, dRef) {
  if (!(d > 0) || !(dRef > 0)) return 1;
  return Math.min(1.6, Math.max(0.6, (dRef * dRef) / (d * d)));
}

/**
 * Planet-shine strength: 0.25 x solid-angle fraction x lit phase, capped at 0.15.
 * d: distance from the planet centre, R: radius, phase: 0 (night side faces you) .. 1 (full).
 */
export function planetShine(d, R, phase) {
  if (!(d > R) || !(R > 0)) return d > 0 && R > 0 ? 0.15 * Math.max(0, Math.min(1, phase)) : 0;
  const sinT = R / d, frac = 1 - Math.sqrt(1 - sinT * sinT);   // (1 - cos theta): solid angle / 2 pi
  return Math.min(0.15, 0.25 * frac * 4 * Math.max(0, Math.min(1, phase)));
}

/**
 * Fraction of a star's disc hidden by a sphere, seen from point p. Soft penumbra from the star's angular size.
 * All arguments are [x, y, z] arrays except radii. Returns 0 (fully lit) .. 1 (fully eclipsed).
 */
export function eclipseFraction(p, star, starR, occ, occR) {
  const sx = star[0] - p[0], sy = star[1] - p[1], sz = star[2] - p[2];
  const sd = Math.hypot(sx, sy, sz); if (!(sd > 0)) return 0;
  const ox = occ[0] - p[0], oy = occ[1] - p[1], oz = occ[2] - p[2];
  const od = Math.hypot(ox, oy, oz); if (!(od > occR)) return od > 0 ? 1 : 0;
  if (od > sd) return 0;
  const cosSep = (sx * ox + sy * oy + sz * oz) / (sd * od);
  const sep = Math.acos(Math.max(-1, Math.min(1, cosSep)));
  const aStar = Math.asin(Math.min(1, starR / sd)), aOcc = Math.asin(Math.min(1, occR / od));
  if (sep >= aStar + aOcc) return 0;
  if (sep <= aOcc - aStar) return 1;
  const x = (aStar + aOcc - sep) / (2 * aStar + 1e-12);
  const s = Math.max(0, Math.min(1, x));
  return s * s * (3 - 2 * s);
}

/** A fresh lighting record (what game/lighting.js hands to renderer.setLighting). */
export function createLighting() {
  return {
    sunPos: [0.5, 0.7, -0.5, 0],    // xyz: position (w 1) or direction to the light (w 0)
    sunColor: [1, 1, 1],            // linear, intensity folded in
    sunRadius: 0,                   // world radius of the star disc (soft eclipse); 0 for a directional light
    ambient: [AMBIENT_FRACTION * AMBIENT_TINT[0], AMBIENT_FRACTION * AMBIENT_TINT[1], AMBIENT_FRACTION * AMBIENT_TINT[2]],
    envAxis: [0, 1, 0], envUp: [0, 0, 0], envHorizon: [0, 0, 0], envDown: [0, 0, 0],
    fillDir: [0, -1, 0], fillColor: [0, 0, 0],
    occluder: [0, 0, 0, 0],
    points: [],                     // { pos:[x,y,z], range, color:[r,g,b], dir:[x,y,z]|null, cosOuter }
    bandAxis: [0, 0, 1], bandOrigin: [0, 0, 0], bandColor: [0, 0, 0],
    clearColor: null,               // [r,g,b] sRGB 0..1, or null to keep scene.background
    starFade: 1, streakGain: 1, aberration: 0, travelDir: [0, 0, -1],
  };
}
