import { describe, it, expect } from 'vitest';
import {
  createJournal, visitSystem, visitBody, recordLanding, recordDiscovery, addPhoto, addStats, setRecord,
  serializeJournal, deserializeJournal, summary, DISCOVERIES, JOURNAL_VERSION
} from '../../../public/js/gameplay/journal.js';
import { defaultWorld } from '../../../public/js/gameplay/world-data.js';

function sample() {
  let j = createJournal();
  j = visitSystem(j, 'SOLARIS', 1); j = visitSystem(j, 'SOLARIS', 5); j = visitSystem(j, 'HELIOS', 9);
  j = visitBody(j, 'thalassa-iv', 'SOLARIS', 2, { closestKm: 40, scanned: true });
  j = visitBody(j, 'thalassa-iv', 'SOLARIS', 3, { closestKm: 12 });
  j = recordLanding(j, { base: 'azure', t: 4, grade: 'A', score: 88, vs: 1.6, contractId: 'FLAGSHIP-AZURE-APPROACH', weather: 'rain' });
  j = recordDiscovery(j, 'ring-hermit', 0, 6);
  j = addPhoto(j, { id: 'p1', t: 7, sys: 'SOLARIS', body: 'thalassa-iv', subject: 'storm over Azure', lat: -8, lon: -128, altKm: 14, sunAngle: 12, score: 81, tags: ['storm'] });
  j = addStats(j, { distanceKm: 1234.5, jumps: 1, contractsDone: 1 });
  return j;
}

describe('journal', () => {
  it('round-trips through serialisation exactly', () => {
    const j = sample();
    const back = deserializeJournal(serializeJournal(j));
    expect(back).toEqual(j);
    expect(JSON.parse(serializeJournal(j)).version).toBe(JOURNAL_VERSION);
  });
  it('tracks visits, closest approach and scans without double counting', () => {
    const j = sample();
    expect(j.systems.SOLARIS).toEqual({ first: 1, visits: 2 });
    expect(j.bodies['thalassa-iv'].closest).toBe(12);
    expect(j.bodies['thalassa-iv'].scanned).toBe(true);
    expect(j.stats.scans).toBe(1);
    expect(summary(j)).toMatchObject({ systemsVisited: 2, bodiesScanned: 1, basesLanded: 1, bestGrade: 'A', photos: 1 });
  });
  it('is immutable: updates return new objects', () => {
    const a = createJournal(); const b = visitSystem(a, 'CRYOS', 1);
    expect(a.systems.CRYOS).toBeUndefined(); expect(b.systems.CRYOS).toBeTruthy();
  });
  it('discovery chains only move forward and complete on the last stage', () => {
    let j = recordDiscovery(createJournal(), 'vespera-scar', 1, 10);
    expect(recordDiscovery(j, 'vespera-scar', 0, 11)).toBe(j);
    j = recordDiscovery(j, 'vespera-scar', 2, 12);
    expect(j.discoveries['vespera-scar'].completed).toBe(12);
    expect(j.discoveries['vespera-scar'].notes).toHaveLength(2);
    expect(() => recordDiscovery(j, 'nope', 0, 1)).toThrow();
  });
  it('records only improve', () => {
    let j = setRecord(createJournal(), 'fastestRace:cryos', 61.2, 1, 'lower');
    j = setRecord(j, 'fastestRace:cryos', 70, 2, 'lower');
    expect(j.records['fastestRace:cryos'].value).toBe(61.2);
    j = setRecord(j, 'fastestRace:cryos', 55, 3, 'lower');
    expect(j.records['fastestRace:cryos'].value).toBe(55);
  });
  it('survives corrupt or foreign data and migrates v1', () => {
    expect(deserializeJournal('{not json')).toEqual(createJournal());
    expect(deserializeJournal(JSON.stringify({ version: 99 }))).toEqual(createJournal());
    const v1 = deserializeJournal(JSON.stringify({ version: 1, visited: ['SOLARIS', 'CRYOS'], photos: [{ subject: 'rings', score: 50 }] }));
    expect(Object.keys(v1.systems)).toEqual(['SOLARIS', 'CRYOS']);
    expect(v1.photos[0]).toMatchObject({ subject: 'rings', score: 50 });
  });
  it('has 10-12 handcrafted discoveries placed in real systems and bodies', () => {
    const w = defaultWorld();
    expect(DISCOVERIES.length).toBeGreaterThanOrEqual(10);
    expect(DISCOVERIES.length).toBeLessThanOrEqual(12);
    const bodyIds = w.systems.flatMap((s) => s.bodies.map((b) => b.id));
    for (const d of DISCOVERIES) {
      expect(w.systems.map((s) => s.id)).toContain(d.sys);
      expect(bodyIds.some((b) => d.at.startsWith(b))).toBe(true);
      expect(d.chain.length).toBeGreaterThanOrEqual(3);
    }
    expect(new Set(DISCOVERIES.map((d) => d.sys)).size).toBe(8);
  });
});
