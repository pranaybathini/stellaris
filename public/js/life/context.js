// World context for the event director and the radio, read each frame from window.STELLARIS (read-only).
// Positions are sim metres in the system frame. The returned object is reused frame to frame.
import { stormyDay } from './events.js';

const PORT_X = [176, -176, 0];
export const CAMPAIGN_KEY = 'stellaris.campaign.v1';
export const CAREER_KEY = 'stellaris.career.v1';
export const lifeDay = (nowMs = Date.now()) => Math.floor(nowMs / 86400000) - 20000; // same day as the career board

/** Campaign progress for story gates: done missions (live mission layer first, then the save) and the finale. */
export function readStory(S, storage) {
  let done = [], finale = null;
  try {
    const live = S.missions && S.missions.progress && S.missions.progress.data;
    if (live && Array.isArray(live.done)) done = live.done.slice();
    else { const c = storage && JSON.parse(storage.getItem(CAMPAIGN_KEY) || 'null'); if (c && Array.isArray(c.done)) done = c.done.filter((x) => typeof x === 'string'); }
  } catch (e) { /* unreadable save: a fresh campaign */ }
  try { const k = storage && JSON.parse(storage.getItem(CAREER_KEY) || 'null'); if (k && (k.finale === 'charts' || k.finale === 'truce')) finale = k.finale; } catch (e) { /* none */ }
  return { done, finale };
}

export function createContext(S, { seed, storage }) {
  const c = {
    flying: false, hyperspace: false, combat: false, missionActive: false, journeyActive: false, finalApproachM: null,
    sinceLaunchS: 0, sys: '', station: null, stationDistM: Infinity, stationLocal: [0, 0, 0],
    overThalassa: false, inAtmosphere: false, hasBody: false, stormWeather: false, day: lifeDay(), story: { done: [], finale: null },
    pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, speed: 0, landed: false, padName: '', altitude: Infinity,
    thalassaAltM: Infinity, nearestBody: '', azureDistM: Infinity, callsign: 'Kestrel Two-Nine',
  };
  let lastMode = '', storyAt = -99, launchedAt = 0, clock = 0;

  return function read(dt) {
    clock += dt > 0 ? dt : 0;
    const st = S.state, fl = st.flight, T = fl && fl.telemetry, sim = S.sim;
    if (st.mode === 'flight' && lastMode !== 'flight' && lastMode !== 'galaxy') launchedAt = clock;
    lastMode = st.mode;
    c.hyperspace = st.hsStage >= 1 && st.hsStage <= 7;
    c.flying = st.mode === 'flight' && !!(fl && fl.active) && !c.hyperspace;
    c.sinceLaunchS = clock - launchedAt;
    c.sys = st.currentSystemId;
    c.callsign = (st.shipConfig && st.shipConfig.shipName) || 'Kestrel Two-Nine';
    const run = S.missions && S.missions.run;
    const step = run && run.m && run.m.steps ? run.m.steps[run.i] : null;
    c.journeyActive = !!(S.journey && S.journey.active);
    c.missionActive = !!(run && run.m) || c.journeyActive;
    c.combat = !!(step && (step.do === 'fight' || step.do === 'escort'));
    if (clock - storyAt > 10) { storyAt = clock; c.story = readStory(S, storage); const d = lifeDay(); if (d !== c.day || storyAt === clock) { c.day = d; c.stormWeather = stormyDay(seed, d); } }

    const P = st.shipPos, o = S.originShift;
    c.pos.x = (P.x + o.x) * 100; c.pos.y = (P.y + o.y) * 100; c.pos.z = (P.z + o.z) * 100;
    const f = fl && fl.frame;
    if (f) { c.vel.x = f.vel.x; c.vel.y = f.vel.y; c.vel.z = f.vel.z; } else { c.vel.x = c.vel.y = c.vel.z = 0; }
    c.speed = T ? T.speed : 0;
    c.landed = !!(T && T.landed);
    c.altitude = T ? T.altitude : Infinity;
    c.inAtmosphere = !!(fl && fl.derived && fl.derived.atmosphere);
    c.nearestBody = fl && fl.derived ? (fl.derived.bodyName || '').replace(/\s*\(.*\)/, '') : '';
    c.padName = fl && fl.derived && fl.derived.landing ? fl.derived.landing.padName : '';

    // nearest station (station frame = system axes, origin at the bay)
    c.station = null; c.stationDistM = Infinity;
    const stations = S.stations || {};
    for (const k in stations) {
      const g = stations[k].group.position;
      const lx = c.pos.x - (g.x + o.x) * 100, ly = c.pos.y - (g.y + o.y) * 100, lz = c.pos.z - (g.z + o.z) * 100;
      const d = Math.sqrt(lx * lx + ly * ly + lz * lz);
      if (d < c.stationDistM) { c.stationDistM = d; c.station = k; c.stationLocal[0] = lx; c.stationLocal[1] = ly; c.stationLocal[2] = lz; }
    }
    // Thalassa: altitude above the surface
    c.thalassaAltM = Infinity; c.hasBody = false;
    if (sim && sim.bodies) {
      for (let i = 0; i < sim.bodies.length; i++) {
        const b = sim.bodies[i];
        if (b.kind === 'PLANET') c.hasBody = true;
        if (b.name.startsWith('Thalassa')) c.thalassaAltM = Math.hypot(c.pos.x - b.pos.x, c.pos.y - b.pos.y, c.pos.z - b.pos.z) - b.radius;
      }
    }
    c.overThalassa = c.thalassaAltM < 400e3;

    // final 2 km of a docking or landing: a pad the HUD tracks, or a station port/bay ahead while slow and close
    c.finalApproachM = null;
    const L = fl && fl.derived && fl.derived.landing;
    if (L && Number.isFinite(L.distanceM)) c.finalApproachM = L.distanceM;
    if (c.station && c.stationDistM < 2600) {
      const sl = c.stationLocal;
      for (let k = 0; k < PORT_X.length; k++) {
        const px = PORT_X[k];
        const d = Math.hypot(sl[0] - px, sl[1], sl[2] + 40);
        if (c.finalApproachM === null || d < c.finalApproachM) c.finalApproachM = d;
      }
    }
    return c;
  };
}
