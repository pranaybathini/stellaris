// The Azure Approach beats: Kestrel bay pre-flight, clearance, bay exit,
// departure lane, cruise with two markers, atmospheric corridor, tower contact, glide slope, landing, shutdown.
// Each beat reads the ctx snapshot (world.js) and completes only when the player meets its real condition.
import * as G from './geometry.js';
import { scoreLanding, cargoAfter, contractFailure, waterFailure } from './scoring.js';

export const KESTREL = { mouthZ: -60, halfW: 50, halfH: 25, laneEnd: G.v(0, 0, -3060), laneRadius: 300, baySpeed: 10, exitZ: -100 };
export const HOLD_O = 2;          // s holding O for the systems check and for shutdown
export const CLEARANCE_DELAY = 4; // s from the request to the green light
export const GEAR_WARN = [300, 100]; // m above the deck
export const HARBOUR_SPEED = 120; // m/s at gate G3
export const RADIO = {
  clearanceRequest: 'atc_departure:0', cleared: 'atc_departure:1', lane: 'traffic:0', cruise: 'faction:2',
  approach: 'atc_approach:0', cloud: 'atc_approach:2', storm: 'weather:0', tower: 'atc_landing:1',
  goAround: 'atc_landing:4', touchdown: 'atc_landing:3', departing: 'traffic:3', rain: 'weather:1',
};

const km = (m) => (m >= 10e3 ? `${(m / 1e3).toFixed(0)} km` : m >= 1e3 ? `${(m / 1e3).toFixed(1)} km` : `${Math.round(m)} m`);
const local = (ctx) => (ctx.kestrel ? G.sub(ctx.ship.pos, ctx.kestrel.pos) : null);
export const inBay = (l) => !!l && Math.abs(l.x) < KESTREL.halfW && Math.abs(l.y) < KESTREL.halfH && l.z > KESTREL.mouthZ && l.z < 60;

/** Held-key timer: grows while O is held, resets when released. */
function holdTimer(sub, key, held, dt) { sub[key] = held ? (sub[key] || 0) + dt : 0; return sub[key]; }

/** Surface-relative speed (rotating Thalassa) or plain speed in space. */
export function relSpeed(ctx) {
  if (!ctx.planet) return ctx.ship.speed;
  return G.len(G.sub(ctx.ship.vel, G.surfaceVel(ctx.planet, ctx.ship.pos)));
}

/**
 * Gate tracker: a gate is recorded once the ship's uprange distance drops below the gate's. hit = the ship was within
 * the gate radius where it crossed the gate's plane (position interpolated between frames). Gates are guidance: a miss
 * never fails.
 */
export function trackGates(j, ctx, gates, padX = 0, deck = 0) {
  if (!ctx.base || !ctx.planet) return;
  const c = G.corridorCoords(ctx.base, ctx.planet, ctx.ship.pos), m = j.mem;
  for (const g of gates) {
    if (j.stats.gates[g.id] || c.along > g.d) continue;
    const gp = G.gatePoint(ctx.base, ctx.planet, g, padX, deck);
    let dd;
    if (m.prevAlong !== undefined && m.prevAlong > g.d && m.prevPos) { // crossed this frame: where it crossed the gate
      const f = (m.prevAlong - g.d) / Math.max(1e-6, m.prevAlong - c.along);
      dd = G.dist(G.add(m.prevPos, G.scale(G.sub(ctx.ship.pos, m.prevPos), f)), gp);
    } else dd = Math.max(G.dist(ctx.ship.pos, gp), g.r + 1); // already past it when first seen: a miss
    j.stats.gates[g.id] = { hit: dd <= g.r, miss: Math.round(dd), speed: Math.round(relSpeed(ctx)), beat: G_BEAT(j) };
  }
}
const G_BEAT = (j) => (j.beats[j.index] ? j.beats[j.index].id : '');
/** Called once per frame after trackGates by the runtime, so every beat sees the same crossing. */
export function endFrame(j, ctx) {
  if (ctx.base && ctx.planet) { j.mem.prevAlong = G.corridorCoords(ctx.base, ctx.planet, ctx.ship.pos).along; j.mem.prevPos = { ...ctx.ship.pos }; }
}

/** Live route markers (they ride the rotating planet). */
export function route(j, ctx) {
  if (!ctx.base || !ctx.planet || !j.mem.routeStart) return null;
  return G.cruiseRoute(ctx.base, ctx.planet, j.mem.routeStart);
}

/** Surface-relative descent rate (m/s, down positive) and speed over the planet's surface, or null away from it. */
export function surfaceMotion(ctx) {
  if (!ctx.planet) return null;
  const rel = G.sub(ctx.ship.vel, G.surfaceVel(ctx.planet, ctx.ship.pos)), up = G.norm(G.sub(ctx.ship.pos, ctx.planet.pos));
  return { vs: -G.dot(rel, up), speed: G.len(rel), alt: G.dist(ctx.ship.pos, ctx.planet.pos) - ctx.planet.radius };
}

/**
 * Touching Thalassa's sea: any gear or hull contact with the planet's surface while no pad deck is under the ship.
 * Uses the motion of the frame before the contact (the contact itself has already stopped the ship).
 */
export function seaContact(j, ctx) {
  const sh = ctx.ship;
  if (!ctx.planet || sh.onPad || !(sh.gearContact || sh.hullContact || sh.landed)) return null;
  const m = surfaceMotion(ctx); if (!m || m.alt > 2000 || m.alt < -50) return null;
  const before = j.mem.prevSurface || m;
  return { vs: Math.max(0, before.vs), speed: before.speed, distM: ctx.pad ? G.dist(sh.pos, ctx.pad.pos) : Infinity };
}

/** Per-frame bookkeeping that is not a beat: cargo integrity from hull loss, assist use, peak heat. */
export function track(j, ctx, dt) {
  const s = j.stats, h = ctx.ship.hullPct;
  const sea = seaContact(j, ctx);
  if (sea && !j.mem.sea) j.mem.sea = sea; // remembered for failCheck, before hull loss is read as cargo damage
  if (sea) return;
  j.mem.prevSurface = surfaceMotion(ctx);
  if (j.mem.lastHull === undefined) j.mem.lastHull = h;
  const loss = j.mem.lastHull - h;
  if (loss > 0.01) {
    s.cargo = cargoAfter(s.cargo, { hullLossPct: loss });
    if (inBay(local(ctx))) s.bayScrapes++;
  }
  j.mem.lastHull = h;
  if (ctx.autopilot) { s.assistUsed = true; s.assistSeconds += dt; }
  s.maxHeat = Math.max(s.maxHeat, ctx.ship.heat || 0);
}

/** Fail reasons: the sea first (a ditching is not a cargo failure), then the contract limits. */
export function failCheck(j, ctx) {
  const sea = j.mem.sea || seaContact(j, ctx);
  if (sea) { const w = waterFailure(sea); j.stats.water = { kind: w.kind, vs: Math.round(sea.vs * 10) / 10, speed: Math.round(sea.speed) }; return w.text; }
  return contractFailure({ cargo: j.stats.cargo, hullPct: ctx.ship.hullPct });
}

// ---------------------------------------------------------------------------------------------------------------
export const BEATS = [
  {
    id: 'preflight', title: 'Pre-flight, Kestrel Relay bay 04', checkpoint: 'start',
    enter(j, ctx) { j.stats.hullStart = ctx.ship.hullPct; },
    objectives: (j, ctx) => [
      { text: 'Systems check: hold O', done: !!j.sub.sysOk, value: j.sub.sysOk ? 'OK' : `${Math.min(100, Math.round((j.sub.o || 0) / HOLD_O * 100))}%` },
      { text: 'Lower the landing gear (G) and wait for the locks', done: ctx.ship.gearT >= 0.99 && ctx.ship.gearDown },
      { text: 'Flight assist on (L)', done: !!ctx.ship.fa },
    ],
    update(j, ctx, dt, fx) {
      if (!j.sub.sysOk && holdTimer(j.sub, 'o', ctx.held.O, dt) >= HOLD_O) { j.sub.sysOk = true; fx.cue('uiClick'); fx.toast('Reactor and avionics nominal', 'safe'); }
      return j.sub.sysOk && ctx.ship.gearDown && ctx.ship.gearT >= 0.99 && ctx.ship.fa ? 'done' : null;
    },
  },
  {
    id: 'clearance', title: 'Departure clearance',
    enter(j, ctx) { j.sub.p0 = { ...ctx.ship.pos }; },
    objectives: (j) => [
      { text: 'Request departure: press T', done: !!j.sub.requested },
      { text: 'Hold position until the light is green', done: !!j.sub.cleared, value: j.sub.cleared ? 'GREEN' : j.sub.requested ? 'RED' : '' },
    ],
    update(j, ctx, dt, fx) {
      if (!j.sub.requested && ctx.pressed.T) { j.sub.requested = true; j.sub.wait = 0; fx.radio(RADIO.clearanceRequest); }
      if (j.sub.requested && !j.sub.cleared) {
        j.sub.wait += dt;
        if (G.dist(ctx.ship.pos, j.sub.p0) > 10 && !j.stats.jumpedClearance) { j.stats.jumpedClearance = true; fx.toast('Kestrel Control: hold position until the light is green', 'caution'); }
        if (j.sub.wait >= CLEARANCE_DELAY) { j.sub.cleared = true; fx.radio(RADIO.cleared); fx.cue('uiClick'); }
      } else if (!j.sub.requested && G.dist(ctx.ship.pos, j.sub.p0) > 10 && !j.stats.jumpedClearance) {
        j.stats.jumpedClearance = true; fx.toast('Kestrel Control: request clearance before you move (T)', 'caution');
      }
      return j.sub.cleared ? 'done' : null;
    },
  },
  {
    id: 'bay', title: 'Leave the bay at walking pace',
    objectives: (j, ctx) => {
      const l = local(ctx);
      return [
        { text: `Fly out through the bay doors under ${KESTREL.baySpeed} m/s`, done: !!l && l.z < KESTREL.exitZ, value: `${ctx.ship.speed.toFixed(1)} m/s` },
      ];
    },
    update(j, ctx, dt, fx) {
      const l = local(ctx); if (!l) return null;
      const inside = inBay(l), fast = inside && ctx.ship.speed > KESTREL.baySpeed;
      if (fast && !j.sub.fast) { j.stats.bayOverspeed++; fx.toast(`Bay speed limit ${KESTREL.baySpeed} m/s`, 'caution'); fx.cue('caution'); }
      j.sub.fast = fast;
      return l.z < KESTREL.exitZ && !inside ? 'done' : null;
    },
  },
  {
    id: 'lane', title: 'Departure lane',
    enter(j, ctx, fx) { fx.radio(RADIO.lane, { station: 'Kestrel Relay' }); },
    objectives: (j, ctx) => {
      const l = local(ctx), d = l ? G.dist(l, KESTREL.laneEnd) : Infinity;
      return [
        { text: 'Follow the lit buoys to the end of the lane', done: d < KESTREL.laneRadius, value: km(d) },
        { text: 'Raise the landing gear (G)', done: !ctx.ship.gearDown },
      ];
    },
    update(j, ctx) {
      const l = local(ctx); if (!l) return null;
      if (G.dist(l, KESTREL.laneEnd) < KESTREL.laneRadius) j.sub.reached = true;
      return j.sub.reached && !ctx.ship.gearDown ? 'done' : null;
    },
  },
  {
    id: 'align', title: 'Set course for Thalassa IV', checkpoint: 'departure',
    objectives: (j, ctx) => [
      { text: 'Select Thalassa IV as the target (Y)', done: !!ctx.planet && (ctx.ship.targetIndex === ctx.planet.index || ctx.ship.cruise.target === ctx.planet.index && ctx.ship.cruise.state !== 'IDLE'), value: ctx.ship.targetName || 'none' },
      { text: 'Engage the cruise drive (J)', done: ctx.ship.cruise.state !== 'IDLE' },
    ],
    update(j, ctx) {
      if (!ctx.planet) return null;
      const c = ctx.ship.cruise;
      if (c.state !== 'IDLE' && c.state !== 'EXIT' && c.target === ctx.planet.index) {
        j.mem.routeStart = { ...ctx.ship.pos };
        return 'done';
      }
      return null;
    },
  },
  {
    id: 'cruise', title: 'Cruise: round Thalassa IV',
    enter(j, ctx, fx) { fx.radio(RADIO.cruise); },
    objectives: (j, ctx) => {
      const r = route(j, ctx), d = r ? G.dist(ctx.ship.pos, r.cm1) : Infinity, idle = ctx.ship.cruise.state === 'IDLE';
      return [
        { text: idle ? 'Cruise drive is off: engage it again (J)' : 'Steer through the staging marker', done: false, value: km(d) },
      ];
    },
    update(j, ctx) {
      const r = route(j, ctx); if (!r) return null;
      const cs = ctx.ship.cruise.state, on = cs === 'CRUISING' || cs === 'DECELERATING';
      const prev = j.sub.prev || ctx.ship.pos;
      const passed = on && G.segmentDistance(prev, ctx.ship.pos, r.cm1) < G.ROUTE.cm1Tolerance;
      j.sub.prev = { ...ctx.ship.pos };
      return passed ? 'done' : null;
    },
  },
  {
    id: 'cruiseExit', title: 'Cruise: drop at the entry interface',
    objectives: (j, ctx) => {
      const r = route(j, ctx); if (!r) return [];
      const c = G.corridorCoords(ctx.base, ctx.planet, ctx.ship.pos), e = G.corridorCoords(ctx.base, ctx.planet, r.entry);
      const horiz = Math.hypot(c.along - e.along, c.cross - e.cross), idle = ctx.ship.cruise.state === 'IDLE';
      const far = idle && horiz > G.ROUTE.entryTolerance;
      // the drive only drops out by itself when the nose is within ~28° of the planet's centre; too shallow, it hangs
      const hung = !idle && c.alt < 32e3;
      const text = far ? (c.alt > 39e3 ? 'Off the corridor: engage cruise again (J) and steer to the marker' : 'Off the corridor: climb above 39 km, then engage cruise (J)')
        : hung ? 'Drop out of cruise: press J' : 'Keep the entry marker on the nose; the drive drops you there';
      return [{ text, done: false, value: km(horiz) }];
    },
    update(j, ctx) {
      const r = route(j, ctx); if (!r) return null;
      if (ctx.ship.cruise.state !== 'IDLE') return null;
      const c = G.corridorCoords(ctx.base, ctx.planet, ctx.ship.pos), e = G.corridorCoords(ctx.base, ctx.planet, r.entry);
      const horiz = Math.hypot(c.along - e.along, c.cross - e.cross);
      if (horiz < G.ROUTE.entryTolerance && c.alt < 45e3) { j.stats.cruiseExitKm = Math.round(horiz / 100) / 10; return 'done'; }
      return null;
    },
  },
  {
    id: 'entry', title: 'Atmospheric entry', checkpoint: 'entry',
    enter(j, ctx, fx) { fx.radio(RADIO.approach); },
    objectives: (j, ctx) => {
      const gp = ctx.base ? G.gatePoint(ctx.base, ctx.planet, G.GATES[0]) : null;
      return [
        { text: 'Descend to the cloud-top gate (17 km)', done: !!j.stats.gates.G1, value: gp ? km(G.dist(ctx.ship.pos, gp)) : '' },
        { text: 'Keep the hull heat below 70%', done: (ctx.ship.heat || 0) < 70, value: `${Math.round(ctx.ship.heat || 0)}%` },
      ];
    },
    update(j, ctx, dt, fx) {
      trackGates(j, ctx, G.GATES);
      if (j.stats.gates.G1) { fx.radio(RADIO.cloud, { speed: 250 }); return 'done'; }
      return null;
    },
  },
  {
    id: 'cloud', title: 'Cloud deck',
    objectives: (j, ctx) => {
      const gp = ctx.base ? G.gatePoint(ctx.base, ctx.planet, G.GATES[1]) : null;
      return [{ text: 'Through the cloud-base gate (5 km)', done: !!j.stats.gates.G2, value: gp ? km(G.dist(ctx.ship.pos, gp)) : '' }];
    },
    update(j, ctx, dt, fx) {
      trackGates(j, ctx, G.GATES);
      if (j.stats.gates.G2) { fx.radio(RADIO.storm); return 'done'; }
      return null;
    },
  },
  {
    id: 'atc', title: 'Azure Tower',
    objectives: (j) => [{ text: 'Contact Azure Tower: press T', done: !!j.stats.clearance }],
    update(j, ctx, dt, fx) {
      trackGates(j, ctx, G.GATES);
      if (ctx.pressed.T) { j.stats.clearance = true; fx.radio(RADIO.tower, { pad: 3 }); fx.cue('uiClick'); return 'done'; }
      return null;
    },
  },
  {
    id: 'harbour', title: 'Ocean and port',
    objectives: (j, ctx) => {
      const gp = ctx.base ? G.gatePoint(ctx.base, ctx.planet, G.GATES[2]) : null, s = relSpeed(ctx);
      return [
        { text: 'Harbour gate (1.8 km): the port lights are ahead', done: !!j.stats.gates.G3, value: gp ? km(G.dist(ctx.ship.pos, gp)) : '' },
        { text: `Slow below ${HARBOUR_SPEED} m/s`, done: s < HARBOUR_SPEED, value: `${Math.round(s)} m/s` },
      ];
    },
    update(j, ctx, dt, fx) {
      trackGates(j, ctx, G.GATES);
      const g3 = j.stats.gates.G3;
      if (g3 && !j.sub.said && g3.speed > HARBOUR_SPEED) { j.sub.said = true; fx.toast(`Azure Tower: reduce speed, you crossed the harbour gate at ${g3.speed} m/s`, 'caution'); }
      return g3 ? 'done' : null;
    },
  },
  {
    id: 'final', title: 'Final approach to pad AZ-3', checkpoint: 'final',
    objectives: (j, ctx) => {
      const p = ctx.pad; if (!p) return [];
      const ge = G.glideElevation(p, ctx.ship.pos);
      return [
        { text: 'Gate F1 on the 9° glide slope', done: !!j.stats.gates.F1 },
        { text: 'Gate F2', done: !!j.stats.gates.F2 },
        { text: 'PAPI: two white, two red', done: Math.abs(ge.elev - G.GLIDE_DEG) < 0.5, value: G.papiWord(G.papi(ge.elev)) },
      ];
    },
    update(j, ctx, dt, fx) {
      if (!ctx.pad) return null;
      trackGates(j, ctx, G.FINAL_GATES, ctx.pad.x, ctx.pad.deck);
      gearWarnings(j, ctx, fx);
      return j.stats.gates.F2 ? 'done' : null;
    },
  },
  {
    id: 'landing', title: 'Touchdown',
    objectives: (j, ctx) => {
      const L = ctx.landing, p = ctx.pad;
      const h = p ? G.glideElevation(p, ctx.ship.pos) : null;
      if (j.sub.needLift) return [{ text: 'Lift off, then land again to be scored', done: false }];
      return [
        { text: 'Gear down and locked', done: ctx.ship.gearDown && ctx.ship.gearT >= 0.99 },
        { text: 'Settle on AZ-3, under 2 m/s', done: false, value: L ? `${Math.max(0, h ? h.height : 0).toFixed(0)} m  ${(-L.verticalSpeed).toFixed(1)} m/s` : '' },
      ];
    },
    enter(j, ctx) { if (ctx.ship.landed || ctx.ship.gearContact) j.sub.needLift = true; },
    update(j, ctx, dt, fx) {
      gearWarnings(j, ctx, fx);
      return landingUpdate(j, ctx, dt, fx);
    },
  },
  {
    id: 'shutdown', title: 'Spool-down',
    enter(j, ctx, fx) { fx.radio(RADIO.touchdown); },
    objectives: (j, ctx) => [
      { text: 'Throttle to zero (S)', done: ctx.ship.lever <= 0.01 },
      { text: 'Shut down: hold O', done: false, value: `${Math.min(100, Math.round((j.sub.o || 0) / HOLD_O * 100))}%` },
    ],
    update(j, ctx, dt, fx) {
      const ok = ctx.ship.landed && ctx.ship.lever <= 0.01;
      if (holdTimer(j.sub, 'o', ctx.held.O && ok, dt) >= HOLD_O) { fx.cue('uiClick'); fx.radio(RADIO.departing, { base: 'Azure' }); return 'done'; }
      return null;
    },
  },
];

function gearWarnings(j, ctx, fx) {
  if (!ctx.pad || ctx.ship.gearDown) return;
  const h = G.glideElevation(ctx.pad, ctx.ship.pos).height, w = j.mem.gearWarn || (j.mem.gearWarn = {});
  for (const lim of GEAR_WARN) if (h < lim && !w[lim]) { w[lim] = true; fx.toast(`Gear! ${lim} m`, 'danger'); fx.cue('warning'); }
}

/** Touchdown sample from the landing telemetry (speeds relative to the pad, which rides the spinning surface). */
export function sampleTouchdown(ctx) {
  const L = ctx.landing; if (!L) return null;
  const onAZ3 = (L.padName || '').startsWith(ctx.pad ? ctx.pad.id : 'AZ-3');
  return {
    vs: -L.verticalSpeed, lateral: L.lateralSpeed, offset: L.lateralM, headingErr: L.headingErrDeg,
    gear: !!ctx.ship.gearDown, onAssignedPad: onAZ3, pad: (L.padName || '').split(' ')[0],
  };
}

/** Landing: keep the last airborne sample; first contact scores it; a crash sends you back to F1. */
export function landingUpdate(j, ctx, dt, fx) {
  const s = j.sub, contact = ctx.ship.gearContact || ctx.ship.landed || ctx.ship.hullContact;
  if (s.needLift) { if (!contact) s.needLift = false; return null; } // already sitting down when the beat began
  if (!s.touched) {
    if (!contact) { s.last = sampleTouchdown(ctx); return null; }
    s.touched = true;
    const sample = s.last || sampleTouchdown(ctx);
    if (!sample) return null;
    sample.cleared = !!j.stats.clearance;
    const res = scoreLanding(sample);
    j.stats.touchdown = sample; j.stats.landing = res;
    j.stats.cargo = cargoAfter(j.stats.cargo, { touchdownVs: sample.vs, crash: res.crashed });
    fx.cue(res.crashed ? 'warning' : 'touchdown');
    if (res.crashed) { j.stats.crashes++; fx.radio(RADIO.goAround, { pad: 3 }); return { fail: 'crash' }; }
    s.settle = 0;
  }
  // settled: landed and still for a second (a bounce lifts off and lands again: the first contact stays the score)
  s.settle = ctx.ship.landed && relSpeed(ctx) < 0.8 ? s.settle + dt : 0;
  return s.settle >= 1 ? 'done' : null;
}
