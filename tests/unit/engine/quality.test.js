import { describe, it, expect } from 'vitest';
import { BASE_COUNTS, DEFAULT_TIER, QUALITY_PRESETS, normalizeTier, resolveQuality } from '../../../public/js/engine/quality.js';

describe('quality tiers', () => {
  it('accepts the settings contract names in any case', () => {
    expect(['LOW', 'Medium', ' high ', 'ULTRA', 'AUTO'].map(normalizeTier)).toEqual(['low', 'medium', 'high', 'ultra', 'auto']);
    expect(normalizeTier('extreme')).toBe(null);
    expect(normalizeTier(undefined)).toBe(null);
  });

  it('follows the quality presets', () => {
    const low = resolveQuality('LOW'), med = resolveQuality('MEDIUM'), high = resolveQuality('HIGH'), ultra = resolveQuality('ULTRA');
    expect([low.maxDpr, med.maxDpr, high.maxDpr, ultra.maxDpr]).toEqual([1, 1.5, 2, 2]);
    expect([low.resolutionScale, med.resolutionScale, high.resolutionScale, ultra.resolutionScale]).toEqual([0.6, 0.8, 1, 1]);
    expect([low.pixelBudget, med.pixelBudget, high.pixelBudget, ultra.pixelBudget]).toEqual([1e6, 2.5e6, 5e6, 8e6]);
    expect(low.shaderTier).toBe('fallback');
    expect([med, high, ultra].every((q) => q.shaderTier === 'split')).toBe(true);
    expect([med.scatterSteps, high.scatterSteps, ultra.scatterSteps]).toEqual([4, 6, 10]);
    expect(med.octaves).toBeLessThan(ultra.octaves);
    expect([low.antialias, med.antialias, high.antialias]).toEqual([false, false, true]);
  });

  it('exposes star and streak count multipliers relative to the shipped counts', () => {
    expect(resolveQuality('low').starCountMultiplier).toBeCloseTo(2500 / BASE_COUNTS.stars, 9);
    expect(resolveQuality('medium').streakCountMultiplier).toBeCloseTo(600 / BASE_COUNTS.streaks, 9);
    expect(resolveQuality('ultra').starCountMultiplier).toBe(1);
  });

  it('AUTO picks Low on software renderers and follows the renderer hint otherwise', () => {
    expect(resolveQuality('AUTO', { renderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)' })).toMatchObject({ tier: 'low', requested: 'auto', reason: 'software-renderer' });
    expect(resolveQuality('auto', { renderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro, Unspecified Version)' }).tier).toBe('ultra');
    expect(resolveQuality('auto', { renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0)' }).tier).toBe('low');
    expect(resolveQuality('auto', {}).tier).toBe('medium');
  });

  it('AUTO honours a saved choice and warm-up timing', () => {
    expect(resolveQuality('auto', { saved: 'HIGH', renderer: 'SwiftShader' })).toMatchObject({ tier: 'high', reason: 'saved-choice' });
    expect(resolveQuality('auto', { renderer: 'Apple GPU', warmupMs: 50 })).toMatchObject({ tier: 'low', reason: 'warmup' });
  });

  it('falls back to the default tier for unknown names, and returns copies', () => {
    const q = resolveQuality('nonsense');
    expect(q.tier).toBe(DEFAULT_TIER);
    expect(q.reason).toBe('invalid-tier');
    q.sphereSegments[0] = 1;
    expect(QUALITY_PRESETS[DEFAULT_TIER].sphereSegments[0]).toBe(128);
  });
});
