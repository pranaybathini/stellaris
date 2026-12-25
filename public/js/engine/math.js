// Math primitives of the STELLARIS engine: MathUtils, Color, Vector3, Euler, Quaternion, Matrix4.

export const MathUtils = {
  clamp: (v, min, max) => Math.max(min, Math.min(max, v)),
  lerp: (a, b, t) => a + (b - a) * t,
  degToRad: (d) => d * Math.PI / 180,
  radToDeg: (r) => r * 180 / Math.PI,
  smoothstep: (x, min, max) => {
    if (x <= min) return 0;
    if (x >= max) return 1;
    x = (x - min) / (max - min);
    return x * x * (3 - 2 * x);
  }
};

export class Color {
  constructor(c = 0xffffff) {
    this.r = 1; this.g = 1; this.b = 1;
    this.set(c);
  }
  set(c) {
    if (c instanceof Color) {
      this.r = c.r; this.g = c.g; this.b = c.b;
    } else if (typeof c === 'number') {
      this.r = ((c >> 16) & 255) / 255;
      this.g = ((c >> 8) & 255) / 255;
      this.b = (c & 255) / 255;
    } else if (typeof c === 'string') {
      let s = c.trim();
      if (s.startsWith('#')) {
        let hex = parseInt(s.slice(1), 16);
        if (s.length === 4) {
          this.r = (((hex >> 8) & 15) * 17) / 255;
          this.g = (((hex >> 4) & 15) * 17) / 255;
          this.b = ((hex & 15) * 17) / 255;
        } else {
          this.r = ((hex >> 16) & 255) / 255;
          this.g = ((hex >> 8) & 255) / 255;
          this.b = (hex & 255) / 255;
        }
      }
    }
    return this;
  }
  clone() { return new Color().copy(this); }
  copy(c) { this.r = c.r; this.g = c.g; this.b = c.b; return this; }
  lerp(c, t) {
    this.r += (c.r - this.r) * t;
    this.g += (c.g - this.g) * t;
    this.b += (c.b - this.b) * t;
    return this;
  }
  toArray() { return [this.r, this.g, this.b]; }
}

export class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  clone() { return new Vector3(this.x, this.y, this.z); }
  add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
  addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
  length() { return Math.hypot(this.x, this.y, this.z); }
  distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
  normalize() {
    const l = this.length();
    if (l > 0 && l < Infinity) {
      const inv = 1 / l;
      // A subnormal length overflows 1/l; divide instead so tiny vectors still normalize.
      return inv < Infinity ? this.multiplyScalar(inv) : this.set(this.x / l, this.y / l, this.z / l);
    }
    if (l === Infinity) {
      // Rescale by the largest finite component first; a vector with infinite components has no direction.
      const m = Math.max(Math.abs(this.x), Math.abs(this.y), Math.abs(this.z));
      if (m < Infinity) { this.multiplyScalar(1 / m); return this.normalize(); }
    }
    // Zero, NaN or infinite input: no direction, return the zero vector rather than propagating NaN.
    return this.set(0, 0, 0);
  }
  lerp(v, t) {
    this.x += (v.x - this.x) * t;
    this.y += (v.y - this.y) * t;
    this.z += (v.z - this.z) * t;
    return this;
  }
  applyQuaternion(q) {
    const x = this.x, y = this.y, z = this.z;
    const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
    const ix = qw * x + qy * z - qz * y;
    const iy = qw * y + qz * x - qx * z;
    const iz = qw * z + qx * y - qy * x;
    const iw = -qx * x - qy * y - qz * z;
    this.x = ix * qw + iw * -qx + iy * -qz - iz * -qy;
    this.y = iy * qw + iw * -qy + iz * -qx - ix * -qz;
    this.z = iz * qw + iw * -qz + ix * -qy - iy * -qx;
    return this;
  }
  applyMatrix4(m) {
    const x = this.x, y = this.y, z = this.z, e = m.elements;
    const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15] || 1);
    this.x = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
    this.y = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
    this.z = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
    return this;
  }
  toArray() { return [this.x, this.y, this.z]; }
}

export class Euler {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(e) { this.x = e.x; this.y = e.y; this.z = e.z; return this; }
}

export class Quaternion {
  constructor(x = 0, y = 0, z = 0, w = 1) { this.x = x; this.y = y; this.z = z; this.w = w; }
  set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; }
  copy(q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; }
  clone() { return new Quaternion(this.x, this.y, this.z, this.w); }
  setFromEuler(e) {
    const c1 = Math.cos(e.x / 2), c2 = Math.cos(e.y / 2), c3 = Math.cos(e.z / 2);
    const s1 = Math.sin(e.x / 2), s2 = Math.sin(e.y / 2), s3 = Math.sin(e.z / 2);
    // YXZ order for flight controls
    this.x = s1 * c2 * c3 + c1 * s2 * s3;
    this.y = c1 * s2 * c3 - s1 * c2 * s3;
    this.z = c1 * c2 * s3 - s1 * s2 * c3;
    this.w = c1 * c2 * c3 + s1 * s2 * s3;
    return this;
  }
  setFromAxisAngle(axis, angle) {
    const half = angle / 2, s = Math.sin(half);
    this.x = axis.x * s; this.y = axis.y * s; this.z = axis.z * s; this.w = Math.cos(half);
    return this;
  }
  multiply(q) {
    const ax = this.x, ay = this.y, az = this.z, aw = this.w;
    const bx = q.x, by = q.y, bz = q.z, bw = q.w;
    this.x = ax * bw + aw * bx + ay * bz - az * by;
    this.y = ay * bw + aw * by + az * bx - ax * bz;
    this.z = az * bw + aw * bz + ax * by - ay * bx;
    this.w = aw * bw - ax * bx - ay * by - az * bz;
    return this;
  }
  normalize() {
    const l = Math.hypot(this.x, this.y, this.z, this.w);
    if (!(l > 0 && l < Infinity)) return this.set(0, 0, 0, 1);   // zero/NaN/infinite: identity
    this.x /= l; this.y /= l; this.z /= l; this.w /= l;
    return this;
  }
  slerp(qb, t) {
    if (t === 0) return this;
    if (t === 1) return this.copy(qb);
    let x = this.x, y = this.y, z = this.z, w = this.w;
    let cosHalfTheta = w * qb.w + x * qb.x + y * qb.y + z * qb.z;
    if (cosHalfTheta < 0) {
      this.w = -qb.w; this.x = -qb.x; this.y = -qb.y; this.z = -qb.z;
      cosHalfTheta = -cosHalfTheta;
    } else {
      this.copy(qb);
    }
    if (cosHalfTheta >= 1.0) {
      this.w = w; this.x = x; this.y = y; this.z = z;
      return this;
    }
    const sqrSinHalfTheta = 1.0 - cosHalfTheta * cosHalfTheta;
    if (sqrSinHalfTheta <= Number.EPSILON) {
      const s = 1 - t;
      this.w = s * w + t * this.w;
      this.x = s * x + t * this.x;
      this.y = s * y + t * this.y;
      this.z = s * z + t * this.z;
      return this.normalize();
    }
    const sinHalfTheta = Math.sqrt(sqrSinHalfTheta);
    const halfTheta = Math.atan2(sinHalfTheta, cosHalfTheta);
    const ratioA = Math.sin((1 - t) * halfTheta) / sinHalfTheta;
    const ratioB = Math.sin(t * halfTheta) / sinHalfTheta;
    this.w = w * ratioA + this.w * ratioB;
    this.x = x * ratioA + this.x * ratioB;
    this.y = y * ratioA + this.y * ratioB;
    this.z = z * ratioA + this.z * ratioB;
    return this;
  }
}

export class Matrix4 {
  constructor() {
    this.elements = new Float32Array([
      1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1
    ]);
  }
  identity() {
    const e = this.elements;
    e.set([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
    return this;
  }
  copy(m) { this.elements.set(m.elements); return this; }
  compose(position, quaternion, scale) {
    const te = this.elements;
    const x = quaternion.x, y = quaternion.y, z = quaternion.z, w = quaternion.w;
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    const sx = scale.x, sy = scale.y, sz = scale.z;
    te[0] = (1 - (yy + zz)) * sx;
    te[1] = (xy + wz) * sx;
    te[2] = (xz - wy) * sx;
    te[3] = 0;
    te[4] = (xy - wz) * sy;
    te[5] = (1 - (xx + zz)) * sy;
    te[6] = (yz + wx) * sy;
    te[7] = 0;
    te[8] = (xz + wy) * sz;
    te[9] = (yz - wx) * sz;
    te[10] = (1 - (xx + yy)) * sz;
    te[11] = 0;
    te[12] = position.x;
    te[13] = position.y;
    te[14] = position.z;
    te[15] = 1;
    return this;
  }
  multiplyMatrices(a, b) {
    const ae = a.elements, be = b.elements, te = this.elements;
    const a11 = ae[0], a12 = ae[4], a13 = ae[8], a14 = ae[12];
    const a21 = ae[1], a22 = ae[5], a23 = ae[9], a24 = ae[13];
    const a31 = ae[2], a32 = ae[6], a33 = ae[10], a34 = ae[14];
    const a41 = ae[3], a42 = ae[7], a43 = ae[11], a44 = ae[15];
    const b11 = be[0], b12 = be[4], b13 = be[8], b14 = be[12];
    const b21 = be[1], b22 = be[5], b23 = be[9], b24 = be[13];
    const b31 = be[2], b32 = be[6], b33 = be[10], b34 = be[14];
    const b41 = be[3], b42 = be[7], b43 = be[11], b44 = be[15];
    te[0] = a11 * b11 + a12 * b21 + a13 * b31 + a14 * b41;
    te[4] = a11 * b12 + a12 * b22 + a13 * b32 + a14 * b42;
    te[8] = a11 * b13 + a12 * b23 + a13 * b33 + a14 * b43;
    te[12] = a11 * b14 + a12 * b24 + a13 * b34 + a14 * b44;
    te[1] = a21 * b11 + a22 * b21 + a23 * b31 + a24 * b41;
    te[5] = a21 * b12 + a22 * b22 + a23 * b32 + a24 * b42;
    te[9] = a21 * b13 + a22 * b23 + a23 * b33 + a24 * b43;
    te[13] = a21 * b14 + a22 * b24 + a23 * b34 + a24 * b44;
    te[2] = a31 * b11 + a32 * b21 + a33 * b31 + a34 * b41;
    te[6] = a31 * b12 + a32 * b22 + a33 * b32 + a34 * b42;
    te[10] = a31 * b13 + a32 * b23 + a33 * b33 + a34 * b43;
    te[14] = a31 * b14 + a32 * b24 + a33 * b34 + a34 * b44;
    te[3] = a41 * b11 + a42 * b21 + a43 * b31 + a44 * b41;
    te[7] = a41 * b12 + a42 * b22 + a43 * b32 + a44 * b42;
    te[11] = a41 * b13 + a42 * b23 + a43 * b33 + a44 * b43;
    te[15] = a41 * b14 + a42 * b24 + a43 * b34 + a44 * b44;
    return this;
  }
  makePerspective(fovDeg, aspect, near, far) {
    // Degenerate inputs (aspect 0 before the first resize, near >= far) would give Infinity/NaN entries.
    if (!(aspect > 0 && aspect < Infinity)) aspect = 1;
    if (!(fovDeg > 0 && fovDeg < 180)) fovDeg = 60;
    if (!(near > 0)) near = 1e-3;
    if (!(far > near)) far = near * 2;
    const f = 1.0 / Math.tan(MathUtils.degToRad(fovDeg) * 0.5);
    const nf = 1 / (near - far);
    const e = this.elements;
    e[0] = f / aspect; e[4] = 0; e[8] = 0; e[12] = 0;
    e[1] = 0; e[5] = f; e[9] = 0; e[13] = 0;
    e[2] = 0; e[6] = 0; e[10] = (far + near) * nf; e[14] = (2 * far * near) * nf;
    e[3] = 0; e[7] = 0; e[11] = -1; e[15] = 0;
    return this;
  }
  lookAt(eye, target, up) {
    let zx = eye.x - target.x, zy = eye.y - target.y, zz = eye.z - target.z;
    let len = Math.hypot(zx, zy, zz);
    if (!Number.isFinite(len)) return this;          // NaN/Inf eye or target: keep the last good view
    if (len === 0) { zx = 0; zy = 0; zz = 1; } else { zx /= len; zy /= len; zz /= len; }
    let ux = up.x, uy = up.y, uz = up.z;
    let xx = uy * zz - uz * zy;
    let xy = uz * zx - ux * zz;
    let xz = ux * zy - uy * zx;
    len = Math.hypot(xx, xy, xz);
    if (!(len > 1e-10)) {
      // up is parallel to the view direction (or zero/NaN): use the world axis least aligned with it.
      const ax = Math.abs(zx), ay = Math.abs(zy), az = Math.abs(zz);
      if (ax <= ay && ax <= az) { ux = 1; uy = 0; uz = 0; } else if (ay <= az) { ux = 0; uy = 1; uz = 0; } else { ux = 0; uy = 0; uz = 1; }
      xx = uy * zz - uz * zy; xy = uz * zx - ux * zz; xz = ux * zy - uy * zx;
      len = Math.hypot(xx, xy, xz);
    }
    xx /= len; xy /= len; xz /= len;
    let yx = zy * xz - zz * xy;
    let yy = zz * xx - zx * xz;
    let yz = zx * xy - zy * xx;
    const e = this.elements;
    e[0] = xx; e[1] = yx; e[2] = zx; e[3] = 0;
    e[4] = xy; e[5] = yy; e[6] = zy; e[7] = 0;
    e[8] = xz; e[9] = yz; e[10] = zz; e[11] = 0;
    e[12] = -(xx * eye.x + xy * eye.y + xz * eye.z);
    e[13] = -(yx * eye.x + yy * eye.y + yz * eye.z);
    e[14] = -(zx * eye.x + zy * eye.y + zz * eye.z);
    e[15] = 1;
    return this;
  }
  /** Invert in place. A singular or non-finite matrix becomes the identity instead of NaN/Infinity. */
  invert() {
    const m = this.elements;
    const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
    const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
    const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
    const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
    const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
    const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
    const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
    const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
    const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (!Number.isFinite(det) || det === 0) return this.identity();
    const id = 1 / det;
    if (!Number.isFinite(id)) return this.identity();
    m[0] = (a11 * b11 - a12 * b10 + a13 * b09) * id;
    m[1] = (a02 * b10 - a01 * b11 - a03 * b09) * id;
    m[2] = (a31 * b05 - a32 * b04 + a33 * b03) * id;
    m[3] = (a22 * b04 - a21 * b05 - a23 * b03) * id;
    m[4] = (a12 * b08 - a10 * b11 - a13 * b07) * id;
    m[5] = (a00 * b11 - a02 * b08 + a03 * b07) * id;
    m[6] = (a32 * b02 - a30 * b05 - a33 * b01) * id;
    m[7] = (a20 * b05 - a22 * b02 + a23 * b01) * id;
    m[8] = (a10 * b10 - a11 * b08 + a13 * b06) * id;
    m[9] = (a01 * b08 - a00 * b10 - a03 * b06) * id;
    m[10] = (a30 * b04 - a31 * b02 + a33 * b00) * id;
    m[11] = (a21 * b02 - a20 * b04 - a23 * b00) * id;
    m[12] = (a11 * b07 - a10 * b09 - a12 * b06) * id;
    m[13] = (a00 * b09 - a01 * b07 + a02 * b06) * id;
    m[14] = (a31 * b01 - a30 * b03 - a32 * b00) * id;
    m[15] = (a20 * b03 - a21 * b01 + a22 * b00) * id;
    return this;
  }

}
