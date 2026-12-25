// Scene graph: Object3D, Group, Scene, PerspectiveCamera, Mesh, Points.
import { Color, Euler, Matrix4, Quaternion, Vector3 } from './math.js';

export class Object3D {
  constructor() {
    this.position = new Vector3();
    this.rotation = new Euler();
    this.quaternion = new Quaternion();
    this.scale = new Vector3(1, 1, 1);
    this.matrix = new Matrix4();
    this.matrixWorld = new Matrix4();
    this.children = [];
    this.parent = null;
    this.visible = true;
    this.userData = {};
    this.useQuaternion = false;
  }
  add(child) {
    if (!child) return this;
    if (child.parent) child.parent.remove(child);
    child.parent = this;
    this.children.push(child);
    return this;
  }
  remove(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      child.parent = null;
      this.children.splice(idx, 1);
    }
    return this;
  }
  clear() {
    for (const c of this.children) c.parent = null;
    this.children.length = 0;
    return this;
  }
  updateMatrixWorld(force) {
    if (!this.useQuaternion) {
      this.quaternion.setFromEuler(this.rotation);
    }
    this.matrix.compose(this.position, this.quaternion, this.scale);
    if (this.parent) {
      this.matrixWorld.multiplyMatrices(this.parent.matrixWorld, this.matrix);
    } else {
      this.matrixWorld.copy(this.matrix);
    }
    for (let i = 0; i < this.children.length; i++) {
      if (this.children[i].visible) {
        this.children[i].updateMatrixWorld(force);
      }
    }
  }
}

export class Group extends Object3D {}
export class Scene extends Object3D {
  constructor() {
    super();
    this.background = new Color(0x02050a);
    this.fogColor = new Color(0x030816);
    this.fogDensity = 0.0004;
  }
}

export class PerspectiveCamera extends Object3D {
  constructor(fov = 60, aspect = 1.77, near = 0.5, far = 25000) {
    super();
    this.fov = fov;
    this.aspect = aspect;
    this.near = near;
    this.far = far;
    this.target = new Vector3(0, 0, 0);
    this.up = new Vector3(0, 1, 0);
    this.projectionMatrix = new Matrix4();
    this.viewMatrix = new Matrix4();
    this.updateProjectionMatrix();
  }
  updateProjectionMatrix() {
    this.projectionMatrix.makePerspective(this.fov, this.aspect, this.near, this.far);
  }
  lookAt(x, y, z) {
    if (x instanceof Vector3) this.target.copy(x);
    else this.target.set(x, y, z);
    this.viewMatrix.lookAt(this.position, this.target, this.up);
  }
}

export class Mesh extends Object3D {
  constructor(geometry, material) {
    super();
    this.geometry = geometry;
    this.material = material;
  }
}

export class Points extends Object3D {
  constructor(geometry, material) {
    super();
    this.geometry = geometry;
    this.material = material;
  }
}
