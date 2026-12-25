// Radio line picker for the living universe (pure, seeded). Same rules as gameplay/radio-lines.js createRadioPicker
// (never the last line of a category, avoid recently used lines, skip lines whose placeholders the context cannot
// fill) plus a time window (a line is not reused within `windowS` seconds unless `allowRepeat`) and a speaker filter,
// so Kestrel Control never speaks at Amber Gate and Azure Approach never calls traffic at Kestrel.
import { RADIO_LINES, SPEAKERS, fillLine } from '../gameplay/radio-lines.js';

export function createLinePicker(rng, { memory = 18, windowS = 600 } = {}) {
  const recent = [], lastByCat = {}, lastAt = new Map();
  return {
    /**
     * pick(category, ctx, now, { speakers, allowRepeat }) -> { key, speaker, speakerName, text } | null.
     * speakers: optional list of speaker ids allowed here.
     */
    pick(category, ctx = {}, now = 0, opts = {}) {
      const pool = RADIO_LINES[category];
      if (!pool) return null;
      const sp = opts.speakers || null;
      const usable = [];
      for (let i = 0; i < pool.length; i++) {
        if (sp && !sp.includes(pool[i][0])) continue;
        const text = fillLine(pool[i][1], ctx);
        if (text) usable.push({ key: `${category}:${i}`, speaker: pool[i][0], text });
      }
      if (!usable.length) return null;
      let cands = usable.filter((x) => x.key !== lastByCat[category] && !(lastAt.has(x.key) && now - lastAt.get(x.key) < windowS));
      if (!cands.length) {
        if (!opts.allowRepeat) return null;
        cands = usable.filter((x) => x.key !== lastByCat[category]);
        if (!cands.length) cands = usable;
      }
      const fresh = cands.filter((x) => !recent.includes(x.key));
      if (fresh.length) cands = fresh;
      else cands = [cands.reduce((a, b) => (recent.indexOf(a.key) <= recent.indexOf(b.key) ? a : b))];
      const c = cands[Math.floor(rng.next() * cands.length)];
      recent.push(c.key); if (recent.length > memory) recent.shift();
      lastByCat[category] = c.key; lastAt.set(c.key, now);
      return { key: c.key, speaker: c.speaker, speakerName: SPEAKERS[c.speaker] || c.speaker, text: c.text };
    },
  };
}
