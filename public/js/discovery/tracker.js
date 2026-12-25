// Exploration journal feed (pure): turns per-frame flight snapshots into journal.js updates. Everything recorded comes
// from the snapshot (the game's own state.flight telemetry, sim landing reports, camera mode); nothing is estimated.
import { addPhoto, addStats, recordLanding, setRecord, visitBody, visitSystem } from '../gameplay/journal.js';
import { createOdometer, stepOdometer } from './logic.js';

export const STATS_FLUSH_S = 2;   // odometer totals go into the journal this often (journal updates copy the journal)
export const CLOSE_PASS_RADII = 2; // a body counts as visited inside this many radii of altitude

/** Body id as the gameplay data spells it: 'Thalassa IV (Ocean World)' -> 'thalassa-iv'. */
export const bodyId = (name) => String(name || '').replace(/\s*\(.*\)\s*/, '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function createTracker(journal) {
  return {
    journal, dirty: false, odo: createOdometer(), pendM: 0, pendS: 0, flushT: 0,
    lastSys: null, touchdowns: null, camMode: null, legStartM: 0, photoN: 0,
  };
}

/**
 * snap = { flying, sysId, pos {x,y,z} m, speed m/s, landed, cruiseState, bodies: [{ name, kind, pos, radius }],
 *          touchdowns (sim counter), report (sim landing report), padName, cameraMode, dominantName, altitude, now (ms) }
 * Returns a list of events ({ type: 'system'|'body'|'landing'|'photo'|'record', ... }) for the caller to show.
 */
export function stepTracker(tr, snap, dt) {
  const ev = [], now = snap.now;
  let j = tr.journal;
  const airborne = snap.flying && !snap.landed;
  const s0 = tr.odo.seconds;
  tr.pendM += stepOdometer(tr.odo, snap.pos, snap.speed, dt, snap.flying, airborne);
  tr.pendS += tr.odo.seconds - s0;

  if (snap.flying && snap.sysId && snap.sysId !== tr.lastSys) {
    const jumped = tr.lastSys !== null;
    j = visitSystem(j, snap.sysId, now);
    if (jumped) j = addStats(j, { jumps: 1 });
    ev.push({ type: 'system', sys: snap.sysId, first: j.systems[snap.sysId].visits === 1 });
    tr.lastSys = snap.sysId; tr.dirty = true;
  }

  if (snap.flying && snap.pos) for (const b of snap.bodies || []) {
    if (b.kind !== 'PLANET') continue;
    const alt = Math.hypot(snap.pos.x - b.pos.x, snap.pos.y - b.pos.y, snap.pos.z - b.pos.z) - b.radius;
    if (alt > CLOSE_PASS_RADII * b.radius) continue;
    const id = bodyId(b.name), cur = j.bodies[id], km = Math.max(0, alt / 1000);
    if (!cur || cur.closest == null || km < cur.closest * 0.98 - 0.01) {
      j = visitBody(j, id, snap.sysId, now, { closestKm: Math.round(km * 10) / 10 });
      if (!cur) ev.push({ type: 'body', id, name: b.name });
      tr.dirty = true;
    }
  }

  // touchdowns: the sim counts them and scores each (sim/landing.js); a crash is not a landing
  if (typeof snap.touchdowns === 'number') {
    if (tr.touchdowns === null) tr.touchdowns = snap.touchdowns;
    else if (snap.touchdowns > tr.touchdowns) {
      tr.touchdowns = snap.touchdowns;
      const r = snap.report || {};
      const leg = tr.odo.legMetres;
      if (r.outcome && r.outcome !== 'CRASH' && r.grade && r.grade !== 'F') {
        j = recordLanding(j, { base: snap.padName || bodyId(snap.dominantName) || 'surface', t: now, grade: r.grade, score: Math.round(r.score || 0), vs: Math.round((r.verticalSpeed || 0) * 100) / 100, sys: snap.sysId || null });
        ev.push({ type: 'landing', grade: r.grade, base: snap.padName || snap.dominantName });
      }
      if (leg > 0) j = setRecord(j, 'longestFlightKm', Math.round(leg / 100) / 10, now, 'higher', snap.sysId);
      tr.odo.legMetres = 0; tr.dirty = true;
    }
  }

  if (snap.cameraMode !== tr.camMode) {
    if (snap.cameraMode === 'PHOTO' && tr.camMode !== null && snap.flying) {
      tr.photoN = (j.photos.length || 0) + 1;
      j = addPhoto(j, { id: `p${now}`, t: now, sys: snap.sysId, body: bodyId(snap.dominantName) || null, subject: snap.dominantName ? `Photo mode near ${snap.dominantName.replace(/\s*\(.*\)/, '')}` : 'Photo mode in deep space', altKm: Number.isFinite(snap.altitude) ? Math.round(snap.altitude / 100) / 10 : null, score: null, tags: ['photo-mode'] });
      ev.push({ type: 'photo' }); tr.dirty = true;
    }
    tr.camMode = snap.cameraMode;
  }

  if (airborne && Number.isFinite(snap.speed)) {
    const key = snap.cruiseState === 'CRUISING' ? 'topCruiseSpeed' : snap.cruiseState === 'IDLE' || !snap.cruiseState ? 'topSpeed' : null;
    const cur = key && j.records[key];
    if (key && (!cur || snap.speed > cur.value + 0.5)) { j = setRecord(j, key, Math.round(snap.speed * 10) / 10, now, 'higher', snap.sysId); tr.dirty = true; }
  }

  tr.flushT += dt;
  if (tr.flushT >= STATS_FLUSH_S && (tr.pendM > 0 || tr.pendS > 0)) j = flushStats(tr, j);
  tr.journal = j;
  return ev;
}

function flushStats(tr, j) {
  const n = addStats(j, { distanceKm: tr.pendM / 1000, flightSeconds: tr.pendS });
  tr.pendM = 0; tr.pendS = 0; tr.flushT = 0; tr.dirty = true;
  return n;
}

/** Push pending odometer totals into the journal now (before saving or showing it). */
export function flushTracker(tr) {
  if (tr.pendM > 0 || tr.pendS > 0) tr.journal = flushStats(tr, tr.journal);
  return tr.journal;
}
