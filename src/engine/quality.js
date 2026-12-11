// Adaptive resolution: watches frame times and nudges the render scale so the game holds its frame rate
// on slower machines instead of stuttering. Pure logic so it can be unit-tested.

export class QualityController {
  constructor({ targetFps = 60, minScale = 0.55, maxScale = 1, step = 0.1, settleFrames = 45 } = {}) {
    this.budget = 1000 / targetFps;
    this.minScale = minScale;
    this.maxScale = maxScale;
    this.step = step;
    this.settleFrames = settleFrames;
    this.scale = maxScale;
    this.avg = this.budget;
    this.slowFrames = 0;
    this.fastFrames = 0;
    this.cooldown = 0;
    this.enabled = true;
  }

  /** Feed one frame time in ms. Returns true when the scale changed, 'floor' when it cannot drop further. */
  sample(ms) {
    if (!this.enabled) return false;
    // Ignore hitches from tab switches and GC so a single spike never drops resolution.
    const clamped = Math.min(ms, this.budget * 4);
    this.avg += (clamped - this.avg) * 0.08;
    if (this.cooldown > 0) { this.cooldown--; return false; }

    if (this.avg > this.budget * 1.18) { this.slowFrames++; this.fastFrames = 0; }
    else if (this.avg < this.budget * 0.8) { this.fastFrames++; this.slowFrames = 0; }
    else { this.slowFrames = 0; this.fastFrames = 0; }

    if (this.slowFrames > this.settleFrames) {
      this.slowFrames = 0; this.cooldown = this.settleFrames;
      if (this.scale > this.minScale) {
        this.scale = Math.max(this.minScale, +(this.scale - this.step).toFixed(2));
        return true;
      }
      // Already at the lowest resolution and still slow: the caller can drop to a cheaper preset.
      return 'floor';
    }
    // Climbing back up is slower than dropping, to avoid see-sawing.
    if (this.fastFrames > this.settleFrames * 4 && this.scale < this.maxScale) {
      this.scale = Math.min(this.maxScale, +(this.scale + this.step).toFixed(2));
      this.fastFrames = 0; this.cooldown = this.settleFrames;
      return true;
    }
    return false;
  }

  setMax(maxScale) {
    this.maxScale = maxScale;
    if (this.scale > maxScale) this.scale = maxScale;
  }
}

export const QUALITY_PRESETS = {
  high:   { bloom: true,  bloomStrength: 0.95, pixelRatioCap: 2,   msaa: 4, dust: 1800, particles: 6000 },
  medium: { bloom: true,  bloomStrength: 0.8,  pixelRatioCap: 1.5, msaa: 2, dust: 1200, particles: 4000 },
  low:    { bloom: false, bloomStrength: 0,    pixelRatioCap: 1,   msaa: 0, dust: 700,  particles: 2500 }
};
