// Geometry: BufferGeometry and the procedural primitive builders.
import { Vector3 } from './math.js';

// Geometry Builder Helpers
export class BufferGeometry {
  constructor() {
    this.positions = null;
    this.normals = null;
    this.uvs = null;
    this.indices = null;
    this.colors = null;
    this.extras = null;
    this._gpu = null;
  }
}

export function computeVertexNormals(positions, indices) {
  const normals = new Float32Array(positions.length);
  const pA = new Vector3(), pB = new Vector3(), pC = new Vector3();
  const cb = new Vector3(), ab = new Vector3();
  for (let i = 0; i < indices.length; i += 3) {
    const iA = indices[i] * 3, iB = indices[i+1] * 3, iC = indices[i+2] * 3;
    pA.set(positions[iA], positions[iA+1], positions[iA+2]);
    pB.set(positions[iB], positions[iB+1], positions[iB+2]);
    pC.set(positions[iC], positions[iC+1], positions[iC+2]);
    cb.copy(pC).sub(pB);
    ab.copy(pA).sub(pB);
    const nx = cb.y * ab.z - cb.z * ab.y;
    const ny = cb.z * ab.x - cb.x * ab.z;
    const nz = cb.x * ab.y - cb.y * ab.x;
    normals[iA] += nx; normals[iA+1] += ny; normals[iA+2] += nz;
    normals[iB] += nx; normals[iB+1] += ny; normals[iB+2] += nz;
    normals[iC] += nx; normals[iC+1] += ny; normals[iC+2] += nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i], normals[i+1], normals[i+2]) || 1;
    normals[i] /= l; normals[i+1] /= l; normals[i+2] /= l;
  }
  return normals;
}

export class BoxGeometry extends BufferGeometry {
  constructor(w = 1, h = 1, d = 1) {
    super();
    const hw = w/2, hh = h/2, hd = d/2;
    const pos = [
      // Front
      -hw,-hh, hd,  hw,-hh, hd,  hw, hh, hd, -hw, hh, hd,
      // Back
       hw,-hh,-hd, -hw,-hh,-hd, -hw, hh,-hd,  hw, hh,-hd,
      // Top
      -hw, hh, hd,  hw, hh, hd,  hw, hh,-hd, -hw, hh,-hd,
      // Bottom
      -hw,-hh,-hd,  hw,-hh,-hd,  hw,-hh, hd, -hw,-hh, hd,
      // Right
       hw,-hh, hd,  hw,-hh,-hd,  hw, hh,-hd,  hw, hh, hd,
      // Left
      -hw,-hh,-hd, -hw,-hh, hd, -hw, hh, hd, -hw, hh,-hd
    ];
    const norm = [
      0,0,1, 0,0,1, 0,0,1, 0,0,1,
      0,0,-1, 0,0,-1, 0,0,-1, 0,0,-1,
      0,1,0, 0,1,0, 0,1,0, 0,1,0,
      0,-1,0, 0,-1,0, 0,-1,0, 0,-1,0,
      1,0,0, 1,0,0, 1,0,0, 1,0,0,
      -1,0,0, -1,0,0, -1,0,0, -1,0,0
    ];
    const uv = [];
    const idx = [];
    for (let f = 0; f < 6; f++) {
      uv.push(0,0, 1,0, 1,1, 0,1);
      const o = f * 4;
      idx.push(o, o+1, o+2, o, o+2, o+3);
    }
    this.positions = new Float32Array(pos);
    this.normals = new Float32Array(norm);
    this.uvs = new Float32Array(uv);
    this.indices = new Uint16Array(idx);
  }
}

export class SphereGeometry extends BufferGeometry {
  constructor(radius = 1, widthSegments = 32, heightSegments = 20) {
    super();
    const pos = [], norm = [], uv = [], idx = [];
    for (let y = 0; y <= heightSegments; y++) {
      const v = y / heightSegments;
      const theta = v * Math.PI;
      for (let x = 0; x <= widthSegments; x++) {
        const u = x / widthSegments;
        const phi = u * Math.PI * 2;
        const nx = -Math.cos(phi) * Math.sin(theta);
        const ny = Math.cos(theta);
        const nz = Math.sin(phi) * Math.sin(theta);
        pos.push(radius * nx, radius * ny, radius * nz);
        norm.push(nx, ny, nz);
        uv.push(u, 1 - v);
      }
    }
    for (let y = 0; y < heightSegments; y++) {
      for (let x = 0; x < widthSegments; x++) {
        const a = y * (widthSegments + 1) + x;
        const b = a + widthSegments + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    this.positions = new Float32Array(pos);
    this.normals = new Float32Array(norm);
    this.uvs = new Float32Array(uv);
    this.indices = new Uint16Array(idx);
  }
}

export class CylinderGeometry extends BufferGeometry {
  constructor(rTop = 1, rBottom = 1, height = 1, radialSegments = 20, openEnded = false) {
    super();
    const pos = [], norm = [], uv = [], idx = [];
    const halfH = height / 2;
    const slope = (rBottom - rTop) / height;
    for (let y = 0; y <= 1; y++) {
      const v = y;
      const r = y === 0 ? rTop : rBottom;
      const py = y === 0 ? halfH : -halfH;
      for (let x = 0; x <= radialSegments; x++) {
        const u = x / radialSegments;
        const theta = u * Math.PI * 2;
        const sinT = Math.sin(theta), cosT = Math.cos(theta);
        pos.push(r * sinT, py, r * cosT);
        const nl = Math.hypot(sinT, slope, cosT) || 1;
        norm.push(sinT/nl, slope/nl, cosT/nl);
        uv.push(u, 1 - v);
      }
    }
    for (let x = 0; x < radialSegments; x++) {
      const a = x, b = x + radialSegments + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    if (!openEnded) {
      if (rTop > 0) {
        const cIdx = pos.length / 3;
        pos.push(0, halfH, 0); norm.push(0, 1, 0); uv.push(0.5, 0.5);
        for (let x = 0; x <= radialSegments; x++) {
          const theta = (x / radialSegments) * Math.PI * 2;
          pos.push(rTop * Math.sin(theta), halfH, rTop * Math.cos(theta));
          norm.push(0, 1, 0); uv.push(0.5, 0.5);
        }
        for (let x = 0; x < radialSegments; x++) {
          idx.push(cIdx, cIdx + 1 + x, cIdx + 2 + x);
        }
      }
      if (rBottom > 0) {
        const cIdx = pos.length / 3;
        pos.push(0, -halfH, 0); norm.push(0, -1, 0); uv.push(0.5, 0.5);
        for (let x = 0; x <= radialSegments; x++) {
          const theta = (x / radialSegments) * Math.PI * 2;
          pos.push(rBottom * Math.sin(theta), -halfH, rBottom * Math.cos(theta));
          norm.push(0, -1, 0); uv.push(0.5, 0.5);
        }
        for (let x = 0; x < radialSegments; x++) {
          idx.push(cIdx, cIdx + 2 + x, cIdx + 1 + x);
        }
      }
    }
    this.positions = new Float32Array(pos);
    this.normals = new Float32Array(norm);
    this.uvs = new Float32Array(uv);
    this.indices = new Uint16Array(idx);
  }
}

export class ConeGeometry extends CylinderGeometry {
  constructor(radius = 1, height = 1, radialSegments = 20, openEnded = false) {
    super(0, radius, height, radialSegments, openEnded);
  }
}

export class TorusGeometry extends BufferGeometry {
  constructor(radius = 1, tube = 0.25, radialSegments = 14, tubularSegments = 32) {
    super();
    const pos = [], norm = [], uv = [], idx = [];
    for (let j = 0; j <= radialSegments; j++) {
      for (let i = 0; i <= tubularSegments; i++) {
        const u = (i / tubularSegments) * Math.PI * 2;
        const v = (j / radialSegments) * Math.PI * 2;
        const cx = (radius + tube * Math.cos(v)) * Math.cos(u);
        const cy = (radius + tube * Math.cos(v)) * Math.sin(u);
        const cz = tube * Math.sin(v);
        pos.push(cx, cy, cz);
        const tx = radius * Math.cos(u), ty = radius * Math.sin(u);
        const nx = cx - tx, ny = cy - ty, nz = cz;
        const l = Math.hypot(nx, ny, nz) || 1;
        norm.push(nx / l, ny / l, nz / l);
        uv.push(i / tubularSegments, j / radialSegments);
      }
    }
    for (let j = 1; j <= radialSegments; j++) {
      for (let i = 1; i <= tubularSegments; i++) {
        const a = (tubularSegments + 1) * j + i - 1;
        const b = (tubularSegments + 1) * (j - 1) + i - 1;
        const c = (tubularSegments + 1) * (j - 1) + i;
        const d = (tubularSegments + 1) * j + i;
        idx.push(a, b, d, b, c, d);
      }
    }
    this.positions = new Float32Array(pos);
    this.normals = new Float32Array(norm);
    this.uvs = new Float32Array(uv);
    this.indices = new Uint16Array(idx);
  }
}

export class RingGeometry extends BufferGeometry {
  constructor(innerRadius = 1, outerRadius = 2, thetaSegments = 48) {
    super();
    const pos = [], norm = [], uv = [], idx = [];
    for (let i = 0; i <= thetaSegments; i++) {
      const u = i / thetaSegments;
      const theta = u * Math.PI * 2;
      const c = Math.cos(theta), s = Math.sin(theta);
      pos.push(innerRadius * c, 0, innerRadius * s);
      norm.push(0, 1, 0);
      uv.push(u, 0);
      pos.push(outerRadius * c, 0, outerRadius * s);
      norm.push(0, 1, 0);
      uv.push(u, 1);
    }
    for (let i = 0; i < thetaSegments; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, b, c, b, d, c);
      idx.push(a, c, b, b, c, d);
    }
    this.positions = new Float32Array(pos);
    this.normals = new Float32Array(norm);
    this.uvs = new Float32Array(uv);
    this.indices = new Uint16Array(idx);
  }
}

export class PlaneGeometry extends BufferGeometry {
  constructor(w = 1, h = 1) {
    super();
    const hw = w/2, hh = h/2;
    this.positions = new Float32Array([
      -hw, 0,  hh,
       hw, 0,  hh,
       hw, 0, -hh,
      -hw, 0, -hh
    ]);
    this.normals = new Float32Array([0,1,0, 0,1,0, 0,1,0, 0,1,0]);
    this.uvs = new Float32Array([0,0, 1,0, 1,1, 0,1]);
    this.indices = new Uint16Array([0,1,2, 0,2,3, 0,2,1, 0,3,2]);
  }
}
