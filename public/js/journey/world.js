// World adapter: reads public game state (window.STELLARIS and state.flight) into the ctx snapshot the beats use, and
// applies a checkpoint pose (the journey's only position write). Sim metres, system frame, as in ARCHITECTURE.md.
import * as G from './geometry.js';

export const AZURE_INDEX = 3; // BASES[3] is Azure Deep Port
export const ATC_PAD = 3;
export const FINAL_LEAD = 400; // m uprange of gate F1 where the final checkpoint puts the ship

export function createCtx() {
  return {
    flying: false, hold: false, held: { O: false }, pressed: { T: false, O: false, U: false },
    ship: {
      pos: G.v(), vel: G.v(), q: { x: 0, y: 0, z: 0, w: 1 }, speed: 0, gearDown: false, gearT: 0, fa: true, lever: 0,
      cruise: { state: 'IDLE', target: -1, reason: '' }, targetIndex: -1, targetName: '', heat: 0, hullPct: 100,
      landed: false, gearContact: false, hullContact: false, onPad: false, altitude: Infinity, payloadKg: 0,
    },
    autopilot: false, kestrel: null, planet: null, base: null, pad: null, landing: null,
  };
}

const renderToSim = (p, o) => G.v((p.x + o.x) * 100, (p.y + o.y) * 100, (p.z + o.z) * 100);

/** Fill ctx from the game. Returns ctx. */
export function readWorld(S, ctx) {
  const st = S.state, fl = st.flight, f = fl && fl.frame, sim = S.sim, T = fl && fl.telemetry;
  ctx.flying = st.mode === 'flight' && (st.hsStage === 0 || st.hsStage >= 8) && !!(fl && fl.active && f);
  ctx.autopilot = !!(S.ap && S.ap.on);
  ctx.hold = ctx.autopilot;
  const sh = ctx.ship;
  if (f) {
    sh.pos.x = f.pos.x; sh.pos.y = f.pos.y; sh.pos.z = f.pos.z;
    sh.vel.x = f.vel.x; sh.vel.y = f.vel.y; sh.vel.z = f.vel.z;
    sh.q.x = f.q.x; sh.q.y = f.q.y; sh.q.z = f.q.z; sh.q.w = f.q.w;
    sh.speed = G.len(sh.vel);
  }
  sh.gearDown = !!(fl && fl.gear.deployed); sh.gearT = fl ? fl.gear.t : 0;
  sh.fa = !!st.flightAssist; sh.lever = st.throttle || 0;
  sh.cruise.state = (T && T.cruiseState) || 'IDLE'; sh.cruise.target = sim ? sim.cruise.targetIndex : -1; sh.cruise.reason = (T && T.cruiseReason) || '';
  sh.targetIndex = fl ? fl.targetIndex : -1;
  sh.targetName = sim && sh.targetIndex >= 0 && sim.bodies[sh.targetIndex] ? sim.bodies[sh.targetIndex].name.replace(/\s*\(.*\)/, '') : '';
  sh.heat = T ? T.heat : 0; sh.hullPct = typeof S.hull === 'number' ? S.hull : 100;
  sh.landed = !!(T && T.landed); sh.gearContact = !!(T && T.gearContact); sh.hullContact = !!(sim && sim.gear && sim.gear.hullContact);
  sh.altitude = T ? T.altitude : Infinity; sh.onPad = !!(T && T.onPad);
  sh.payloadKg = sim && sim.params ? sim.params.cargoKg : 0;
  ctx.landing = fl && fl.derived ? fl.derived.landing : null;

  // Kestrel Relay (station frame: origin at the bay centre, not rotated)
  const sys = S.system, stations = sys && sys.userData && sys.userData.stations, k = stations && stations.kestrel;
  ctx.kestrel = k && st.currentSystemId === 'SOLARIS' ? (ctx.kestrel || { pos: G.v() }) : null;
  if (ctx.kestrel) { const p = renderToSim(k.group.position, S.originShift); ctx.kestrel.pos.x = p.x; ctx.kestrel.pos.y = p.y; ctx.kestrel.pos.z = p.z; }

  // Thalassa IV, the Azure base frame (rides the visible planet's spin) and pad AZ-3
  ctx.planet = null; ctx.base = null; ctx.pad = null;
  const ti = sim ? sim.bodies.findIndex((b) => b.name.startsWith('Thalassa')) : -1;
  const c = ti >= 0 && S.thalassa ? S.thalassa() : null;
  if (ti >= 0 && c) {
    const b = sim.bodies[ti];
    ctx.planet = { index: ti, pos: b.pos, radius: b.radius, spin: b.spin, spinAxis: b.spinAxis, name: 'Thalassa IV' };
    const pd = S.padOf(c, S.BASES[AZURE_INDEX]);
    const base = { pos: renderToSim({ x: pd.p[0], y: pd.p[1], z: pd.p[2] }, S.originShift), q: { x: pd.q.x, y: pd.q.y, z: pd.q.z, w: pd.q.w } };
    ctx.base = base;
    const def = S.BASES[AZURE_INDEX].pads.find((p) => p.number === ATC_PAD);
    const ax = G.baseAxes(base), pos = G.toWorld(base, G.v(def.x, def.deck, def.z));
    ctx.pad = { id: def.id, number: def.number, x: def.x, z: def.z, deck: def.deck, radius: def.radius, pos, normal: ax.up, heading: ax.heading, right: ax.right, velocity: G.surfaceVel(ctx.planet, pos) };
  }
  return ctx;
}

// ---------------------------------------------------------------------------------------------------------------
// Checkpoint poses. Each is canonical (the same place every time) and stored in a frame that moves with its world:
// 'kestrel' (station frame) or 'base' (Azure base frame, which rides the planet's spin; velocity is surface-relative).

/** Pose for checkpoint `id` in the current world, or null if the world needed for it is missing. */
export function checkpointPose(id, ctx) {
  const ident = { x: 0, y: 0, z: 0, w: 1 };
  if (id === 'start') return ctx.kestrel ? { id, frame: 'kestrel', pos: G.v(0, 0, 0), vel: G.v(), q: ident, gear: false, speed: 0 } : null;
  if (id === 'departure') return ctx.kestrel ? { id, frame: 'kestrel', pos: G.v(0, 0, -3060), vel: G.v(), q: ident, gear: false, speed: 0 } : null;
  if (!ctx.base || !ctx.planet) return null;
  if (id === 'entry') return basePose(id, ctx, G.ROUTE.entryRange, 25.5e3, 0, 250, 15, false);
  if (id === 'final') {
    const d = G.FINAL_GATES[0].d + FINAL_LEAD; // a little before gate F1, so the pilot flies through it
    return basePose(id, ctx, d, ctx.pad.deck + G.glideHeight(d), ctx.pad.x, 70, G.GLIDE_DEG, false);
  }
  return null;
}

/** A pose `d` m uprange at height h, heading for the pad at `speed` m/s descending at `gamma` degrees, nose on the path. */
function basePose(id, ctx, d, h, x, speed, gamma, gear) {
  const base = ctx.base, wp = G.corridorPoint(base, ctx.planet, d, h, x), lp = G.toLocal(base, wp);
  const fwd = G.norm(G.v(0, -Math.tan(gamma * G.DEG), -1)); // toward the pad (-z), down by gamma, in the base frame
  return { id, frame: 'base', pos: lp, vel: G.scale(fwd, speed), q: G.qLook(fwd, G.v(0, 1, 0)), gear, speed };
}

/** World (sim) pose of a stored checkpoint pose. */
export function poseToWorld(pose, ctx) {
  if (pose.frame === 'kestrel') {
    if (!ctx.kestrel) return null;
    return { pos: G.add(ctx.kestrel.pos, pose.pos), vel: { ...pose.vel }, q: { ...pose.q } };
  }
  if (!ctx.base || !ctx.planet) return null;
  const pos = G.toWorld(ctx.base, pose.pos);
  const vel = G.add(G.dirToWorld(ctx.base, pose.vel), G.surfaceVel(ctx.planet, pos));
  return { pos, vel, q: G.qNorm(G.qMul(ctx.base.q, pose.q)) };
}

/**
 * Put the ship at a checkpoint pose through the public state mirrors (state.shipPos / shipVel / shipQuat, which the
 * flight integration picks up as an outside write) and restore gear, lever and hull. Returns true when applied.
 */
export function applyPose(S, pose, ctx, hullPct) {
  const w = poseToWorld(pose, ctx); if (!w) return false;
  const st = S.state, o = S.originShift;
  st.shipPos.set(w.pos.x / 100 - o.x, w.pos.y / 100 - o.y, w.pos.z / 100 - o.z);
  st.shipVel.set(w.vel.x / 100, w.vel.y / 100, w.vel.z / 100);
  st.shipQuat.set(w.q.x, w.q.y, w.q.z, w.q.w);
  if (S.setGear) S.setGear(!!pose.gear);
  if (st.flight) { st.flight.gear.deployed = !!pose.gear; st.flight.gear.t = pose.gear ? 1 : 0; }
  const vmax = (S.sim && S.sim.params && S.sim.params.localMaxSpeed) || 360; // FA lever = speed set-point / local max
  st.throttle = pose.speed ? Math.min(1, pose.speed / vmax) : 0;
  if (typeof hullPct === 'number' && typeof S.hull === 'number' && Math.abs(S.hull - hullPct) > 0.01) {
    S.repair(); if (hullPct < 100) S.damage(100 - hullPct);
  }
  return true;
}
