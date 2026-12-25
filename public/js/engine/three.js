// THREE-compatible namespace object. Game code uses THREE.X; main.js also publishes it as window.THREE
// (missions.js and the browser tests read window.THREE).
import { Color, Euler, MathUtils, Matrix4, Quaternion, Vector3 } from './math.js';
import { Group, Mesh, Object3D, PerspectiveCamera, Points, Scene } from './scene.js';
import { BoxGeometry, BufferGeometry, ConeGeometry, CylinderGeometry, PlaneGeometry, RingGeometry, SphereGeometry, TorusGeometry } from './geometry.js';
import { Material } from './material.js';
import { WebGLRenderer } from './renderer.js';

export const THREE = {
  MathUtils, Color, Vector3, Euler, Quaternion, Matrix4,
  Object3D, Group, Scene, PerspectiveCamera,
  BufferGeometry, BoxGeometry, SphereGeometry, CylinderGeometry,
  ConeGeometry, TorusGeometry, RingGeometry, PlaneGeometry,
  Mesh, Points, Material, WebGLRenderer
};
