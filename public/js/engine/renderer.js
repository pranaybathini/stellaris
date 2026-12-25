// WebGLRenderer: context through gl-health's fallback ladder, per-mode mesh programs, log depth, the
// colour pipeline, context-loss recovery, a first-frame probe and the diagnostics overlay.
import { Mesh, Points } from './scene.js';
import { meshProgramKey, meshProgramSource } from './shaders/mesh.js';
import { starFS, starVS } from './shaders/points.js';
import { lineFS, lineVS } from './shaders/lines.js';
import { glareFS, glareVS } from './shaders/glare.js';
import { AMBIENT_FRACTION, AMBIENT_TINT, MAX_POINT_LIGHTS, createLighting, eclipseFraction, kelvinToSrgb } from './light.js';
import { BufferGeometry } from './geometry.js';
import { logDepthFC, srgbToLinear } from './shaders/common.js';
import { ProgramCache } from './programs.js';
import { DEFAULT_TIER, QUALITY_PRESETS, resolveQuality } from './quality.js';
import {
  applyCanvasSize, collectDiagnostics, createContext, probeFrame, safeCanvasSize, showDiagnostics, watchContext,
} from '../platform/gl-health.js';
import { FALLBACK_PROGRAMS, programForMaterialType } from '../platform/fallback-shaders.js';

export { QUALITY_PRESETS, resolveQuality };

let activeRenderer = null;   // the most recently created renderer (the game has one)

/** Module-level form of renderer.applyQuality for callers that hold the module, not the instance. */
export function applyQuality(tier, ctx) {
  return activeRenderer ? activeRenderer.applyQuality(tier, ctx) : resolveQuality(tier, ctx);
}

/**
 * Linear exposure multiplier used until the game calls setExposure. Chosen so the hangar, flight and hyperspace scenes keep the brightness of
 * baseline renders under AgX.
 */
export const DEFAULT_EXPOSURE = 1.0;

const PROBE_FRAMES = [1, 10, 60];          // counted frames that drew at least one mesh
const RESTORE_TIMEOUT_MS = 3000;
const PROBE_GRID = { cols: 12, rows: 8 };

const MESH_UNIFORM_SCRATCH = new Float32Array(3);
function linColor(c, out = MESH_UNIFORM_SCRATCH) {
  out[0] = srgbToLinear(c.r); out[1] = srgbToLinear(c.g); out[2] = srgbToLinear(c.b);
  return out;
}
const ZERO3 = [0, 0, 0];
const LIGHTING_STALE_FRAMES = 2;     // a lighting record older than this falls back to envState's legacy values
const SWEEP_EVERY = 240;             // frames between sweeps for GPU buffers of geometry no longer in the scene

// Unit quad for the star glare billboard (engine-internal geometry, never swept).
function makeQuad() {
  const g = new BufferGeometry();
  g.positions = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
  g.indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
  g._internal = true;
  return g;
}

const KEY_P = [0, 0, 0], KEY_D = new Float32Array(3);
const SHIP_POS = new Float32Array(3), GLARE_CENTER = new Float32Array(3);
const BAND_NORMAL = new Float32Array([0.42, 0.86, 0.29]);

// Visible meshes, point clouds and streak batches under `root`, into F's lists (recursive, no closure per frame).
function collectDrawables(obj, F) {
  if (!obj.visible) return;
  if (obj instanceof Mesh && obj.geometry && obj.material) {
    const m = obj.material;
    if (m.transparent || m.additive || m.opacity < 1.0) F.transparent.push(obj); else F.opaque.push(obj);
  } else if (obj instanceof Points && obj.geometry) {
    if (obj.userData.isLineStreaks) F.lines.push(obj); else F.points.push(obj);
  }
  const ch = obj.children;
  for (let i = 0; i < ch.length; i++) collectDrawables(ch[i], F);
}
// { m, e, i } draw records from a pool that grows to the largest scene seen and is then reused.
function drawItems(F, out, meshes, renderer, base) {
  out.length = 0;
  for (let i = 0; i < meshes.length; i++) {
    const k = base + i;
    const it = F.pool[k] || (F.pool[k] = { m: null, e: null, i: 0 });
    it.m = meshes[i]; it.e = renderer._meshProgram(meshes[i].material); it.i = i;
    out.push(it);
  }
  return out;
}
const byProgramThenOrder = (a, b) => (a.e.key < b.e.key ? -1 : a.e.key > b.e.key ? 1 : a.i - b.i);
const isStarMaterial = (m) => m && m.type === 'planet' && m.planetType === 3;

// ---- Per-frame buffers and local-light packing (no allocation per frame) ----
const NO_POINTS = [];
const ONE3 = [1, 1, 1];
const TROT0 = [1, 0];
const TRAVEL0 = [0, 0, -1];
const LEGACY_AMBIENT = [AMBIENT_FRACTION * AMBIENT_TINT[0], AMBIENT_FRACTION * AMBIENT_TINT[1], AMBIENT_FRACTION * AMBIENT_TINT[2]];
/** Softening (render units^2) added to d^2 in the local-light falloff: the shader's fixed 0.25 for a single lamp. */
export const POINT_SOFT = 0.25;
const MERGED_MIN_COS = 0.17;       // a merged fill spot never opens past about 80 degrees, so ceilings stay dark

function makeEnvBuffers() {
  const M = MAX_POINT_LIGHTS;
  const B = {
    env: {}, cam: new Float32Array(3), sunDir: new Float32Array(3), sunPos: new Float32Array(4), occluder: new Float32Array(4),
    atmoCol: new Float32Array(3), bases: new Float32Array(15),
    pp: new Float32Array(M * 4), pc: new Float32Array(M * 3), pd: new Float32Array(M * 4), ps: new Float32Array(M),
    mpp: new Float32Array(M * 4), mpc: new Float32Array(M * 3), mpd: new Float32Array(M * 4), mps: new Float32Array(M),
    n: 0, fillPos: new Float32Array(3), fillCol: new Float32Array(3), fillMax: 0, fillW: 0,
  };
  return B;
}

function linInto(c, out) {
  if (!c) { out[0] = out[1] = out[2] = 0; return out; }
  out[0] = srgbToLinear(c.r); out[1] = srgbToLinear(c.g); out[2] = srgbToLinear(c.b);
  return out;
}

/**
 * Pack the frame's local lights (nearest-first) into the uniform arrays. Up to `cap` slots: when there are more
 * lights than slots, the nearest cap-1 stay exact and the rest merge into one fill light in the last slot
 * (power-weighted centroid, summed colour, falloff softened by the group's spread like a disc emitter, cone
 * widened to cover the group). Also the single-light summary the fallback programs use, over every light.
 * Returns the slot count.
 */
export function packLocalLights(B, pts, cap) {
  const { pp, pc, pd, ps } = B;
  pp.fill(0); pc.fill(0); ps.fill(POINT_SOFT);
  for (let i = 0; i < MAX_POINT_LIGHTS; i++) { pd[i * 4] = 0; pd[i * 4 + 1] = -1; pd[i * 4 + 2] = 0; pd[i * 4 + 3] = -2; }
  const total = pts.length;
  const exact = total <= cap ? total : Math.max(cap - 1, 0);
  for (let i = 0; i < exact; i++) {
    const p = pts[i];
    pp[i * 4] = p.pos[0]; pp[i * 4 + 1] = p.pos[1]; pp[i * 4 + 2] = p.pos[2]; pp[i * 4 + 3] = p.range || 10;
    pc[i * 3] = p.color[0]; pc[i * 3 + 1] = p.color[1]; pc[i * 3 + 2] = p.color[2];
    if (p.dir) { pd[i * 4] = p.dir[0]; pd[i * 4 + 1] = p.dir[1]; pd[i * 4 + 2] = p.dir[2]; pd[i * 4 + 3] = p.cosOuter === undefined ? 0.5 : p.cosOuter; }
  }
  let n = exact;
  if (total > exact && cap > 0) n = mergeLights(B, pts, exact, total, exact) ? exact + 1 : exact;
  B.n = n;
  // Fallback summary over all lights.
  let w = 0, mx = 0; const fp = B.fillPos, fc = B.fillCol;
  fp[0] = fp[1] = fp[2] = 0; fc[0] = fc[1] = fc[2] = 0;
  for (let i = 0; i < total; i++) {
    const p = pts[i], pw = p.color[0] + p.color[1] + p.color[2];
    w += pw; fc[0] += p.color[0]; fc[1] += p.color[1]; fc[2] += p.color[2];
    fp[0] += p.pos[0] * pw; fp[1] += p.pos[1] * pw; fp[2] += p.pos[2] * pw;
  }
  mx = Math.max(fc[0], fc[1], fc[2]);
  if (w > 0) { fp[0] /= w; fp[1] /= w; fp[2] /= w; }
  if (mx > 0) { fc[0] /= mx; fc[1] /= mx; fc[2] /= mx; }
  B.fillW = w; B.fillMax = mx;
  return n;
}

function mergeLights(B, pts, from, to, slot) {
  const { pp, pc, pd, ps } = B;
  let w = 0, cx = 0, cy = 0, cz = 0, r = 0, g = 0, b = 0, dx = 0, dy = 0, dz = 0, spots = 0, minCos = 1, range = 0;
  for (let i = from; i < to; i++) {
    const p = pts[i], pw = p.color[0] + p.color[1] + p.color[2];
    w += pw; r += p.color[0]; g += p.color[1]; b += p.color[2];
    cx += p.pos[0] * pw; cy += p.pos[1] * pw; cz += p.pos[2] * pw;
    range = Math.max(range, p.range || 10);
    if (p.dir) { spots++; dx += p.dir[0] * pw; dy += p.dir[1] * pw; dz += p.dir[2] * pw; minCos = Math.min(minCos, p.cosOuter === undefined ? 0.5 : p.cosOuter); }
  }
  if (!(w > 0)) return false;
  cx /= w; cy /= w; cz /= w;
  let s2 = 0;
  for (let i = from; i < to; i++) {
    const p = pts[i], pw = p.color[0] + p.color[1] + p.color[2];
    s2 += pw * ((p.pos[0] - cx) ** 2 + (p.pos[1] - cy) ** 2 + (p.pos[2] - cz) ** 2);
  }
  s2 /= w;
  const s = Math.sqrt(s2);
  pp[slot * 4] = cx; pp[slot * 4 + 1] = cy; pp[slot * 4 + 2] = cz; pp[slot * 4 + 3] = range + s;
  pc[slot * 3] = r; pc[slot * 3 + 1] = g; pc[slot * 3 + 2] = b;
  ps[slot] = POINT_SOFT + s2;
  const dl = Math.hypot(dx, dy, dz);
  if (spots === to - from && dl > 1e-6) {
    // widen by the angle the group's spread subtends at a third of the range (the lit floor of a hangar)
    const th = Math.min(Math.acos(Math.max(-1, Math.min(1, minCos))) + Math.atan(s / Math.max(range / 3, 1e-3)), Math.acos(MERGED_MIN_COS));
    pd[slot * 4] = dx / dl; pd[slot * 4 + 1] = dy / dl; pd[slot * 4 + 2] = dz / dl; pd[slot * 4 + 3] = Math.cos(th);
  }
  return true;
}

/** Object-space bounding sphere [cx, cy, cz, r] of a geometry's positions, cached until the array changes. */
export function boundingSphere(g) {
  const p = g && g.positions;
  if (!p || p.length < 3) return null;
  if (g._bsSrc === p && g._bsLen === p.length) return g._bs;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
  let r2 = 0;
  for (let i = 0; i < p.length; i += 3) r2 = Math.max(r2, (p[i] - cx) ** 2 + (p[i + 1] - cy) ** 2 + (p[i + 2] - cz) ** 2);
  const bs = g._bs || (g._bs = new Float64Array(4));
  bs[0] = cx; bs[1] = cy; bs[2] = cz; bs[3] = Math.sqrt(r2) * (1 + 1e-6) + 1e-6;
  g._bsSrc = p; g._bsLen = p.length;
  return bs;
}

export class WebGLRenderer {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    if (canvas) Object.defineProperty(canvas, '_stellarisRenderer', { value: this, configurable: true });
    activeRenderer = this;
    this.time = 0;
    this.exposure = DEFAULT_EXPOSURE;
    this.logDepthRequested = opts.logDepth !== false;
    this.quality = resolveQuality(opts.quality || DEFAULT_TIER);
    this.width = canvas ? canvas.width : 0;
    this.height = canvas ? canvas.height : 0;
    this._css = null;
    this._frames = 0;            // render() calls that drew
    this._meshFrames = 0;        // ... that drew at least one mesh (probe clock)
    this._probeBase = 0;
    this._probes = [];
    this._lastProbe = null;
    this._forceFallback = false;
    this._lost = false;
    this._problem = null;
    this._overlay = null;
    this._enabledAttribs = new Set();
    this.programs = null;
    this._lighting = null;
    this._lightingStamp = -1e9;
    this._uploaded = new Set();     // geometries holding GPU buffers (for disposal and the sweep)
    this._glareQuad = makeQuad();
    this.onQualityRequest = null;   // optional hook: the settings owner persists a quality choice from the overlay
    this._ctx = createContext(canvas, { attributes: { alpha: false, antialias: this.quality.antialias, preserveDrawingBuffer: false } });
    this.gl = this._ctx.gl;
    if (!this.gl) {
      console.error('[renderer] WebGL unavailable', this._ctx.creationErrors);
      this._showProblem('webgl-unavailable');
      return;
    }
    this._watch = watchContext(canvas, {
      onLost: () => this._onLost(),
      onRestored: () => this._onRestored(),
    });
    this._setupGL();
  }

  // ------------------------------------------------------------------------------------------
  // Context, capabilities, loss and restore
  // ------------------------------------------------------------------------------------------

  _setupGL() {
    const gl = this.gl;
    const glsl3 = this._ctx.version === 2;
    const fragDepthExt = !glsl3 && !!gl.getExtension('EXT_frag_depth');
    this.caps = {
      glsl3, fragDepthExt,
      logDepth: this.logDepthRequested && (glsl3 || fragDepthExt),
      uintIndices: glsl3 || !!gl.getExtension('OES_element_index_uint'),
    };
    this._loseExt = gl.getExtension('WEBGL_lose_context');
    if (this.programs) this.programs.dispose();
    this.programs = new ProgramCache(gl, this.caps);
    this._gen = (this._gen || 0) + 1;     // geometry GPU buffers from an older generation are re-uploaded
    if (this._uploaded) this._uploaded.clear();
    this._enabledAttribs.clear();
    if (this._css) this.setSize(this._css.w, this._css.h);
  }

  _onLost() {
    this._lost = true;
    clearTimeout(this._restoreTimer);
    this._restoreTimer = setTimeout(() => { if (this._lost) this._showProblem('context-lost'); }, RESTORE_TIMEOUT_MS);
  }

  _onRestored() {
    this._lost = false;
    clearTimeout(this._restoreTimer);
    if (this._problem === 'context-lost') this._closeOverlay();
    this.programs = null;                 // the old programs died with the context; nothing to delete
    this._setupGL();
    this._restartProbe();
  }

  _retry() {
    if (this._lost && this._loseExt) {
      try { this._loseExt.restoreContext(); return; } catch { /* not lost through the extension */ }
    }
    if (this._lost && typeof location !== 'undefined') { location.reload(); return; }
    this._forceFallback = false;
    this._rebuildPrograms();
    this._restartProbe();
  }

  // Drop every compiled program (and its recorded errors) so the next frame recompiles from source. A retry or
  // a quality change must not keep showing a failure from programs that are no longer in use.
  _rebuildPrograms() {
    if (!this.gl || this._lost) return;
    if (this.programs) this.programs.dispose();
    this.programs = new ProgramCache(this.gl, this.caps);
    this._enabledAttribs.forEach((loc) => this.gl.disableVertexAttribArray(loc));
    this._enabledAttribs.clear();
  }

  _restartProbe() { this._probeBase = this._meshFrames; this._probes = []; }

  // ------------------------------------------------------------------------------------------
  // Public API
  // ------------------------------------------------------------------------------------------

  /** Size the drawing buffer for a CSS size, honouring the quality preset's DPR cap, scale and pixel budget. */
  setSize(w, h) {
    this._css = { w, h };
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const q = this.quality;
    const size = safeCanvasSize(this.gl, w, h, dpr, q.pixelBudget, { maxDpr: q.maxDpr, resolutionScale: q.resolutionScale });
    if (!this.gl) {
      this.canvas.width = size.width; this.canvas.height = size.height;
      this.width = size.width; this.height = size.height;
      return;
    }
    const applied = applyCanvasSize(this.canvas, this.gl, size);
    this.width = applied.width; this.height = applied.height;
    this._size = { css: [w, h], requested: [size.width, size.height], buffer: [applied.width, applied.height], dpr: size.dpr, reasons: size.reasons };
  }

  /** Linear exposure multiplier (1 = sunlit white paint maps to scene white before tone mapping). */
  setExposure(ev) {
    const v = Number(ev);
    if (Number.isFinite(v) && v > 0) this.exposure = Math.min(64, Math.max(1 / 64, v));
    return this.exposure;
  }

  /**
   * Hand the renderer this frame's lighting record (engine/light.js createLighting shape). It is used while it
   * is fresh (stamped within LIGHTING_STALE_FRAMES rendered frames); otherwise envState's legacy sun is used.
   */
  setLighting(record) {
    this._lighting = record || null;
    this._lightingStamp = this._frames;
  }

  /** Release the GPU buffers of every geometry under obj (inclusive). Materials hold no GPU state. */
  disposeObject(obj) {
    if (!obj) return;
    const walk = (o) => {
      if (o.geometry) this.disposeGeometry(o.geometry);
      if (o.children) for (let i = 0; i < o.children.length; i++) walk(o.children[i]);
    };
    walk(obj);
  }

  /** Alias of disposeGeometry. */
  releaseGeometry(geom) { this.disposeGeometry(geom); }

  /** Delete one geometry's GPU buffers. It re-uploads on its next draw, so this is safe on shared geometry. */
  disposeGeometry(geom) {
    const gpu = geom && geom._gpu;
    if (!gpu) return;
    geom._gpu = null;
    this._uploaded.delete(geom);
    const gl = this.gl;
    if (!gl || gpu.gen !== this._gen || gl.isContextLost()) return;
    for (const k of ['posBuf', 'normBuf', 'uvBuf', 'colBuf', 'extBuf', 'idxBuf']) if (gpu[k]) gl.deleteBuffer(gpu[k]);
  }

  /** Delete GPU buffers and programs. The renderer is unusable afterwards. */
  dispose() {
    for (const g of [...this._uploaded]) this.disposeGeometry(g);
    if (this.programs) this.programs.dispose();
    this._closeOverlay();
    if (activeRenderer === this) activeRenderer = null;
  }

  /**
   * Apply a quality tier: LOW | MEDIUM | HIGH | ULTRA | AUTO (any case). AUTO uses gl-health's
   * pickQualityTier with the context's renderer string and optional ctx.warmupMs / ctx.saved.
   * Changing MSAA needs a new context, so quality.antialiasPending says it applies on the next load.
   * Returns the resolved preset; callers read starCountMultiplier / streakCountMultiplier from it.
   */
  applyQuality(tier, ctx = {}) {
    const info = this._ctx && this._ctx.info;
    const q = resolveQuality(tier, { renderer: info && info.renderer, ...ctx });
    const attrs = this._ctx && this._ctx.attributes;
    q.antialiasPending = !!attrs && q.antialias !== !!attrs.antialias;
    const prev = this.quality;
    this.quality = q;
    // Programs specialised for the old tier are never used again: free them (and any failure they recorded).
    if (prev && (prev.shaderTier !== q.shaderTier || prev.octaves !== q.octaves || prev.scatterSteps !== q.scatterSteps || prev.cloudShadows !== q.cloudShadows)) {
      this._rebuildPrograms();
    }
    if (this._css) this.setSize(this._css.w, this._css.h);
    return q;
  }

  /** JSON-safe health report: context, programs, shader errors, context loss, frame probes, quality, size. */
  diagnostics() {
    const errors = this.programs ? this.programs.errors : [];
    const dead = this.programs ? new Set(this.programs.list().filter((p) => !p.ok).map((p) => p.key)) : new Set();
    const report = collectDiagnostics({
      context: this._ctx,
      // Only failures with no working fallback count as a shader problem; recovered ones are listed below.
      shaderErrors: errors.filter((e) => dead.has(e.name.replace(/ \(fallback\)$/, ''))),
      contextLost: this._watch || null,
      frame: this._lastProbe,
      quality: this.quality,
      skipSupportProbe: true,
    });
    if (this._problem) report.problem = this._problem;
    report.renderer = {
      exposure: this.exposure,
      logDepth: !this.caps ? 'none' : this.caps.logDepth ? (this.caps.glsl3 ? 'gl_FragDepth' : 'EXT_frag_depth') : 'linear',
      glsl: this.caps ? (this.caps.glsl3 ? '300 es' : '100') : null,
      programs: this.programs ? this.programs.list() : [],
      forcedFallback: this._forceFallback,
      recoveredShaderErrors: errors.filter((e) => !dead.has(e.name.replace(/ \(fallback\)$/, ''))).map((e) => ({ name: e.name, stage: e.stage })),
      frames: this._frames,
      probes: this._probes.slice(),
      size: this._size || null,
      lost: this._lost,
    };
    return report;
  }

  // ------------------------------------------------------------------------------------------
  // Programs and geometry
  // ------------------------------------------------------------------------------------------

  // Program for a material, cached on the material until the tier, the fallback switch or the program cache
  // changes (the key strings and build closure are then not rebuilt per mesh per frame).
  _meshProgram(material) {
    const c = material._prog, P = this.programs;
    if (c && c.q === this.quality && c.ff === this._forceFallback && c.pc === P && c.ep === P.epoch && c.t === material.type && c.pt === material.planetType) return c.e;
    const e = this._meshProgramUncached(material);
    const o = c || (material._prog = { q: null, ff: false, pc: null, ep: 0, t: '', pt: 0, e: null });
    o.q = this.quality; o.ff = this._forceFallback; o.pc = P; o.ep = P.epoch; o.t = material.type; o.pt = material.planetType; o.e = e;
    return e;
  }

  _meshProgramUncached(material) {
    const q = this.quality;
    const mode = meshProgramKey(material);
    const fbKey = programForMaterialType(material.type);
    if (q.shaderTier === 'fallback' || this._forceFallback) {
      return this.programs.get('fallback:' + fbKey, () => FALLBACK_PROGRAMS[fbKey]);
    }
    const tierDep = mode === 'planet' || mode === 'thalassa' || mode === 'atmosphere';
    const key = 'mesh:' + mode + (tierDep ? `:o${q.octaves}s${q.scatterSteps}${q.cloudShadows ? 'c' : ''}` : '');
    return this.programs.get(key, () => ({
      ...meshProgramSource(mode, { octaves: q.octaves, scatterSteps: q.scatterSteps, cloudShadows: !!q.cloudShadows }),
      fallback: () => FALLBACK_PROGRAMS[fbKey],
    }));
  }

  _uploadGeometry(geom) {
    const gl = this.gl;
    if (geom._gpu && geom._gpu.gen === this._gen) return geom._gpu;
    const gpu = { gen: this._gen };
    const buf = (target, data, usage) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, usage); return b; };
    gpu.posBuf = buf(gl.ARRAY_BUFFER, geom.positions, gl.STATIC_DRAW);
    if (geom.normals) gpu.normBuf = buf(gl.ARRAY_BUFFER, geom.normals, gl.STATIC_DRAW);
    if (geom.uvs) gpu.uvBuf = buf(gl.ARRAY_BUFFER, geom.uvs, gl.STATIC_DRAW);
    if (geom.colors) gpu.colBuf = buf(gl.ARRAY_BUFFER, geom.colors, gl.DYNAMIC_DRAW);
    if (geom.extras) gpu.extBuf = buf(gl.ARRAY_BUFFER, geom.extras, gl.STATIC_DRAW);
    if (geom.indices) {
      gpu.idxBuf = buf(gl.ELEMENT_ARRAY_BUFFER, geom.indices, gl.STATIC_DRAW);
      gpu.count = geom.indices.length;
      gpu.idxType = geom.indices instanceof Uint32Array ? gl.UNSIGNED_INT : geom.indices instanceof Uint8Array ? gl.UNSIGNED_BYTE : gl.UNSIGNED_SHORT;
    } else {
      gpu.count = geom.positions.length / 3;
    }
    geom._gpu = gpu;
    this._uploaded.add(geom);
    return gpu;
  }

  // Enable exactly the attribute arrays in `used` (a Set of locations); disable stale ones from other programs.
  // Enable exactly the given attribute locations (negative ones ignored). Fixed parameters, no array per call.
  _useAttribs(a, b = -1, c = -1, d = -1) {
    const used = this._usedAttribs || (this._usedAttribs = new Set());
    used.clear();
    if (a >= 0) used.add(a); if (b >= 0) used.add(b); if (c >= 0) used.add(c); if (d >= 0) used.add(d);
    this._syncAttribs(used);
  }

  _syncAttribs(used) {
    const gl = this.gl;
    for (const loc of this._enabledAttribs) if (!used.has(loc)) { gl.disableVertexAttribArray(loc); this._enabledAttribs.delete(loc); }
    for (const loc of used) if (!this._enabledAttribs.has(loc)) { gl.enableVertexAttribArray(loc); this._enabledAttribs.add(loc); }
  }

  _attrib(loc, buffer, size, stride = 0, offset = 0) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
  }

  // Uniforms every program needs once per frame (camera, depth, exposure) plus the given extras.
  _frameUniforms(e, camera) {
    if (e.frameStamp === this._frames) return;
    e.frameStamp = this._frames;
    const gl = this.gl;
    gl.uniformMatrix4fv(e.u('uView'), false, camera.viewMatrix.elements);
    gl.uniformMatrix4fv(e.u('uProj'), false, camera.projectionMatrix.elements);
    gl.uniform1f(e.u('uExposure'), this.exposure);
    gl.uniform1f(e.u('uLogDepthFC'), logDepthFC(camera.far));
    e.needsEnv = true;
  }

  // ------------------------------------------------------------------------------------------
  // Frame
  // ------------------------------------------------------------------------------------------

  render(scene, camera, envState) {
    const gl = this.gl;
    if (!gl || this._lost || gl.isContextLost()) return;
    this.time = envState.time || 0;

    scene.updateMatrixWorld();
    const lit = this._freshLighting();
    const cc = lit && lit.clearColor;
    const bg = cc ? { r: cc[0], g: cc[1], b: cc[2] } : scene.background;
    gl.clearColor(bg.r, bg.g, bg.b, 1.0);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);

    // Draw lists are reused frame to frame (cleared, not reallocated).
    const F = this._lists || (this._lists = { opaque: [], transparent: [], points: [], lines: [], keyed: [], trans: [], pool: [] });
    const opaqueMeshes = F.opaque, transparentMeshes = F.transparent, pointClouds = F.points, lineBatches = F.lines;
    opaqueMeshes.length = 0; transparentMeshes.length = 0; pointClouds.length = 0; lineBatches.length = 0;
    collectDrawables(scene, F);

    this._frames++;
    this._env = this._prepareEnv(envState, camera, lit);
    if (pointClouds.length) this._renderPoints(pointClouds, camera, envState);
    // Opaque order does not matter under the depth test: group by program to cut state changes.
    const keyed = drawItems(F, F.keyed, opaqueMeshes, this, 0);
    keyed.sort(byProgramThenOrder);
    this._renderMeshList(keyed, camera, false);
    this._renderGlare(opaqueMeshes, camera);
    if (lineBatches.length) this._renderLines(lineBatches, camera);
    this._renderMeshList(drawItems(F, F.trans, transparentMeshes, this, opaqueMeshes.length), camera, true);

    // A dead program is a specific diagnosis: report it before the blank-frame probe can overwrite it.
    if (!this._problem && this.programs.hasDeadProgram()) this._showProblem('shader-failed');
    if (opaqueMeshes.length + transparentMeshes.length > 0) { this._meshFrames++; this._maybeProbe(bg); }
    if (this._frames % SWEEP_EVERY === 0) this._sweep(scene);
  }

  _freshLighting() {
    return this._lighting && this._frames - this._lightingStamp <= LIGHTING_STALE_FRAMES ? this._lighting : null;
  }

  // Free GPU buffers of geometry that is no longer reachable from the rendered scene. Geometry that comes back
  // later simply re-uploads. Engine-internal geometry is kept.
  _sweep(scene) {
    if (this._uploaded.size === 0) return;
    const live = new Set();
    const walk = (o) => { if (o.geometry) live.add(o.geometry); for (let i = 0; i < o.children.length; i++) walk(o.children[i]); };
    walk(scene);
    for (const g of [...this._uploaded]) if (!g._internal && !live.has(g)) this.disposeGeometry(g);
  }

  // Per-frame shading inputs. Allocation-free: every array lives in this._envBuf and is overwritten.
  _prepareEnv(env, camera, lit) {
    const B = this._envBuf || (this._envBuf = makeEnvBuffers());
    const v = B.env, cam = B.cam, cp = camera.position;
    cam[0] = cp.x; cam[1] = cp.y; cam[2] = cp.z;
    const L = lit || this._legacyLighting(env);
    const cap = this.quality.localLights === undefined ? MAX_POINT_LIGHTS : this.quality.localLights;
    const n = packLocalLights(B, L.points || NO_POINTS, Math.min(MAX_POINT_LIGHTS, cap));
    // Legacy uniforms for the LOW fallback programs: key direction from the camera.
    const sp = L.sunPos, sd = B.sunDir;
    if (sp[3] > 0.5) { sd[0] = sp[0] - cam[0]; sd[1] = sp[1] - cam[1]; sd[2] = sp[2] - cam[2]; } else { sd[0] = sp[0]; sd[1] = sp[1]; sd[2] = sp[2]; }
    const sl = Math.hypot(sd[0], sd[1], sd[2]) || 1; sd[0] /= sl; sd[1] /= sl; sd[2] /= sl;
    B.sunPos.set(sp); B.occluder.set(L.occluder);
    v.cameraPos = cam; v.sunDir = sd; v.sunPos = B.sunPos;
    v.sunColor = L.sunColor; v.sunRadius = L.sunRadius || 0;
    v.ambient = L.ambient; v.envAxis = L.envAxis; v.envUp = L.envUp; v.envHorizon = L.envHorizon; v.envDown = L.envDown;
    v.fillDir = L.fillDir; v.fillColor = L.fillColor; v.occluder = B.occluder;
    v.pointCount = n; v.pointPos = B.pp; v.pointCol = B.pc; v.pointDir = B.pd;
    v.bandAxis = L.bandAxis; v.bandOrigin = L.bandOrigin; v.bandColor = L.bandColor;
    // The fallback programs take one local light: the power-weighted centroid of every light, summed.
    if (B.fillW > 0) { v.pointLightPos = B.fillPos; v.pointLightColor = B.fillCol; v.pointLightIntensity = B.fillMax; }
    else { v.pointLightPos = cam; v.pointLightColor = ZERO3; v.pointLightIntensity = 0; }
    v.atmoCol = linInto(env.atmoCol, B.atmoCol);
    v.bases = env.bases || B.bases;
    v.tc = env.tc || ZERO3; v.tp = env.tp || ZERO3; v.trot = env.trot || TROT0;
    v.atmoK = env.atmoK || 0; v.atmoDens = env.atmoDens || 0;
    v.hyperIntensity = env.hyperIntensity || 0;
    v.starFade = (env.starFade === undefined ? 1 : env.starFade) * (lit ? lit.starFade : 1);
    v.streakGain = lit ? lit.streakGain : 1;
    v.aberration = lit ? lit.aberration || 0 : 0;
    v.travelDir = lit && lit.travelDir ? lit.travelDir : TRAVEL0;
    return v;
  }

  // No fresh record from game/lighting.js: a directional key from envState and the space ambient. No local
  // lights, so nothing picks up an engine-coloured tint.
  _legacyLighting(env) {
    const L = this._legacy || (this._legacy = createLighting());
    const d = env.sunDir;
    if (d) { L.sunPos[0] = d.x; L.sunPos[1] = d.y; L.sunPos[2] = d.z; } else { L.sunPos[0] = 0.5; L.sunPos[1] = 0.7; L.sunPos[2] = -0.5; }
    L.sunPos[3] = 0;
    if (env.sunColor) { L.sunColor = linInto(env.sunColor, L._sunLin || (L._sunLin = [1, 1, 1])); } else { L.sunColor = ONE3; }
    L.ambient = LEGACY_AMBIENT;
    return L;
  }

  // Local lights a mesh can receive: bit i is set when light i's range sphere and spot cone reach the mesh's
  // bounding sphere. A light that cannot reach any fragment of the mesh contributes exactly zero there, so
  // skipping it changes no pixel; it only saves the per-fragment loop iteration.
  _lightMask(mesh) {
    const B = this._envBuf, n = B ? B.n : 0;
    if (n === 0) return 0;
    const full = (1 << n) - 1;
    const bs = boundingSphere(mesh.geometry);
    if (!bs) return full;
    const me = mesh.matrixWorld.elements;
    const cx = me[0] * bs[0] + me[4] * bs[1] + me[8] * bs[2] + me[12];
    const cy = me[1] * bs[0] + me[5] * bs[1] + me[9] * bs[2] + me[13];
    const cz = me[2] * bs[0] + me[6] * bs[1] + me[10] * bs[2] + me[14];
    const s2 = Math.max(me[0] * me[0] + me[1] * me[1] + me[2] * me[2], me[4] * me[4] + me[5] * me[5] + me[6] * me[6], me[8] * me[8] + me[9] * me[9] + me[10] * me[10]);
    const R = bs[3] * Math.sqrt(s2);
    const P = B.pp, D = B.pd;
    let mask = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 4, vx = cx - P[o], vy = cy - P[o + 1], vz = cz - P[o + 2];
      const d2 = vx * vx + vy * vy + vz * vz, rr = P[o + 3] + R;
      if (d2 > rr * rr) continue;
      if (D[o + 3] > -1.5) {      // spot: outside the cone when the distance to its edge exceeds R
        const a = vx * D[o] + vy * D[o + 1] + vz * D[o + 2];
        const b = Math.sqrt(Math.max(d2 - a * a, 0));
        const co = D[o + 3], so = Math.sqrt(Math.max(1 - co * co, 0));
        if (b * co - a * so > R) continue;
      }
      mask |= 1 << i;
    }
    return mask;
  }

  // Upload the local lights of one mask to a split program (skipped when that program already holds them).
  _meshLights(e, mask) {
    if (e.lightMask === mask) return;
    e.lightMask = mask;
    const gl = this.gl, B = this._envBuf;
    if (mask === (1 << B.n) - 1) {
      gl.uniform1i(e.u('uPointCount'), B.n);
      gl.uniform4fv(e.u('uPointPos'), B.pp); gl.uniform3fv(e.u('uPointCol'), B.pc); gl.uniform4fv(e.u('uPointDir'), B.pd);
      gl.uniform1fv(e.u('uPointSoft'), B.ps);
      return;
    }
    let k = 0;
    for (let i = 0; i < B.n; i++) {
      if (!(mask & (1 << i))) continue;
      for (let c = 0; c < 4; c++) { B.mpp[k * 4 + c] = B.pp[i * 4 + c]; B.mpd[k * 4 + c] = B.pd[i * 4 + c]; }
      for (let c = 0; c < 3; c++) B.mpc[k * 3 + c] = B.pc[i * 3 + c];
      B.mps[k] = B.ps[i];
      k++;
    }
    gl.uniform1i(e.u('uPointCount'), k);
    if (k > 0) { gl.uniform4fv(e.u('uPointPos'), B.mpp); gl.uniform3fv(e.u('uPointCol'), B.mpc); gl.uniform4fv(e.u('uPointDir'), B.mpd); gl.uniform1fv(e.u('uPointSoft'), B.mps); }
  }

  _renderPoints(clouds, camera, envState) {
    const gl = this.gl;
    const e = this.programs.get('points', () => ({ vs: starVS, fs: starFS }));
    if (!e.program) return;
    gl.useProgram(e.program);
    this._frameUniforms(e, camera);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    const v = this._env;
    const sp = envState.shipPos, spv = SHIP_POS; spv[0] = sp.x; spv[1] = sp.y; spv[2] = sp.z;
    gl.uniform3fv(e.u('uShipPos'), spv);
    gl.uniform3fv(e.u('uCameraPos'), v.cameraPos);
    gl.uniform3fv(e.u('uShipForward'), v.travelDir);
    gl.uniform3fv(e.u('uBandNormal'), BAND_NORMAL);
    gl.uniform1f(e.u('uAberration'), v.aberration);
    gl.uniform1f(e.u('uStreakFactor'), envState.streakFactor || 0);
    gl.uniform1f(e.u('uStarFade'), v.starFade);
    gl.uniform1f(e.u('uToneMode'), 1);
    const aPos = e.a('aPosition'), aCol = e.a('aColor'), aSize = e.a('aSize'), aPar = e.a('aParallax');
    for (const pc of clouds) {
      const gpu = this._uploadGeometry(pc.geometry);
      if (!gpu.colBuf || !gpu.extBuf) continue;
      gl.uniform1f(e.u('uFieldRadius'), pc.userData.fieldRadius || 900.0);
      this._useAttribs(aPos, aCol, aSize, aPar);
      this._attrib(aPos, gpu.posBuf, 3);
      if (aCol >= 0) this._attrib(aCol, gpu.colBuf, 3);
      if (aSize >= 0) this._attrib(aSize, gpu.extBuf, 1, 8, 0);
      if (aPar >= 0) this._attrib(aPar, gpu.extBuf, 1, 8, 4);
      gl.drawArrays(gl.POINTS, 0, gpu.count);
    }
    gl.depthMask(true);
  }

  // Corona and glare for star meshes (material type 'planet', planetType 3). Size covers the corona (8 radii)
  // and a few degrees of veiling glare so a distant star still reads as a bright point.
  _renderGlare(meshes, camera) {
    let any = false;
    for (let i = 0; i < meshes.length && !any; i++) any = isStarMaterial(meshes[i].material);
    if (!any) return;
    const gl = this.gl;
    const e = this.programs.get('glare', () => ({ vs: glareVS, fs: glareFS }));
    if (!e.program) {
      // Glare is optional: forget the failed entry so it does not count as a dead program.
      this.programs.entries.delete('glare');
      this.programs.errors = this.programs.errors.filter((x) => x.name !== 'glare');
      return;
    }
    gl.useProgram(e.program);
    this._frameUniforms(e, camera);
    gl.uniform1f(e.u('uToneMode'), 1);
    gl.uniform3fv(e.u('uCameraPos'), this._env.cameraPos);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.depthMask(false);
    const gpu = this._uploadGeometry(this._glareQuad);
    const aPos = e.a('aPosition');
    this._useAttribs(aPos);
    this._attrib(aPos, gpu.posBuf, 3);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gpu.idxBuf);
    const cp = camera.position, w = GLARE_CENTER;
    for (const m of meshes) {
      if (!isStarMaterial(m.material)) continue;
      const me = m.matrixWorld.elements;
      w[0] = me[12]; w[1] = me[13]; w[2] = me[14];
      const scale = Math.hypot(me[0], me[1], me[2]);
      const R = (m.userData.radius || 1) * (m.userData.radius ? 1 : scale);
      const d = Math.hypot(w[0] - cp.x, w[1] - cp.y, w[2] - cp.z);
      if (!(d > R * 1.01)) continue;
      gl.uniform3fv(e.u('uCenter'), w);
      gl.uniform1f(e.u('uSize'), Math.max(R * 8, d * 0.08));
      gl.uniform1f(e.u('uStarAng'), Math.asin(Math.min(1, R / d)));
      gl.uniform3fv(e.u('uColor'), m.material.temperatureK ? starColor(m.material.temperatureK) : linColor(m.material.color));
      gl.uniform1f(e.u('uGain'), m.material.glareGain !== undefined ? m.material.glareGain : 1);
      gl.drawElements(gl.TRIANGLES, 6, gpu.idxType, 0);
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  _renderLines(batches, camera) {
    const gl = this.gl;
    const e = this.programs.get('lines', () => ({ vs: lineVS, fs: lineFS }));
    if (!e.program) return;
    gl.useProgram(e.program);
    this._frameUniforms(e, camera);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    gl.uniform1f(e.u('uToneMode'), 1);
    const aPos = e.a('aPosition'), aCol = e.a('aColor');
    for (const lb of batches) {
      const gpu = this._uploadGeometry(lb.geometry);
      if (lb.geometry.needsUpdate) {
        gl.bindBuffer(gl.ARRAY_BUFFER, gpu.posBuf);
        gl.bufferData(gl.ARRAY_BUFFER, lb.geometry.positions, gl.DYNAMIC_DRAW);
        lb.geometry.needsUpdate = false;
      }
      if (!gpu.colBuf) continue;
      gl.uniform1f(e.u('uLineAlpha'), (lb.userData.alpha !== undefined ? lb.userData.alpha : 0.85) * this._env.streakGain);
      this._useAttribs(aPos, aCol);
      this._attrib(aPos, gpu.posBuf, 3);
      if (aCol >= 0) this._attrib(aCol, gpu.colBuf, 3);
      gl.drawArrays(gl.LINES, 0, gpu.count);
    }
    gl.depthMask(true);
  }

  _envUniforms(e) {
    if (!e.needsEnv) return;
    e.needsEnv = false;
    const gl = this.gl, v = this._env;
    gl.uniform3fv(e.u('uCameraPos'), v.cameraPos);
    gl.uniform3fv(e.u('uSunDir'), v.sunDir);
    gl.uniform3fv(e.u('uSunColor'), v.sunColor);
    gl.uniform4fv(e.u('uSunPos'), v.sunPos);
    gl.uniform1f(e.u('uSunRadius'), v.sunRadius);
    gl.uniform3fv(e.u('uAmbient'), v.ambient);
    gl.uniform3fv(e.u('uEnvAxis'), v.envAxis);
    gl.uniform3fv(e.u('uEnvUp'), v.envUp);
    gl.uniform3fv(e.u('uEnvHorizon'), v.envHorizon);
    gl.uniform3fv(e.u('uEnvDown'), v.envDown);
    gl.uniform3fv(e.u('uFillDir'), v.fillDir);
    gl.uniform3fv(e.u('uFillColor'), v.fillColor);
    gl.uniform4fv(e.u('uOccluder'), v.occluder);
    gl.uniform1i(e.u('uPointCount'), v.pointCount);
    gl.uniform4fv(e.u('uPointPos'), v.pointPos);
    gl.uniform3fv(e.u('uPointCol'), v.pointCol);
    gl.uniform4fv(e.u('uPointDir'), v.pointDir);
    gl.uniform1fv(e.u('uPointSoft'), this._envBuf.ps);
    e.lightMask = (1 << v.pointCount) - 1;
    gl.uniform3fv(e.u('uBandAxis'), v.bandAxis);
    gl.uniform3fv(e.u('uBandOrigin'), v.bandOrigin);
    gl.uniform3fv(e.u('uBandColor'), v.bandColor);
    gl.uniform3fv(e.u('uPointLightPos'), v.pointLightPos);
    gl.uniform3fv(e.u('uPointLightColor'), v.pointLightColor);
    gl.uniform1f(e.u('uPointLightIntensity'), v.pointLightIntensity);
    gl.uniform3fv(e.u('uBases'), v.bases);
    gl.uniform3fv(e.u('uTC'), v.tc);
    gl.uniform3fv(e.u('uTP'), v.tp);
    gl.uniform2fv(e.u('uTRot'), v.trot);
    gl.uniform1f(e.u('uAtmoK'), v.atmoK);
    gl.uniform1f(e.u('uAtmoDens'), v.atmoDens);
    gl.uniform3fv(e.u('uAtmoCol'), v.atmoCol);
    gl.uniform1f(e.u('uTime'), this.time);
    gl.uniform1f(e.u('uHyperIntensity'), v.hyperIntensity);
  }

  // Fallback programs light each mesh with one key direction and one eclipse factor from its origin.
  _meshKeyUniforms(e, mesh) {
    const v = this._env, me = mesh.matrixWorld.elements, sp = v.sunPos, oc = v.occluder;
    const p = KEY_P; p[0] = me[12]; p[1] = me[13]; p[2] = me[14];
    const d = KEY_D;
    if (sp[3] > 0.5) { d[0] = sp[0] - p[0]; d[1] = sp[1] - p[1]; d[2] = sp[2] - p[2]; } else { d[0] = sp[0]; d[1] = sp[1]; d[2] = sp[2]; }
    const l = Math.hypot(d[0], d[1], d[2]) || 1; d[0] /= l; d[1] /= l; d[2] /= l;
    let lit = 1;
    if (oc[3] > 0 && Math.hypot(oc[0] - p[0], oc[1] - p[1], oc[2] - p[2]) > oc[3] * 0.01) {
      const star = sp[3] > 0.5 ? sp : [p[0] + d[0] * 1e12, p[1] + d[1] * 1e12, p[2] + d[2] * 1e12];
      lit = 1 - eclipseFraction(p, star, sp[3] > 0.5 ? v.sunRadius : 0, oc, oc[3]);
    }
    this.gl.uniform3fv(e.u('uSunDir'), d);
    this.gl.uniform1f(e.u('uKeyLit'), lit);
  }

  _renderMeshList(list, camera, isTransparentPass) {
    const gl = this.gl;
    if (list.length === 0) return;
    if (isTransparentPass) { gl.enable(gl.BLEND); gl.depthMask(false); } else { gl.disable(gl.BLEND); gl.depthMask(true); }

    let current = null, perMeshKey = false;
    let aPos = -1, aNorm = -1, aUv = -1;
    for (const { m: mesh, e } of list) {
      if (!e.program) continue;
      if (e !== current) {
        current = e;
        gl.useProgram(e.program);
        this._frameUniforms(e, camera);
        this._envUniforms(e);
        aPos = e.a('aPosition'); aNorm = e.a('aNormal'); aUv = e.a('aUv');
        perMeshKey = e.key.startsWith('fallback:') || !!e.fallbackFor;
      }
      if (perMeshKey) this._meshKeyUniforms(e, mesh);
      else if (this._envBuf.n > 0) this._meshLights(e, this._lightMask(mesh));
      const mat = mesh.material;
      const gpu = this._uploadGeometry(mesh.geometry);
      if (isTransparentPass) {
        if (mat.additive) gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        else gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }
      gl.uniformMatrix4fv(e.u('uModelWorld'), false, mesh.matrixWorld.elements);
      gl.uniform3fv(e.u('uColor'), mat.temperatureK ? starColor(mat.temperatureK) : linColor(mat.color));
      gl.uniform4fv(e.u('uAtmoTint'), atmoTint(mat));
      gl.uniform1f(e.u('uPanelSize'), mat.panelSize || 0);
      gl.uniform3fv(e.u('uSecondaryColor'), linColor(mat.secondaryColor));
      gl.uniform3fv(e.u('uAccentColor'), linColor(mat.accentColor));
      gl.uniform3fv(e.u('uEmissive'), linColor(mat.emissive));
      gl.uniform1f(e.u('uEmissiveIntensity'), mat.emissiveStrength);
      gl.uniform1f(e.u('uMetalness'), mat.metalness);
      gl.uniform1f(e.u('uRoughness'), mat.roughness);
      gl.uniform1f(e.u('uOpacity'), mat.opacity);
      gl.uniform1i(e.u('uDecalPattern'), mat.decalPattern || 0);
      gl.uniform1i(e.u('uPlanetType'), mat.planetType || 0);
      gl.uniform1i(e.u('uShaderMode'), FALLBACK_MODE_IDS[mat.type] || 0);   // fallback unified-lite only
      gl.uniform1f(e.u('uSeed'), mat.seed || 1.0);
      gl.uniform1f(e.u('uToneMode'), mat.additive ? 1 : 0);

      this._useAttribs(aPos, gpu.normBuf ? aNorm : -1, gpu.uvBuf ? aUv : -1);
      this._attrib(aPos, gpu.posBuf, 3);
      if (aNorm >= 0) { if (gpu.normBuf) this._attrib(aNorm, gpu.normBuf, 3); else gl.vertexAttrib3f(aNorm, 0, 1, 0); }
      if (aUv >= 0) { if (gpu.uvBuf) this._attrib(aUv, gpu.uvBuf, 2); else gl.vertexAttrib2f(aUv, 0, 0); }

      const prim = mat.wireframe ? gl.LINES : gl.TRIANGLES;
      if (gpu.idxBuf) {
        if (gpu.idxType === gl.UNSIGNED_INT && !this.caps.uintIndices) continue;
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gpu.idxBuf);
        gl.drawElements(prim, gpu.count, gpu.idxType, 0);
      } else {
        gl.drawArrays(prim, 0, gpu.count);
      }
    }
    if (isTransparentPass) { gl.depthMask(true); gl.disable(gl.BLEND); }
  }

  // ------------------------------------------------------------------------------------------
  // Frame probe and diagnostics overlay
  // ------------------------------------------------------------------------------------------

  _maybeProbe(bg) {
    const n = this._meshFrames - this._probeBase;
    if (!PROBE_FRAMES.includes(n)) return;
    const r = probeFrame(this.gl, { clearColor: [bg.r, bg.g, bg.b], ...PROBE_GRID });
    this._lastProbe = r;
    if (r.status === 'lost') return;
    this._probes.push({ frame: n, status: r.status, blank: r.blank });
    if (this._probes.length < PROBE_FRAMES.length || !this._probes.every((p) => p.blank)) return;
    if (!this._forceFallback && this.quality.shaderTier !== 'fallback') {
      console.error('[renderer] first frames were blank; switching to fallback shaders', this._probes);
      this._forceFallback = true;
      this._restartProbe();
    } else if (!this._problem) {
      this._showProblem('frame-black');   // never replace a more specific diagnosis already showing
    }
  }

  _showProblem(code) {
    this._problem = code;
    if (typeof document === 'undefined' || !document.body) return;
    const report = collectDiagnostics({
      context: this._ctx,
      shaderErrors: this.programs ? this.programs.errors : [],
      contextLost: this._watch ? { lost: this._lost, lostCount: this._watch.lostCount, restoredCount: this._watch.restoredCount, lastStatus: this._watch.lastStatus } : null,
      frame: this._lastProbe,
      quality: { tier: this.quality.tier },
      skipSupportProbe: code !== 'webgl-unavailable',
    });
    report.problem = code;
    this._closeOverlay();
    this._overlay = showDiagnostics(document.body, report, {
      onRetry: () => { this._problem = null; this._retry(); },
      onLowerQuality: () => {
        this._problem = null;
        this._forceFallback = false;
        // Let the settings owner persist LOW (so settings and renderer agree); otherwise apply it here.
        let handled = false;
        if (typeof this.onQualityRequest === 'function') {
          try { handled = this.onQualityRequest('LOW') !== false; } catch (err) { console.error('[renderer] onQualityRequest failed', err); }
        }
        if (!handled || this.quality.tier !== 'low') this.applyQuality('low');
        this._rebuildPrograms();
        this._restartProbe();
      },
      onDismiss: () => { this._overlay = null; },
    });
  }

  _closeOverlay() {
    if (this._overlay) { const o = this._overlay; this._overlay = null; o.close(); }
  }
}

// The fallback "unified lite" program dispatches on uShaderMode; specialised programs have no such uniform.
const FALLBACK_MODE_IDS = { planet: 1, ring: 2, tunnel: 3, floor: 4, atmosphere: 5 };

const STAR_COLOR = new Float32Array(3);
const starColorCache = new Map();
/** Linear blackbody colour for a star material's temperatureK (cached; a few stars per system). */
function starColor(T) {
  let c = starColorCache.get(T);
  if (!c) { c = kelvinToSrgb(T).map((v) => Math.pow(v, 2.2)); starColorCache.set(T, c); }
  STAR_COLOR[0] = c[0]; STAR_COLOR[1] = c[1]; STAR_COLOR[2] = c[2];
  return STAR_COLOR;
}

const ATMO_TINT = new Float32Array(4);
/** Per-planet atmosphere tint: material.atmoColor (sRGB hex or Color) and atmoStrength (0 = airless). */
function atmoTint(mat) {
  const c = mat.atmoColor;
  if (!c || !(mat.atmoStrength > 0)) { ATMO_TINT[0] = ATMO_TINT[1] = ATMO_TINT[2] = ATMO_TINT[3] = 0; return ATMO_TINT; }
  const r = typeof c === 'number' ? ((c >> 16) & 255) / 255 : c.r, g = typeof c === 'number' ? ((c >> 8) & 255) / 255 : c.g, b = typeof c === 'number' ? (c & 255) / 255 : c.b;
  ATMO_TINT[0] = srgbToLinear(r); ATMO_TINT[1] = srgbToLinear(g); ATMO_TINT[2] = srgbToLinear(b); ATMO_TINT[3] = mat.atmoStrength;
  return ATMO_TINT;
}
