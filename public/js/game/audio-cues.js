// One-shot cue synthesis. Each cue is (factory, out, t) => stopTime, built from oscillators and filtered noise.
import { envelope } from './audio-mix.js';

// Minimum seconds between two plays of the same cue. Alerts are long so a held condition never spams.
export const CUE_COOLDOWNS = {
  uiClick: 0.04, uiBack: 0.04,
  gearDown: 0.8, gearUp: 0.8,
  cruiseSpool: 1.0, cruiseEngage: 1.0, cruiseExit: 1.0,
  warning: 2.5, caution: 4.0,
  dock: 1.5, touchdown: 1.0, radio: 0.25,
};
export const CUE_NAMES = Object.keys(CUE_COOLDOWNS);

function tone(f, out, t, { type = 'sine', from, to = from, dur, peak, attack = 0.005, filter }) {
  const o = f.osc(type, from), g = f.gain(0);
  o.frequency.setValueAtTime(from, t);
  if (to !== from) o.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + dur);
  envelope(g.gain, t, peak, attack, t + dur);
  if (filter) { const b = f.filter(filter.type || 'lowpass', filter.freq, filter.q ?? 0.7); o.connect(b); b.connect(g); } else o.connect(g);
  g.connect(out);
  f.voice(o, t + dur + 0.02);
  return t + dur;
}

function burst(f, out, t, { type = 'bandpass', freq = 1200, q = 0.8, to, dur, peak, attack = 0.004 }) {
  const n = f.noise(false), b = f.filter(type, freq, q), g = f.gain(0);
  if (to) b.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
  envelope(g.gain, t, peak, attack, t + dur);
  n.connect(b); b.connect(g); g.connect(out);
  f.voice(n, t + dur + 0.02);
  return t + dur;
}

// Comms open/close chirp: two short band-limited blips (telephone band so it reads as a radio).
export function chirp(f, out, t, open = true) {
  const band = { type: 'bandpass', freq: 1800, q: 1.2 };
  const a = open ? 1250 : 1750, b = open ? 1750 : 1150;
  tone(f, out, t, { type: 'square', from: a, dur: 0.045, peak: 0.07, filter: band });
  tone(f, out, t + 0.06, { type: 'square', from: b, dur: 0.05, peak: 0.07, filter: band });
  burst(f, out, t, { freq: 2200, q: 0.6, dur: 0.14, peak: 0.05 });
  return t + 0.14;
}

export const CUES = {
  uiClick: (f, o, t) => tone(f, o, t, { type: 'triangle', from: 1900, to: 1500, dur: 0.035, peak: 0.06 }),
  uiBack: (f, o, t) => tone(f, o, t, { type: 'triangle', from: 950, to: 620, dur: 0.06, peak: 0.06 }),
  gearDown(f, o, t) { // motor whir rising, then the lock clunk
    tone(f, o, t, { type: 'sawtooth', from: 85, to: 150, dur: 1.1, peak: 0.05, attack: 0.15, filter: { freq: 500 } });
    burst(f, o, t + 1.1, { type: 'lowpass', freq: 380, dur: 0.18, peak: 0.25 });
    return tone(f, o, t + 1.1, { from: 70, to: 40, dur: 0.2, peak: 0.2 });
  },
  gearUp(f, o, t) {
    tone(f, o, t, { type: 'sawtooth', from: 150, to: 90, dur: 1.0, peak: 0.05, attack: 0.15, filter: { freq: 500 } });
    burst(f, o, t + 1.0, { type: 'lowpass', freq: 520, dur: 0.12, peak: 0.18 });
    return t + 1.12;
  },
  cruiseSpool: (f, o, t) => tone(f, o, t, { type: 'sawtooth', from: 110, to: 880, dur: 2.2, peak: 0.06, attack: 0.6, filter: { freq: 2400 } }),
  cruiseEngage(f, o, t) { // a single soft swell and drop: the threshold, not an explosion
    burst(f, o, t, { type: 'lowpass', freq: 3000, to: 200, dur: 1.4, peak: 0.16, attack: 0.25 });
    return tone(f, o, t, { from: 120, to: 34, dur: 1.5, peak: 0.28, attack: 0.08 });
  },
  cruiseExit(f, o, t) {
    tone(f, o, t, { type: 'triangle', from: 640, to: 70, dur: 1.1, peak: 0.08, filter: { freq: 1800 } });
    return burst(f, o, t, { type: 'lowpass', freq: 900, to: 150, dur: 0.6, peak: 0.14 });
  },
  warning(f, o, t) { // three hi-lo pairs
    const filter = { freq: 2600 };
    for (let i = 0; i < 3; i++) {
      tone(f, o, t + i * 0.36, { type: 'square', from: 880, dur: 0.16, peak: 0.05, filter });
      tone(f, o, t + i * 0.36 + 0.18, { type: 'square', from: 660, dur: 0.16, peak: 0.05, filter });
    }
    return t + 1.08;
  },
  caution(f, o, t) { // soft rising double chime
    tone(f, o, t, { from: 523, dur: 0.35, peak: 0.07 });
    return tone(f, o, t + 0.2, { from: 784, dur: 0.5, peak: 0.06 });
  },
  dock(f, o, t) { // clamp thump plus a metallic ring
    burst(f, o, t, { type: 'lowpass', freq: 420, dur: 0.25, peak: 0.3 });
    tone(f, o, t, { type: 'triangle', from: 330, to: 318, dur: 1.2, peak: 0.06, filter: { type: 'bandpass', freq: 330, q: 8 } });
    return tone(f, o, t, { from: 62, to: 38, dur: 0.3, peak: 0.25 });
  },
  touchdown(f, o, t) {
    burst(f, o, t, { type: 'lowpass', freq: 300, to: 120, dur: 0.35, peak: 0.3 });
    return tone(f, o, t, { from: 58, to: 32, dur: 0.4, peak: 0.32 });
  },
  radio: (f, o, t) => chirp(f, o, t, true),
};
