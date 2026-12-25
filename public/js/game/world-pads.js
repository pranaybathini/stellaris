// Numbered landing pads of the Thalassa IV bases (pure data and math, no THREE, unit-tested under Node).
//
// Base frame (metres): origin on the planet's sphere at the base's lat/lon, +y the surface normal, -z the base
// heading (the direction a landing ship faces), +x to its right. Ships approach a pad from +z.
// A pad: { id 'AZ-3', number 3, x, z (centre in the base frame), deck (height of the deck above the sphere), radius }.
// `radius` is the scoring radius; the sim uses the deck as flat ground
// within 1.6 radii of the centre (flight.js setPadTarget).

export const PAD_RADIUS = 23;
export const PAD_PREFIX = { nerath: 'NP', valkor: 'VK', erebus: 'EB', azure: 'AZ', kharon: 'KH' };

/** Azure Deep Port: four hexagonal pads on piles over the sea, decks 18 m above the water, 70 m apart. */
export const AZURE = { deck: 18, spacing: 70, hexR: 31, count: 4, atcPad: 3 };

/** Pad list for a base record (BASES entry). Generic bases: two ground pads on the apron, 1 m slab. */
export function padLayout(b) {
  const pre = PAD_PREFIX[b.id] || b.id.slice(0, 2).toUpperCase();
  if (b.id === 'azure') {
    return Array.from({ length: AZURE.count }, (_, i) => ({
      id: `${pre}-${i + 1}`, number: i + 1, x: (i - (AZURE.count - 1) / 2) * AZURE.spacing, z: 0, deck: AZURE.deck, radius: PAD_RADIUS,
    }));
  }
  const [pw, pl] = b.pad, r = Math.min(30, Math.min(pw, pl) / 2), off = pw / 2 + 8;
  return [-1, 1].map((s, i) => ({ id: `${pre}-${i + 1}`, number: i + 1, x: s * off, z: 0, deck: 1.0, radius: Math.max(PAD_RADIUS, r), size: [pw, pl] }));
}

/** The pad tower assigns by default (Azure Approach: pad 3), as an index into the base's pads. */
export function atcPadIndex(b) {
  const pads = b.pads || padLayout(b), n = b.atcPad || 1;
  const i = pads.findIndex((p) => p.number === n);
  return i >= 0 ? i : 0;
}

/** Rotate v by unit quaternion q (plain objects). */
export function qrot(out, q, v) {
  const tx = 2 * (q.y * v.z - q.z * v.y), ty = 2 * (q.z * v.x - q.x * v.z), tz = 2 * (q.x * v.y - q.y * v.x);
  out.x = v.x + q.w * tx + q.y * tz - q.z * ty; out.y = v.y + q.w * ty + q.z * tx - q.x * tz; out.z = v.z + q.w * tz + q.x * ty - q.y * tx;
  return out;
}

const _v = { x: 0, y: 0, z: 0 };
/**
 * A pad in the sim frame. base: { pos (metres, base origin on the sphere), q (base frame quaternion) }.
 * Writes out.pos (deck centre), out.normal, out.heading, out.right; returns out.
 */
export function padToSim(out, base, pad) {
  _v.x = pad.x; _v.y = pad.deck; _v.z = pad.z; qrot(out.pos, base.q, _v);
  out.pos.x += base.pos.x; out.pos.y += base.pos.y; out.pos.z += base.pos.z;
  _v.x = 0; _v.y = 1; _v.z = 0; qrot(out.normal, base.q, _v);
  _v.x = 0; _v.y = 0; _v.z = -1; qrot(out.heading, base.q, _v);
  _v.x = 1; _v.y = 0; _v.z = 0; qrot(out.right, base.q, _v);
  out.radius = pad.radius; out.deck = pad.deck; out.number = pad.number; out.id = pad.id;
  return out;
}

/** Height above the deck plane and lateral distance from the pad centre for a point p (sim metres). */
export function padRelative(simPad, p) {
  const n = simPad.normal, rx = p.x - simPad.pos.x, ry = p.y - simPad.pos.y, rz = p.z - simPad.pos.z;
  const h = rx * n.x + ry * n.y + rz * n.z;
  return { h, lateral: Math.sqrt(Math.max(0, rx * rx + ry * ry + rz * rz - h * h)) };
}

/** PAPI: 4 lights, outer (lowest setting) to inner, white when the eye is above their angle: on the 9° slope 2 white, 2 red. */
export function papiLights(elevDeg, glideDeg = 9) {
  return [-0.5, -0.17, 0.17, 0.5].map((d) => elevDeg > glideDeg + d);
}
