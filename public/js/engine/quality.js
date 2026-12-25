// Quality presets and tier resolution. Pure: no WebGL, no DOM.
import { pickQualityTier, TIERS } from '../platform/gl-health.js';

/** Reference counts the multipliers are relative to (the shipped scene). */
export const BASE_COUNTS = { stars: 7500, streaks: 950 };

export const QUALITY_PRESETS = {
  low: { resolutionScale: 0.6, maxDpr: 1, pixelBudget: 1.0e6, shaderTier: 'fallback', octaves: 3, scatterSteps: 4, starCount: 2500, streakCount: 300, sphereSegments: [64, 48], hangarFx: 'off', antialias: false, cloudShadows: false, localLights: 1 },
  medium: { resolutionScale: 0.8, maxDpr: 1.5, pixelBudget: 2.5e6, shaderTier: 'split', octaves: 3, scatterSteps: 4, starCount: 5000, streakCount: 600, sphereSegments: [96, 64], hangarFx: 'floor', antialias: false, cloudShadows: false, localLights: 2 },
  high: { resolutionScale: 1.0, maxDpr: 2, pixelBudget: 5.0e6, shaderTier: 'split', octaves: 4, scatterSteps: 6, starCount: 7500, streakCount: 950, sphereSegments: [128, 96], hangarFx: 'on', antialias: true, cloudShadows: false, localLights: 6 },
  ultra: { resolutionScale: 1.0, maxDpr: 2, pixelBudget: 8.0e6, shaderTier: 'split', octaves: 4, scatterSteps: 10, starCount: 7500, streakCount: 950, sphereSegments: [128, 96], hangarFx: 'on', antialias: true, cloudShadows: true, localLights: 6 },
};

/** Tier used before anyone calls applyQuality: identical to the shipped visuals. */
export const DEFAULT_TIER = 'ultra';

/** Normalise 'LOW' / 'Medium' / ' auto ' to a lower-case tier name, or null. */
export function normalizeTier(tier) {
  const t = String(tier == null ? '' : tier).trim().toLowerCase();
  return t === 'auto' || TIERS.includes(t) ? t : null;
}

/**
 * Resolve a requested tier to a full preset.
 * @param {string} tier  LOW | MEDIUM | HIGH | ULTRA | AUTO (any case)
 * @param {{renderer?:string, warmupMs?:number, saved?:string, targetMs?:number}} [ctx]  inputs for AUTO
 * @returns {object} preset plus { tier, requested, reason, starCountMultiplier, streakCountMultiplier }
 */
export function resolveQuality(tier, ctx = {}) {
  const requested = normalizeTier(tier);
  let resolved, reason;
  if (requested === 'auto') {
    const pick = pickQualityTier({ renderer: ctx.renderer, warmupMs: ctx.warmupMs, saved: normalizeTier(ctx.saved) || undefined, targetMs: ctx.targetMs });
    resolved = pick.tier; reason = pick.reason;
  } else if (requested) {
    resolved = requested; reason = 'requested';
  } else {
    resolved = DEFAULT_TIER; reason = 'invalid-tier';
  }
  const p = QUALITY_PRESETS[resolved];
  return {
    ...p,
    sphereSegments: p.sphereSegments.slice(),
    tier: resolved,
    requested: requested || String(tier),
    reason,
    starCountMultiplier: p.starCount / BASE_COUNTS.stars,
    streakCountMultiplier: p.streakCount / BASE_COUNTS.streaks,
  };
}
