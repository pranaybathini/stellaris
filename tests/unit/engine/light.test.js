import { describe, it, expect } from 'vitest';
import {
  EXPOSURE, adaptExposure, blendExposure, createLighting, eclipseFraction, kelvinToSrgb, luminance, planetShine,
  starLightColor, sunIntensity,
} from '../../../public/js/engine/light.js';
import { hangarEngineLightIntensity, lightingStats, updateLighting } from '../../../public/js/game/lighting.js';
import { HYPERSPACE_STAGES, hyperFlashOpacity } from '../../../public/js/game/hyperspace.js';

describe('blackbody colour', () => {
  it('runs red to white to blue with temperature', () => {
    const red = kelvinToSrgb(3000), sun = kelvinToSrgb(5800), blue = kelvinToSrgb(30000);
    expect(red[0]).toBe(1);
    expect(red[2]).toBeLessThan(0.75);
    expect(Math.min(...sun)).toBeGreaterThan(0.85);       // the Sun is close to white
    expect(blue[2]).toBe(1);
    expect(blue[0]).toBeLessThan(0.7);
  });
  it('light colour has unit luminance and limited saturation', () => {
    for (const T of [3050, 5780, 12500, 30000, 600000]) {
      const c = starLightColor(T, 0.25);
      expect(luminance(c)).toBeCloseTo(1, 1);
      expect(Math.max(...c) / Math.min(...c)).toBeLessThan(2);    // even a red dwarf only tints white paint
    }
    expect(starLightColor(5780, 0)).toEqual([1, 1, 1]);
  });
  it('survives bad input', () => {
    expect(kelvinToSrgb(NaN).every(Number.isFinite)).toBe(true);
    expect(kelvinToSrgb(-5).every(Number.isFinite)).toBe(true);
  });
});

describe('exposure adaptation', () => {
  it('settles within about 1.2 s for a small step', () => {
    let e = 1.0;
    for (let i = 0; i < 72; i++) e = adaptExposure(e, 1.2, 1 / 60);
    expect(Math.abs(Math.log2(e / 1.2))).toBeLessThan(0.05 * Math.log2(1.2) + 0.01);
  });
  it('opens at most 1.5 EV/s and closes at most 3 EV/s', () => {
    const open = adaptExposure(0.5, 64, 0.1), close = adaptExposure(8, 1 / 64, 0.1);
    expect(Math.log2(open / 0.5)).toBeLessThanOrEqual(0.15 + 1e-9);
    expect(Math.log2(8 / close)).toBeLessThanOrEqual(0.3 + 1e-9);
  });
  it('keeps the current value on a zero or bad step', () => {
    expect(adaptExposure(1.3, 0.5, 0)).toBe(1.3);
    expect(adaptExposure(1.3, NaN, 0.1)).toBe(1.3);
    expect(adaptExposure(undefined, 0.8, 0.1)).toBe(0.8);
  });
  it('blends targets in EV space', () => {
    expect(blendExposure([[EXPOSURE.deepSpace, 1]])).toBeCloseTo(1.8);
    expect(blendExposure([[2, 1], [0.5, 1]])).toBeCloseTo(1);
    expect(blendExposure([])).toBe(EXPOSURE.deepSpace);
  });
});

describe('sun, planet-shine and eclipse', () => {
  it('sun intensity falls with distance and is clamped', () => {
    expect(sunIntensity(1, 1)).toBe(1);
    expect(sunIntensity(10, 1)).toBe(0.6);
    expect(sunIntensity(0.1, 1)).toBe(1.6);
    expect(sunIntensity(0, 1)).toBe(1);
  });
  it('planet-shine follows phase and never exceeds 0.15', () => {
    expect(planetShine(2, 1, 1)).toBeGreaterThan(planetShine(2, 1, 0.3));
    expect(planetShine(2, 1, 0)).toBe(0);
    expect(planetShine(1.001, 1, 1)).toBeLessThanOrEqual(0.15);
  });
  it('eclipse: full behind the planet, none to the side, soft in between', () => {
    const star = [1000, 0, 0], occ = [10, 0, 0];
    expect(eclipseFraction([0, 0, 0], star, 5, occ, 3)).toBe(1);
    expect(eclipseFraction([0, 50, 0], star, 5, occ, 3)).toBe(0);
    const edge = eclipseFraction([0, 3, 0], star, 5, occ, 3);
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(1);
    expect(eclipseFraction([20, 0, 0], star, 5, occ, 3)).toBe(0);   // between the planet and the star
  });
});

describe('lighting director', () => {
  const fakeRenderer = () => ({ rec: null, exp: null, setLighting(r) { this.rec = r; }, setExposure(e) { this.exp = e; } });
  it('tolerates a missing or partial context', () => {
    expect(() => updateLighting()).not.toThrow();
    expect(() => updateLighting({})).not.toThrow();
    expect(() => updateLighting({ mode: 'flight' })).not.toThrow();
    const r = fakeRenderer();
    expect(() => updateLighting({ mode: 'hangar', renderer: r })).not.toThrow();
    expect(r.rec).toBeTruthy();
    expect(r.exp).toBeGreaterThan(0);
    expect(lightingStats().calls).toBeGreaterThan(3);
  });
  it('hangar: warm work lights, cool key, no engine light, black clear colour', () => {
    const r = fakeRenderer();
    updateLighting({ mode: 'hangar', dt: 0.016, state: { hangarLightsOn: true }, renderer: r });
    expect(r.rec.points.length).toBe(6);
    const c = r.rec.points[0].color;
    expect(c[0]).toBeGreaterThan(c[2]);                     // warm
    expect(r.rec.sunColor[2] / r.rec.sunColor[0]).toBeGreaterThan(c[2] / c[0] + 0.3); // door spill cooler than the lamps
    expect(r.rec.clearColor).toEqual([0, 0, 0]);
    expect(hangarEngineLightIntensity()).toBe(0);
    updateLighting({ mode: 'hangar', dt: 0.016, state: { hangarLightsOn: false }, renderer: r });
    expect(r.rec.points.length).toBe(0);
  });
  it('flight with no bodies targets deep-space exposure; hyperspace holds 1.0', () => {
    const r = fakeRenderer();
    const camera = { position: { x: 0, y: 0, z: 0 }, fov: 60, aspect: 1.78, viewMatrix: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } };
    const scene = { children: [], userData: {} };
    for (let i = 0; i < 300; i++) updateLighting({ mode: 'flight', dt: 0.05, state: { hsStage: 0 }, renderer: r, scene, camera });
    expect(r.exp).toBeCloseTo(EXPOSURE.deepSpace, 1);
    expect(r.rec.streakGain).toBe(0);
    updateLighting({ mode: 'hyperspace', dt: 0.05, state: { hsStage: 5, hsElapsed: 10 }, renderer: r, scene, camera });
    expect(r.exp).toBe(EXPOSURE.hyperspace);
    expect(luminance(r.rec.bandColor)).toBeGreaterThan(0);
    expect(luminance(r.rec.sunColor)).toBe(0);              // the key star is off inside the corridor
  });
});

describe('hyperspace presentation', () => {
  it('exit flash is a soft veil and absent with reduced motion or at the threshold', () => {
    expect(hyperFlashOpacity(4, 0.5)).toBe(0);
    expect(hyperFlashOpacity(7, 0.5)).toBeCloseTo(0.3);
    expect(hyperFlashOpacity(7, 0.5, true)).toBe(0);
    for (let p = 0; p <= 1; p += 0.1) expect(hyperFlashOpacity(7, p)).toBeLessThanOrEqual(0.3);
  });
  it('stage list keeps ids and timings, titles are sentence case', () => {
    expect(HYPERSPACE_STAGES.map((s) => s.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (let i = 1; i < HYPERSPACE_STAGES.length; i++) expect(HYPERSPACE_STAGES[i].tStart).toBe(HYPERSPACE_STAGES[i - 1].tEnd);
    for (const s of HYPERSPACE_STAGES) expect(s.title).not.toMatch(/[A-Z]{4,}/);
  });
});

describe('lighting record', () => {
  it('starts with a near-black cool ambient and no local lights', () => {
    const r = createLighting();
    expect(luminance(r.ambient)).toBeLessThan(0.02);
    expect(r.ambient[2]).toBeGreaterThan(r.ambient[0]);
    expect(r.points).toEqual([]);
  });
});
