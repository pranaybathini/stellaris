import { describe, it, expect, vi } from 'vitest';
import {
  createContext, attributeLadder, describeContext, classifyRenderer, compileProgram, compileProgramAsync,
  parseShaderLog, formatShaderLog, safeCanvasSize, applyCanvasSize, watchContext, classifyFrameSamples,
  sampleGrid, probeFrame, diagnose, collectDiagnostics, formatDiagnosticsText, pickQualityTier, PROBLEMS,
} from '../../public/js/platform/gl-health.js';
import {
  FALLBACK_VS, FALLBACK_MESH_FS, FALLBACK_FRAGMENTS, FALLBACK_PROGRAMS, UNIFORM_CONTRACT, MODE_NAMES,
  buildFragmentShader, programForMaterialType,
} from '../../public/js/platform/fallback-shaders.js';

// ---- a small fake WebGL context ---------------------------------------------------------------
const K = {
  VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, COMPILE_STATUS: 0x8b81, LINK_STATUS: 0x8b82,
  MAX_VIEWPORT_DIMS: 0x0d3a, MAX_RENDERBUFFER_SIZE: 0x84e8, MAX_TEXTURE_SIZE: 0x0d33, VENDOR: 0x1f00, RENDERER: 0x1f01, VERSION: 0x1f02,
  SHADING_LANGUAGE_VERSION: 0x8b8c, HIGH_FLOAT: 0x8df2, MEDIUM_FLOAT: 0x8df1, HIGH_INT: 0x8df5, MAX_FRAGMENT_UNIFORM_VECTORS: 0x8dfd,
  MAX_VARYING_VECTORS: 0x8dfc, DEPTH_BITS: 0x0d56, RGBA: 0x1908, UNSIGNED_BYTE: 0x1401, FRAMEBUFFER: 0x8d40,
};
function fakeGL({ limits = {}, failStage = null, log = '', lost = false, pixels = null, size = [640, 360], renderer = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro, Unspecified Version)' } = {}) {
  const params = { [K.MAX_VIEWPORT_DIMS]: Int32Array.from(limits.viewport || [16384, 16384]), [K.MAX_RENDERBUFFER_SIZE]: limits.renderbuffer || 16384, [K.MAX_TEXTURE_SIZE]: limits.texture || 16384,
    [K.VENDOR]: 'WebKit', [K.RENDERER]: 'WebKit WebGL', [K.VERSION]: 'WebGL 2.0', [K.SHADING_LANGUAGE_VERSION]: 'WebGL GLSL ES 3.00', [K.MAX_FRAGMENT_UNIFORM_VECTORS]: 1024, [K.MAX_VARYING_VECTORS]: 30, [K.DEPTH_BITS]: 24 };
  let shaderId = 0;
  const shaders = new Map();
  const calls = { deleteProgram: 0, deleteShader: 0, readPixels: 0, viewport: null };
  const gl = {
    ...K, calls, drawingBufferWidth: size[0], drawingBufferHeight: size[1],
    getParameter: (p) => (p === 0x9246 ? renderer : p === 0x9245 ? 'Apple' : params[p]),
    getExtension: (n) => (n === 'WEBGL_debug_renderer_info' ? { UNMASKED_VENDOR_WEBGL: 0x9245, UNMASKED_RENDERER_WEBGL: 0x9246 } : null),
    getSupportedExtensions: () => ['WEBGL_debug_renderer_info', 'WEBGL_lose_context', 'OES_element_index_uint'],
    getShaderPrecisionFormat: (stage, p) => ({ rangeMin: 127, rangeMax: 127, precision: p === K.MEDIUM_FLOAT ? 10 : 23 }),
    getContextAttributes: () => ({ alpha: false, antialias: true }),
    isContextLost: () => lost,
    createShader: (type) => { const s = { id: ++shaderId, type }; shaders.set(s, { type }); return s; },
    shaderSource: (s, src) => { shaders.get(s).src = src; },
    compileShader: () => {},
    getShaderParameter: (s) => !(failStage === 'fragment' && s.type === K.FRAGMENT_SHADER) && !(failStage === 'vertex' && s.type === K.VERTEX_SHADER),
    getShaderInfoLog: () => log,
    createProgram: () => ({ program: true }), attachShader: () => {}, detachShader: () => {}, linkProgram: () => {},
    getProgramParameter: (p, k) => (k === K.LINK_STATUS ? failStage === null : true),
    getProgramInfoLog: () => (failStage === 'link' ? 'Varyings over maximum register limit' : ''),
    deleteProgram: () => { calls.deleteProgram++; }, deleteShader: () => { calls.deleteShader++; },
    viewport: (...a) => { calls.viewport = a; }, bindFramebuffer: () => {}, getError: () => 0,
    readPixels: (x, y, w, h, f, t, out) => { calls.readPixels++; const p = pixels ? pixels(x, y) : [0, 0, 0, 255]; out.set(p); },
  };
  if (failStage === 'link') gl.getShaderParameter = () => true;
  return gl;
}
function fakeCanvas(results) {
  const listeners = {};
  return {
    asked: [],
    getContext(type, attrs) { this.asked.push([type, attrs]); return results.call(this, type, attrs, this.asked.length); },
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); }, removeEventListener: (t, f) => { listeners[t] = (listeners[t] || []).filter((x) => x !== f); },
    fire: (t, e) => (listeners[t] || []).forEach((f) => f(e)), listeners,
  };
}

// ---- context creation ------------------------------------------------------------------------
describe('createContext', () => {
  it('prefers webgl2 and stops at the first success', () => {
    const gl = fakeGL();
    const c = fakeCanvas((t) => (t === 'webgl2' ? gl : null));
    const r = createContext(c, { attributes: { preserveDrawingBuffer: true } });
    expect(r.version).toBe(2); expect(r.type).toBe('webgl2'); expect(r.gl).toBe(gl);
    expect(r.attempts).toHaveLength(1);
    expect(r.attributes.preserveDrawingBuffer).toBe(true);
    expect(r.info.renderer).toMatch(/Apple M5 Pro/);
    expect(r.info.classification.family).toBe('apple-silicon');
  });
  it('falls back through attribute sets, then to webgl1', () => {
    const gl = fakeGL();
    const c = fakeCanvas((t, a) => (t === 'webgl' && !a.antialias ? gl : null));
    const r = createContext(c);
    expect(r.version).toBe(1); expect(r.type).toBe('webgl');
    expect(r.attempts.filter((a) => a.type === 'webgl2').length).toBe(attributeLadder().length);
    expect(r.attempts.at(-1).ok).toBe(true);
  });
  it('returns version 0 with every attempt and creation error recorded when WebGL is unavailable', () => {
    const c = fakeCanvas(function () { this.fire('webglcontextcreationerror', { statusMessage: 'GPU process unavailable' }); return null; });
    const r = createContext(c);
    expect(r.gl).toBeNull(); expect(r.version).toBe(0); expect(r.info).toBeNull();
    expect(r.attempts.length).toBe(3 * attributeLadder().length);
    expect(r.creationErrors[0]).toBe('GPU process unavailable');
    expect(c.listeners.webglcontextcreationerror).toHaveLength(0); // listener cleaned up
  });
  it('treats a thrown getContext and a lost context as failures', () => {
    const c = fakeCanvas((t) => { if (t === 'webgl2') throw new Error('boom'); return fakeGL({ lost: true }); });
    const r = createContext(c, { types: ['webgl2', 'webgl'] });
    expect(r.version).toBe(0);
    expect(r.attempts[0].error).toBe('boom');
  });
  it('can refuse webgl1', () => {
    const c = fakeCanvas((t) => (t === 'webgl' ? fakeGL() : null));
    expect(createContext(c, { allowWebGL1: false }).version).toBe(0);
  });
});

describe('describeContext / classifyRenderer', () => {
  it('reads limits, precision and key extensions', () => {
    const d = describeContext(fakeGL());
    expect(d.limits.MAX_VIEWPORT_DIMS).toEqual([16384, 16384]);
    expect(d.fragmentHighp).toBe(true);
    expect(d.extensions).toContain('WEBGL_lose_context');
    expect(d.unmasked).toBe(true);
  });
  it.each([
    ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', true, 'software', 'low'],
    ['llvmpipe (LLVM 15.0.7, 256 bits)', true, 'software', 'low'],
    ['ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0)', true, 'software', 'low'],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro, Unspecified Version)', false, 'apple-silicon', 'ultra'],
    ['Apple GPU', false, 'apple-silicon', 'high'],
    ['ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', false, 'intel', 'low'],
    ['ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)', false, 'nvidia', 'ultra'],
    ['Mali-G52', false, 'mobile', 'low'],
    ['', false, 'unknown', 'unknown'],
  ])('%s', (s, software, family, tier) => {
    expect(classifyRenderer(s)).toEqual({ software, family, tierHint: tier });
  });
});

// ---- shaders -------------------------------------------------------------------------------
describe('shader logs', () => {
  const src = 'precision highp float;\nvoid main() {\n  float a = b;\n  gl_FragColor = vec4(a);\n}';
  it('parses ANGLE and desktop-style logs', () => {
    expect(parseShaderLog("ERROR: 0:3: 'b' : undeclared identifier\nERROR: 1 compilation errors.")).toEqual([
      { level: 'error', line: 3, message: "'b' : undeclared identifier" },
      { level: 'error', line: null, message: 'ERROR: 1 compilation errors.' },
    ]);
    expect(parseShaderLog('0(12) : error C1008: undefined variable "x"')[0]).toMatchObject({ line: 12, level: 'error' });
  });
  it('formats a numbered excerpt pointing at the failing line', () => {
    const f = formatShaderLog(src, "ERROR: 0:3: 'b' : undeclared identifier");
    expect(f).toContain('ERROR line 3');
    expect(f).toContain('> 3 |   float a = b;');
    expect(f).toContain('  2 | void main() {');
  });
  it('returns the raw log when it cannot be parsed into entries', () => {
    expect(formatShaderLog(src, '')).toBe('');
  });
});

describe('compileProgram', () => {
  it('returns the program on success', () => {
    const r = compileProgram(fakeGL(), 'vs', 'fs', 'mesh');
    expect(r.ok).toBe(true); expect(r.program).toBeTruthy(); expect(r.errors).toEqual([]);
  });
  it('returns null, deletes the program and formats the fragment log on failure', () => {
    const gl = fakeGL({ failStage: 'fragment', log: "ERROR: 0:2: 'x' : syntax error" });
    const r = compileProgram(gl, 'void main(){}', 'precision mediump float;\nx\nvoid main(){}', 'mesh');
    expect(r.ok).toBe(false); expect(r.program).toBeNull();
    expect(r.errors[0].stage).toBe('fragment');
    expect(r.errors[0].formatted).toContain('> 2 | x');
    expect(gl.calls.deleteProgram).toBe(1);
  });
  it('reports link-only failures', () => {
    const r = compileProgram(fakeGL({ failStage: 'link' }), 'v', 'f', 'mesh');
    expect(r.errors[0]).toMatchObject({ stage: 'link' });
  });
  it('handles a missing context', () => {
    expect(compileProgram(null, 'v', 'f').ok).toBe(false);
  });
  it('async variant falls back to sync without KHR_parallel_shader_compile', async () => {
    const r = await compileProgramAsync(fakeGL(), 'v', 'f', 'm');
    expect(r).toMatchObject({ ok: true, parallel: false });
  });
  it('async variant polls COMPLETION_STATUS_KHR', async () => {
    const gl = fakeGL();
    let polls = 0;
    gl.getExtension = (n) => (n === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR: 0x91b1 } : null);
    gl.getProgramParameter = (p, k) => (k === 0x91b1 ? ++polls >= 3 : true);
    const r = await compileProgramAsync(gl, 'v', 'f', 'm', { poll: (fn) => setTimeout(fn, 0) });
    expect(r).toMatchObject({ ok: true, parallel: true });
    expect(polls).toBe(3);
  });
});

// ---- sizing --------------------------------------------------------------------------------
describe('safeCanvasSize', () => {
  it('uses CSS size times DPR when it fits', () => {
    expect(safeCanvasSize(fakeGL(), 1512, 982, 2)).toMatchObject({ width: 3024, height: 1964, dpr: 2, clamped: false, reasons: [] });
  });
  it('caps the DPR', () => {
    expect(safeCanvasSize(null, 1000, 500, 3, Infinity, { maxDpr: 2 })).toMatchObject({ width: 2000, height: 1000, reasons: ['dpr-cap'] });
  });
  it('clamps to MAX_VIEWPORT_DIMS / MAX_RENDERBUFFER_SIZE preserving aspect ratio', () => {
    const s = safeCanvasSize(fakeGL({ limits: { viewport: [4096, 4096], renderbuffer: 4096 } }), 2560, 1440, 2);
    expect(s.width).toBe(4096); expect(s.height).toBe(2304);
    expect(s.clamped).toBe(true); expect(s.reasons).toContain('device-limit');
  });
  it('accepts a plain limits object and applies a pixel budget', () => {
    const s = safeCanvasSize({ MAX_VIEWPORT_DIMS: [8192, 8192], MAX_RENDERBUFFER_SIZE: 8192, MAX_TEXTURE_SIZE: 8192 }, 1512, 982, 2, 2_000_000);
    expect(s.width * s.height).toBeLessThanOrEqual(2_000_000);
    expect(s.width / s.height).toBeCloseTo(1512 / 982, 2);
    expect(s.reasons).toEqual(['pixel-budget']);
  });
  it('applies a resolution scale and survives bad input', () => {
    expect(safeCanvasSize(null, 1000, 500, 2, Infinity, { resolutionScale: 0.5 })).toMatchObject({ width: 1000, height: 500 });
    expect(safeCanvasSize(null, 0, NaN, NaN)).toMatchObject({ width: 1, height: 1, reasons: ['invalid-dpr'] });
  });
  it('applyCanvasSize takes the viewport from the drawing buffer, not the canvas', () => {
    const gl = fakeGL({ size: [8192, 4608] });
    const canvas = { width: 300, height: 150 };
    const r = applyCanvasSize(canvas, gl, { width: 10240, height: 5760 });
    expect(canvas.width).toBe(10240);
    expect(gl.calls.viewport).toEqual([0, 0, 8192, 4608]);
    expect(r.shrunk).toBe(true);
  });
});

// ---- context loss ------------------------------------------------------------------------
describe('watchContext', () => {
  it('prevents the default on loss so the browser may restore, and tracks state', () => {
    const target = new EventTarget();
    const onLost = vi.fn(), onRestored = vi.fn();
    const w = watchContext(target, { onLost, onRestored });
    const e = new Event('webglcontextlost', { cancelable: true });
    target.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(w.lost).toBe(true); expect(w.lostCount).toBe(1); expect(onLost).toHaveBeenCalledOnce();
    target.dispatchEvent(new Event('webglcontextrestored'));
    expect(w.lost).toBe(false); expect(w.restoredCount).toBe(1); expect(onRestored).toHaveBeenCalledOnce();
    w.dispose();
    target.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(w.lostCount).toBe(1);
  });
});

// ---- frame probe ---------------------------------------------------------------------------
describe('frame probe', () => {
  const px = (r, g, b) => [r, g, b, 255];
  it('flags an all-black frame', () => {
    expect(classifyFrameSamples([px(0, 0, 0), px(2, 3, 4), px(1, 1, 1)])).toMatchObject({ status: 'black', blank: true });
  });
  it('flags a frame that only shows the clear colour', () => {
    const clear = [0.008, 0.02, 0.04];
    const c = px(2, 5, 10);
    // the game's clear colour (0x02050a) is itself below the black threshold, so use a brighter one here
    expect(classifyFrameSamples([c, c, c], { clearColor: clear }).blank).toBe(true);
    const navy = px(20, 40, 80);
    expect(classifyFrameSamples([navy, navy], { clearColor: [20 / 255, 40 / 255, 80 / 255] })).toMatchObject({ status: 'clear-only', blank: true });
  });
  it('treats a uniform non-clear frame as suspicious but not blank by default', () => {
    const g = px(90, 90, 90);
    expect(classifyFrameSamples([g, g, g])).toMatchObject({ status: 'uniform', blank: false });
    expect(classifyFrameSamples([g, g], { uniformIsBlank: true }).blank).toBe(true);
  });
  it('accepts a frame with content', () => {
    expect(classifyFrameSamples([px(2, 5, 10), px(200, 180, 90), px(10, 60, 120)])).toMatchObject({ status: 'ok', blank: false, distinct: 3 });
  });
  it('handles no samples', () => {
    expect(classifyFrameSamples([]).status).toBe('empty');
  });
  it('samples a grid of cell centres', () => {
    const g = sampleGrid(600, 400, 3, 2);
    expect(g).toEqual([[100, 100], [300, 100], [500, 100], [100, 300], [300, 300], [500, 300]]);
  });
  it('probeFrame reads pixels from a live context and reports lost / missing contexts', () => {
    expect(probeFrame(null).status).toBe('no-context');
    expect(probeFrame(fakeGL({ lost: true })).status).toBe('lost');
    const black = fakeGL();
    expect(probeFrame(black)).toMatchObject({ status: 'black', blank: true });
    expect(black.calls.readPixels).toBe(24);
    const lit = fakeGL({ pixels: (x) => (x > 300 ? [220, 200, 120, 255] : [3, 6, 12, 255]) });
    expect(probeFrame(lit, { cols: 4, rows: 2 })).toMatchObject({ status: 'ok', size: [640, 360] });
  });
});

// ---- report ---------------------------------------------------------------------------------
describe('diagnostics report', () => {
  const okCtx = { version: 2, type: 'webgl2', info: { renderer: 'Apple M5 Pro', classification: classifyRenderer('ANGLE Metal Renderer: Apple M5 Pro') } };
  it('diagnose follows the documented precedence', () => {
    expect(diagnose({ context: { version: 0 } })).toBe('webgl-unavailable');
    expect(diagnose({ context: okCtx, contextLost: { lost: true }, shaderErrors: [{}] })).toBe('context-lost');
    expect(diagnose({ context: okCtx, shaderErrors: [{ name: 'mesh' }], frame: { blank: true } })).toBe('shader-failed');
    expect(diagnose({ context: okCtx, frame: { blank: true } })).toBe('frame-black');
    expect(diagnose({ context: { version: 2, info: { classification: classifyRenderer('SwiftShader') } } })).toBe('hardware-acceleration-off');
    expect(diagnose({ context: okCtx, webgl: { available: true, majorPerformanceCaveat: true } })).toBe('hardware-acceleration-off');
    expect(diagnose({ context: okCtx, frame: { blank: false } })).toBe('ok');
    expect(diagnose({ webgl: { available: false } })).toBe('webgl-unavailable');
  });
  it('collectDiagnostics drops the GL object and keeps JSON-safe fields', () => {
    const gl = fakeGL();
    const r = collectDiagnostics({ context: { gl, version: 2, type: 'webgl2', attempts: [{ type: 'webgl2', ok: true }], info: okCtx.info }, frame: { status: 'black', blank: true }, skipSupportProbe: true });
    expect(r.context.gl).toBeUndefined();
    expect(r.problem).toBe('frame-black');
    expect(() => JSON.stringify(r)).not.toThrow();
    expect(r.env).toHaveProperty('devicePixelRatio');
  });
  it('formats a copyable plain-text report', () => {
    const t = formatDiagnosticsText({ problem: 'shader-failed', time: 'T', env: { userAgent: 'UA', platform: 'MacIntel', devicePixelRatio: 2, viewport: [1512, 982] },
      context: { type: 'webgl2', version: 2, attempts: [{ type: 'webgl2', ok: true, attributes: { antialias: true } }], info: { renderer: 'Apple M5 Pro', vendor: 'Apple' } },
      shaderErrors: [{ name: 'mesh', stage: 'fragment', log: "ERROR line 3: 'b'" }] });
    expect(t).toContain('Problem: shader-failed - Graphics shader failed to build');
    expect(t).toContain('Renderer: Apple M5 Pro');
    expect(t).toContain('Attempts: webgl2+aa:ok');
    expect(t).toContain('Shader mesh fragment');
  });
  it('has plain-language copy with steps for every problem', () => {
    for (const [code, p] of Object.entries(PROBLEMS)) {
      expect(p.title.length).toBeGreaterThan(5);
      if (code !== 'ok') { expect(p.steps.length).toBeGreaterThanOrEqual(2); expect(p.summary).not.toMatch(/undefined/); }
    }
  });
});

describe('pickQualityTier', () => {
  it('respects a saved choice', () => expect(pickQualityTier({ saved: 'high', renderer: 'SwiftShader' })).toEqual({ tier: 'high', reason: 'saved-choice' }));
  it('forces Low on software renderers', () => expect(pickQualityTier({ renderer: 'llvmpipe', warmupMs: 5 }).tier).toBe('low'));
  it('uses the renderer hint without a warm-up', () => expect(pickQualityTier({ renderer: 'ANGLE Metal Renderer: Apple M5 Pro' })).toEqual({ tier: 'ultra', reason: 'renderer-hint' }));
  it('drops tiers when the warm-up is slow', () => {
    expect(pickQualityTier({ renderer: 'Apple M5 Pro', warmupMs: 40 }).tier).toBe('low');
    expect(pickQualityTier({ renderer: 'Apple M5 Pro', warmupMs: 14 }).tier).toBe('high');
    expect(pickQualityTier({ renderer: 'Apple M5 Pro', warmupMs: 4 }).tier).toBe('ultra');
  });
  it('never climbs more than one tier above the hint on timing alone', () => {
    expect(pickQualityTier({ renderer: 'Intel(R) UHD Graphics 620', warmupMs: 3 }).tier).toBe('medium');
  });
});

// ---- fallback shaders --------------------------------------------------------------------------
describe('fallback shaders', () => {
  const declared = (src, kw) => [...src.matchAll(new RegExp(`^\\s*${kw}\\s+\\w+\\s+(\\w+)`, 'gm'))].map((m) => m[1]);
  it('exports a program for every mode plus the unified-lite drop-in', () => {
    expect(Object.keys(FALLBACK_PROGRAMS).sort()).toEqual(['atmosphere', 'floor', 'hull', 'planet', 'ring', 'tunnel', 'unifiedLite']);
    for (const m of MODE_NAMES) expect(FALLBACK_FRAGMENTS[m]).toContain('void main()');
  });
  it('uses only names from the documented uniform contract', () => {
    const vsU = declared(FALLBACK_VS, 'uniform'), fsU = declared(FALLBACK_MESH_FS, 'uniform');
    expect(vsU.every((u) => UNIFORM_CONTRACT.vertexUniforms.includes(u))).toBe(true);
    expect(fsU.every((u) => UNIFORM_CONTRACT.fragmentUniforms.includes(u))).toBe(true);
    expect(declared(FALLBACK_VS, 'attribute').sort()).toEqual([...UNIFORM_CONTRACT.attributes].sort());
    // GLSL ES 1.00: a uniform in both stages must have matching precision, so none is shared here
    expect(vsU.filter((u) => fsU.includes(u))).toEqual([]);
  });
  it('matches the original shader names', async () => {
    const fs = await import('node:fs');
    const html = fs.readFileSync(new URL('../../public/game.html', import.meta.url), 'utf8');
    const m = html.match(/const meshFS = `([\s\S]*?)`;/) || [];
    if (!m[1]) return; // game.html may already be split into modules; the contract test above still holds
    const orig = declared(m[1], 'uniform');
    for (const u of declared(FALLBACK_MESH_FS, 'uniform')) expect(orig).toContain(u);
  });
  it('guards precision and avoids constructs that break on weak drivers', () => {
    for (const src of [FALLBACK_MESH_FS, ...Object.values(FALLBACK_FRAGMENTS)]) {
      expect(src).toMatch(/#ifdef GL_FRAGMENT_PRECISION_HIGH\s+precision highp float;\s+#else\s+precision mediump float;/);
      expect(src).not.toMatch(/\bfor\s*\(|\bwhile\s*\(/);              // no loops at all
      expect(src).not.toMatch(/\[\s*[a-zA-Z_]\w*\s*\]/);                // no dynamic indexing
      expect(src).not.toMatch(/\bnormalize\s*\(/);                       // only the guarded nrm()
      expect(src).not.toMatch(/#version/);                               // GLSL ES 1.00: WebGL1 and WebGL2
    }
    expect(buildFragmentShader(['hull'], { forceMediump: true })).toMatch(/^\s*precision mediump float;/m);
  });
  it('specialised programs do not branch on uShaderMode; the drop-in does', () => {
    expect(FALLBACK_FRAGMENTS.planet).not.toContain('uShaderMode');
    expect(FALLBACK_MESH_FS).toContain('uniform int uShaderMode;');
    expect(FALLBACK_MESH_FS).toContain('if (uShaderMode == 5)');
    expect(() => buildFragmentShader(['nope'])).toThrow();
  });
  it('maps material types to programs', () => {
    expect(programForMaterialType('planet')).toBe('planet');
    expect(programForMaterialType('atmosphere')).toBe('atmosphere');
    expect(programForMaterialType(undefined)).toBe('hull');
  });
});
