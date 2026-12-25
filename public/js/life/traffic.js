// Civilian traffic runtime: runs the pure traffic model (model.js) and binds it to the world. Each site's vessels
// hang under one root group parented to the site's own metre group (Kestrel and Amber station groups, the Azure Deep
// Port base group that rides Thalassa's spin), so they share its frame and the floating origin for free.
// Only vessels at full level of detail have a visible mesh; meshes are built lazily once and reused when a vessel
// is recycled under a new name. The per-frame path allocates nothing.
import { THREE } from '../engine/three.js';
import { baseQuat } from '../game/universe.js';
import { createTrafficModel, LOD_FULL } from './model.js';
import { STATION, AZURE_PADS, AZURE_DECK } from './routes.js';
import { buildVesselMesh, setEngines, animateLights } from './meshes.js';
import { FACTION_NAME } from './fleet.js';

const AZURE_INDEX = 3;
export const SITES = {
  kestrel: { sys: 'SOLARIS', station: 'kestrel', name: 'Kestrel Relay' },
  amber: { sys: 'HELIOS', station: 'amber', name: 'Amber Gate' },
  azure: { sys: 'SOLARIS', base: AZURE_INDEX, name: 'Azure Deep Port' },
};

/** q (plain {x,y,z,w}) rotates v in place. */
function qrot(q, v) {
  const tx = 2 * (q.y * v[2] - q.z * v[1]), ty = 2 * (q.z * v[0] - q.x * v[2]), tz = 2 * (q.x * v[1] - q.y * v[0]);
  const x = v[0] + q.w * tx + q.y * tz - q.z * ty, y = v[1] + q.w * ty + q.z * tx - q.x * tz, z = v[2] + q.w * tz + q.x * ty - q.y * tx;
  v[0] = x; v[1] = y; v[2] = z;
}
function qrotInv(q, v) { q.x = -q.x; q.y = -q.y; q.z = -q.z; qrot(q, v); q.x = -q.x; q.y = -q.y; q.z = -q.z; }

export function createTraffic(S, { seed = 'stellaris-life' } = {}) {
  const model = createTrafficModel({ seed });
  model.warm(1500);
  const sites = {};
  for (const id in SITES) {
    const root = new THREE.Group(); root.userData.lifeTraffic = id;
    sites[id] = { id, def: SITES[id], root, parent: null, bound: false, p: [0, 0, 0], q: { x: 0, y: 0, z: 0, w: 1 }, player: [0, 0, 0] };
  }
  const bq = { x: 0, y: 0, z: 0, w: 1 }, ln = [0, 1, 0];
  let azureR = 0;
  (function initBase() {
    const b = S.BASES && S.BASES[AZURE_INDEX]; if (!b) return;
    const la = b.lat * Math.PI / 180, lo = b.lon * Math.PI / 180;
    ln[0] = Math.cos(la) * Math.sin(lo); ln[1] = Math.sin(la); ln[2] = Math.cos(la) * Math.cos(lo);
    const q = baseQuat(ln, b.hdg); bq.x = q.x; bq.y = q.y; bq.z = q.z; bq.w = q.w;
  })();
  const stats = { meshes: 0, visible: 0, full: 0, far: 0 };
  let enabled = true;
  const tmp = [0, 0, 0];

  /** Find each site's parent group and frame in the loaded system (render units). */
  function bind() {
    const st = S.state;
    for (const id in sites) {
      const s = sites[id], d = s.def;
      let parent = null;
      if (st.currentSystemId === d.sys && st.mode !== 'hangar') {
        if (d.station) {
          const rec = S.stations && S.stations[d.station];
          if (rec && rec.group) {
            parent = rec.group;
            const gp = rec.group.position; s.p[0] = gp.x; s.p[1] = gp.y; s.p[2] = gp.z;
            s.q.x = 0; s.q.y = 0; s.q.z = 0; s.q.w = 1;
          }
        } else {
          const c = S.thalassa && S.thalassa();
          const bg = c && c.userData.sphere && c.userData.sphere.userData.bases && c.userData.sphere.userData.bases[d.base];
          if (bg && bg.userData.metres) {
            parent = bg.userData.metres;
            if (!azureR) azureR = c.userData.radius;
            const th = c.userData.sphere.rotation.y, sh = Math.sin(th / 2), ch = Math.cos(th / 2);
            // q = Ry(th) * baseQuat, p = planet + Ry(th) * ln * R   (same as nav.js padOf)
            s.q.x = ch * bq.x + sh * bq.z; s.q.y = ch * bq.y + sh * bq.w; s.q.z = ch * bq.z - sh * bq.x; s.q.w = ch * bq.w - sh * bq.y;
            const ct = Math.cos(th), sn = Math.sin(th), R = c.userData.radius;
            s.p[0] = c.position.x + (ln[0] * ct + ln[2] * sn) * R; s.p[1] = c.position.y + ln[1] * R; s.p[2] = c.position.z + (-ln[0] * sn + ln[2] * ct) * R;
          }
        }
      }
      if (parent !== s.parent) {
        if (parent) parent.add(s.root); else if (s.root.parent) s.root.parent.remove(s.root);
        s.parent = parent;
      }
      s.bound = !!parent;
      s.root.visible = enabled;
    }
  }

  /** Player in a site's frame (metres). */
  function playerLocal(s, out) {
    const P = S.state.shipPos;
    out[0] = (P.x - s.p[0]) * 100; out[1] = (P.y - s.p[1]) * 100; out[2] = (P.z - s.p[2]) * 100;
    qrotInv(s.q, out);
    return out;
  }

  function block(s) {
    const L = s.player;
    if (s.def.station) {
      for (const [port, sx] of [['D1', 1], ['D2', -1]]) {
        const dx = L[0] - sx * STATION.portX, dy = L[1], dz = L[2] - STATION.collarZ;
        model.block(`${s.id}:${port}`, dx * dx + dy * dy + dz * dz < 700 * 700);
      }
    } else {
      for (const pad of AZURE_PADS) {
        const dx = L[0] - pad.x, dz = L[2];
        model.block(`azure:${pad.n}`, dx * dx + dz * dz < 140 * 140 && L[1] < AZURE_DECK + 400);
      }
    }
  }

  function placeMesh(v, s) {
    let m = v.mesh;
    if (!m) { m = v.mesh = buildVesselMesh(v.cls, v.id); stats.meshes++; s.root.add(m); }
    else if (m.parent !== s.root) s.root.add(m);
    m.visible = true;
    m.position.set(v.pos[0], v.pos[1], v.pos[2]);
    const f = v.fwd;
    m.rotation.set(Math.asin(Math.max(-1, Math.min(1, f[1]))), Math.atan2(-f[0], -f[2]), 0);
    setEngines(m, v.v > 0.4);
  }

  function update(dt, t) {
    bind();
    const flying = S.state.mode === 'flight' || S.state.mode === 'galaxy';
    for (const id in sites) {
      const s = sites[id];
      if (s.bound && flying) { playerLocal(s, s.player); model.setPlayer(id, s.player[0], s.player[1], s.player[2]); block(s); }
      else model.clearPlayer(id);
    }
    if (dt > 0) model.step(Math.min(dt, 0.1));
    animateLights(t);
    stats.visible = 0; stats.full = 0; stats.far = 0;
    const vs = model.vessels;
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i], s = sites[v.site];
      const show = enabled && s && s.bound && v.active && !v.hidden && v.lod === LOD_FULL;
      if (v.lod === LOD_FULL) stats.full++; else stats.far++;
      if (show) { placeMesh(v, s); stats.visible++; } else if (v.mesh && v.mesh.visible) v.mesh.visible = false;
    }
    const gone = model.prune();
    for (let i = 0; i < gone.length; i++) if (gone[i].mesh && gone[i].mesh.parent) gone[i].mesh.parent.remove(gone[i].mesh);
  }

  /** Site-frame point -> sim metres (system frame). Returns false when the site is not in the loaded system. */
  function toSim(site, local, out) {
    const s = sites[site]; if (!s || !s.bound) return false;
    tmp[0] = local[0]; tmp[1] = local[1]; tmp[2] = local[2];
    qrot(s.q, tmp);
    const o = S.originShift;
    out.x = (s.p[0] + o.x) * 100 + tmp[0]; out.y = (s.p[1] + o.y) * 100 + tmp[1]; out.z = (s.p[2] + o.z) * 100 + tmp[2];
    return true;
  }
  /** Sim-frame point -> site frame. */
  function toLocal(site, p, out) {
    const s = sites[site]; if (!s || !s.bound) return false;
    const o = S.originShift;
    out[0] = p.x - (s.p[0] + o.x) * 100; out[1] = p.y - (s.p[1] + o.y) * 100; out[2] = p.z - (s.p[2] + o.z) * 100;
    qrotInv(s.q, out);
    return true;
  }

  function snapshot(v) {
    const pos = { x: 0, y: 0, z: 0 }, vel = { x: v.vel[0], y: v.vel[1], z: v.vel[2] };
    if (!toSim(v.site, v.pos, pos)) return null;
    const s = sites[v.site]; tmp[0] = v.vel[0]; tmp[1] = v.vel[1]; tmp[2] = v.vel[2]; qrot(s.q, tmp);
    vel.x = tmp[0]; vel.y = tmp[1]; vel.z = tmp[2];
    return {
      id: v.id, name: v.name, registration: v.reg, class: v.cls, classLabel: v.C.label, lengthM: v.C.lengthM,
      faction: v.faction, factionName: FACTION_NAME[v.faction] || v.faction, origin: v.origin, destination: v.destination,
      activity: v.activity, phase: v.phase, site: v.site, siteName: SITES[v.site].name, pos, vel, speed: v.v,
      distanceM: v.dist, detail: v.lod === LOD_FULL ? 'full' : 'far', slot: v.slot,
    };
  }

  return {
    model, sites, update, toSim, toLocal, stats,
    get enabled() { return enabled; },
    setEnabled(on) { enabled = !!on; for (const id in sites) sites[id].root.visible = enabled; },
    /** Every vessel in the loaded system (sim metres, system frame). */
    list() {
      const out = [];
      for (const v of model.vessels) { if (v.hidden || !v.active) continue; const s = snapshot(v); if (s) out.push(s); }
      return out;
    },
    /** Nearest vessel to `pos` ({x,y,z} sim metres; default: the player) or null. */
    nearest(pos) {
      let p = pos;
      if (!p) { const P = S.state.shipPos, o = S.originShift; p = { x: (P.x + o.x) * 100, y: (P.y + o.y) * 100, z: (P.z + o.z) * 100 }; }
      if (Array.isArray(p)) p = { x: p[0], y: p[1], z: p[2] };
      let best = null, bd = Infinity;
      const q = { x: 0, y: 0, z: 0 };
      for (const v of model.vessels) {
        if (v.hidden || !v.active || !toSim(v.site, v.pos, q)) continue;
        const d = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
        if (d < bd) { bd = d; best = v; }
      }
      if (!best) return null;
      const s = snapshot(best); s.distanceM = bd;
      return s;
    },
    /** Vessel record by id (internal, for events and radio). */
    byId: (id) => model.vessels.find((v) => v.id === id) || null,
  };
}
