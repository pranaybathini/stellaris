import { describe, it, expect } from 'vitest';
import { createRadioPicker, RADIO_LINES, CATEGORIES, lineCount, fillLine } from '../../../public/js/gameplay/radio-lines.js';
import { createRng } from '../../../public/js/gameplay/rng.js';

const CTX = { callsign: 'Kestrel Two-Six', pad: 3, wind: 14, windDir: 'two-four-zero', heading: 'two-two-five', speed: 120, station: 'Kestrel Relay', base: 'Azure Deep Port', body: 'Thalassa IV', sys: 'Solaris Prime' };

describe('radio lines', () => {
  it('has 30+ unique lines across the required categories', () => {
    expect(lineCount()).toBeGreaterThanOrEqual(30);
    for (const c of ['atc_departure', 'atc_approach', 'atc_landing', 'traffic', 'weather', 'distress', 'ambient', 'faction']) expect(CATEGORIES).toContain(c);
    const all = CATEGORIES.flatMap((c) => RADIO_LINES[c].map((l) => l[1]));
    expect(new Set(all).size).toBe(all.length);
  });
  it('never repeats a line immediately, per category or overall', () => {
    const p = createRadioPicker(createRng('radio'), { memory: 10 });
    let prev = null; const lastByCat = {};
    const r = createRng('cats');
    for (let i = 0; i < 2000; i++) {
      const cat = r.pick(CATEGORIES);
      const line = p.pick(cat, CTX);
      expect(line).toBeTruthy();
      expect(line.key).not.toBe(prev);
      expect(line.key).not.toBe(lastByCat[cat]);
      expect(line.text).not.toMatch(/[{}]/);
      prev = line.key; lastByCat[cat] = line.key;
    }
  });
  it('cycles a whole category before repeating when memory allows', () => {
    const p = createRadioPicker(createRng(3), { memory: 10 });
    const n = RADIO_LINES.ambient.length;
    const keys = Array.from({ length: n }, () => p.pick('ambient', CTX).key);
    expect(new Set(keys).size).toBe(n);
  });
  it('skips lines it cannot fill instead of printing placeholders', () => {
    expect(fillLine('Pad {pad} is yours', {})).toBeNull();
    const p = createRadioPicker(createRng(1));
    for (let i = 0; i < 50; i++) { const l = p.pick('traffic', {}); expect(l.text).not.toMatch(/[{}]/); }
    expect(p.pick('atc_landing', {})).toBeNull(); // every landing line needs a callsign
  });
  it('is deterministic for a seed', () => {
    const a = createRadioPicker(createRng('x')), b = createRadioPicker(createRng('x'));
    for (let i = 0; i < 20; i++) expect(a.pick('weather', CTX).key).toBe(b.pick('weather', CTX).key);
  });
});
