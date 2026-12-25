// Radio voice bed. There is no voice asset: a radio line plays as an open chirp, a band-limited static texture with a
// speech-like cadence for roughly the time the line takes to read, and a close chirp. Text comes from radio-lines.js.
import { RADIO_LINES, SPEAKERS, CATEGORIES, fillLine, createRadioPicker } from '../gameplay/radio-lines.js';
import { createRng } from '../gameplay/rng.js';
import { chirp } from './audio-cues.js';

// Static level per speaker: distant or damaged transmitters are noisier.
const STATIC_BY_SPEAKER = { DISTRESS: 0.5, CORRIDOR: 0.3, TRAFFIC: 0.26, SANCTUM: 0.32 };
const STATIC_DEFAULT = 0.16;

let picker = null;

/**
 * lineId: 'category:index' (the radio picker's key), a category name (picks with a seeded no-repeat picker),
 * or a picked line object { key?, speaker?, speakerName?, text }. Returns { key, speaker, speakerName, text } or null.
 * Placeholders are filled from ctx; a line whose placeholders the ctx can't fill returns null (never prints "{pad}").
 */
export function resolveRadio(lineId, ctx = {}) {
  if (lineId && typeof lineId === 'object') {
    if (typeof lineId.text !== 'string' || !lineId.text) return null;
    const speaker = lineId.speaker || '';
    return { key: lineId.key || '', speaker, speakerName: lineId.speakerName || SPEAKERS[speaker] || speaker, text: lineId.text };
  }
  if (typeof lineId !== 'string' || !lineId) return null;
  if (CATEGORIES.includes(lineId)) {
    picker = picker || createRadioPicker(createRng('audio-radio'));
    return picker.pick(lineId, ctx);
  }
  const m = /^(\w+):(\d+)$/.exec(lineId);
  const line = m && RADIO_LINES[m[1]] && RADIO_LINES[m[1]][+m[2]];
  if (!line) return null;
  const text = fillLine(line[1], ctx);
  if (!text) return null;
  return { key: lineId, speaker: line[0], speakerName: SPEAKERS[line[0]] || line[0], text };
}

/** Seconds the bed lasts for a line: about reading speed, bounded so it never drones. */
export const radioDuration = (text) => Math.min(6, Math.max(1.2, String(text || '').length * 0.05));

/**
 * Schedule chirp + static + chirp on `out`. Returns { end, stop() }; stop() fades the bed out early
 * (used when a new line interrupts the previous one).
 */
export function playRadioBed(f, out, t, text, speaker) {
  const dur = radioDuration(text);
  const level = STATIC_BY_SPEAKER[speaker] ?? STATIC_DEFAULT;
  const bus = f.gain(1); // everything for this line, so an interruption silences it all, close chirp included
  bus.connect(out);
  chirp(f, bus, t, true);
  const start = t + 0.15, end = start + dur;

  const n = f.noise(true), hp = f.filter('highpass', 320, 0.7), lp = f.filter('lowpass', 3200, 0.9), g = f.gain(0);
  n.connect(hp); hp.connect(lp); lp.connect(g); g.connect(bus);
  const p = g.gain, peak = 0.05 * level / STATIC_DEFAULT * 0.5;
  p.setValueAtTime(0.0001, t);
  p.linearRampToValueAtTime(peak * 0.6, start);
  // Syllable-rate cadence with crackle: deterministic per text so a line always sounds the same.
  let seed = 7;
  for (let i = 0; i < text.length; i++) seed = (seed * 31 + text.charCodeAt(i)) >>> 0;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let s = start; s < end - 0.08; s += 0.06 + rnd() * 0.12) {
    const pop = rnd() < 0.08 ? 2.2 : 1;
    p.linearRampToValueAtTime(peak * (0.35 + rnd() * 0.65) * pop, s);
  }
  p.linearRampToValueAtTime(0.0001, end);
  f.voice(n, end + 0.22); // outlives the close chirp, then releases the bus
  const ended = n.onended;
  n.onended = () => { ended?.(); try { bus.disconnect(); } catch (e) { /* gone */ } };
  chirp(f, bus, end + 0.02, false);

  return {
    end: end + 0.16,
    stop(now) {
      try {
        bus.gain.cancelScheduledValues(now); bus.gain.setValueAtTime(1, now); bus.gain.linearRampToValueAtTime(0, now + 0.06);
        n.stop(now + 0.08);
      } catch (e) { /* already stopped */ }
    },
  };
}
