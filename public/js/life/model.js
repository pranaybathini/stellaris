// Civilian traffic simulation (pure, seeded, allocation-free per step). Vessels live in their site's local frame
// (metres) and follow route plans from routes.js. Docking ports, pads and anchorages are slots: a vessel holds in its
// queue circle until its slot is free (and not blocked by the player). Near the player every vessel steers around
// its neighbours and the player (a lateral offset from the route that fades back) and slows behind anything ahead.
// Distance-based level of detail: within its class range a vessel gets full updates (avoidance, smooth heading);
// beyond it, it is a point advanced along its route twice a second.
import { createRng } from '../gameplay/rng.js';
import { CLASSES, makeIdentity } from './fleet.js';
import { POPULATION, planFor, pathLeg, endLeg, measure } from './routes.js';

export const LOD_FULL = 0, LOD_FAR = 2;
export const FAR_STEP = 0.5;        // s between updates of a distant vessel
export const PLAYER_RADIUS = 25;    // m, the player's ship plus a margin for its own manoeuvres
const SEP_MARGIN = 30, PLAYER_MARGIN = 60;

function vessel(id, cls, site, kind, extra) {
  return {
    id, cls, site, kind, extra, C: CLASSES[cls], stack: 0,
    name: '', reg: '', faction: '', origin: '', destination: '', cycle: 0,
    plan: null, leg: 0, s: 0, seg: 0, v: 0, t: 0, ha: 0, hr: 0, hy: 0, slot: null,
    pos: new Float64Array(3), nom: new Float64Array(3), off: new Float64Array(3),
    fwd: new Float64Array([0, 0, -1]), tan: new Float64Array([0, 0, -1]), vel: new Float64Array(3),
    dist: Infinity, lod: LOD_FAR, farAcc: 0, yield: 1, phase: 'SPAWN', activity: '', hidden: true, active: true, transit: false,
  };
}

/**
 * createTrafficModel({ seed, sites }) -> model. sites: list of site ids to populate (default kestrel, amber, azure).
 * setPlayer(site, x, y, z) gives the player's position in that site's frame for this step; clearPlayer(site) when
 * the player is nowhere near (other system). block(slotKey, on) marks a port or pad the player is using.
 */
export function createTrafficModel({ seed = 'stellaris-life', sites = ['kestrel', 'amber', 'azure'] } = {}) {
  const rng = createRng(seed);
  const vessels = [], slots = Object.create(null), blocked = Object.create(null), pruned = [];
  const players = Object.create(null);
  let nextId = 1;
  for (const site of sites) {
    players[site] = { x: 0, y: 0, z: 0, valid: false };
    let stack = 0; // each queueing vessel gets its own altitude in the holding circle
    for (const [cls, kind, extra] of POPULATION[site] || []) { const v = vessel(nextId++, cls, site, kind, extra); if (kind === 'dock' || kind === 'pad') v.stack = stack++; vessels.push(v); }
  }
  const idRng = rng.fork('identity'), planRng = rng.fork('plans');

  function firstPathStart(v) {
    for (const leg of v.plan) if (leg.kind === 'path') { v.nom[0] = leg.pts[0]; v.nom[1] = leg.pts[1]; v.nom[2] = leg.pts[2]; return; }
  }
  function namesInUse(except) {
    const out = new Set();
    for (let i = 0; i < vessels.length; i++) if (vessels[i] !== except && vessels[i].name && !(vessels[i].transit && !vessels[i].active)) out.add(vessels[i].name);
    return out;
  }
  function begin(v) {
    if (!(v.kind === 'drone' && v.name)) {
      const id = makeIdentity(idRng, v.cls, v.site, namesInUse(v));
      v.name = id.name; v.reg = id.reg; v.faction = id.faction; v.origin = id.origin; v.destination = id.destination;
    }
    v.plan = planFor(planRng, v, v);
    v.cycle++; v.leg = 0; v.v = 0; v.off[0] = v.off[1] = v.off[2] = 0;
    firstPathStart(v);
    activate(v);
    v.pos[0] = v.nom[0]; v.pos[1] = v.nom[1]; v.pos[2] = v.nom[2];
  }
  function release(key, v) { if (key && slots[key] === v.id) slots[key] = null; if (v.slot === key) v.slot = null; }
  function tryAcquire(key, v) {
    if (!key) return true;
    if (blocked[key]) return false;
    if (slots[key] == null || slots[key] === v.id) { slots[key] = v.id; v.slot = key; return true; }
    return false;
  }
  function activate(v) {
    const leg = v.plan[v.leg];
    v.s = 0; v.seg = 0; v.t = 0;
    if (!leg || leg.kind === 'end') return;
    v.phase = leg.phase; v.activity = leg.activity;
    v.hidden = leg.phase === 'SPAWN';
    if (leg.release) release(leg.release, v);
    if (leg.kind === 'path') {
      if (leg.fromHere) { leg.pts[0] = v.nom[0]; leg.pts[1] = v.nom[1]; leg.pts[2] = v.nom[2]; measure(leg); }
      if (v.v < leg.v0 * 0.5 && leg.v0 > 1) v.v = Math.min(leg.v0, v.v + leg.v0 * 0.5); // no stall at a leg joint
    } else if (leg.kind === 'hold') {
      const dx = v.nom[0] - leg.cx, dz = v.nom[2] - leg.cz;
      v.hr = Math.sqrt(dx * dx + dz * dz); v.hy = v.nom[1]; v.ha = Math.atan2(dz, dx);
    }
  }
  function nextLeg(v) {
    v.leg++;
    const leg = v.plan[v.leg];
    if (!leg || leg.kind === 'end') {
      if (v.slot) release(v.slot, v);
      if (v.transit) { v.active = false; v.hidden = true; v.phase = 'GONE'; return; }
      begin(v);
      return;
    }
    activate(v);
  }

  // ---- motion along the current leg (writes nom, tan, vel) ----
  function sample(v, leg) {
    const p = leg.pts, c = leg.cum, n = leg.n;
    let i = v.seg;
    while (i < n - 2 && c[i + 1] < v.s) i++;
    v.seg = i;
    const segLen = c[i + 1] - c[i], f = segLen > 1e-9 ? (v.s - c[i]) / segLen : 1;
    const ax = p[i * 3], ay = p[i * 3 + 1], az = p[i * 3 + 2], bx = p[i * 3 + 3], by = p[i * 3 + 4], bz = p[i * 3 + 5];
    v.nom[0] = ax + (bx - ax) * f; v.nom[1] = ay + (by - ay) * f; v.nom[2] = az + (bz - az) * f;
    if (segLen > 1e-9) { v.tan[0] = (bx - ax) / segLen; v.tan[1] = (by - ay) / segLen; v.tan[2] = (bz - az) / segLen; }
  }
  function advance(v, dt) {
    const leg = v.plan[v.leg];
    if (!leg) return;
    const C = v.C;
    if (leg.kind === 'wait') {
      v.t += dt; v.v = 0; v.vel[0] = v.vel[1] = v.vel[2] = 0;
      if (v.t >= leg.dur) nextLeg(v);
      return;
    }
    if (leg.kind === 'hold') {
      v.t += dt;
      const want = Math.min(45, C.speed * 0.35);
      v.v += Math.max(-C.accel * dt, Math.min(C.accel * dt, want * v.yield - v.v));
      const dr = leg.r - v.hr, dy = leg.cy - v.hy, k = 25 * dt;
      v.hr += dr > k ? k : dr < -k ? -k : dr;
      v.hy += dy > k ? k : dy < -k ? -k : dy;
      v.ha += leg.dir * v.v / Math.max(50, v.hr) * dt;
      const ca = Math.cos(v.ha), sa = Math.sin(v.ha);
      v.nom[0] = leg.cx + v.hr * ca; v.nom[1] = v.hy; v.nom[2] = leg.cz + v.hr * sa;
      v.tan[0] = -sa * leg.dir; v.tan[1] = 0; v.tan[2] = ca * leg.dir;
      v.vel[0] = v.tan[0] * v.v; v.vel[1] = 0; v.vel[2] = v.tan[2] * v.v;
      if (v.t >= leg.minT && tryAcquire(leg.slot, v)) nextLeg(v);
      return;
    }
    if (leg.kind === 'path') {
      const f = leg.len > 0 ? Math.min(1, v.s / leg.len) : 1;
      let vt = (leg.v0 + (leg.v1 - leg.v0) * f) * v.yield;
      if (leg.v1 < 1 && vt < 0.3 * v.yield) vt = 0.3 * v.yield; // creep the last metres instead of stalling short
      v.v += Math.max(-C.accel * dt, Math.min(C.accel * dt, vt - v.v));
      if (v.v < 0) v.v = 0;
      v.s += v.v * dt;
      const done = v.s >= leg.len - 0.01;
      if (done) v.s = leg.len;
      sample(v, leg);
      v.vel[0] = v.tan[0] * v.v; v.vel[1] = v.tan[1] * v.v; v.vel[2] = v.tan[2] * v.v;
      if (done) nextLeg(v);
    }
  }

  // ---- avoidance: lateral offset from the route plus a yield factor (allocation-free) ----
  function avoid(v, dt) {
    const leg = v.plan[v.leg], pl = players[v.site];
    const tx = v.tan[0], ty = v.tan[1], tz = v.tan[2], ri = v.C.radiusM;
    let ax = 0, ay = 0, az = 0, yieldF = 1;
    const moving = leg && leg.kind !== 'wait';
    for (let k = 0; k < vessels.length; k++) {
      const o = vessels[k];
      if (o === v || o.hidden || !o.active || o.site !== v.site) continue;
      const dx = v.pos[0] - o.pos[0], dy = v.pos[1] - o.pos[1], dz = v.pos[2] - o.pos[2];
      const sep = ri + o.C.radiusM + SEP_MARGIN, R = sep * 2.5, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= R * R * 4) continue;
      if (d2 < R * R && d2 > 1e-6) { const d = Math.sqrt(d2), w = (R - d) / R; ax += dx / d * w * sep; ay += dy / d * w * sep; az += dz / d * w * sep; }
      else if (d2 <= 1e-6) ay += (v.id > o.id ? 1 : -1) * sep; // coincident: split vertically by id
      if (moving && (o.id < v.id || o.v < 0.05)) {
        const along = -(dx * tx + dy * ty + dz * tz);
        if (along > 0 && along < sep * 3 && d2 - along * along < sep * sep) yieldF = Math.min(yieldF, Math.max(0, Math.min(1, (along - sep) / (2 * sep))));
      }
    }
    if (pl && pl.valid) {
      const dx = v.pos[0] - pl.x, dy = v.pos[1] - pl.y, dz = v.pos[2] - pl.z;
      const sep = ri + PLAYER_RADIUS + PLAYER_MARGIN, R = sep * 3, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < R * R && d2 > 1e-6) { const d = Math.sqrt(d2), w = (R - d) / R; ax += dx / d * w * sep * 1.5; ay += dy / d * w * sep * 1.5; az += dz / d * w * sep * 1.5; }
      if (moving) {
        const along = -(dx * tx + dy * ty + dz * tz);
        if (along > 0 && along < sep * 4 && d2 - along * along < sep * sep * 1.2) yieldF = Math.min(yieldF, Math.max(0, Math.min(1, (along - sep) / (2.5 * sep))));
      }
    }
    v.yield = yieldF;
    const ad = ax * tx + ay * ty + az * tz; // lateral only: speed changes are the yield's job
    ax -= ad * tx; ay -= ad * ty; az -= ad * tz;
    let gx = ax * 1.4, gy = ay * 1.4, gz = az * 1.4;
    const lim = 2 * ri + 160, gl = Math.sqrt(gx * gx + gy * gy + gz * gz);
    if (gl > lim) { gx *= lim / gl; gy *= lim / gl; gz *= lim / gl; }
    if (!leg || !leg.avoid) { gx = gy = gz = 0; }
    const k = Math.min(1, dt * (leg && leg.avoid ? 0.9 : 0.4));
    v.off[0] += (gx - v.off[0]) * k; v.off[1] += (gy - v.off[1]) * k; v.off[2] += (gz - v.off[2]) * k;
  }

  function steer(v, dt) {
    const leg = v.plan[v.leg];
    if (!leg || leg.kind === 'wait') return;
    let x = v.tan[0], y = v.tan[1], z = v.tan[2];
    if (leg.reverse) { x = -x; y = -y; z = -z; }
    if (leg.level || v.site === 'azure') { // atmospheric craft keep their nose near the horizon
      y = leg.level ? 0 : Math.max(-0.25, Math.min(0.25, y));
      const h = Math.sqrt(x * x + z * z);
      if (h < 0.05) return; // vertical move: keep the heading
      x /= h; z /= h; const k = Math.sqrt(1 - y * y); x *= k; z *= k;
    }
    const f = v.fwd, dot = f[0] * x + f[1] * y + f[2] * z;
    if (dot < -0.9) { x += -f[2] * 0.6; z += f[0] * 0.6; } // turn through the side, never through zero
    const k = Math.min(1, dt * v.C.turn);
    f[0] += (x - f[0]) * k; f[1] += (y - f[1]) * k; f[2] += (z - f[2]) * k;
    const l = Math.sqrt(f[0] * f[0] + f[1] * f[1] + f[2] * f[2]) || 1;
    f[0] /= l; f[1] /= l; f[2] /= l;
  }

  function snapHeading(v) {
    const leg = v.plan[v.leg];
    if (!leg || leg.kind === 'wait') return;
    let x = v.tan[0], y = v.tan[1], z = v.tan[2];
    if (leg.reverse) { x = -x; y = -y; z = -z; }
    if (leg.level || v.site === 'azure') { y = 0; const h = Math.sqrt(x * x + z * z); if (h < 0.05) return; x /= h; z /= h; }
    v.fwd[0] = x; v.fwd[1] = y; v.fwd[2] = z;
  }

  for (const v of vessels) begin(v);

  const model = {
    vessels, slots, blocked,
    setPlayer(site, x, y, z) { const p = players[site]; if (p) { p.x = x; p.y = y; p.z = z; p.valid = true; } },
    clearPlayer(site) { const p = players[site]; if (p) p.valid = false; },
    player: (site) => players[site],
    block(key, on) { blocked[key] = !!on; },
    step(dt) {
      if (!(dt > 0)) return;
      for (let i = 0; i < vessels.length; i++) {
        const v = vessels[i];
        if (!v.active) continue;
        const pl = players[v.site];
        if (pl && pl.valid) {
          const dx = v.pos[0] - pl.x, dy = v.pos[1] - pl.y, dz = v.pos[2] - pl.z;
          v.dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        } else v.dist = Infinity;
        const full = !v.hidden && v.dist < v.C.lodM;
        if (!full) {
          v.lod = LOD_FAR;
          v.farAcc += dt;
          if (v.farAcc < FAR_STEP) continue;
          const st = v.farAcc; v.farAcc = 0; v.yield = 1;
          advance(v, st);
          v.off[0] = v.off[1] = v.off[2] = 0;
          snapHeading(v);
        } else {
          if (v.lod !== LOD_FULL) { v.lod = LOD_FULL; snapHeading(v); }
          advance(v, dt + v.farAcc); v.farAcc = 0;
          steer(v, dt);
        }
        v.pos[0] = v.nom[0] + v.off[0]; v.pos[1] = v.nom[1] + v.off[1]; v.pos[2] = v.nom[2] + v.off[2];
      }
      for (let i = 0; i < vessels.length; i++) { const v = vessels[i]; if (v.active && v.lod === LOD_FULL && !v.hidden) avoid(v, dt); }
    },
    /** Run `secs` of cheap simulation (no player), so a new session starts mid-traffic rather than empty. */
    warm(secs, dt = 1) {
      const saved = {};
      for (const k in players) { saved[k] = players[k].valid; players[k].valid = false; }
      for (let t = 0; t < secs; t += dt) model.step(dt);
      for (const k in players) players[k].valid = saved[k];
    },
    /**
     * One-off vessel for an event: flies `points` (site frame) at `speed`, then disappears. ident overrides the
     * generated name. Returns the vessel.
     */
    spawnRoute(site, cls, points, speed, activity, ident = null) {
      const v = vessel(nextId++, cls, site, 'transit', 0);
      v.transit = true;
      const id = makeIdentity(idRng, cls, site, namesInUse(null));
      Object.assign(v, id, ident || {});
      v.plan = [pathLeg(points, speed, speed, { phase: 'TRANSIT', activity, fromHere: false }), endLeg()];
      v.leg = 0; v.cycle = 1; v.v = speed;
      v.nom[0] = points[0][0]; v.nom[1] = points[0][1]; v.nom[2] = points[0][2];
      activate(v); sample(v, v.plan[0]); snapHeading(v);
      v.pos.set(v.nom);
      vessels.push(v);
      return v;
    },
    /** Drop finished one-off vessels; returns the removed ones (the runtime frees their meshes). */
    /** Remove finished one-off vessels. Returns a reused array (valid until the next call). */
    prune() {
      pruned.length = 0;
      for (let i = vessels.length - 1; i >= 0; i--) if (!vessels[i].active) { pruned.push(vessels[i]); vessels.splice(i, 1); }
      return pruned;
    },
  };
  return model;
}
