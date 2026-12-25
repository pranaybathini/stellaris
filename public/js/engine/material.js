// Material: one parameter bag consumed by the mesh shaders (the renderer picks a program from `type`).
// Colours are authored in sRGB and linearised on upload; emissiveStrength is in linear HDR units
// (emissiveIntensity is the legacy name of the same value).
import { Color } from './math.js';

// Materials
export class Material {
  constructor(opts = {}) {
    this.type = opts.type || 'standard';
    this.color = new Color(opts.color !== undefined ? opts.color : 0xffffff);
    this.emissive = new Color(opts.emissive !== undefined ? opts.emissive : 0x000000);
    this.emissiveStrength = opts.emissiveStrength !== undefined ? opts.emissiveStrength : opts.emissiveIntensity !== undefined ? opts.emissiveIntensity : 1.0;
    this.metalness = opts.metalness !== undefined ? opts.metalness : 0.6;
    this.roughness = opts.roughness !== undefined ? opts.roughness : 0.35;
    this.opacity = opts.opacity !== undefined ? opts.opacity : 1.0;
    this.transparent = !!opts.transparent;
    this.additive = !!opts.additive;
    this.wireframe = !!opts.wireframe;
    this.decalPattern = opts.decalPattern || 0;
    this.accentColor = new Color(opts.accentColor !== undefined ? opts.accentColor : 0x00e5ff);
    this.planetType = opts.planetType || 0;
    this.secondaryColor = new Color(opts.secondaryColor !== undefined ? opts.secondaryColor : 0x1e293b);
    this.seed = opts.seed || 1.0;
  }
  get emissiveIntensity() { return this.emissiveStrength; }
  set emissiveIntensity(v) { this.emissiveStrength = v; }
}
