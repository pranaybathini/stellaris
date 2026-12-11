// Rendering pipeline: a sky pass (rotation-only camera, so planets sit at infinity), the world pass,
// half-resolution bloom and tone mapping. Resolution adapts to hold the frame rate.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { QualityController, QUALITY_PRESETS } from './quality.js';

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false;

    this.skyScene = new THREE.Scene();
    this.skyCamera = new THREE.PerspectiveCamera(65, 1, 10, 200000);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(65, 1, 0.1, 6000);

    this.presetName = 'high';
    this.autoPreset = true;
    this.preset = QUALITY_PRESETS.high;
    this.quality = new QualityController();
    this.width = 1; this.height = 1;

    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    this.skyPass = new RenderPass(this.skyScene, this.skyCamera);
    this.worldPass = new RenderPass(this.scene, this.camera);
    this.worldPass.clear = false;
    this.worldPass.clearDepth = true;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.95, 0.55, 0.82);
    this.composer.addPass(this.skyPass);
    this.composer.addPass(this.worldPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  setPreset(name) {
    this.presetName = QUALITY_PRESETS[name] ? name : 'high';
    this.preset = QUALITY_PRESETS[this.presetName];
    this.bloom.enabled = this.preset.bloom;
    this.bloom.strength = this.preset.bloomStrength;
    // Multisampling on the scene target. Changing it needs fresh render targets.
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      if (rt.samples !== this.preset.msaa) { rt.samples = this.preset.msaa; rt.dispose(); }
    }
    this.resize();
  }

  pixelRatio() {
    return Math.min(window.devicePixelRatio || 1, this.preset.pixelRatioCap) * this.quality.scale;
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.width = w; this.height = h;
    const pr = this.pixelRatio();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    // Bloom at half resolution: it is a blur, so nobody can tell, and it halves its cost.
    this.bloom.setSize(Math.max(1, Math.floor(w * pr / 2)), Math.max(1, Math.floor(h * pr / 2)));
    for (const cam of [this.camera, this.skyCamera]) { cam.aspect = w / h; cam.updateProjectionMatrix(); }
  }

  /** Feed the frame time to the adaptive resolution controller. */
  sampleFrame(ms) {
    const r = this.quality.sample(ms);
    if (r === 'floor') this.stepDown();
    else if (r) this.resize();
  }

  /** In auto quality, a machine that is slow even at the lowest resolution gets a cheaper preset. */
  stepDown() {
    if (!this.autoPreset) return;
    const order = ['high', 'medium', 'low'];
    const i = order.indexOf(this.presetName);
    if (i < 0 || i >= order.length - 1) return;
    this.quality.scale = Math.min(this.quality.maxScale, 0.85);
    this.setPreset(order[i + 1]);
  }

  render() {
    this.renderer.info.reset();
    this.skyCamera.quaternion.copy(this.camera.getWorldQuaternion(_q));
    if (this.skyCamera.fov !== this.camera.fov) { this.skyCamera.fov = this.camera.fov; this.skyCamera.updateProjectionMatrix(); }
    this.composer.render();
  }

  get drawCalls() { return this.renderer.info.render.calls; }
}

const _q = new THREE.Quaternion();
