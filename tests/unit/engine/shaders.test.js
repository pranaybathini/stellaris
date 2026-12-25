import { describe, it, expect, vi } from 'vitest';
import { assembleProgram, logDepthFC, srgbToLinear } from '../../../public/js/engine/shaders/common.js';
import { MESH_MODES, meshProgramKey, meshProgramSource } from '../../../public/js/engine/shaders/mesh.js';
import { starFS, starVS } from '../../../public/js/engine/shaders/points.js';
import { ProgramCache } from '../../../public/js/engine/programs.js';
import { FALLBACK_PROGRAMS } from '../../../public/js/platform/fallback-shaders.js';

describe('mesh program specialisation', () => {
  it('maps materials to one program per mode, Thalassa separate', () => {
    expect(meshProgramKey({ type: 'standard' })).toBe('hull');
    expect(meshProgramKey({ type: 'planet', planetType: 2 })).toBe('planet');
    expect(meshProgramKey({ type: 'planet', planetType: 4 })).toBe('thalassa');
    for (const t of ['ring', 'tunnel', 'floor', 'atmosphere']) expect(meshProgramKey({ type: t })).toBe(t);
  });
  it('turns uShaderMode into a constant and strips Thalassa terrain from other modes', () => {
    for (const key of Object.keys(MESH_MODES)) {
      const s = meshProgramSource(key);
      expect(s.fs).not.toMatch(/uniform int uShaderMode/);
      expect(s.fs).toContain(`const int uShaderMode = ${MESH_MODES[key]};`);
      expect(s.defines.HAS_THALASSA).toBe(key === 'thalassa' ? 1 : 0);
    }
    expect(meshProgramSource('thalassa').fs).toContain('const int uPlanetType = 4;');
    expect(meshProgramSource('planet').fs).toContain('uniform int uPlanetType;');
    expect(meshProgramSource('unified').fs).toMatch(/uniform int uShaderMode/);
  });
  it('exposes octaves and scattering steps as defines (tunnel keeps full octaves)', () => {
    expect(meshProgramSource('planet', { octaves: 3, scatterSteps: 4 }).defines).toMatchObject({ FBM_OCTAVES: 3, SCATTER_STEPS: 4 });
    expect(meshProgramSource('tunnel', { octaves: 2 }).defines.FBM_OCTAVES).toBe(4);
    expect(meshProgramSource('planet').fs).toContain('i < FBM_OCTAVES');
    expect(() => meshProgramSource('nope')).toThrow();
  });
});

describe('program assembly', () => {
  const src = meshProgramSource('hull');
  it('WebGL2: GLSL ES 3.00 with gl_FragDepth log depth', () => {
    const a = assembleProgram({ ...src, glsl3: true });
    expect(a.logDepth).toBe(true);
    expect(a.vs.startsWith('#version 300 es')).toBe(true);
    expect(a.fs.startsWith('#version 300 es')).toBe(true);
    expect(a.vs).toContain('vStLogDepth = 1.0 + gl_Position.w;');
    expect(a.fs).toContain('gl_FragDepth = log2(');
    expect(a.fs).not.toMatch(/\bgl_FragColor\b/);
    expect(a.fs).toContain('#define HAS_THALASSA 0');
    // one precision statement, guarded for GPUs without fragment highp
    expect(a.fs.match(/precision highp float;/g)).toHaveLength(1);
    expect(a.fs).toContain('#ifdef GL_FRAGMENT_PRECISION_HIGH');
  });
  it('WebGL1 with EXT_frag_depth: extension directive first, gl_FragDepthEXT', () => {
    const a = assembleProgram({ ...src, glsl3: false, fragDepthExt: true });
    expect(a.logDepth).toBe(true);
    expect(a.fs.startsWith('#extension GL_EXT_frag_depth : enable')).toBe(true);
    expect(a.fs).toContain('gl_FragDepthEXT = log2(');
    expect(a.vs).not.toContain('#version');
  });
  it('WebGL1 without EXT_frag_depth: linear depth', () => {
    const a = assembleProgram({ ...src, glsl3: false, fragDepthExt: false });
    expect(a.logDepth).toBe(false);
    expect(a.fs).not.toContain('#extension');
    expect(a.fs).not.toContain('#define ST_LOG_DEPTH');
  });
  it('log depth can be switched off', () => {
    expect(assembleProgram({ ...src, glsl3: true, logDepth: false }).logDepth).toBe(false);
  });
  it('every program gets exposure, tone mapping, sRGB encode and dither', () => {
    for (const a of [assembleProgram({ ...src, glsl3: true }), assembleProgram({ vs: starVS, fs: starFS }), assembleProgram(FALLBACK_PROGRAMS.planet)]) {
      expect(a.fs).toContain('uniform float uExposure;');
      expect(a.fs).toContain('stAgx(hdr)');
      expect(a.fs).toContain('stLinearToSrgb(lin)');
      expect(a.fs).toContain('stBayer4(gl_FragCoord.xy)');
      expect(a.fs).toContain('void stellarisMain()');
    }
  });
  it('log depth constant and colour helper', () => {
    expect(logDepthFC(8e6)).toBeCloseTo(2 / Math.log2(8e6 + 1), 12);
    expect(srgbToLinear(1)).toBe(1);
    expect(srgbToLinear(0)).toBe(0);
    expect(srgbToLinear(0.5)).toBeCloseTo(Math.pow(0.5, 2.2), 12);
  });
});

// Minimal fake GL: a shader "fails" when its source contains the given marker.
function fakeGL(failMarker) {
  const FS = 0x8b30;
  return {
    VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: FS, COMPILE_STATUS: 0x8b81, LINK_STATUS: 0x8b82,
    createShader: (type) => ({ type, src: '' }), shaderSource: (s, src) => { s.src = src; }, compileShader: () => {},
    getShaderParameter: (s) => !(failMarker && s.src.includes(failMarker)), getShaderInfoLog: () => 'ERROR: 0:1: broken',
    createProgram: () => ({ shaders: [] }), attachShader: (p, s) => p.shaders.push(s), bindAttribLocation: () => {},
    linkProgram: () => {}, getProgramParameter: (p) => p.shaders.every((s) => !(failMarker && s.src.includes(failMarker))),
    getProgramInfoLog: () => '', detachShader: () => {}, deleteShader: () => {}, deleteProgram: () => {}, isContextLost: () => false,
    getUniformLocation: (p, n) => ({ n }), getAttribLocation: (p, n) => (n === 'aPosition' ? 0 : 1),
  };
}

describe('ProgramCache', () => {
  const caps = { glsl3: true, fragDepthExt: false, logDepth: true };
  it('compiles once and caches the entry and its locations', () => {
    const cache = new ProgramCache(fakeGL(null), caps);
    let builds = 0;
    const build = () => { builds++; return meshProgramSource('hull'); };
    const e1 = cache.get('mesh:hull', build), e2 = cache.get('mesh:hull', build);
    expect(e1).toBe(e2); expect(builds).toBe(1); expect(e1.program).toBeTruthy();
    expect(e1.u('uColor')).toBe(e1.u('uColor'));
    expect(cache.list()[0]).toMatchObject({ key: 'mesh:hull', ok: true, fallback: false, logDepth: true });
  });
  it('switches to the fallback program when the main one fails, and records the error', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const cache = new ProgramCache(fakeGL('const int uShaderMode'), caps);
    const e = cache.get('mesh:hull', () => ({ ...meshProgramSource('hull'), fallback: () => FALLBACK_PROGRAMS.hull }));
    expect(e.program).toBeTruthy();
    expect(e.fallbackFor).toBe('mesh:hull');
    expect(cache.errors.length).toBeGreaterThan(0);
    expect(cache.hasDeadProgram()).toBe(false);
    spy.mockRestore();
  });
  it('reports a dead program when the fallback fails too', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const cache = new ProgramCache(fakeGL('stellarisMain'), caps);
    const e = cache.get('mesh:hull', () => ({ ...meshProgramSource('hull'), fallback: () => FALLBACK_PROGRAMS.hull }));
    expect(e.program).toBe(null);
    expect(e.fallbackFailed).toBe(true);
    expect(e.u('uColor')).toBe(null);
    expect(cache.hasDeadProgram()).toBe(true);
    spy.mockRestore();
  });
});
