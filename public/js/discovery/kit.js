// Geometry kit for discovery sites: parts batched into one mesh per material (draw calls matter: the renderer has no
// culling), beams between two points, a terrain patch that blends the true-radius ground into the planet's facets,
// and a hollow rock shell. Everything is authored in metres unless a function says otherwise.
import { THREE } from '../engine/three.js';
import { computeVertexNormals } from '../engine/geometry.js';
import { facetRadius } from './sites.js';

const qFromEuler = (r) => (r ? new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2])) : null);
function rot(q, x, y, z, out) { // rotate (x, y, z) by unit quaternion q
  const { x: qx, y: qy, z: qz, w: qw } = q;
  const ix = qw * x + qy * z - qz * y, iy = qw * y + qz * x - qx * z, iz = qw * z + qx * y - qy * x, iw = -qx * x - qy * y - qz * z;
  out[0] = ix * qw + iw * -qx + iy * -qz - iz * -qy; out[1] = iy * qw + iw * -qy + iz * -qx - ix * -qz; out[2] = iz * qw + iw * -qz + ix * -qy - iy * -qx;
  return out;
}
/** Quaternion turning +Y onto unit vector d. */
export function qYTo(d) {
  const q = new THREE.Quaternion(), c = d[1];
  if (c < -0.999999) return q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
  const ax = [d[2], 0, -d[0]], l = Math.hypot(ax[0], ax[2]);
  if (l < 1e-9) return q;
  return q.setFromAxisAngle(new THREE.Vector3(ax[0] / l, 0, ax[2] / l), Math.acos(Math.max(-1, Math.min(1, c))));
}
/** Quaternion of the orthonormal basis whose columns are x, y, z (right-handed). */
export function qFromBasis(x, y, z) {
  const m00 = x[0], m10 = x[1], m20 = x[2], m01 = y[0], m11 = y[1], m21 = y[2], m02 = z[0], m12 = z[1], m22 = z[2];
  const tr = m00 + m11 + m22, q = new THREE.Quaternion();
  if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); q.w = 0.25 / s; q.x = (m21 - m12) * s; q.y = (m02 - m20) * s; q.z = (m10 - m01) * s; }
  else if (m00 > m11 && m00 > m22) { const s = 2 * Math.sqrt(1 + m00 - m11 - m22); q.w = (m21 - m12) / s; q.x = 0.25 * s; q.y = (m01 + m10) / s; q.z = (m02 + m20) / s; }
  else if (m11 > m22) { const s = 2 * Math.sqrt(1 + m11 - m00 - m22); q.w = (m02 - m20) / s; q.x = (m01 + m10) / s; q.y = 0.25 * s; q.z = (m12 + m21) / s; }
  else { const s = 2 * Math.sqrt(1 + m22 - m00 - m11); q.w = (m10 - m01) / s; q.x = (m02 + m20) / s; q.y = (m12 + m21) / s; q.z = 0.25 * s; }
  return q;
}

/**
 * Collects transformed copies of unit geometries per material and builds one mesh each.
 * add(geo, mat, p, s, r | quaternion). Large batches split before 65k vertices (16-bit indices).
 */
export class Batch {
  constructor() { this.byMat = new Map(); }
  add(geo, mat, p = [0, 0, 0], s = [1, 1, 1], r = null) {
    const q = r && r.w !== undefined ? r : qFromEuler(r);
    let list = this.byMat.get(mat); if (!list) { list = []; this.byMat.set(mat, list); }
    list.push({ geo, p, s, q });
    return this;
  }
  /** A cylinder (or any Y-axis part of unit height) from point a to point b. */
  beam(geo, mat, a, b, radius) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(d[0], d[1], d[2]) || 1e-6;
    return this.add(geo, mat, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [radius, L, radius], qYTo([d[0] / L, d[1] / L, d[2] / L]));
  }
  /** Build into `parent`; returns the meshes. */
  build(parent) {
    const out = [];
    for (const [mat, list] of this.byMat) {
      let chunk = [], verts = 0;
      const flush = () => { if (chunk.length) { const m = new THREE.Mesh(merge(chunk), mat); parent.add(m); out.push(m); } chunk = []; verts = 0; };
      for (const it of list) {
        const n = it.geo.positions.length / 3;
        if (verts + n > 65000) flush();
        chunk.push(it); verts += n;
      }
      flush();
    }
    this.byMat.clear();
    return out;
  }
}

function merge(items) {
  let nv = 0, ni = 0;
  for (const it of items) { nv += it.geo.positions.length / 3; ni += it.geo.indices ? it.geo.indices.length : it.geo.positions.length / 3; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), idx = new Uint16Array(ni), t = [0, 0, 0];
  let vo = 0, io = 0;
  for (const { geo, p, s, q } of items) {
    const P = geo.positions, N = geo.normals, n = P.length / 3;
    for (let i = 0; i < n; i++) {
      let x = P[i * 3] * s[0], y = P[i * 3 + 1] * s[1], z = P[i * 3 + 2] * s[2];
      if (q) { rot(q, x, y, z, t); x = t[0]; y = t[1]; z = t[2]; }
      pos[(vo + i) * 3] = x + p[0]; pos[(vo + i) * 3 + 1] = y + p[1]; pos[(vo + i) * 3 + 2] = z + p[2];
      if (N) {
        let nx = N[i * 3] / (s[0] || 1), ny = N[i * 3 + 1] / (s[1] || 1), nz = N[i * 3 + 2] / (s[2] || 1);
        if (q) { rot(q, nx, ny, nz, t); nx = t[0]; ny = t[1]; nz = t[2]; }
        const l = Math.hypot(nx, ny, nz) || 1;
        nor[(vo + i) * 3] = nx / l; nor[(vo + i) * 3 + 1] = ny / l; nor[(vo + i) * 3 + 2] = nz / l;
      }
    }
    if (geo.indices) for (let k = 0; k < geo.indices.length; k++) idx[io++] = geo.indices[k] + vo;
    else for (let k = 0; k < n; k++) idx[io++] = k + vo;
    vo += n;
  }
  const g = new THREE.BufferGeometry();
  g.positions = pos; g.normals = nor; g.indices = idx;
  return g;
}

/** Normals from triangles, flipped where they disagree with `want(i)` (a desired direction per vertex). */
export function orientedNormals(pos, idx, want) {
  const n = computeVertexNormals(pos, idx);
  const w = [0, 0, 0];
  for (let i = 0; i < n.length / 3; i++) {
    want(i, w);
    if (n[i * 3] * w[0] + n[i * 3 + 1] * w[1] + n[i * 3 + 2] * w[2] < 0) { n[i * 3] = -n[i * 3]; n[i * 3 + 1] = -n[i * 3 + 1]; n[i * 3 + 2] = -n[i * 3 + 2]; }
  }
  return n;
}
/**
 * Terrain patch in the planet sphere's own frame (render units), drawn with the planet's material so it takes the
 * same procedural colouring. Inside innerM of the site the ground is the true sphere (the sim's ground) plus
 * heightM(x, z) (site-frame metres: x east, z south); toward outerM it blends down onto the mesh facets.
 * frame = { up, east, north } (unit, sphere frame); Ru = sphere radius in render units.
 */
export function terrainCap({ Ru, frame, heightM, innerM, outerM, rings = 64, segs = 112, W = 128, H = 96 }) {
  const nv = 1 + rings * segs, pos = new Float32Array(nv * 3), Rm = Ru * 100;
  const put = (k, sM, a) => {
    const x = Math.cos(a) * sM, z = Math.sin(a) * sM, ang = sM / Rm;
    // great-circle step from the site toward tangent direction (east·x + south·z)
    const tx = frame.east[0] * x - frame.north[0] * z, ty = frame.east[1] * x - frame.north[1] * z, tz = frame.east[2] * x - frame.north[2] * z;
    const tl = Math.hypot(tx, ty, tz) || 1, c = Math.cos(ang), s = Math.sin(ang);
    const d = sM < 1e-6 ? frame.up : [frame.up[0] * c + tx / tl * s, frame.up[1] * c + ty / tl * s, frame.up[2] * c + tz / tl * s];
    const blend = smooth(innerM, outerM, sM);
    const top = Ru + (blend < 1 ? heightM(x, z) / 100 : 0);
    const r = top + (facetRadius(d, Ru, W, H) + 0.02 - top) * blend; // 2 m proud of the facets at the rim (no z-fight)
    pos[k * 3] = d[0] * r; pos[k * 3 + 1] = d[1] * r; pos[k * 3 + 2] = d[2] * r;
  };
  put(0, 0, 0);
  for (let i = 1; i <= rings; i++) {
    const sM = outerM * Math.pow(i / rings, 1.6);
    for (let j = 0; j < segs; j++) put(1 + (i - 1) * segs + j, sM, j / segs * Math.PI * 2);
  }
  const idx = [];
  for (let j = 0; j < segs; j++) idx.push(0, 1 + j, 1 + (j + 1) % segs);
  for (let i = 1; i < rings; i++) for (let j = 0; j < segs; j++) {
    const a = 1 + (i - 1) * segs + j, b = 1 + (i - 1) * segs + (j + 1) % segs, c = a + segs, d = b + segs;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.positions = pos; g.indices = new Uint16Array(idx);
  g.normals = orientedNormals(pos, g.indices, (i, w) => { w[0] = pos[i * 3]; w[1] = pos[i * 3 + 1]; w[2] = pos[i * 3 + 2]; });
  return g;
}
export function smooth(a, b, x) { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

/**
 * Lumpy rock shell open toward +Z: outer and inner surfaces (inner = outer · k) joined by a lip at the mouth.
 * radius metres, mouthDeg half-angle of the opening, lump(dir) -> radial factor.
 */
export function hollowRock(radius, mouthDeg, k, lump, nTheta = 18, nPhi = 40) {
  const th0 = mouthDeg * Math.PI / 180, pos = [], idx = [];
  const dirAt = (th, ph) => [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)];
  const ring = (th, scale) => {
    const start = pos.length / 3;
    for (let j = 0; j < nPhi; j++) {
      const d = dirAt(th, j / nPhi * Math.PI * 2), r = radius * lump(d) * scale;
      pos.push(d[0] * r, d[1] * r, d[2] * r);
    }
    return start;
  };
  const strip = (a, b) => { for (let j = 0; j < nPhi; j++) { const j1 = (j + 1) % nPhi; idx.push(a + j, b + j, a + j1, a + j1, b + j, b + j1); } };
  const shell = (scale) => {
    const rows = [];
    for (let i = 0; i < nTheta; i++) rows.push(ring(th0 + (Math.PI - th0) * (i / nTheta), scale));
    const pole = pos.length / 3; const r = radius * lump([0, 0, -1]) * scale; pos.push(0, 0, -r);
    for (let i = 0; i + 1 < rows.length; i++) strip(rows[i], rows[i + 1]);
    const last = rows[rows.length - 1];
    for (let j = 0; j < nPhi; j++) idx.push(last + j, pole, last + (j + 1) % nPhi);
    return rows[0];
  };
  const outer0 = shell(1), inner0 = shell(k);
  strip(outer0, inner0); // the lip
  const P = new Float32Array(pos);
  const g = new THREE.BufferGeometry();
  g.positions = P; g.indices = new Uint16Array(idx);
  const innerStart = nTheta * nPhi + 1;
  g.normals = orientedNormals(P, g.indices, (i, w) => {
    const s = i >= innerStart ? -1 : 1; w[0] = P[i * 3] * s; w[1] = P[i * 3 + 1] * s; w[2] = P[i * 3 + 2] * s;
  });
  return g;
}
