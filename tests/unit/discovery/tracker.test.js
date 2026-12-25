import { describe, it, expect } from 'vitest';
import { createJournal } from '../../../public/js/gameplay/journal.js';
import { bodyId, createTracker, flushTracker, stepTracker } from '../../../public/js/discovery/tracker.js';

const thalassa = { name: 'Thalassa IV (Ocean World)', kind: 'PLANET', pos: { x: 0, y: 0, z: 0 }, radius: 6.4e6 };
const snap = (o = {}) => ({ flying: true, sysId: 'SOLARIS', pos: { x: 0, y: 0, z: 2e7 }, speed: 100, landed: false, cruiseState: 'IDLE', bodies: [thalassa], touchdowns: 0, report: null, padName: null, cameraMode: 'CHASE', dominantName: 'Thalassa IV (Ocean World)', altitude: 1e6, now: 1000, ...o });

describe('journal tracker', () => {
  it('names bodies as the gameplay data does', () => {
    expect(bodyId('Thalassa IV (Ocean World)')).toBe('thalassa-iv');
    expect(bodyId('Echo Station Moon')).toBe('echo-station-moon');
  });
  it('logs distance and time flown from positions, only while airborne', () => {
    const tr = createTracker(createJournal());
    let z = 2e7;
    for (let i = 0; i < 50; i++) { stepTracker(tr, snap({ pos: { x: 0, y: 0, z } }), 0.1); z -= 10; } // 100 m/s for 4.9 s
    for (let i = 0; i < 10; i++) stepTracker(tr, snap({ pos: { x: 0, y: 0, z }, landed: true }), 0.1);
    const j = flushTracker(tr);
    expect(j.stats.distanceKm).toBeCloseTo(0.49, 3);
    expect(j.stats.flightSeconds).toBeCloseTo(4.9, 3);
  });
  it('records system visits and counts a jump on arriving somewhere new', () => {
    const tr = createTracker(createJournal());
    stepTracker(tr, snap(), 0.1);
    stepTracker(tr, snap({ flying: false }), 0.1);
    const ev = stepTracker(tr, snap({ sysId: 'HELIOS', bodies: [], pos: { x: 0, y: 0, z: 0 } }), 0.1);
    expect(ev.some((e) => e.type === 'system' && e.sys === 'HELIOS' && e.first)).toBe(true);
    expect(Object.keys(tr.journal.systems)).toEqual(['SOLARIS', 'HELIOS']);
    expect(tr.journal.stats.jumps).toBe(1);
  });
  it('keeps the closest pass of a world inside two radii', () => {
    const tr = createTracker(createJournal());
    stepTracker(tr, snap({ pos: { x: 0, y: 0, z: 3e7 } }), 0.1); // 23,600 km up: more than two radii
    expect(tr.journal.bodies['thalassa-iv']).toBeUndefined();
    stepTracker(tr, snap({ pos: { x: 0, y: 0, z: 6.4e6 + 12e3 } }), 0.1);
    stepTracker(tr, snap({ pos: { x: 0, y: 0, z: 6.4e6 + 50e3 } }), 0.1);
    expect(tr.journal.bodies['thalassa-iv'].closest).toBe(12);
  });
  it('logs a landing from the sim touchdown counter, and not a crash', () => {
    const tr = createTracker(createJournal());
    stepTracker(tr, snap({ touchdowns: 3 }), 0.1);
    let ev = stepTracker(tr, snap({ touchdowns: 4, landed: true, padName: 'AZ-3 AZURE DEEP PORT', report: { outcome: 'LANDED', grade: 'A', score: 88.4, verticalSpeed: 1.2 } }), 0.1);
    expect(ev.find((e) => e.type === 'landing')).toMatchObject({ grade: 'A' });
    expect(tr.journal.landings).toHaveLength(1);
    expect(tr.journal.landings[0]).toMatchObject({ base: 'AZ-3 AZURE DEEP PORT', grade: 'A', score: 88 });
    expect(tr.journal.records.bestLandingScore.value).toBe(88);
    ev = stepTracker(tr, snap({ touchdowns: 5, report: { outcome: 'CRASH', grade: 'F', score: 5 } }), 0.1);
    expect(tr.journal.landings).toHaveLength(1); expect(tr.journal.stats.landings).toBe(1);
  });
  it('logs a photo session on entering photo mode, without a made-up score', () => {
    const tr = createTracker(createJournal());
    stepTracker(tr, snap(), 0.1);
    stepTracker(tr, snap({ cameraMode: 'PHOTO' }), 0.1);
    stepTracker(tr, snap({ cameraMode: 'PHOTO' }), 0.1);
    expect(tr.journal.photos).toHaveLength(1);
    expect(tr.journal.photos[0].subject).toBe('Photo mode near Thalassa IV');
    expect(tr.journal.records.bestPhotoScore).toBeUndefined();
  });
  it('keeps speed records apart for sublight and cruise', () => {
    const tr = createTracker(createJournal());
    stepTracker(tr, snap({ speed: 320 }), 0.1);
    stepTracker(tr, snap({ speed: 250 }), 0.1);
    stepTracker(tr, snap({ speed: 4.2e5, cruiseState: 'CRUISING', pos: { x: 0, y: 0, z: 2e7 - 4.2e4 } }), 0.1);
    expect(tr.journal.records.topSpeed.value).toBe(320);
    expect(tr.journal.records.topCruiseSpeed.value).toBe(4.2e5);
  });
});
