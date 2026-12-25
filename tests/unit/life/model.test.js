import { describe, it, expect } from 'vitest';
import { createTrafficModel, LOD_FULL, LOD_FAR, PLAYER_RADIUS } from '../../../public/js/life/model.js';
import { CLASSES } from '../../../public/js/life/fleet.js';
import { STATION, AZURE_PADS, AZURE_DECK } from '../../../public/js/life/routes.js';

const visible = (m, site) => m.vessels.filter((v) => v.active && !v.hidden && (!site || v.site === site));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('traffic model', () => {
  it('builds a named, registered population at Kestrel, Amber and Azure with every required class', () => {
    const m = createTrafficModel({ seed: 't' });
    const classes = new Set(m.vessels.map((v) => v.cls));
    for (const c of ['bulk', 'freighter', 'liner', 'miner', 'science', 'patrol', 'drone', 'lander']) expect(classes.has(c)).toBe(true);
    for (const v of m.vessels) {
      expect(v.name.length).toBeGreaterThan(1);
      expect(v.reg).toMatch(/^[A-Z]{2}-\d{4}$/);
      expect(v.faction).toBeTruthy();
      expect(v.origin).not.toBe(v.destination);
    }
    expect(new Set(m.vessels.map((v) => v.site))).toEqual(new Set(['kestrel', 'amber', 'azure']));
    expect(CLASSES.bulk.lengthM).toBeGreaterThanOrEqual(300); // the big freighter establishes scale
  });

  it('is deterministic for a seed', () => {
    const a = createTrafficModel({ seed: 'd' }), b = createTrafficModel({ seed: 'd' });
    a.warm(1800); b.warm(1800);
    expect(a.vessels.map((v) => `${v.name}|${v.phase}|${v.pos[0].toFixed(3)}`)).toEqual(b.vessels.map((v) => `${v.name}|${v.phase}|${v.pos[0].toFixed(3)}`));
  });

  it('runs for hours without NaN and cycles every phase: approach, hold, dock or land, wait, depart', () => {
    const m = createTrafficModel({ seed: 'long' });
    const seen = new Set();
    for (let t = 0; t < 4 * 3600; t++) {
      m.step(1);
      for (const v of m.vessels) { seen.add(v.phase); if (t % 97 === 0) for (const k of [0, 1, 2]) expect(Number.isFinite(v.pos[k])).toBe(true); }
    }
    for (const p of ['APPROACH', 'HOLD', 'DOCKING', 'DOCKED', 'UNDOCKING', 'DEPARTING', 'LANDING', 'LANDED', 'LIFTOFF', 'ANCHORED', 'PATROL', 'WORKING']) expect(seen.has(p)).toBe(true);
    expect(Math.max(...m.vessels.map((v) => v.cycle))).toBeGreaterThan(2);
  });

  it('a port, pad or anchorage never takes two vessels at once', () => {
    const m = createTrafficModel({ seed: 'slots' });
    for (let t = 0; t < 3 * 3600; t++) {
      m.step(1);
      const at = {};
      for (const v of m.vessels) {
        if (!['DOCKING', 'DOCKED', 'UNDOCKING', 'LANDING', 'LANDED', 'LIFTOFF', 'ANCHORING', 'ANCHORED'].includes(v.phase)) continue;
        expect(v.slot).toBeTruthy();
        expect(at[v.slot]).toBeUndefined();
        at[v.slot] = v.id;
      }
    }
  });

  it('docked ships sit nose-in at their collar; landed ships sit on their pad deck', () => {
    const m = createTrafficModel({ seed: 'geo' });
    let docked = 0, landed = 0;
    for (let t = 0; t < 2 * 3600; t++) {
      m.step(1);
      for (const v of m.vessels) {
        if (v.phase === 'DOCKED') {
          docked++;
          expect(Math.abs(Math.abs(v.pos[0]) - STATION.portX)).toBeLessThan(1);
          expect(v.pos[2] + v.C.lengthM / 2).toBeLessThan(STATION.collarZ); // bow short of the collar
          expect(v.fwd[2]).toBeGreaterThan(0.9); // facing the collar (+z)
        }
        if (v.phase === 'LANDED') {
          landed++;
          const pad = AZURE_PADS.find((p) => Math.abs(p.x - v.pos[0]) < 1);
          expect(pad).toBeTruthy();
          expect(v.pos[1]).toBeCloseTo(AZURE_DECK + v.C.gearM, 1);
          expect(Math.abs(v.fwd[1])).toBeLessThan(0.05);
        }
      }
    }
    expect(docked).toBeGreaterThan(100);
    expect(landed).toBeGreaterThan(100);
  });

  it('queues: with more ships than ports someone is holding', () => {
    const m = createTrafficModel({ seed: 'queue', sites: ['kestrel'] });
    let holding = 0;
    for (let t = 0; t < 3 * 3600; t++) { m.step(1); if (m.vessels.some((v) => v.phase === 'HOLD')) holding++; }
    expect(holding).toBeGreaterThan(600);
  });

  it('keeps hulls apart near the player and steers around a player parked on an arrival lane', () => {
    const m = createTrafficModel({ seed: 'sep', sites: ['kestrel'] });
    m.warm(1200);
    const P = [STATION.portX, 0, -1500]; // right on the D1 amber lane
    let minPlayer = Infinity, minPair = Infinity, passed = 0;
    for (let t = 0; t < 3 * 3600 * 10; t++) {
      m.setPlayer('kestrel', P[0], P[1], P[2]);
      m.step(0.1);
      const vs = visible(m, 'kestrel').filter((v) => v.lod === LOD_FULL);
      for (const v of vs) {
        if (v.cls === 'drone') continue;
        const d = dist(v.pos, P) - v.C.radiusM - PLAYER_RADIUS;
        minPlayer = Math.min(minPlayer, d);
        if (d < 600 && v.phase === 'APPROACH') passed++;
      }
      for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) {
        const a = vs[i], b = vs[j];
        minPair = Math.min(minPair, dist(a.pos, b.pos) - a.C.radiusM - b.C.radiusM);
      }
    }
    expect(passed).toBeGreaterThan(0);  // traffic really came past
    expect(minPlayer).toBeGreaterThan(20);
    expect(minPair).toBeGreaterThan(0);
  });

  it('level of detail: only ships within their class range get full updates', () => {
    const m = createTrafficModel({ seed: 'lod', sites: ['kestrel'] });
    m.warm(900);
    m.setPlayer('kestrel', 0, 0, -1000);
    m.step(0.05);
    for (const v of m.vessels) {
      if (v.hidden) continue;
      if (v.dist < v.C.lodM) expect(v.lod).toBe(LOD_FULL); else expect(v.lod).toBe(LOD_FAR);
    }
    expect(m.vessels.some((v) => v.lod === LOD_FULL)).toBe(true);
    m.clearPlayer('kestrel'); m.step(0.05);
    expect(m.vessels.every((v) => v.lod === LOD_FAR)).toBe(true);
  });

  it('spawnRoute flies a one-off vessel and prune removes it at the end', () => {
    const m = createTrafficModel({ seed: 'tr', sites: ['kestrel'] });
    const n = m.vessels.length;
    const v = m.spawnRoute('kestrel', 'bulk', [[-20000, 1500, -3000], [20000, 1500, -3000]], 400, 'Crossing', { name: 'Test Hauler' });
    expect(v.name).toBe('Test Hauler');
    for (let t = 0; t < 120; t++) m.step(1);
    expect(v.active).toBe(false);
    expect(m.prune()).toContain(v);
    expect(m.vessels.length).toBe(n);
  });
  it('never has two active vessels with the same name, and Azure pads see regular use', () => {
    const m = createTrafficModel({ seed: 'names' });
    let padBusy = 0, samples = 0;
    for (let t = 0; t < 7200; t += 10) {
      m.warm(10, 0.1);
      const names = m.vessels.filter((v) => v.active && !v.hidden).map((v) => v.name);
      expect(new Set(names).size).toBe(names.length);
      samples++; if (AZURE_PADS.some((p) => m.slots[`azure:${p.n}`] != null)) padBusy++;
    }
    expect(padBusy / samples).toBeGreaterThan(0.5);
  });
});
