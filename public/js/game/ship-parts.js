// Reusable hull parts for the class builders: station lofts, fins, ribs, hatches, decals and test targets.
import { THREE } from '../engine/three.js';
import { FlatBuilder, box, lathe, loft, merge, mesh, prism, section, toGeometry, wingPanel } from './ship-geometry.js';
import { textGeometry } from './ship-glyphs.js';

/** Builder context: a group in metres plus collected system descriptors. */
export function hullContext(mats, cfg, cls) {
  const g = new THREE.Group();
  return {
    g, mats, cfg, cls,
    engines: [], rcs: { quads: [], k: 1 }, nav: {}, navK: 1, gear: { legs: [], k: 1 }, eye: [0, 0, 0], extras: {},
    hide: [], // meshes the cockpit camera hides (glass, and any own-hull mesh that encloses the eye)
    add(geo, mat, t, noBounds) { const m = mesh(geo, mat, t || {}, noBounds); g.add(m); return m; },
  };
}

/** Loft through stations [z, halfWidth, top, bottom, chamfer?] with 8-point (flat) or superellipse (smooth) sections. */
export function stationHull(stations, { smooth = false, segs = 8, chamfer = 0.35 } = {}) {
  const rings = stations.map(([z, w, top, bot, ch]) => section(z, w, top, bot, ch ?? chamfer, 0, smooth ? segs : 8));
  return loft(rings, { smooth });
}

/** Six-point faceted section (flat diamond-hex), used for the Phantom. */
export function hexRing(z, w, top, bot, inner = 0.42, mid = 0) {
  const wi = w * inner;
  return [[w, mid, z], [wi, top, z], [-wi, top, z], [-w, mid, z], [-wi, bot, z], [wi, bot, z]];
}

/**
 * Fin from a planform in (h, z) where h runs from root (0) to tip, rotated so h points along angle `a` from +x toward +y.
 * root = [x, y] where the fin meets the hull. Returns geometry (thickness tapers from tRoot to tTip).
 */
export function finGeometry(planform, root, a, tRoot, tTip) {
  const g = wingPanel(planform, tRoot, tTip, 0, false);
  return merge([[g, { p: [root[0], root[1], 0], r: [0, 0, a] }]]);
}

/** Point on a fin surface (for decals): h along the fin, z along the body, side = outward normal sign. */
export function finFrame(root, a, h, z, side, lift) {
  const dir = [Math.cos(a), Math.sin(a), 0];
  const n = [Math.sin(a) * side, -Math.cos(a) * side, 0];
  return { origin: [root[0] + dir[0] * h + n[0] * lift, root[1] + dir[1] * h + n[1] * lift, z], up: dir, normal: n };
}

/** Text decal on a fin face. The reader faces the face, so their right is -z for a +x-facing face. */
export function finText(text, root, a, h, z, side, height, halfThick) {
  const f = finFrame(root, a, h, z, side, halfThick);
  const right = f.normal[0] >= 0 ? [0, 0, -1] : [0, 0, 1];
  return textGeometry(text, { origin: f.origin, right, up: f.up, normal: f.normal, height });
}

/** Parallel ribs (radiator fins, armour ribbing) merged into one geometry. */
export function ribs(count, size, start, step) {
  const parts = [];
  for (let i = 0; i < count; i++) parts.push([box(...size), { p: [start[0] + step[0] * i, start[1] + step[1] * i, start[2] + step[2] * i] }]);
  return merge(parts);
}

/** Rectangular hatch outline (4 thin strips) on a surface facing +y or -y (sign), merged. */
export function hatchOutline(cx, y, cz, w, l, t = 0.04) {
  return merge([
    [box(w, t, t), { p: [cx, y, cz - l / 2] }], [box(w, t, t), { p: [cx, y, cz + l / 2] }],
    [box(t, t, l), { p: [cx - w / 2, y, cz] }], [box(t, t, l), { p: [cx + w / 2, y, cz] }],
  ]);
}

/**
 * Black/white quadrant photogrammetry targets (2x2 checker) on planes. targets = [{ origin, right, up, normal, size }].
 * Returns { black, white } geometries.
 */
export function checkerTargets(targets) {
  const acc = { black: [[], [], []], white: [[], [], []] };
  for (const t of targets) {
    const s = t.size / 2;
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      const key = (i + j) % 2 ? 'white' : 'black';
      const [pos, nrm, idx] = acc[key];
      const x0 = (i - 1) * s, y0 = (j - 1) * s;
      const P = (x, y) => [0, 1, 2].map((k) => t.origin[k] + t.right[k] * x + t.up[k] * y + t.normal[k] * 0.015);
      const o = pos.length / 3;
      pos.push(...P(x0, y0), ...P(x0 + s, y0), ...P(x0 + s, y0 + s), ...P(x0, y0 + s));
      for (let q = 0; q < 4; q++) nrm.push(...t.normal);
      idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
  }
  return { black: toGeometry(...acc.black), white: toGeometry(...acc.white) };
}

/** Alternating hazard chevron segments along a closed rectangle loop (around an engine block). */
export function hazardFrame(cx, cy, z, w, h, depth, seg) {
  const yellow = [], black = [];
  const edges = [
    [[cx - w / 2, cy + h / 2], [cx + w / 2, cy + h / 2]], [[cx + w / 2, cy + h / 2], [cx + w / 2, cy - h / 2]],
    [[cx + w / 2, cy - h / 2], [cx - w / 2, cy - h / 2]], [[cx - w / 2, cy - h / 2], [cx - w / 2, cy + h / 2]],
  ];
  let k = 0;
  for (const [a, b] of edges) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(len / seg));
    const horizontal = Math.abs(b[1] - a[1]) < 1e-6;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
      const g = horizontal ? box(len / n, 0.06, depth) : box(0.06, len / n, depth);
      (k++ % 2 ? black : yellow).push([g, { p: [x + (horizontal ? 0 : Math.sign(x - cx) * 0.03), y + (horizontal ? Math.sign(y - cy) * 0.03 : 0), z] }]);
    }
  }
  return { yellow: merge(yellow), black: merge(black) };
}

/**
 * Canopy frame on an ellipsoid canopy (centre cx, cy, cz, radii rx, ry, rz): hoops at fractions of rz (+ is aft),
 * an optional centre spine, and optional sill rails where the bubble meets the fuselage (y = cy + sillY * ry).
 * Bubble canopies use sills and an aft hoop only, so nothing crosses the pilot's forward view.
 */
export function canopyFrame(cx, cy, cz, rx, ry, rz, hoops = [0.15, -0.35], { spine = true, sills = false, sillY = 0 } = {}) {
  const parts = [];
  if (spine) parts.push([box(0.05, 0.05, rz * 1.7), { p: [cx, cy + ry * 0.98, cz] }]);
  for (const f of hoops) {
    const z = cz + f * rz, k = Math.sqrt(Math.max(0, 1 - f * f));
    parts.push([new THREE.TorusGeometry(1, 0.035 / Math.max(rx, ry), 6, 20), { p: [cx, cy, z], s: [rx * k * 1.01, ry * k * 1.01, 1] }]);
  }
  if (sills) {
    const k0 = Math.sqrt(Math.max(0, 1 - sillY * sillY)), pts = [];
    for (let i = 0; i <= 10; i++) {
      const f = -0.92 + (1.84 * i) / 10, kx = Math.sqrt(Math.max(0, 1 - f * f)) * k0;
      pts.push([rx * kx * 1.01, cy + sillY * ry, cz + f * rz]);
    }
    for (const s of [-1, 1]) for (let i = 0; i < pts.length - 1; i++) {
      parts.push([beam([cx + s * pts[i][0], pts[i][1], pts[i][2]], [cx + s * pts[i + 1][0], pts[i + 1][1], pts[i + 1][2]], 0.05), {}]);
    }
  }
  return merge(parts);
}

/** Simple tapered pod/tank along z (front radius rf, back rb). */
export function pod(r, len, segs = 14) {
  return lathe([[0.001, -len / 2], [r * 0.7, -len / 2 + r * 0.6], [r, -len / 4], [r, len / 4], [r * 0.6, len / 2 - r * 0.3], [0.001, len / 2]], segs);
}

/** Flat quad strip decal (painted band) laid on a wing top: planform corners at height y. */
export function wingBand(pts, y) {
  return prism(pts.map(([x, z]) => [x, z, y + 0.012, y - 0.004]));
}

/** Square-section beam of side w between points a and b. */
export function beam(a, b, w = 0.05) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d) || 1, n = d.map((q) => q / L);
  const ref = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let u = [n[1] * ref[2] - n[2] * ref[1], n[2] * ref[0] - n[0] * ref[2], n[0] * ref[1] - n[1] * ref[0]];
  const ul = Math.hypot(...u); u = u.map((q) => q / ul);
  const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const h = w / 2, P = (o, su, sv) => [0, 1, 2].map((k) => o[k] + u[k] * su * h + v[k] * sv * h);
  const A = [P(a, 1, 1), P(a, -1, 1), P(a, -1, -1), P(a, 1, -1)], B = [P(b, 1, 1), P(b, -1, 1), P(b, -1, -1), P(b, 1, -1)];
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], fb = new FlatBuilder();
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; fb.quad(A[i], A[j], B[j], B[i], mid); }
  fb.quad(A[0], A[1], A[2], A[3], mid).quad(B[0], B[1], B[2], B[3], mid);
  return fb.build();
}

/** Window mullions along a lofted glass shape: beams along ring vertex `lines` and around ring `hoops`. */
export function paneFrame(rings, { lines = [], hoops = [], skip = [], w = 0.06 } = {}) {
  const parts = [];
  for (const j of lines) for (let i = 0; i < rings.length - 1; i++) parts.push([beam(rings[i][j], rings[i + 1][j], w), {}]);
  for (const i of hoops) {
    const r = rings[i];
    for (let j = 0; j < r.length; j++) if (!skip.includes(j)) parts.push([beam(r[j], r[(j + 1) % r.length], w), {}]);
  }
  return merge(parts);
}

/** Faceted glass cab from 8-point flat sections [z, halfW, top, bot, chamfer]; returns { geo, rings }. */
export function glassCab(stations) {
  const rings = stations.map(([z, w, top, bot, ch]) => section(z, w, top, bot, ch ?? 0.4, 0, 8));
  return { geo: loft(rings, { smooth: false }), rings };
}

/**
 * Cockpit interior seen from the eye: a dark glare-shield coaming with a dim instrument strip and two display tiles.
 * Its far edge sits 30 degrees below the line of sight, so from the eye it fills only the bottom tenth of the view.
 */
export function instrumentPanel(c, eye, { width = 0.9, drop = 0.3, k = 1 } = {}) {
  const [x, y, z] = eye, d = drop * k, depth = 0.2 * k, far = d * 1.73, zc = z - far + depth / 2, yc = y - d - 0.04 * k;
  c.add(box(width * k, 0.08 * k, depth), c.mats.hazardK, { p: [x, yc, zc] });                                   // coaming
  c.add(box(width * 0.85 * k, 0.012 * k, 0.025 * k), c.mats.screen, { p: [x, yc + 0.045 * k, zc + depth * 0.4] }); // glow strip
  for (const s of [-1, 1]) {
    c.add(box(0.16 * k, 0.01 * k, 0.1 * k), c.mats.screen, { p: [x + s * width * 0.28 * k, yc + 0.045 * k, zc - depth * 0.1] });
  }
}

export { box, lathe, loft, merge, prism, section, wingPanel };
