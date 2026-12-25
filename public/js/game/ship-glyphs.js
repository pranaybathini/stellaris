// Painted text as geometry (the engine has no textures yet): a 5x7 bitmap font merged into one mesh per decal.
import { toGeometry } from './ship-geometry.js';

// Rows top to bottom, 5 bits each (bit 4 = leftmost column).
const FONT = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [28, 18, 17, 17, 17, 18, 28],
  E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17], N: [17, 17, 25, 21, 19, 17, 17], O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 21, 10], X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 17, 10, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
  0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31], 3: [31, 2, 4, 2, 1, 17, 14],
  4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14], 6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8],
  8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 2, 12],
  '-': [0, 0, 0, 31, 0, 0, 0], '·': [0, 0, 0, 4, 0, 0, 0], '.': [0, 0, 0, 0, 0, 0, 4], "'": [4, 4, 8, 0, 0, 0, 0], ' ': [0, 0, 0, 0, 0, 0, 0],
};

/** Width of a string in glyph cells (6 columns per character, the last spacing column dropped). */
export function textCells(text) { return Math.max(0, String(text).length * 6 - 1); }

/**
 * Text lying on a plane. origin = centre of the text block; right/up = unit vectors along the surface;
 * normal = outward surface normal (the text is lifted 1 cm along it). height = cap height in metres.
 */
export function textGeometry(text, { origin, right, up, normal, height, lift = 0.012 }) {
  const str = String(text).toUpperCase();
  const px = height / 7, w = textCells(str) * px;
  const pos = [], nrm = [], idx = [];
  const P = (cx, cy) => [
    origin[0] + right[0] * cx + up[0] * cy + normal[0] * lift,
    origin[1] + right[1] * cx + up[1] * cy + normal[1] * lift,
    origin[2] + right[2] * cx + up[2] * cy + normal[2] * lift,
  ];
  let col0 = 0;
  for (const ch of str) {
    const rows = FONT[ch] || FONT[' '];
    for (let r = 0; r < 7; r++) {
      let c = 0;
      while (c < 5) {
        if (!(rows[r] & (16 >> c))) { c++; continue; }
        let c2 = c;
        while (c2 + 1 < 5 && (rows[r] & (16 >> (c2 + 1)))) c2++;
        const x0 = (col0 + c) * px - w / 2, x1 = (col0 + c2 + 1) * px - w / 2;
        const y1 = height / 2 - r * px, y0 = y1 - px;
        const o = pos.length / 3;
        pos.push(...P(x0, y0), ...P(x1, y0), ...P(x1, y1), ...P(x0, y1));
        for (let k = 0; k < 4; k++) nrm.push(normal[0], normal[1], normal[2]);
        idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
        c = c2 + 1;
      }
    }
    col0 += 6;
  }
  if (!pos.length) return null;
  return toGeometry(pos, nrm, idx);
}

/** Decal on both sides of a vertical surface at x = ±xSide (port side reads correctly from port). */
export function sideText(text, { x, y, z, height, flipX = true, single = 0 }) {
  const out = [];
  for (const s of single ? [single] : [1, -1]) {
    // A reader standing at +x faces -x, so their right is -z (toward the nose); on the port side it is +z.
    const right = s > 0 ? [0, 0, -1] : [0, 0, 1];
    const g = textGeometry(text, { origin: [flipX ? s * x : x, y, z], right, up: [0, 1, 0], normal: [s, 0, 0], height });
    if (g) out.push(g);
  }
  return out;
}
