// Program cache: compiles assembled programs on first use through gl-health's checked compiler, falls
// back to the GLSL ES 1.00 fallback shaders when a main program fails, and caches uniform/attribute locations.
import { compileProgram } from '../platform/gl-health.js';
import { assembleProgram } from './shaders/common.js';

export const ATTRIB_LOCATIONS = { aPosition: 0 };

export class ProgramCache {
  /**
   * @param {WebGLRenderingContext|WebGL2RenderingContext} gl
   * @param {{glsl3:boolean, fragDepthExt:boolean, logDepth:boolean}} caps
   */
  constructor(gl, caps) {
    this.gl = gl;
    this.caps = caps;
    this.entries = new Map();
    this.errors = [];     // { name, stage, log } for every failed compile, fallbacks included
    this.epoch = 0;       // bumped whenever entries are dropped, so callers can cache get() results safely
  }

  /**
   * Program for `key`, built on first use. build() returns { vs, fs, defines?, fallback?: => {vs, fs, defines?} }.
   * The entry's program is null when both the main and the fallback program failed.
   */
  get(key, build) {
    let e = this.entries.get(key);
    if (e) return e;
    const src = build();
    e = this._compile(key, src);
    if (!e.program && src.fallback) {
      const fb = this._compile(key + ' (fallback)', src.fallback());
      fb.fallbackFor = key;
      if (fb.program) e = fb; else e.fallbackFailed = true;
    }
    e.key = key;
    this.entries.set(key, e);
    return e;
  }

  _compile(name, { vs, fs, defines }) {
    const a = assembleProgram({ vs, fs, defines, glsl3: this.caps.glsl3, fragDepthExt: this.caps.fragDepthExt, logDepth: this.caps.logDepth });
    const r = compileProgram(this.gl, a.vs, a.fs, name, { attribLocations: ATTRIB_LOCATIONS });
    if (!r.ok) {
      for (const err of r.errors) this.errors.push({ name, stage: err.stage, log: err.formatted || err.log });
      if (typeof console !== 'undefined') console.error(`[renderer] program "${name}" failed:\n` + r.errors.map((x) => x.formatted || x.log).join('\n'));
    }
    const gl = this.gl;
    const uniforms = new Map(), attribs = new Map();
    return {
      name, program: r.program, ms: r.ms, logDepth: a.logDepth, frameStamp: -1,
      u(n) { if (!uniforms.has(n)) uniforms.set(n, r.program ? gl.getUniformLocation(r.program, n) : null); return uniforms.get(n); },
      a(n) { if (!attribs.has(n)) attribs.set(n, r.program ? gl.getAttribLocation(r.program, n) : -1); return attribs.get(n); },
    };
  }

  /** Summary for diagnostics. */
  list() {
    return [...this.entries.values()].map((e) => ({ key: e.key, ok: !!e.program, fallback: !!e.fallbackFor, fallbackFailed: !!e.fallbackFailed, ms: e.ms, logDepth: e.logDepth }));
  }

  /** True when some key has no working program at all. */
  hasDeadProgram() { for (const e of this.entries.values()) if (!e.program) return true; return false; }

  /** Delete every program and forget recorded failures, so the next get() compiles from source again. */
  reset() {
    this.dispose();
    this.errors = [];
  }

  dispose() {
    for (const e of this.entries.values()) if (e.program && !this.gl.isContextLost()) this.gl.deleteProgram(e.program);
    this.entries.clear();
    this.epoch++;
  }
}
