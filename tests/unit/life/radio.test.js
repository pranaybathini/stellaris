import { describe, it, expect } from 'vitest';
import { createLinePicker } from '../../../public/js/life/radio-pick.js';
import { RADIO_LINES, CATEGORIES } from '../../../public/js/gameplay/radio-lines.js';
import { createRng } from '../../../public/js/gameplay/rng.js';

const CTX = { callsign: 'Kite 7', pad: 3, wind: 12, windDir: 'south-west', heading: 'two-one-zero', speed: 120, station: 'Kestrel Relay', base: 'Azure Deep Port', body: 'Thalassa IV', sys: 'Solaris Prime', vessel: 'Marrow Bell', port: 'D1', clock: 'two', range: '800 metres' };

describe('living-universe radio', () => {
  it('has the new categories the life layer speaks from, all original and unique', () => {
    for (const c of ['kestrel_departure', 'kestrel_arrival', 'azure_arrival', 'azure_departure', 'traffic_warning', 'weather_alert', 'chatter', 'emergency']) expect(RADIO_LINES[c].length).toBeGreaterThanOrEqual(5);
    const all = CATEGORIES.flatMap((c) => RADIO_LINES[c].map((l) => l[1]));
    expect(new Set(all).size).toBe(all.length);
  });
  it('never reuses a line inside the time window', () => {
    const p = createLinePicker(createRng('w'), { windowS: 600 });
    const seen = new Map();
    for (let t = 0; t < 7200; t += 20) {
      const l = p.pick('chatter', CTX, t);
      if (!l) continue;
      if (seen.has(l.key)) expect(t - seen.get(l.key)).toBeGreaterThanOrEqual(600);
      seen.set(l.key, t);
    }
    expect(seen.size).toBe(RADIO_LINES.chatter.length);
  });
  it('returns nothing rather than repeat, unless repeats are allowed (ATC always answers)', () => {
    const p = createLinePicker(createRng('r'), { windowS: 600 });
    const n = RADIO_LINES.azure_departure.length;
    for (let i = 0; i < n; i++) expect(p.pick('azure_departure', CTX, i)).toBeTruthy();
    expect(p.pick('azure_departure', CTX, n)).toBeNull();
    const again = p.pick('azure_departure', CTX, n + 1, { allowRepeat: true });
    expect(again).toBeTruthy();
  });
  it('filters by speaker so stations never speak for each other', () => {
    const p = createLinePicker(createRng('s'));
    for (let i = 0; i < 20; i++) {
      const k = p.pick('kestrel_arrival', CTX, i * 1000, { speakers: ['KESTREL_CONTROL'], allowRepeat: true });
      expect(k.speaker).toBe('KESTREL_CONTROL');
      const a = p.pick('kestrel_departure', CTX, i * 1000, { speakers: ['AMBER_GATE'], allowRepeat: true });
      expect(a.speaker).toBe('AMBER_GATE');
      const w = p.pick('traffic_warning', CTX, i * 1000, { speakers: ['AZURE_APPROACH', 'TRAFFIC'], allowRepeat: true });
      expect(['AZURE_APPROACH', 'TRAFFIC']).toContain(w.speaker);
    }
  });
  it('fills placeholders and never prints a brace', () => {
    const p = createLinePicker(createRng('f'));
    for (const c of CATEGORIES) for (let i = 0; i < 6; i++) { const l = p.pick(c, CTX, i * 1000, { allowRepeat: true }); expect(l.text).not.toMatch(/[{}]/); }
    const q = createLinePicker(createRng('g'));
    for (let i = 0; i < 12; i++) { const l = q.pick('traffic_warning', { callsign: 'X' }, i * 1000, { allowRepeat: true }); if (l) expect(l.text).not.toMatch(/[{}]/); }
  });
});
