// Puts discovery sites into the loaded star system: places each model at its anchor (true scale, sim metres), adds the
// terrain patch under surface sites, keeps collider proxies for the game's sphere collisions, and reports each site's
// live sim position. Site roots are direct children of the system group, so the floating-origin rebase carries them.
import { THREE } from '../engine/three.js';
import { metreGroup } from '../game/world-kit.js';
import { buildSimBodies } from '../sim/systems.js';
import { BUILDERS, craterHeight, observatoryHeight } from './models.js';
import { chooseAzimuth, driftDirection, faceDirection, nightDirection, norm, phaseToward, sitesIn, tangentFrame } from './sites.js';
import { qFromBasis } from './kit.js';
import { terrainCap } from './kit.js';

const U = 100; // metres per render unit
const HEIGHTS = { runway: craterHeight, observatory: observatoryHeight };
const CAP = { runway: { inner: 26000, outer: 70000 }, observatory: { inner: 12000, outer: 90000 } };
const VISIBLE_M = 2.5e6; // models are hidden beyond this (sub-pixel, and the renderer draws everything it is given)

const v3 = (a) => ({ x: a[0], y: a[1], z: a[2] });
const crossA = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function rotY(v, a) { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; }
function qRot(q, v) { const t = new THREE.Vector3(v[0], v[1], v[2]).applyQuaternion(q); return [t.x, t.y, t.z]; }

/** Bodies of the system in sim metres: the live sim's when it is for this system, else built from the data. */
function simBodies(S, sysData) {
  const sim = S.sim;
  if (sim && sim.bodies && sim.bodies.length === sysData.stars.length + sysData.planets.length && sim.bodies[0].name === sysData.stars[0].name) return sim.bodies;
  return buildSimBodies(sysData);
}

/**
 * Build the sites of system `sysId` into `sysGroup`. `allow(site)` filters (campaign prerequisites).
 * Returns live site records: { site, root, model, posSim(), scanSim(), frame, update(t, dt), colliders }.
 */
export function buildSites(S, sysGroup, sysId, allow = () => true) {
  const sysData = S.STAR_SYSTEMS.find((s) => s.id === sysId);
  if (!sysData || !sysGroup) return [];
  const bodies = simBodies(S, sysData), star = bodies[0];
  const out = [];
  for (const site of sitesIn(sysId)) {
    if (!allow(site)) continue;
    try {
      const rec = buildOne(S, sysGroup, sysData, bodies, star, site);
      if (rec) out.push(rec);
    } catch (e) { console.warn(`[discovery] site ${site.id} not built`, e); }
  }
  return out;
}

function buildOne(S, sysGroup, sysData, bodies, star, site) {
  const body = bodies.find((b) => b.name.startsWith(site.body));
  const pg = sysGroup.userData.celestials.find((c) => c.userData.name && c.userData.name.startsWith(site.body));
  if (!body || !pg) return null;
  const bp = [body.pos.x, body.pos.y, body.pos.z], sp = [star.pos.x, star.pos.y, star.pos.z], home = [0, 0, 0];
  const root = new THREE.Group(); root.useQuaternion = true; root.name = `discovery:${site.id}`;
  const m = metreGroup(); root.add(m);
  const model = BUILDERS[site.model](m);
  const R = body.radius;
  let posSim = null, frameQ = null, drift = null;

  if (site.anchor.kind === 'ring') {
    const ring = pg.children.find((c) => c.material && c.material.type === 'ring');
    if (!ring) return null;
    const qr = new THREE.Quaternion().setFromEuler(ring.rotation);
    const toPlanet = (az) => qRot(qr, [Math.cos(az), 0, Math.sin(az)]);
    const az = chooseAzimuth(toPlanet, faceDirection(site.face, bp, home, sp));
    const d = toPlanet(az), r = site.anchor.r;
    posSim = [bp[0] + d[0] * r, bp[1] + d[1] * r, bp[2] + d[2] * r];
    const up = qRot(qr, [0, 1, 0]);
    let toHome = norm([home[0] - posSim[0], home[1] - posSim[1], home[2] - posSim[2]]);
    const k = toHome[0] * up[0] + toHome[1] * up[1] + toHome[2] * up[2];
    let z = norm([toHome[0] - up[0] * k, toHome[1] - up[1] * k, toHome[2] - up[2] * k]); // mouth toward home, in the ring plane
    if (!Number.isFinite(z[0])) z = norm(crossA(up, [1, 0, 0]));
    frameQ = qFromBasis(crossA(up, z), up, z);
  } else if (site.anchor.kind === 'surface') {
    const n = site.anchor.night != null ? nightDirection(bp, home, sp, site.anchor.night) : faceDirection(site.face, bp, home, sp);
    posSim = [bp[0] + n[0] * R, bp[1] + n[1] * R, bp[2] + n[2] * R];
    const f = tangentFrame(n), south = [-f.north[0], -f.north[1], -f.north[2]];
    frameQ = qFromBasis(f.east, n, south);
    const sphere = pg.userData.sphere, hf = HEIGHTS[site.model];
    if (sphere && hf) { // ground patch: the planet's own material, in the sphere's frame (undo its spin, if any)
      const a = -(sphere.rotation.y || 0), cfg = CAP[site.model];
      const lf = { up: rotY(n, a), east: rotY(f.east, a), north: rotY(f.north, a) };
      const cap = new THREE.Mesh(terrainCap({ Ru: R / U, frame: lf, heightM: hf, innerM: cfg.inner, outerM: cfg.outer }), sphere.material);
      cap.name = `discovery-ground:${site.id}`;
      sphere.add(cap);
    }
  } else if (site.anchor.kind === 'drift') {
    const a = { ...site.anchor, radius: R }, toward = faceDirection(site.face, bp, home, sp);
    drift = { a, phase0: phaseToward(toward) };
  }

  sysGroup.add(root);
  const colliders = [], solids = typeof S.solids === 'function' ? S.solids() : null;
  const all = [...(model.colliders || []).map((c) => ({ ...c, body: false })), ...(model.bodyColliders || []).map((c) => ({ ...c, body: true }))];
  for (const c of all) {
    const proxy = new THREE.Group(); proxy.name = `discovery-solid:${site.id}`; sysGroup.add(proxy);
    const entry = { p: proxy.position, r: c.r / U, k: 'ROCK', n: site.target, vx: 0, vy: 0, vz: 0 };
    if (solids && Array.isArray(solids)) solids.push(entry);
    colliders.push({ c, proxy, entry });
  }

  const cur = { pos: posSim ? posSim.slice() : [0, 0, 0], q: frameQ || new THREE.Quaternion() };
  const o = S.originShift;
  const place = () => {
    root.position.set(cur.pos[0] / U - o.x, cur.pos[1] / U - o.y, cur.pos[2] / U - o.z);
    root.quaternion.copy(cur.q);
  };
  const driftAt = (t) => {
    const dir = driftDirection(drift.a, drift.phase0, t), r = R + drift.a.alt;
    cur.pos = [bp[0] + dir[0] * r, bp[1] + dir[1] * r, bp[2] + dir[2] * r];
    const ahead = driftDirection(drift.a, drift.phase0, t + 60), fwd = norm([ahead[0] - dir[0], ahead[1] - dir[1], ahead[2] - dir[2]]);
    cur.q = qFromBasis(crossA(dir, fwd), dir, fwd);
  };
  if (drift) driftAt(0);
  place();

  const bq = new THREE.Quaternion();
  const rec = {
    site, root, model, colliders, bodyName: body.name, bodyPos: v3(bp),
    posSim: () => ({ x: cur.pos[0], y: cur.pos[1], z: cur.pos[2] }),
    /** The scan target in sim metres (the model's scanPoint, through the site frame). */
    scanSim() { const p = qRot(cur.q, model.scanPoint); return { x: cur.pos[0] + p[0], y: cur.pos[1] + p[1], z: cur.pos[2] + p[2] }; },
    /** Per frame: drift, animation, visibility by distance from the ship, collider proxies. */
    update(t, dt, shipSim) {
      if (drift) driftAt(t);
      place();
      const far = shipSim ? Math.hypot(shipSim.x - cur.pos[0], shipSim.y - cur.pos[1], shipSim.z - cur.pos[2]) > VISIBLE_M : true;
      root.visible = !far;
      if (!far && model.anim) model.anim(t, dt);
      if (model.body) { model.body.quaternion.setFromEuler(model.body.rotation); bq.copy(model.body.quaternion); }
      for (const { c, proxy } of colliders) {
        let p = c.p;
        if (c.body) p = qRot(bq, p);
        p = qRot(cur.q, p);
        proxy.position.set(root.position.x + p[0] / U, root.position.y + p[1] / U, root.position.z + p[2] / U);
      }
    },
  };
  return rec;
}
