// Pure audio helpers: volume mapping, settings reading, cooldowns, per-class engine voicing, node factory with counters.
// No WebAudio globals are touched here, so everything is unit-testable with a fake context.

export const clamp01 = (x) => (x > 1 ? 1 : x > 0 ? x : 0);
export const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Settings volume (0..1, or 0..100 percent) to linear gain. Squared so the slider feels even to the ear. */
export function volumeToGain(v, fallback = 1) {
  let x = Number(v);
  if (v == null || v === '' || !Number.isFinite(x)) x = fallback;
  if (x > 1) x /= 100;
  x = clamp01(x);
  return x * x;
}

/** state.settings -> { master, music, sfx, muted } as linear gains. Missing fields default to full volume. */
export function readVolumes(settings) {
  const s = settings || {};
  const muted = !!(s.muted || s.mute || s.audioMuted);
  return {
    master: muted ? 0 : volumeToGain(s.masterVolume, 1),
    music: volumeToGain(s.musicVolume, 1),
    sfx: volumeToGain(s.sfxVolume, 1),
    muted,
  };
}

/** Named cooldowns on an explicit clock (seconds). ready(name, now) consumes the slot when it returns true. */
export function createCooldowns(table = {}, fallback = 0.05) {
  const last = new Map();
  return {
    ready(name, now, override) {
      const gap = override ?? table[name] ?? fallback;
      const prev = last.get(name);
      if (prev != null && now - prev < gap && now >= prev) return false;
      last.set(name, now);
      return true;
    },
    reset(name) { if (name == null) last.clear(); else last.delete(name); },
    lastTime: (name) => last.get(name),
  };
}

// Engine voicing per hull class. base: hum fundamental (Hz); sub: sub-oscillator ratio; cut: idle lowpass (Hz);
// whine: high turbine partial (Hz, 0 = none) and its level; level: overall hum level; span: how far throttle lifts pitch.
export const CLASS_VOICES = {
  WRAITH:  { base: 74, sub: 0.5, cut: 420, whine: 2300, whineLevel: 0.5, level: 0.55, span: 0.9 },
  PHANTOM: { base: 60, sub: 0.5, cut: 340, whine: 1500, whineLevel: 0.3, level: 0.7, span: 0.8 },
  NOVA:    { base: 48, sub: 0.5, cut: 260, whine: 950,  whineLevel: 0.15, level: 0.8, span: 0.75 },
  SPECTRE: { base: 56, sub: 0.5, cut: 380, whine: 1900, whineLevel: 0.4, level: 0.65, span: 0.85 },
  VOYAGER: { base: 41, sub: 0.5, cut: 230, whine: 700,  whineLevel: 0.1, level: 0.85, span: 0.6 },
  TITAN:   { base: 31, sub: 0.5, cut: 170, whine: 0,    whineLevel: 0,   level: 1.0, span: 0.5 },
};
export const voiceFor = (classId) => CLASS_VOICES[String(classId || '').toUpperCase()] || CLASS_VOICES.NOVA;

export const RCS_CHANNELS = ['pitchUp', 'pitchDown', 'yawLeft', 'yawRight', 'rollLeft', 'rollRight',
  'strafeLeft', 'strafeRight', 'strafeUp', 'strafeDown'];

/** Atmospheric wind loudness 0..1 from dynamic pressure (Pa): audible from ~30 Pa, full by ~30 kPa. */
export const windLevel = (q) => smoothstep(1.5, 4.5, Math.log10(1 + Math.max(0, Number(q) || 0)));

/**
 * Node factory that counts what it makes (for diagnostics and tests). Nodes are created on `ctx`.
 * stats.created[type] counts every node ever made; stats.voices counts live one-shot voices.
 */
export function createFactory(ctx) {
  const stats = { created: {}, total: 0, voices: 0, voicesStarted: 0 };
  const count = (t) => { stats.created[t] = (stats.created[t] || 0) + 1; stats.total++; };
  let noiseBuf = null;
  const f = {
    ctx, stats,
    gain(v = 0) { count('gain'); const g = ctx.createGain(); g.gain.value = v; return g; },
    osc(type = 'sine', freq = 440) { count('oscillator'); const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; return o; },
    filter(type = 'lowpass', freq = 1000, q = 0.7) {
      count('biquad'); const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = freq; b.Q.value = q; return b;
    },
    noiseBuffer() {
      if (noiseBuf) return noiseBuf;
      const len = Math.max(1, Math.floor((ctx.sampleRate || 44100) * 2));
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate || 44100);
      const d = noiseBuf.getChannelData(0);
      let seed = 0x2545f491;
      for (let i = 0; i < len; i++) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; d[i] = ((seed >>> 0) / 4294967296) * 2 - 1; }
      return noiseBuf;
    },
    noise(loop = true) {
      count('bufferSource'); const s = ctx.createBufferSource(); s.buffer = f.noiseBuffer(); s.loop = loop; return s;
    },
    /** Track a one-shot source so live voices can be counted and capped. */
    voice(src, stopAt) {
      stats.voices++; stats.voicesStarted++;
      let done = false;
      const end = () => { if (!done) { done = true; stats.voices = Math.max(0, stats.voices - 1); } };
      src.onended = end;
      src.start(ctx.currentTime);
      src.stop(stopAt);
      return src;
    },
  };
  return f;
}

/** Exponential-safe envelope: attack to peak, then decay to near silence by `end`. */
export function envelope(param, t, peak, attack, end) {
  param.cancelScheduledValues?.(t);
  param.setValueAtTime(0.0001, t);
  param.linearRampToValueAtTime(Math.max(0.0001, peak), t + attack);
  param.exponentialRampToValueAtTime(0.0001, end);
}
