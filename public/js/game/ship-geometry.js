// Custom geometry for ship hulls: flat-shaded polygons, lofts, lathes, wings and merged parts.
// All sizes are in metres. Body frame: +x right, +y up, -z forward (nose at -z).
import { THREE } from '../engine/three.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Wrap raw arrays into an engine BufferGeometry (planar xz UVs). */
export function toGeometry(pos, nrm, idx) {
  if (pos.length / 3 > 65535) throw new Error('ship geometry exceeds 16-bit index range');
  const g = new THREE.BufferGeometry();
  g.positions = new Float32Array(pos);
  g.normals = new Float32Array(nrm);
  const uv = new Float32Array((pos.length / 3) * 2);
  for (let i = 0, j = 0; i < pos.length; i += 3, j += 2) { uv[j] = pos[i] * 0.25; uv[j + 1] = pos[i + 2] * 0.25; }
  g.uvs = uv;
  g.indices = new Uint16Array(idx);
  return g;
}

/** Flat-shaded triangle soup. Normals point away from `ref` when one is given. */
export class FlatBuilder {
  constructor() { this.pos = []; this.nrm = []; this.idx = []; }
  tri(a, b, c, ref) {
    let n = cross(sub(b, a), sub(c, a));
    if (Math.hypot(n[0], n[1], n[2]) < 1e-12) return this;
    n = norm(n);
    if (ref) {
      const ctr = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
      if (dot(n, sub(ctr, ref)) < 0) n = [-n[0], -n[1], -n[2]];
    }
    const o = this.pos.length / 3;
    this.pos.push(...a, ...b, ...c);
    this.nrm.push(...n, ...n, ...n);
    this.idx.push(o, o + 1, o + 2);
    return this;
  }
  /** Triangle with an explicit outward normal. */
  triN(a, b, c, n) {
    const o = this.pos.length / 3;
    this.pos.push(...a, ...b, ...c);
    this.nrm.push(...n, ...n, ...n);
    this.idx.push(o, o + 1, o + 2);
    return this;
  }
  quad(a, b, c, d, ref) { return this.tri(a, b, c, ref).tri(a, c, d, ref); }
  /** Planar-ish polygon (any simple outline), triangulated by ear clipping on its dominant plane. */
  poly(pts, ref) {
    for (const [i, j, k] of earClip(pts)) this.tri(pts[i], pts[j], pts[k], ref);
    return this;
  }
  build() { return toGeometry(this.pos, this.nrm, this.idx); }
}

// Ear clipping on the polygon's best-fit plane (drops the axis of the largest normal component).
function earClip(pts) {
  const n = pts.length;
  if (n < 3) return [];
  if (n === 3) return [[0, 1, 2]];
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
  const [u, v] = ax >= ay && ax >= az ? [1, 2] : ay >= az ? [2, 0] : [0, 1];
  const p2 = pts.map((p) => [p[u], p[v]]);
  let area = 0;
  for (let i = 0; i < n; i++) { const a = p2[i], b = p2[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
  const s = area >= 0 ? 1 : -1;
  const ring = [...Array(n).keys()], out = [];
  const cr = (a, b, c) => ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * s;
  const inside = (p, a, b, c) => cr(a, b, p) >= 0 && cr(b, c, p) >= 0 && cr(c, a, p) >= 0;
  let guard = 0;
  while (ring.length > 3 && guard++ < 4 * n * n) {
    let clipped = false;
    for (let i = 0; i < ring.length; i++) {
      const i0 = ring[(i + ring.length - 1) % ring.length], i1 = ring[i], i2 = ring[(i + 1) % ring.length];
      const a = p2[i0], b = p2[i1], c = p2[i2];
      if (cr(a, b, c) <= 1e-12) continue;
      let ok = true;
      for (const j of ring) {
        if (j === i0 || j === i1 || j === i2) continue;
        if (inside(p2[j], a, b, c)) { ok = false; break; }
      }
      if (!ok) continue;
      out.push([i0, i1, i2]); ring.splice(i, 1); clipped = true; break;
    }
    if (!clipped) break;
  }
  if (ring.length === 3) out.push([ring[0], ring[1], ring[2]]);
  else for (let i = 1; i < ring.length - 1; i++) out.push([ring[0], ring[i], ring[i + 1]]); // degenerate fallback
  return out;
}

/**
 * Loft through closed rings of equal point count. rings[i] = [[x,y,z], ...].
 * Normals point away from each ring's centroid (good for convex-ish sections).
 * opts.smooth: shared vertices with averaged normals; opts.caps: close first and last ring.
 */
export function loft(rings, opts = {}) {
  const smooth = !!opts.smooth, capStart = opts.caps !== false && opts.capStart !== false, capEnd = opts.caps !== false && opts.capEnd !== false;
  const m = rings[0].length;
  const centres = rings.map((r) => {
    const c = [0, 0, 0];
    for (const p of r) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
    return [c[0] / r.length, c[1] / r.length, c[2] / r.length];
  });
  const fb = new FlatBuilder();
  if (!smooth) {
    for (let i = 0; i < rings.length - 1; i++) {
      const ref = [(centres[i][0] + centres[i + 1][0]) / 2, (centres[i][1] + centres[i + 1][1]) / 2, (centres[i][2] + centres[i + 1][2]) / 2];
      for (let j = 0; j < m; j++) {
        const k = (j + 1) % m;
        fb.quad(rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j], ref);
      }
    }
  } else {
    const base = 0, pos = fb.pos, nrm = fb.nrm, idx = fb.idx;
    for (const r of rings) for (const p of r) pos.push(p[0], p[1], p[2]);
    const acc = new Float64Array(pos.length);
    for (let i = 0; i < rings.length - 1; i++) {
      const ref = [(centres[i][0] + centres[i + 1][0]) / 2, (centres[i][1] + centres[i + 1][1]) / 2, (centres[i][2] + centres[i + 1][2]) / 2];
      for (let j = 0; j < m; j++) {
        const k = (j + 1) % m;
        const a = base + i * m + j, b = base + i * m + k, c = base + (i + 1) * m + k, d = base + (i + 1) * m + j;
        const pa = rings[i][j], pb = rings[i][k], pc = rings[i + 1][k], pd = rings[i + 1][j];
        let n = cross(sub(pc, pa), sub(pd, pb));
        const ctr = [(pa[0] + pc[0]) / 2, (pa[1] + pc[1]) / 2, (pa[2] + pc[2]) / 2];
        if (dot(n, sub(ctr, ref)) < 0) n = [-n[0], -n[1], -n[2]];
        for (const v of [a, b, c, d]) { acc[v * 3] += n[0]; acc[v * 3 + 1] += n[1]; acc[v * 3 + 2] += n[2]; }
        idx.push(a, b, c, a, c, d);
      }
    }
    for (let v = 0; v < acc.length; v += 3) { const n = norm([acc[v], acc[v + 1], acc[v + 2]]); nrm.push(n[0], n[1], n[2]); }
  }
  if (capStart && rings.length > 1) fb.poly(rings[0], centres[1]);
  if (capEnd && rings.length > 1) fb.poly(rings[rings.length - 1], centres[rings.length - 2]);
  return fb.build();
}

/** Ring of points for a lofted section: superellipse-ish octagon (w half-width, top/bot y, chamfer 0..1). */
export function section(z, w, top, bot, chamfer = 0.35, xOff = 0, segs = 8) {
  const cy = (top + bot) / 2, h = (top - bot) / 2;
  if (segs === 8) {
    const cw = w * (1 - chamfer), chh = h * (1 - chamfer);
    return [
      [xOff + w, cy - chh, z], [xOff + w, cy + chh, z], [xOff + cw, top, z], [xOff - cw, top, z],
      [xOff - w, cy + chh, z], [xOff - w, cy - chh, z], [xOff - cw, bot, z], [xOff + cw, bot, z],
    ];
  }
  const pts = [], e = 2 / Math.max(0.15, 1 - chamfer * 0.9); // superellipse exponent
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    const x = Math.sign(c) * Math.pow(Math.abs(c), 2 / e) * w;
    const y = cy + Math.sign(s) * Math.pow(Math.abs(s), 2 / e) * h;
    pts.push([xOff + x, y, z]);
  }
  return pts;
}

/**
 * Revolve a profile [[r, a], ...] around an axis ('z' default, or 'y'); a = coordinate along the axis. Smooth normals.
 * opts.closed: the profile is a closed loop (normals point away from its centroid, e.g. a ring cowl);
 * otherwise normals point away from the axis (opts.inward flips that). opts.capStart / capEnd close the ends.
 */
export function lathe(profile, segs = 24, opts = {}) {
  const axis = opts.axis || 'z';
  const P3 = (r, a, t) => (axis === 'z' ? [Math.cos(t) * r, Math.sin(t) * r, a] : [Math.cos(t) * r, a, Math.sin(t) * r]);
  const np = profile.length, m = segs;
  const pos = [], idx = [];
  for (const [r, a] of profile) for (let j = 0; j < m; j++) pos.push(...P3(r, a, (j / m) * Math.PI * 2));
  const acc = new Float64Array(pos.length);
  let pr = 0, pa = 0;
  for (const [r, a] of profile) { pr += r; pa += a; }
  pr /= np; pa /= np;
  const rows = opts.closed ? np : np - 1;
  const V = (v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  for (let i = 0; i < rows; i++) {
    const i2 = (i + 1) % np;
    for (let j = 0; j < m; j++) {
      const k = (j + 1) % m;
      const a = i * m + j, b = i * m + k, c = i2 * m + k, d = i2 * m + j;
      let n = cross(sub(V(c), V(a)), sub(V(d), V(b)));
      const ctr = [(pos[a * 3] + pos[c * 3]) / 2, (pos[a * 3 + 1] + pos[c * 3 + 1]) / 2, (pos[a * 3 + 2] + pos[c * 3 + 2]) / 2];
      const t = ((j + 0.5) / m) * Math.PI * 2;
      const ref = opts.closed ? P3(pr, pa, t) : (axis === 'z' ? [0, 0, ctr[2]] : [0, ctr[1], 0]);
      let s = dot(n, sub(ctr, ref));
      if (opts.inward) s = -s;
      if (s < 0) n = [-n[0], -n[1], -n[2]];
      for (const v of [a, b, c, d]) { acc[v * 3] += n[0]; acc[v * 3 + 1] += n[1]; acc[v * 3 + 2] += n[2]; }
      idx.push(a, b, c, a, c, d);
    }
  }
  const nrm = [];
  for (let v = 0; v < acc.length; v += 3) nrm.push(...norm([acc[v], acc[v + 1], acc[v + 2]]));
  const cap = (pi, away) => {
    const [r, a] = profile[pi];
    if (r < 1e-6) return;
    const dir = Math.sign(a - profile[away][1]) || 1;
    const n = axis === 'z' ? [0, 0, dir] : [0, dir, 0];
    const o = pos.length / 3;
    pos.push(...(axis === 'z' ? [0, 0, a] : [0, a, 0])); nrm.push(...n);
    for (let j = 0; j < m; j++) { pos.push(...P3(r, a, (j / m) * Math.PI * 2)); nrm.push(...n); }
    for (let j = 0; j < m; j++) idx.push(o, o + 1 + j, o + 1 + ((j + 1) % m));
  };
  if (opts.capStart) cap(0, 1);
  if (opts.capEnd) cap(np - 1, np - 2);
  return toGeometry(pos, nrm, idx);
}

/**
 * Extruded planform. outline = [[x, z, yTop, yBot], ...] in order. Top and bottom faces follow the per-vertex heights.
 * Side normals are computed from the outline orientation, so concave outlines (sawtooth edges) light correctly.
 */
export function prism(outline) {
  const fb = new FlatBuilder();
  const n = outline.length;
  const top = outline.map(([x, z, yt]) => [x, yt, z]);
  const bot = outline.map(([x, z, , yb]) => [x, yb, z]);
  for (const [i, j, k] of earClip(top)) {
    const a = top[i], b = top[j], c = top[k];
    let nn = norm(cross(sub(b, a), sub(c, a))); if (nn[1] < 0) nn = [-nn[0], -nn[1], -nn[2]];
    fb.triN(a, b, c, nn);
  }
  for (const [i, j, k] of earClip(bot)) {
    const a = bot[i], b = bot[j], c = bot[k];
    let nn = norm(cross(sub(b, a), sub(c, a))); if (nn[1] > 0) nn = [-nn[0], -nn[1], -nn[2]];
    fb.triN(a, b, c, nn);
  }
  let area = 0;
  for (let i = 0; i < n; i++) { const a = outline[i], b = outline[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
  const s = area >= 0 ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = outline[i], b = outline[j];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const nn = norm([dz * s, 0, -dx * s]);
    const p0 = bot[i], p1 = bot[j], p2 = top[j], p3 = top[i];
    fb.triN(p0, p1, p2, nn).triN(p0, p2, p3, nn);
  }
  return fb.build();
}

/**
 * Wing panel from a half planform (right side, x >= 0) with thickness tapering by |x| from root to tip.
 * planform = [[x, z], ...]; y = mid-plane height (number or function of x); returns geometry for one side.
 */
export function wingPanel(planform, tRoot, tTip, y = 0, mirror = false) {
  const xs = planform.map((p) => p[0]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const outline = planform.map(([x, z]) => {
    const f = x1 > x0 ? (x - x0) / (x1 - x0) : 0;
    const t = tRoot + (tTip - tRoot) * f;
    const yc = typeof y === 'function' ? y(x) : y;
    return [mirror ? -x : x, z, yc + t / 2, yc - t / 2];
  });
  return prism(mirror ? outline.reverse() : outline);
}

const tmpM = new THREE.Matrix4();
/** Transform description: { p:[x,y,z], r:[rx,ry,rz] (Euler XYZ radians), s:[sx,sy,sz] or number }. */
export function matrixOf(t = {}) {
  const pos = new THREE.Vector3(...(t.p || [0, 0, 0]));
  const e = new THREE.Euler(...(t.r || [0, 0, 0]));
  const q = new THREE.Quaternion().setFromEuler(e);
  const s = typeof t.s === 'number' ? [t.s, t.s, t.s] : (t.s || [1, 1, 1]);
  return tmpM.compose(pos, q, new THREE.Vector3(...s)).elements.slice();
}

/** Merge geometries into one, each with an optional transform (see matrixOf). parts = [[geo, t], ...]. */
export function merge(parts) {
  const pos = [], nrm = [], idx = [];
  for (const [g, t] of parts) {
    const e = matrixOf(t || {});
    const s = typeof t?.s === 'number' ? [t.s, t.s, t.s] : (t?.s || [1, 1, 1]);
    const o = pos.length / 3;
    const P = g.positions, N = g.normals;
    for (let i = 0; i < P.length; i += 3) {
      const x = P[i], y = P[i + 1], z = P[i + 2];
      pos.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
      // normal: rotate (n / s); the composed matrix already holds R*S, so divide by s twice per column
      const nx = N[i] / s[0] / s[0], ny = N[i + 1] / s[1] / s[1], nz = N[i + 2] / s[2] / s[2];
      const n = norm([e[0] * nx + e[4] * ny + e[8] * nz, e[1] * nx + e[5] * ny + e[9] * nz, e[2] * nx + e[6] * ny + e[10] * nz]);
      nrm.push(n[0], n[1], n[2]);
    }
    for (let i = 0; i < g.indices.length; i++) idx.push(g.indices[i] + o);
  }
  return toGeometry(pos, nrm, idx);
}

/** Box geometry helper (alias so builders don't need THREE for primitives). */
export const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
/** Cylinder along z (engine cylinders are along y; this rotates once at build). */
export function cylZ(rFront, rBack, len, segs = 16, open = false) {
  return merge([[new THREE.CylinderGeometry(rBack, rFront, len, segs, open), { r: [Math.PI / 2, 0, 0] }]]);
}
/** Cone along +z: base radius r at z=0, apex at z=len. */
export function coneZ(r, len, segs = 14) {
  return merge([[new THREE.CylinderGeometry(0, r, len, segs, true), { r: [Math.PI / 2, 0, 0], p: [0, 0, len / 2] }]]);
}

/** Mesh factory with optional transform; marks it for (or excludes it from) bounds measurement. */
export function mesh(geo, mat, t = {}, noBounds = false) {
  const m = new THREE.Mesh(geo, mat);
  if (t.p) m.position.set(...t.p);
  if (t.r) m.rotation.set(...t.r);
  if (t.s !== undefined) { const s = typeof t.s === 'number' ? [t.s, t.s, t.s] : t.s; m.scale.set(...s); }
  if (noBounds) m.userData.noBounds = true;
  return m;
}

/** Axis-aligned bounds of all meshes under `root` (in root's local frame), skipping userData.noBounds subtrees. */
export function measureBounds(root) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const saveP = root.position.clone(), saveQ = root.quaternion.clone(), saveS = root.scale.clone(), saveUQ = root.useQuaternion;
  const saveR = [root.rotation.x, root.rotation.y, root.rotation.z];
  const parent = root.parent;
  root.parent = null;
  root.position.set(0, 0, 0); root.scale.set(1, 1, 1); root.rotation.set(0, 0, 0); root.quaternion.set(0, 0, 0, 1); root.useQuaternion = false;
  THREE.Object3D.prototype.updateMatrixWorld.call(root, true);
  const walk = (o) => {
    if (o.userData.noBounds || !o.visible) return;
    if (o.geometry && o.geometry.positions) {
      const e = o.matrixWorld.elements, P = o.geometry.positions;
      for (let i = 0; i < P.length; i += 3) {
        const x = P[i], y = P[i + 1], z = P[i + 2];
        const v = [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]];
        for (let k = 0; k < 3; k++) { if (v[k] < min[k]) min[k] = v[k]; if (v[k] > max[k]) max[k] = v[k]; }
      }
    }
    for (const c of o.children) walk(c);
  };
  walk(root);
  root.parent = parent;
  root.position.copy(saveP); root.quaternion.copy(saveQ); root.scale.copy(saveS); root.useQuaternion = saveUQ;
  root.rotation.set(...saveR);
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]], centre: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2] };
}
