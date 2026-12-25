// World kit: shared geometry, materials and builders for structures authored in metres.
// A metre group is drawn at 1/METERS_PER_RENDER_UNIT, so children use real dimensions.
import { THREE } from '../engine/three.js';

export const M_PER_U = 100, U_PER_M = 1 / M_PER_U;

const geoCache = new Map();
const memo = (key, make) => { let g = geoCache.get(key); if (!g) { g = make(); geoCache.set(key, g); } return g; };
// Unit-sized primitives, scaled per part, so every station shares a handful of GPU buffers.
export const G = {
  box: () => memo('box', () => new THREE.BoxGeometry(1, 1, 1)),
  cyl: (seg = 16) => memo('cyl' + seg, () => new THREE.CylinderGeometry(1, 1, 1, seg)),
  hex: () => memo('hex', () => new THREE.CylinderGeometry(1, 1, 1, 6)),
  cone: (seg = 16) => memo('cone' + seg, () => new THREE.ConeGeometry(1, 1, seg)),
  sph: (seg = 10) => memo('sph' + seg, () => new THREE.SphereGeometry(1, seg, Math.max(6, seg - 2))),
  torus: (r, tube, a = 8, b = 48) => memo(`tor${r},${tube},${a},${b}`, () => new THREE.TorusGeometry(r, tube, a, b)),
};

export function metreGroup() { const g = new THREE.Group(); g.scale.set(U_PER_M, U_PER_M, U_PER_M); return g; }

/** Add a mesh: p position, s scale, r Euler rotation (all metres / radians, parent space). */
export function part(parent, geo, mat, p, s, r) {
  const m = new THREE.Mesh(geo, mat);
  if (p) m.position.set(p[0], p[1], p[2]);
  if (s) m.scale.set(s[0], s[1], s[2]);
  if (r) m.rotation.set(r[0], r[1], r[2]);
  parent.add(m);
  return m;
}
/** Box of full size (w, h, d) centred at p. */
export const box = (parent, mat, p, w, h, d, r) => part(parent, G.box(), mat, p, [w, h, d], r);
/** Cylinder along local Y of radius rad and height h; pass r to lay it along another axis. */
export const cyl = (parent, mat, p, rad, h, r, seg) => part(parent, G.cyl(seg), mat, p, [rad, h, rad], r);

const mat = (o) => new THREE.Material(o);
/** Palette (sRGB authored, linear emissive). Shared by every structure. */
let _pal = null;
export function palette() {
  if (_pal) return _pal;
  _pal = {
    primer: mat({ color: 0x5b6066, metalness: 0.55, roughness: 0.6 }),
    hullWhite: mat({ color: 0xd8d5cc, metalness: 0.15, roughness: 0.55 }),
    composite: mat({ color: 0x2c2f33, metalness: 0.2, roughness: 0.7 }),
    graphite: mat({ color: 0x3a3d42, metalness: 0.5, roughness: 0.5 }),
    radiator: mat({ color: 0xe9ebec, metalness: 0.05, roughness: 0.8 }),
    solar: mat({ color: 0x1a2740, metalness: 0.4, roughness: 0.25 }),
    tank: mat({ color: 0xb8b2a6, metalness: 0.3, roughness: 0.6 }),
    concrete: mat({ color: 0x9aa0a6, metalness: 0.05, roughness: 0.9 }),
    deck: mat({ color: 0x3b3f45, metalness: 0.1, roughness: 0.85 }),
    yellow: mat({ color: 0xc9a227, metalness: 0.1, roughness: 0.6 }),
    black: mat({ color: 0x15171a, metalness: 0.1, roughness: 0.8 }),
    paint: mat({ color: 0xe8e6e0, metalness: 0.05, roughness: 0.7 }),
    rust: mat({ color: 0x8a4b2e, metalness: 0.35, roughness: 0.75 }),
    blue: mat({ color: 0x2f4f6e, metalness: 0.35, roughness: 0.6 }),
    grey: mat({ color: 0x7d8288, metalness: 0.35, roughness: 0.6 }),
    water: mat({ color: 0x0b5f8c, metalness: 0.4, roughness: 0.2 }),
    foam: mat({ color: 0xeef3f5, metalness: 0, roughness: 0.9 }),
    glass: mat({ color: 0x1b2a36, metalness: 0.6, roughness: 0.1, emissive: 0xddebff, emissiveStrength: 0.3 }),
    windowWarm: mat({ color: 0x2a2018, emissive: 0xffd9a8, emissiveStrength: 0.4 }),
    windowCool: mat({ color: 0x1a2028, emissive: 0xddebff, emissiveStrength: 0.3 }),
    workLight: mat({ color: 0x3a3025, emissive: 0xffc98a, emissiveStrength: 1.6 }),
    flood: mat({ color: 0x404040, emissive: 0xfff1dc, emissiveStrength: 1.2 }),
    screen: mat({ color: 0x0a1a20, emissive: 0x5fd7ee, emissiveStrength: 0.4 }),
  };
  return _pal;
}

/** A light material owned by one animated lamp (its strength or colour changes per frame). */
export function lamp(color, strength = 2) { return mat({ color: 0x111111, emissive: color, emissiveStrength: strength, metalness: 0, roughness: 1 }); }

// Seven-segment glyphs painted flat on a deck (x right, z toward the reader is +z, so the glyph's top is -z).
const SEG = { a: [0, 0.5, 1, 0], b: [0.5, 0.25, 0, 1], c: [0.5, -0.25, 0, 1], d: [0, -0.5, 1, 0], e: [-0.5, -0.25, 0, 1], f: [-0.5, 0.25, 0, 1], g: [0, 0, 1, 0] };
const GLYPH = {
  0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg',
  A: 'abcefg', Z: 'abged', '-': 'g', R: 'eg', ' ': '',
};
/** Paint `text` on a horizontal deck at height y, centred on (x, z), glyph height h. Returns the glyph group. */
export function deckText(parent, text, m, x, y, z, h, rotY = 0) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = rotY; parent.add(g);
  const w = h * 0.55, t = h * 0.13, step = w + h * 0.35, x0 = -(text.length - 1) * step / 2;
  [...String(text)].forEach((ch, i) => {
    for (const s of GLYPH[ch] || '') {
      const [u, v, horiz] = SEG[s];
      box(g, m, [x0 + i * step + u * w, 0, -v * h], horiz ? w + t : t, 0.08, horiz ? t : h * 0.5 + t);
    }
  });
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
// Box colliders in a structure's local frame (metres). Pure data, used by world-collide.js.
/** Box collider: centre c, half extents h, optional yaw (about +y) / roll (about +z) in radians. */
export function boxCollider(c, h, { yaw = 0, roll = 0 } = {}) {
  // rows are the box axes expressed in the structure frame: R = Rz(roll)·Ry(yaw)
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cr = Math.cos(roll), sr = Math.sin(roll);
  const ax = [cr * cy, sr * cy, -sy], ay = [-sr, cr, 0], az = [cr * sy, sr * sy, cy];
  return { c: c.slice(), h: h.slice(), ax, ay, az };
}
