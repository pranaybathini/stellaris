// WebGL health, diagnostics and recovery helpers.
//
// Standalone ES module, no game dependency. It checks that a context was created, that shaders compile,
// that a frame was actually drawn, and handles context loss, so a broken GPU path shows a clear message
// instead of a black canvas.
//
// Exports
//   createContext(canvas, opts)            webgl2 -> webgl -> experimental-webgl, with attribute fallbacks
//   describeContext(gl)                    vendor/renderer, limits, precision, extensions
//   classifyRenderer(rendererString)       { software, family, tierHint }
//   compileProgram(gl, vs, fs, name, opts) checked compile/link, line-numbered logs (sync); opts.attribLocations
//   compileProgramAsync(gl, vs, fs, name)  same, using KHR_parallel_shader_compile when present
//   formatShaderLog(source, log)           readable, line-numbered error excerpt
//   safeCanvasSize(gl, cssW, cssH, dpr, pixelBudget, opts)
//   applyCanvasSize(canvas, gl, size)      sets the backing store, viewport from drawingBuffer*
//   watchContext(canvas, { onLost, onRestored, onCreationError })
//   probeFrame(gl, opts) / classifyFrameSamples(samples, opts)
//   collectDiagnostics(extra) / diagnose(report) / formatDiagnosticsText(report)
//   showDiagnostics(container, report, opts)
//   pickQualityTier(input)                 Auto preset decision
//   PROBLEMS                               plain-language copy for each problem code

const CONTEXT_TYPES = ['webgl2', 'webgl', 'experimental-webgl'];

/** Problem codes, ordered by severity, with the copy the overlay shows. */
export const PROBLEMS = {
  'webgl-unavailable': {
    severity: 'fatal',
    title: '3D view unavailable',
    summary: 'This browser could not start WebGL, so the 3D view cannot be drawn. The rest of the interface still works.',
    steps: [
      'Turn on hardware acceleration: in Chrome, Settings > System > "Use graphics acceleration when available", then relaunch.',
      'Try the latest Chrome or Safari.',
      'If you are on a remote desktop, virtual machine or a privacy-hardened browser, WebGL may be switched off there.',
    ],
  },
  'hardware-acceleration-off': {
    severity: 'warning',
    title: 'Running without graphics acceleration',
    summary: 'WebGL is running on the CPU (software rendering). The 3D view will be very slow and may stop drawing.',
    steps: [
      'Turn on hardware acceleration: in Chrome, Settings > System > "Use graphics acceleration when available", then relaunch.',
      'Update your graphics driver, or try the latest Chrome or Safari.',
      'Choose the Low quality preset to keep the game responsive.',
    ],
  },
  'shader-failed': {
    severity: 'fatal',
    title: 'Graphics shader failed to build',
    summary: 'Your graphics driver rejected one of the game\u2019s shaders, so parts of the 3D view cannot be drawn.',
    steps: [
      'Choose the Low quality preset, which uses simpler shaders.',
      'Update your browser and graphics driver.',
      'Try the latest Chrome or Safari.',
    ],
  },
  'context-lost': {
    severity: 'fatal',
    title: 'The graphics device was reset',
    summary: 'The browser lost the 3D context (a driver reset, GPU switch, sleep or memory pressure) and could not get it back.',
    steps: [
      'Press Try again to rebuild the 3D view.',
      'Close other tabs that use 3D graphics or video.',
      'Choose a lower quality preset if this keeps happening.',
    ],
  },
  'frame-black': {
    severity: 'fatal',
    title: 'The 3D view is not drawing',
    summary: 'WebGL started, but the frames it produced stayed blank.',
    steps: [
      'Choose the Low quality preset.',
      'Turn on hardware acceleration and update your graphics driver.',
      'Try the latest Chrome or Safari.',
    ],
  },
  ok: { severity: 'none', title: '3D view healthy', summary: 'WebGL is running normally.', steps: [] },
};

// ---------------------------------------------------------------------------------------------
// Context creation
// ---------------------------------------------------------------------------------------------

const DEFAULT_ATTRIBUTES = { alpha: false, antialias: true, depth: true, stencil: false, preserveDrawingBuffer: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false };
// powerPreference stays 'default': 'high-performance' forces the discrete GPU
// on dual-GPU Macs and makes GPU-switch context losses more likely. Callers can opt in.

/** Attribute sets tried for each context type, most capable first. Exported for tests. */
export function attributeLadder(requested = {}) {
  const full = { ...DEFAULT_ATTRIBUTES, ...requested };
  const ladder = [full];
  // 1. drop the costly extras (MSAA + preserved buffer) that some drivers refuse
  ladder.push({ ...full, antialias: false, preserveDrawingBuffer: false });
  // 2. most permissive: default power preference, no caveat check
  ladder.push({ alpha: full.alpha, depth: true, stencil: false, antialias: false, preserveDrawingBuffer: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false });
  const seen = new Set();
  return ladder.filter((a) => { const k = JSON.stringify(a); if (seen.has(k)) return false; seen.add(k); return true; });
}

/**
 * Create a WebGL context with fallbacks. Never throws.
 * @param {HTMLCanvasElement} canvas
 * @param {{attributes?:object, types?:string[], allowWebGL1?:boolean, describe?:boolean}} opts
 * @returns {{gl:WebGLRenderingContext|WebGL2RenderingContext|null, version:0|1|2, type:string|null,
 *            attributes:object|null, attempts:Array, creationErrors:string[], info:object|null}}
 */
export function createContext(canvas, opts = {}) {
  let types = opts.types || CONTEXT_TYPES;
  if (opts.allowWebGL1 === false) types = types.filter((t) => t === 'webgl2');
  const attempts = [];
  const creationErrors = [];
  const onErr = (e) => { if (e && e.statusMessage) creationErrors.push(String(e.statusMessage)); };
  if (canvas && canvas.addEventListener) canvas.addEventListener('webglcontextcreationerror', onErr);
  let gl = null, type = null, attributes = null;
  try {
    outer: for (const t of types) {
      for (const attrs of attributeLadder(opts.attributes)) {
        let ctx = null, error = null;
        try { ctx = canvas.getContext(t, attrs); } catch (e) { error = String(e && e.message || e); }
        // A canvas that already holds another context type returns null for every other type.
        const ok = !!ctx && (typeof ctx.isContextLost !== 'function' || !ctx.isContextLost());
        attempts.push({ type: t, attributes: attrs, ok, error });
        if (ok) { gl = ctx; type = t; attributes = attrs; break outer; }
      }
    }
  } finally {
    if (canvas && canvas.removeEventListener) canvas.removeEventListener('webglcontextcreationerror', onErr);
  }
  const version = !gl ? 0 : type === 'webgl2' ? 2 : 1;
  const info = gl && opts.describe !== false ? describeContext(gl) : null;
  return { gl, version, type, attributes, attempts, creationErrors, info };
}

const LIMIT_NAMES = ['MAX_TEXTURE_SIZE', 'MAX_VIEWPORT_DIMS', 'MAX_RENDERBUFFER_SIZE', 'MAX_FRAGMENT_UNIFORM_VECTORS', 'MAX_VERTEX_UNIFORM_VECTORS', 'MAX_VARYING_VECTORS', 'MAX_VERTEX_ATTRIBS', 'MAX_TEXTURE_IMAGE_UNITS', 'MAX_COMBINED_TEXTURE_IMAGE_UNITS', 'DEPTH_BITS', 'STENCIL_BITS', 'SAMPLES'];
const KEY_EXTENSIONS = ['KHR_parallel_shader_compile', 'WEBGL_lose_context', 'WEBGL_debug_renderer_info', 'OES_element_index_uint', 'OES_standard_derivatives', 'EXT_color_buffer_float', 'EXT_disjoint_timer_query', 'EXT_disjoint_timer_query_webgl2', 'EXT_clip_control', 'EXT_texture_filter_anisotropic'];

function safeParam(gl, name) {
  try {
    const v = gl.getParameter(gl[name]);
    if (v && typeof v === 'object' && typeof v.length === 'number') return Array.from(v);
    return v;
  } catch { return null; }
}

/** Vendor/renderer strings, limits, precision formats and key extensions of a live context. */
export function describeContext(gl) {
  if (!gl) return null;
  let vendor = safeParam(gl, 'VENDOR'), renderer = safeParam(gl, 'RENDERER');
  let unmasked = false;
  try {
    const dbg = gl.getExtension && gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) { vendor = gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || vendor; renderer = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || renderer; unmasked = true; }
  } catch { /* some privacy modes throw */ }
  const limits = {};
  for (const n of LIMIT_NAMES) limits[n] = safeParam(gl, n);
  const precision = {};
  try {
    for (const [stage, sk] of [['vertex', 'VERTEX_SHADER'], ['fragment', 'FRAGMENT_SHADER']]) {
      for (const [p, pk] of [['highFloat', 'HIGH_FLOAT'], ['mediumFloat', 'MEDIUM_FLOAT'], ['highInt', 'HIGH_INT']]) {
        const f = gl.getShaderPrecisionFormat(gl[sk], gl[pk]);
        precision[stage + p[0].toUpperCase() + p.slice(1)] = f ? { rangeMin: f.rangeMin, rangeMax: f.rangeMax, precision: f.precision } : null;
      }
    }
  } catch { /* ignore */ }
  const supported = (gl.getSupportedExtensions && gl.getSupportedExtensions()) || [];
  const extensions = KEY_EXTENSIONS.filter((e) => supported.includes(e));
  let contextAttributes = null;
  try { contextAttributes = gl.getContextAttributes ? gl.getContextAttributes() : null; } catch { /* ignore */ }
  const fragmentHighp = !!(precision.fragmentHighFloat && precision.fragmentHighFloat.precision > 0);
  return {
    version: safeParam(gl, 'VERSION'), shadingLanguage: safeParam(gl, 'SHADING_LANGUAGE_VERSION'),
    vendor, renderer, unmasked, limits, precision, fragmentHighp, extensions, extensionCount: supported.length,
    contextAttributes, classification: classifyRenderer(renderer),
  };
}

/**
 * Rough renderer classification from the (unmasked) renderer string. Pure.
 * tierHint is a starting point for Auto quality; the timed warm-up has the final word.
 */
export function classifyRenderer(renderer) {
  const r = String(renderer || '').toLowerCase();
  const software = /swiftshader|llvmpipe|softpipe|software|basic render driver|microsoft basic|mesa offscreen|lavapipe/.test(r);
  let family = 'unknown', tierHint = 'unknown';
  if (software) { family = 'software'; tierHint = 'low'; }
  else if (/apple (m\d+|gpu)/.test(r) || /apple m\d/.test(r)) {
    family = 'apple-silicon';
    tierHint = /m\d+ (pro|max|ultra)/.test(r) ? 'ultra' : 'high';
  } else if (/apple/.test(r)) { family = 'apple'; tierHint = 'medium'; }
  else if (/nvidia|geforce|rtx|quadro/.test(r)) { family = 'nvidia'; tierHint = /rtx|gtx 1[06-9]|gtx 2/.test(r) ? 'ultra' : 'high'; }
  else if (/radeon|amd/.test(r)) { family = 'amd'; tierHint = /rx [5-9]\d{3}|rx [6-9]\d{2}/.test(r) ? 'ultra' : /vega|graphics/.test(r) ? 'medium' : 'high'; }
  else if (/intel/.test(r)) { family = 'intel'; tierHint = /arc|iris xe|iris\(r\) xe/.test(r) ? 'medium' : 'low'; }
  else if (/adreno|mali|powervr|immortalis|xclipse/.test(r)) { family = 'mobile'; tierHint = /adreno \(tm\) [67]\d\d|immortalis|xclipse/.test(r) ? 'medium' : 'low'; }
  return { software, family, tierHint };
}

// ---------------------------------------------------------------------------------------------
// Shader compilation
// ---------------------------------------------------------------------------------------------

/** Parse driver logs like "ERROR: 0:119: 'x' : undeclared identifier" into {line, message}. Pure. */
export function parseShaderLog(log) {
  const out = [];
  for (const raw of String(log || '').split(/\r?\n/)) {
    const s = raw.trim();
    if (!s) continue;
    // ANGLE / desktop GL / Mesa: "ERROR: 0:12: ..." or "0(12) : error ..." or "WARNING: 0:3: ..."
    let m = s.match(/^(ERROR|WARNING):\s*\d+:(\d+):\s*(.*)$/i) || null;
    if (m) { out.push({ level: m[1].toLowerCase(), line: +m[2], message: m[3] }); continue; }
    m = s.match(/^\d+\((\d+)\)\s*:\s*(error|warning)[^:]*:\s*(.*)$/i);
    if (m) { out.push({ level: m[2].toLowerCase(), line: +m[1], message: m[3] }); continue; }
    out.push({ level: /warn/i.test(s) ? 'warning' : 'error', line: null, message: s });
  }
  return out;
}

/** Readable error excerpt: each error with its source line and two lines of context, numbered. Pure. */
export function formatShaderLog(source, log, context = 2) {
  const lines = String(source || '').split('\n');
  const entries = parseShaderLog(log);
  if (!entries.length) return String(log || '').trim();
  const width = String(lines.length).length;
  const blocks = entries.map((e) => {
    const head = `${e.level.toUpperCase()}${e.line ? ` line ${e.line}` : ''}: ${e.message}`;
    if (!e.line || e.line > lines.length) return head;
    const from = Math.max(1, e.line - context), to = Math.min(lines.length, e.line + context);
    const body = [];
    for (let i = from; i <= to; i++) body.push(`${i === e.line ? '>' : ' '} ${String(i).padStart(width)} | ${lines[i - 1]}`);
    return head + '\n' + body.join('\n');
  });
  return blocks.join('\n\n');
}

// Pin attributes (aPosition -> 0) so location 0 is always an enabled array, as desktop GL drivers prefer.
function bindAttribs(gl, prog, locations) {
  if (!locations || !gl.bindAttribLocation) return;
  for (const [n, loc] of Object.entries(locations)) gl.bindAttribLocation(prog, loc, n);
}

function makeShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  return sh;
}

function finishProgram(gl, prog, vs, fs, vsSrc, fsSrc, name, t0) {
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const errors = [];
  const linked = !!gl.getProgramParameter(prog, gl.LINK_STATUS);
  if (!linked) {
    for (const [stage, sh, src] of [['vertex', vs, vsSrc], ['fragment', fs, fsSrc]]) {
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh) || '(no log)';
        errors.push({ stage, log, formatted: formatShaderLog(src, log) });
      }
    }
    if (!errors.length) {
      const log = gl.getProgramInfoLog(prog) || '(no log)';
      errors.push({ stage: 'link', log, formatted: log.trim() });
    }
  }
  if (gl.isContextLost && gl.isContextLost()) errors.push({ stage: 'context', log: 'context lost during compile', formatted: 'context lost during compile' });
  gl.detachShader && gl.detachShader(prog, vs); gl.detachShader && gl.detachShader(prog, fs);
  gl.deleteShader(vs); gl.deleteShader(fs);
  const ok = linked && !errors.length;
  if (!ok) gl.deleteProgram(prog);
  return { program: ok ? prog : null, ok, name, errors, ms: Math.round((now() - t0) * 10) / 10 };
}

/**
 * Compile and link a program, checking every status. Returns { program|null, ok, name, errors, ms }.
 * On failure the program is deleted and program is null, so a caller can never draw with it.
 */
export function compileProgram(gl, vsSrc, fsSrc, name = 'program', { attribLocations } = {}) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (!gl) return { program: null, ok: false, name, errors: [{ stage: 'context', log: 'no WebGL context', formatted: 'no WebGL context' }], ms: 0 };
  const vs = makeShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = makeShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs); gl.attachShader(prog, fs);
  bindAttribs(gl, prog, attribLocations);
  gl.linkProgram(prog);
  return finishProgram(gl, prog, vs, fs, vsSrc, fsSrc, name, t0);
}

/**
 * Like compileProgram, but when KHR_parallel_shader_compile is available it lets the driver compile
 * in the background and polls COMPLETION_STATUS_KHR, so a huge shader does not freeze the page.
 * @returns {Promise<{program, ok, name, errors, ms, parallel:boolean}>}
 */
export function compileProgramAsync(gl, vsSrc, fsSrc, name = 'program', { timeoutMs = 20000, poll, attribLocations } = {}) {
  const ext = gl && gl.getExtension && gl.getExtension('KHR_parallel_shader_compile');
  if (!ext) return Promise.resolve({ ...compileProgram(gl, vsSrc, fsSrc, name, { attribLocations }), parallel: false });
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const vs = makeShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = makeShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs); gl.attachShader(prog, fs);
  bindAttribs(gl, prog, attribLocations);
  gl.linkProgram(prog);
  const wait = poll || ((fn) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 16)));
  return new Promise((resolve) => {
    const tick = () => {
      const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
      const done = gl.isContextLost() || gl.getProgramParameter(prog, ext.COMPLETION_STATUS_KHR) || elapsed > timeoutMs;
      if (done) resolve({ ...finishProgram(gl, prog, vs, fs, vsSrc, fsSrc, name, t0), parallel: true });
      else wait(tick);
    };
    tick();
  });
}

// ---------------------------------------------------------------------------------------------
// Canvas sizing
// ---------------------------------------------------------------------------------------------

function readLimit(src, name, fallback) {
  if (!src) return fallback;
  if (typeof src.getParameter === 'function') {
    try { const v = src.getParameter(src[name]); if (v != null) return v; } catch { /* ignore */ }
    return fallback;
  }
  return src[name] != null ? src[name] : fallback;
}

/**
 * Backing-store size for a canvas that respects device limits and a pixel budget. Pure (given gl).
 * @param {WebGLRenderingContext|object|null} gl  a context, or a plain object of limits, or null
 * @param {number} cssW  CSS width in px
 * @param {number} cssH  CSS height in px
 * @param {number} dpr   devicePixelRatio
 * @param {number} [pixelBudget]  max width*height in device pixels (Infinity = no budget)
 * @param {{maxDpr?:number, resolutionScale?:number, minSize?:number}} [opts]
 * @returns {{width:number,height:number,dpr:number,scale:number,clamped:boolean,reasons:string[]}}
 *   dpr is the effective device-pixel ratio actually used (width / cssW).
 */
export function safeCanvasSize(gl, cssW, cssH, dpr = 1, pixelBudget = Infinity, opts = {}) {
  const reasons = [];
  const w0 = Math.max(1, Number(cssW) || 1), h0 = Math.max(1, Number(cssH) || 1);
  let d = Number(dpr);
  if (!Number.isFinite(d) || d <= 0) { d = 1; reasons.push('invalid-dpr'); }
  const maxDpr = opts.maxDpr != null ? opts.maxDpr : Infinity;
  if (d > maxDpr) { d = maxDpr; reasons.push('dpr-cap'); }
  const rs = opts.resolutionScale != null ? opts.resolutionScale : 1;
  if (rs !== 1) reasons.push('resolution-scale');
  let scale = d * rs;
  const vp = readLimit(gl, 'MAX_VIEWPORT_DIMS', [4096, 4096]);
  const rb = readLimit(gl, 'MAX_RENDERBUFFER_SIZE', 4096);
  const tex = readLimit(gl, 'MAX_TEXTURE_SIZE', 4096);
  const maxW = Math.min(vp[0] || 4096, rb || 4096, tex || 4096);
  const maxH = Math.min(vp[1] || 4096, rb || 4096, tex || 4096);
  if (w0 * scale > maxW || h0 * scale > maxH) {
    scale = Math.min(maxW / w0, maxH / h0);
    reasons.push('device-limit');
  }
  const budget = Number(pixelBudget);
  if (Number.isFinite(budget) && budget > 0 && w0 * scale * h0 * scale > budget) {
    scale = Math.sqrt(budget / (w0 * h0));
    reasons.push('pixel-budget');
  }
  const minSize = opts.minSize != null ? opts.minSize : 1;
  const width = Math.max(minSize, Math.min(maxW, Math.floor(w0 * scale)));
  const height = Math.max(minSize, Math.min(maxH, Math.floor(h0 * scale)));
  return { width, height, dpr: width / w0, scale, clamped: reasons.some((r) => r === 'device-limit' || r === 'pixel-budget'), reasons };
}

/**
 * Apply a size from safeCanvasSize. The viewport comes from drawingBufferWidth/Height, because the
 * browser may silently give a smaller buffer than requested (the original game set the viewport from
 * canvas.width, which crops/stretches the image when that happens).
 */
export function applyCanvasSize(canvas, gl, size) {
  if (canvas.width !== size.width) canvas.width = size.width;
  if (canvas.height !== size.height) canvas.height = size.height;
  const bw = gl ? gl.drawingBufferWidth : size.width, bh = gl ? gl.drawingBufferHeight : size.height;
  if (gl) gl.viewport(0, 0, bw, bh);
  return { width: bw, height: bh, shrunk: bw < size.width || bh < size.height };
}

// ---------------------------------------------------------------------------------------------
// Context loss
// ---------------------------------------------------------------------------------------------

/**
 * Listen for context loss. Calls preventDefault on 'webglcontextlost' (without it the browser never
 * restores the context). After onRestored fires, every GL object (programs, buffers, textures) is
 * gone: the renderer must rebuild them, e.g. by clearing geometry caches and recompiling.
 * @returns {{dispose():void, readonly lost:boolean, readonly lostCount:number, readonly restoredCount:number, readonly lastStatus:string|null}}
 */
export function watchContext(canvas, { onLost, onRestored, onCreationError } = {}) {
  const st = { lost: false, lostCount: 0, restoredCount: 0, lastStatus: null };
  const lost = (e) => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    st.lost = true; st.lostCount++; st.lastStatus = (e && e.statusMessage) || null;
    if (onLost) onLost(e, st);
  };
  const restored = (e) => { st.lost = false; st.restoredCount++; if (onRestored) onRestored(e, st); };
  const creation = (e) => { st.lastStatus = (e && e.statusMessage) || st.lastStatus; if (onCreationError) onCreationError(e, st); };
  canvas.addEventListener('webglcontextlost', lost, false);
  canvas.addEventListener('webglcontextrestored', restored, false);
  canvas.addEventListener('webglcontextcreationerror', creation, false);
  return {
    dispose() {
      canvas.removeEventListener('webglcontextlost', lost, false);
      canvas.removeEventListener('webglcontextrestored', restored, false);
      canvas.removeEventListener('webglcontextcreationerror', creation, false);
    },
    get lost() { return st.lost; }, get lostCount() { return st.lostCount; },
    get restoredCount() { return st.restoredCount; }, get lastStatus() { return st.lastStatus; },
  };
}

// ---------------------------------------------------------------------------------------------
// Frame probe
// ---------------------------------------------------------------------------------------------

/**
 * Decide whether sampled pixels look like a real frame. Pure.
 * @param {Array<[number,number,number,number]>} samples  RGBA bytes
 * @param {{clearColor?:number[], blackThreshold?:number, tolerance?:number, minDistinct?:number}} opts
 *   clearColor as 0..1 floats (what gl.clearColor was given); a frame equal to it everywhere is blank.
 * @returns {{status:'ok'|'black'|'clear-only'|'uniform'|'empty', blank:boolean, distinct:number, meanLuma:number, maxLuma:number}}
 */
export function classifyFrameSamples(samples, opts = {}) {
  const blackThreshold = opts.blackThreshold != null ? opts.blackThreshold : 8; // luma 0..255
  const tol = opts.tolerance != null ? opts.tolerance : 3;
  if (!samples || !samples.length) return { status: 'empty', blank: true, distinct: 0, meanLuma: 0, maxLuma: 0 };
  const luma = (p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
  let sum = 0, max = 0;
  const distinctList = [];
  for (const p of samples) {
    const l = luma(p); sum += l; if (l > max) max = l;
    if (!distinctList.some((q) => Math.abs(q[0] - p[0]) <= tol && Math.abs(q[1] - p[1]) <= tol && Math.abs(q[2] - p[2]) <= tol)) distinctList.push(p);
  }
  const meanLuma = sum / samples.length;
  const distinct = distinctList.length;
  const base = { distinct, meanLuma: Math.round(meanLuma * 10) / 10, maxLuma: Math.round(max * 10) / 10 };
  if (max <= blackThreshold) return { status: 'black', blank: true, ...base };
  if (distinct === 1) {
    const c = opts.clearColor;
    if (c) {
      const cc = c.map((v) => Math.round(v * 255));
      const p = samples[0];
      if (Math.abs(p[0] - cc[0]) <= tol && Math.abs(p[1] - cc[1]) <= tol && Math.abs(p[2] - cc[2]) <= tol) return { status: 'clear-only', blank: true, ...base };
    }
    return { status: 'uniform', blank: !!opts.uniformIsBlank, ...base };
  }
  return { status: 'ok', blank: false, ...base };
}

/** Evenly spaced sample points (cell centres of a cols x rows grid) in drawing-buffer pixels. Pure. */
export function sampleGrid(width, height, cols = 6, rows = 4) {
  const pts = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) pts.push([Math.min(width - 1, Math.floor((x + 0.5) * width / cols)), Math.min(height - 1, Math.floor((y + 0.5) * height / rows))]);
  return pts;
}

/**
 * Read a few pixels of the default framebuffer and classify them.
 * Call it right after drawing, in the same task (before the browser composites), or use
 * preserveDrawingBuffer. readPixels stalls the GPU: probe a handful of early frames, not every frame.
 * @returns {{status:string, blank:boolean, ...}} status 'no-context' | 'lost' | 'unreadable' | classifyFrameSamples().status
 */
export function probeFrame(gl, opts = {}) {
  if (!gl) return { status: 'no-context', blank: true };
  if (gl.isContextLost && gl.isContextLost()) return { status: 'lost', blank: true };
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  if (!w || !h) return { status: 'unreadable', blank: true, reason: 'zero-size' };
  const px = new Uint8Array(4), samples = [];
  try {
    if (gl.bindFramebuffer) gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (const [x, y] of sampleGrid(w, h, opts.cols || 6, opts.rows || 4)) {
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      samples.push([px[0], px[1], px[2], px[3]]);
    }
  } catch (e) { return { status: 'unreadable', blank: false, reason: String(e && e.message || e) }; }
  const err = gl.getError ? gl.getError() : 0;
  const r = classifyFrameSamples(samples, opts);
  return { ...r, glError: err, size: [w, h] };
}

// ---------------------------------------------------------------------------------------------
// Diagnostics report
// ---------------------------------------------------------------------------------------------

/**
 * Pick the problem code for a report. Pure. Precedence: no context > lost > shader > blank frame >
 * software renderer > ok.
 */
export function diagnose(report = {}) {
  const ctx = report.context || {};
  if (report.webgl && report.webgl.available === false && !ctx.version) return 'webgl-unavailable';
  if (ctx.version === 0) return 'webgl-unavailable';
  if (report.contextLost && report.contextLost.lost) return 'context-lost';
  if (report.shaderErrors && report.shaderErrors.length) return 'shader-failed';
  if (report.frame && report.frame.blank) return 'frame-black';
  const cls = (ctx.info && ctx.info.classification) || (report.webgl && report.webgl.classification);
  if ((cls && cls.software) || (report.webgl && report.webgl.majorPerformanceCaveat)) return 'hardware-acceleration-off';
  return 'ok';
}

function env() {
  const g = typeof globalThis !== 'undefined' ? globalThis : {};
  const nav = g.navigator || {};
  const scr = g.screen || {};
  return {
    userAgent: nav.userAgent || null, platform: (nav.userAgentData && nav.userAgentData.platform) || nav.platform || null,
    language: nav.language || null, hardwareConcurrency: nav.hardwareConcurrency || null, deviceMemory: nav.deviceMemory || null,
    devicePixelRatio: g.devicePixelRatio || 1, viewport: g.innerWidth ? [g.innerWidth, g.innerHeight] : null,
    screen: scr.width ? [scr.width, scr.height] : null,
  };
}

/** Probe WebGL support on a throwaway canvas (does not touch the game canvas). */
export function probeSupport(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc) return { available: null, reason: 'no-document' };
  const out = { available: false, webgl2: false, webgl1: false, majorPerformanceCaveat: false, classification: null, renderer: null };
  const tryType = (type, caveat) => {
    const c = doc.createElement('canvas');
    let gl = null;
    try { gl = c.getContext(type, { failIfMajorPerformanceCaveat: caveat }); } catch { gl = null; }
    if (gl) {
      const info = describeContext(gl);
      const lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
      return info;
    }
    return null;
  };
  const w2 = tryType('webgl2', false), w1 = w2 ? null : tryType('webgl', false) || tryType('experimental-webgl', false);
  const info = w2 || w1;
  out.webgl2 = !!w2; out.webgl1 = !!(w2 || w1); out.available = !!info;
  if (info) {
    out.renderer = info.renderer; out.vendor = info.vendor; out.classification = info.classification;
    // If the context only exists when we accept a "major performance caveat", the browser is using a
    // software or blocklisted path.
    out.majorPerformanceCaveat = !tryType(w2 ? 'webgl2' : 'webgl', true);
  }
  return out;
}

/**
 * Build a diagnostics report. `extra` can carry what the renderer knows:
 *   { context: createContext() result, shaderErrors: [...], contextLost: watchContext() state, frame: probeFrame() result, quality, build }
 * Values that are already JSON-safe are copied; the GL context object itself is dropped.
 */
export function collectDiagnostics(extra = {}) {
  const report = { time: new Date().toISOString(), env: env() };
  if (extra.context) {
    const { gl, ...rest } = extra.context; // eslint-disable-line no-unused-vars
    report.context = rest;
  }
  if (extra.shaderErrors) report.shaderErrors = extra.shaderErrors.map((e) => ({ name: e.name, stage: e.stage, log: String(e.log || '').slice(0, 2000) }));
  if (extra.contextLost) report.contextLost = { lost: !!extra.contextLost.lost, lostCount: extra.contextLost.lostCount || 0, restoredCount: extra.contextLost.restoredCount || 0, lastStatus: extra.contextLost.lastStatus || null };
  if (extra.frame) report.frame = extra.frame;
  if (extra.quality) report.quality = extra.quality;
  if (extra.build) report.build = extra.build;
  report.webgl = extra.webgl || (extra.skipSupportProbe ? undefined : probeSupport());
  report.problem = diagnose(report);
  return report;
}

/** Plain-text version of a report for the clipboard / bug reports. Pure. */
export function formatDiagnosticsText(report = {}) {
  const p = PROBLEMS[report.problem] || PROBLEMS.ok;
  const ctx = report.context || {};
  const info = ctx.info || {};
  const e = report.env || {};
  const lines = [
    `Stellaris graphics diagnostics (${report.time || 'unknown time'})`,
    `Problem: ${report.problem || 'unknown'} - ${p.title}`,
    `Browser: ${e.userAgent || 'unknown'}`,
    `Platform: ${e.platform || 'unknown'}, DPR ${e.devicePixelRatio || 1}, viewport ${e.viewport ? e.viewport.join('x') : '?'}`,
    `Context: ${ctx.type || 'none'} (WebGL ${ctx.version || 0})`,
    `Renderer: ${info.renderer || (report.webgl && report.webgl.renderer) || 'unknown'}`,
    `Vendor: ${info.vendor || (report.webgl && report.webgl.vendor) || 'unknown'}`,
  ];
  if (report.webgl) lines.push(`Support probe: webgl2=${!!report.webgl.webgl2} webgl1=${!!report.webgl.webgl1} perfCaveat=${!!report.webgl.majorPerformanceCaveat}`);
  if (info.limits) lines.push(`Limits: tex ${info.limits.MAX_TEXTURE_SIZE}, viewport ${[].concat(info.limits.MAX_VIEWPORT_DIMS || []).join('x')}, fragUniforms ${info.limits.MAX_FRAGMENT_UNIFORM_VECTORS}, varyings ${info.limits.MAX_VARYING_VECTORS}, depth ${info.limits.DEPTH_BITS}`);
  if (info.precision && info.precision.fragmentHighFloat) lines.push(`Fragment highp: ${info.fragmentHighp ? 'yes' : 'no'}`);
  if (ctx.attempts) lines.push(`Attempts: ${ctx.attempts.map((a) => `${a.type}${a.attributes && a.attributes.antialias ? '+aa' : ''}:${a.ok ? 'ok' : 'fail'}`).join(', ')}`);
  if (ctx.creationErrors && ctx.creationErrors.length) lines.push(`Creation errors: ${ctx.creationErrors.join(' | ')}`);
  if (report.contextLost) lines.push(`Context lost: ${report.contextLost.lost} (lost ${report.contextLost.lostCount}, restored ${report.contextLost.restoredCount})`);
  if (report.frame) lines.push(`Frame probe: ${report.frame.status} (distinct ${report.frame.distinct ?? '-'}, max luma ${report.frame.maxLuma ?? '-'})`);
  if (report.quality) lines.push(`Quality: ${typeof report.quality === 'string' ? report.quality : JSON.stringify(report.quality)}`);
  for (const s of report.shaderErrors || []) lines.push(`Shader ${s.name || ''} ${s.stage || ''}: ${String(s.log || '').split('\n').slice(0, 6).join(' / ')}`);
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------
// Overlay
// ---------------------------------------------------------------------------------------------

const STYLE_ID = 'glh-style';
const CSS = `
.glh-overlay{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(2,5,10,.55);pointer-events:auto;font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#d7e3ee}
.glh-overlay[data-severity="warning"]{align-items:flex-end;justify-content:flex-end;background:transparent;pointer-events:none}
.glh-panel{pointer-events:auto;max-width:440px;width:100%;background:#0a121c;border:1px solid #1d2b3a;border-top:2px solid #22d3ee;border-radius:6px;padding:18px 20px 16px;box-shadow:0 10px 32px rgba(0,0,0,.45)}
.glh-panel:focus{outline:none}
.glh-kicker{margin:0 0 4px;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#22d3ee}
.glh-title{margin:0 0 6px;font-size:17px;font-weight:600;color:#f1f6fa}
.glh-summary{margin:0 0 12px;color:#aab8c6}
.glh-steps{margin:0 0 14px;padding-left:20px;color:#d7e3ee}
.glh-steps li{margin:0 0 4px}
.glh-details{margin:0 0 14px;color:#8fa1b3;font-size:12px}
.glh-details summary{cursor:pointer;color:#aab8c6}
.glh-details pre{margin:8px 0 0;max-height:160px;overflow:auto;white-space:pre-wrap;word-break:break-word;background:#060b12;border:1px solid #16222f;border-radius:4px;padding:8px;font:11px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#b9c7d4}
.glh-actions{display:flex;flex-wrap:wrap;gap:8px}
.glh-btn{appearance:none;border:1px solid #2a3b4d;background:#0f1a26;color:#d7e3ee;border-radius:4px;padding:7px 12px;font:inherit;font-size:13px;cursor:pointer}
.glh-btn:hover{border-color:#22d3ee}
.glh-btn:focus-visible{outline:2px solid #22d3ee;outline-offset:2px}
.glh-btn-primary{background:#0e3a44;border-color:#22d3ee;color:#e6fbff}
.glh-status{min-height:1.2em;margin:8px 0 0;font-size:12px;color:#67e8f9}
.glh-status:empty{min-height:0;margin:0}
@media (prefers-contrast: more){.glh-panel{border-color:#8fa1b3}.glh-summary,.glh-details{color:#d7e3ee}}
`;

function ensureStyle(doc) {
  if (doc.getElementById(STYLE_ID)) return;
  const s = doc.createElement('style');
  s.id = STYLE_ID; s.textContent = CSS;
  (doc.head || doc.documentElement).appendChild(s);
}

async function copyText(doc, text) {
  try {
    if (doc.defaultView && doc.defaultView.navigator.clipboard && doc.defaultView.isSecureContext) { await doc.defaultView.navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through */ }
  try {
    const ta = doc.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    doc.body.appendChild(ta); ta.select();
    const ok = doc.execCommand && doc.execCommand('copy');
    ta.remove();
    return !!ok;
  } catch { return false; }
}

/**
 * Show an accessible overlay explaining the problem in plain words.
 * @param {HTMLElement} container  usually document.body
 * @param {object} report          from collectDiagnostics()
 * @param {{onRetry?:Function, onLowerQuality?:Function, onDismiss?:Function, dismissible?:boolean}} opts
 * @returns {{element:HTMLElement, close():void}}
 */
export function showDiagnostics(container, report, opts = {}) {
  const doc = container.ownerDocument || document;
  ensureStyle(doc);
  const old = container.querySelector(':scope > .glh-overlay');
  if (old) old.remove();
  const code = report.problem || diagnose(report);
  const p = PROBLEMS[code] || PROBLEMS['webgl-unavailable'];
  const uid = 'glh-' + Math.random().toString(36).slice(2, 8);
  const el = (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  const overlay = el('div', 'glh-overlay');
  overlay.dataset.severity = p.severity;
  overlay.dataset.problem = code;
  const panel = el('section', 'glh-panel');
  panel.setAttribute('role', p.severity === 'warning' ? 'status' : 'alertdialog');
  panel.setAttribute('aria-labelledby', uid + '-t');
  panel.setAttribute('aria-describedby', uid + '-s');
  panel.tabIndex = -1;

  panel.appendChild(el('p', 'glh-kicker', p.severity === 'warning' ? 'Graphics notice' : 'Graphics problem'));
  const h = el('h2', 'glh-title', p.title); h.id = uid + '-t'; panel.appendChild(h);
  const s = el('p', 'glh-summary', p.summary); s.id = uid + '-s'; panel.appendChild(s);
  if (p.steps.length) {
    const ol = el('ol', 'glh-steps');
    for (const step of p.steps) ol.appendChild(el('li', null, step));
    panel.appendChild(ol);
  }
  const text = formatDiagnosticsText({ ...report, problem: code });
  const det = el('details', 'glh-details');
  det.appendChild(el('summary', null, 'Technical details'));
  det.appendChild(el('pre', null, text));
  panel.appendChild(det);

  const actions = el('div', 'glh-actions');
  const status = el('p', 'glh-status'); status.setAttribute('aria-live', 'polite');
  const close = () => { overlay.remove(); doc.removeEventListener('keydown', onKey); if (opts.onDismiss) opts.onDismiss(); };
  const btn = (label, primary, fn) => { const b = el('button', 'glh-btn' + (primary ? ' glh-btn-primary' : ''), label); b.type = 'button'; b.addEventListener('click', fn); actions.appendChild(b); return b; };
  let first = null;
  if (opts.onRetry && (code === 'context-lost' || code === 'frame-black' || code === 'shader-failed')) first = btn('Try again', true, () => { close(); opts.onRetry(); });
  if (opts.onLowerQuality && code !== 'webgl-unavailable') { const b = btn('Use Low quality', !first, () => { close(); opts.onLowerQuality(); }); first = first || b; }
  const copyBtn = btn('Copy diagnostics', !first, async () => { const ok = await copyText(doc, text); status.textContent = ok ? 'Diagnostics copied to the clipboard.' : 'Copy failed: open Technical details and copy the text.'; });
  first = first || copyBtn;
  const dismissible = opts.dismissible !== false;
  if (dismissible) btn(p.severity === 'warning' ? 'Continue' : 'Continue without 3D', false, close);
  panel.appendChild(actions);
  panel.appendChild(status);
  overlay.appendChild(panel);
  container.appendChild(overlay);

  const onKey = (e) => { if (e.key === 'Escape' && dismissible) close(); };
  doc.addEventListener('keydown', onKey);
  // Move focus for fatal problems so screen readers announce the dialog; leave warnings unobtrusive.
  if (p.severity !== 'warning') { try { first.focus({ preventScroll: true }); } catch { /* ignore */ } }
  return { element: overlay, close };
}

// ---------------------------------------------------------------------------------------------
// Auto quality
// ---------------------------------------------------------------------------------------------

export const TIERS = ['low', 'medium', 'high', 'ultra'];

/**
 * Auto preset decision. Pure.
 * @param {{renderer?:string, warmupMs?:number, targetMs?:number, saved?:string, reducedData?:boolean}} input
 *   warmupMs: median GPU-inclusive frame time of a short warm-up rendered at the Medium preset.
 * @returns {{tier:string, reason:string}}
 */
export function pickQualityTier(input = {}) {
  if (input.saved && TIERS.includes(input.saved)) return { tier: input.saved, reason: 'saved-choice' };
  const cls = classifyRenderer(input.renderer);
  if (cls.software) return { tier: 'low', reason: 'software-renderer' };
  const hint = cls.tierHint === 'unknown' ? 'medium' : cls.tierHint;
  const ms = Number(input.warmupMs);
  if (!Number.isFinite(ms) || ms <= 0) return { tier: hint, reason: 'renderer-hint' };
  const target = input.targetMs || 16.7;
  // Medium-preset warm-up time relative to the frame budget decides how far we can climb.
  let byTime;
  if (ms > target * 2) byTime = 'low';
  else if (ms > target * 1.1) byTime = 'medium';
  else if (ms > target * 0.45) byTime = 'high';
  else byTime = 'ultra';
  // Never go more than one tier above the renderer hint on timing alone (warm-ups are short and noisy).
  const hi = Math.min(TIERS.indexOf(byTime), TIERS.indexOf(hint) + 1);
  return { tier: TIERS[Math.max(0, hi)], reason: 'warmup' };
}
