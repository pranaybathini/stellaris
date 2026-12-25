// Ship systems shared by every class: engines and plumes, RCS quads and puffs, nav lights and strobes, landing gear,
// and the runtime that drives them (setThrusters / gear.setDeploy).
import { THREE } from '../engine/three.js';
import { box, coneZ, lathe, merge, mesh } from './ship-geometry.js';
import { puffMaterial, setEmissive } from './ship-materials.js';

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ease = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };

/** Group whose local +z points along unit vector dir (yaw outside, pitch inside). Returns [outer, inner]. */
function orient(dir) {
  const outer = new THREE.Group(), inner = new THREE.Group();
  const c = Math.hypot(dir[0], dir[2]);
  outer.rotation.y = c > 1e-6 ? Math.atan2(dir[0], dir[2]) : 0;
  inner.rotation.x = -Math.asin(Math.max(-1, Math.min(1, dir[1])));
  outer.add(inner);
  return [outer, inner];
}

// ---------------------------------------------------------------- engines

/**
 * Main engine nozzle with plume. o = { pos (exit centre), radius, len (housing depth), shape: 'bell'|'petal'|'slot',
 * slotW, slotH, plumeLen, tilt (radians, + points the plume up), housingMat }.
 */
export function addEngine(parent, mats, o, exhaustType) {
  const [x, y, z] = o.pos, r = o.radius, L = o.len || r * 1.6;
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  const rec = { pos: [x, y, z], dir: [0, Math.sin(o.tilt || 0), Math.cos(o.tilt || 0)], radius: r, petal: null, plume: null, baseLen: o.plumeLen || r * 6 };
  if (o.shape === 'slot') {
    const w = o.slotW, h = o.slotH;
    g.add(mesh(box(w + 0.16, h + 0.14, L), mats.anodised, { p: [0, 0, -L / 2] }));
    g.add(mesh(box(w, h, 0.05), mats.engineCore, { p: [0, 0, -L * 0.55] }));
    g.add(mesh(box(w, h, L * 0.5), mats.throat, { p: [0, 0, -L * 0.25 + 0.01] }));
  } else {
    // outer bell and petals, then the inner throat (normals facing the bore) and a recessed core disc
    const bellGroup = new THREE.Group();
    const outer = lathe([[r * 0.82, -L], [r * 1.02, -L * 0.55], [r * 1.06, -L * 0.15], [r, 0]], 20, {});
    bellGroup.add(mesh(outer, o.shape === 'petal' ? mats.anodised : mats.bareTi));
    bellGroup.add(mesh(lathe([[r, 0], [r * 0.9, -0.02], [r * 0.62, -L * 0.45]], 20, { inward: true }), mats.bareTi));
    if (o.shape === 'petal') {
      const petals = [];
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        petals.push([box(r * 0.5, r * 0.05, L * 0.42), { p: [Math.cos(a) * r * 1.0, Math.sin(a) * r * 1.0, -L * 0.2], r: [0, 0, a + Math.PI / 2] }]);
      }
      bellGroup.add(mesh(merge(petals), mats.bareTi));
      rec.petal = bellGroup;
    }
    g.add(bellGroup);
    g.add(mesh(new THREE.CylinderGeometry(r * 0.62, r * 0.62, 0.04, 20), mats.engineCore, { p: [0, 0, -L * 0.45], r: [Math.PI / 2, 0, 0] }));
  }
  // plume: a unit-length group scaled along z each frame. Halo fades long and thin, core stays short.
  const [po, pi] = orient(rec.dir);
  po.position.set(x, y, z);
  const plume = new THREE.Group();
  const ion = exhaustType === 'ion', anti = exhaustType === 'antimatter';
  const hr = (o.shape === 'slot' ? Math.min(o.slotW, o.slotH) * 0.55 : r * 0.85) * (ion ? 0.6 : 1);
  plume.add(mesh(coneZ(hr, 1, 16), mats.plumeHalo, {}, true));
  plume.add(mesh(coneZ(hr * 0.55, anti ? 0.5 : 0.32, 14), mats.plumeCore, {}, true));
  if (exhaustType === 'plasma') {
    for (const f of [0.14, 0.27, 0.4]) plume.add(mesh(new THREE.SphereGeometry(hr * 0.32 * (1 - f), 10, 8), mats.plumeCore, { p: [0, 0, f], s: [1, 1, 0.1] }, true));
  }
  if (o.shape === 'slot') plume.scale.set(o.slotW / o.slotH * 0.5, 0.5, 1);
  plume.visible = false;
  plume.userData.noBounds = true;
  pi.add(plume);
  po.userData.noBounds = true;
  parent.add(po);
  rec.plume = plume;
  rec.slotScale = o.shape === 'slot' ? [o.slotW / o.slotH * 0.5, 0.5] : [1, 1];
  rec.lenScale = ion ? 1.45 : anti ? 0.8 : 1;
  return rec;
}

// ---------------------------------------------------------------- RCS

// Channel table: which nozzle of which quad fires for each thruster key (exhaust points opposite to the commanded motion).
// side: +1 starboard, -1 port; front: nose quad. nozzle: 'up' (exhaust +y), 'down', 'out' (exhaust ±x), 'fwd' (exhaust -z).
function channelsFor(side, front, nozzle) {
  const ch = [];
  if (nozzle === 'down') {
    ch.push('strafeUp');
    if (front) ch.push('pitchUp'); else ch.push('pitchDown');
    if (side > 0) ch.push('rollLeft'); else ch.push('rollRight');
  } else if (nozzle === 'up') {
    ch.push('strafeDown');
    if (front) ch.push('pitchDown'); else ch.push('pitchUp');
    if (side > 0) ch.push('rollRight'); else ch.push('rollLeft');
  } else if (nozzle === 'out') {
    ch.push(side > 0 ? 'strafeLeft' : 'strafeRight');
    if (front) ch.push(side > 0 ? 'yawLeft' : 'yawRight'); else ch.push(side > 0 ? 'yawRight' : 'yawLeft');
  } else if (nozzle === 'fwd') ch.push('retro');
  return ch;
}

/** RCS quads at nose and tail corners. quads = [{ pos, side, front }], k = size factor (1 = fighter). */
export function addRcs(parent, mats, quads, k = 1) {
  const emitters = [], nozzles = [];
  const q = 0.32 * k, puffLen = 0.6 * k;
  const puffGeo = merge([[new THREE.CylinderGeometry(0.16 * k, 0.02 * k, puffLen, 10, true), { r: [Math.PI / 2, 0, 0], p: [0, 0, puffLen / 2] }]]);
  quads.forEach((quad, qi) => {
    const [x, y, z] = quad.pos;
    parent.add(mesh(box(q, q, q), mats.anodised, { p: [x, y, z] }));
    const dirs = { up: [0, 1, 0], down: [0, -1, 0], out: [quad.side, 0, 0] };
    if (quad.front) dirs.fwd = [0, 0, -1];
    for (const [name, d] of Object.entries(dirs)) {
      const p = [x + d[0] * q * 0.5, y + d[1] * q * 0.5, z + d[2] * q * 0.5];
      parent.add(mesh(new THREE.CylinderGeometry(0.05 * k, 0.07 * k, 0.08 * k, 8), mats.throat, { p, r: name === 'out' ? [0, 0, Math.PI / 2] : name === 'fwd' ? [Math.PI / 2, 0, 0] : [0, 0, 0] }));
      const [po, pi] = orient(d);
      po.position.set(...p);
      po.userData.noBounds = true;
      const mat = puffMaterial();
      const puff = mesh(puffGeo, mat, {}, true);
      puff.visible = false;
      pi.add(puff);
      parent.add(po);
      const channels = channelsFor(quad.side, quad.front, name);
      const n = { quad: qi, mesh: puff, mat, channels, prev: 0, life: 0 };
      nozzles.push(n);
      for (const channel of channels) emitters.push({ pos: p, dir: d, channel });
    }
  });
  return { emitters, nozzles, quadCount: quads.length };
}

// ---------------------------------------------------------------- lights

/** Nav lights: port red, starboard green, tail white (steady) and strobes (double flash, flight only). */
export function addNavLights(parent, mats, o, k = 1) {
  const r = 0.09 * k, out = { strobes: [] };
  const lamp = (p, mat) => { const m = mesh(new THREE.SphereGeometry(r, 8, 6), mat, { p }); parent.add(m); return m; };
  if (o.port) lamp(o.port, mats.navRed);
  if (o.starboard) lamp(o.starboard, mats.navGreen);
  if (o.tail) lamp(o.tail, mats.navWhite);
  for (const p of o.strobes || []) out.strobes.push(lamp(p, mats.strobe));
  if (o.beacon) out.beacon = lamp(o.beacon, mats.beacon);
  return out;
}

// ---------------------------------------------------------------- landing gear

/**
 * Gear legs. legs = [{ p:[x,y,z] pivot (just inside the belly), belly (y of the skin), len, fold: +1 folds forward / -1 aft,
 * pad (foot radius), main: bool }]. Sequence: doors 0.4 s, struts swing 1.0 s, oleo 0.4 s.
 */
export function addGear(parent, mats, legs, k = 1) {
  const recs = [];
  for (const leg of legs) {
    const [x, y, z] = leg.p, L = leg.len, fold = leg.fold || 1, belly = leg.belly ?? y - 0.1;
    const rh = 0.09 * k * (leg.main ? 1.2 : 1), rp = rh * 0.38, travel = 0.25 * L;
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    parent.add(pivot);
    pivot.add(mesh(new THREE.CylinderGeometry(rh, rh * 0.9, L * 0.55, 10), mats.anodised, { p: [0, -L * 0.275, 0] }));
    pivot.add(mesh(new THREE.SphereGeometry(rh * 1.25, 10, 8), mats.anodised, {}));
    const piston = new THREE.Group();
    pivot.add(piston);
    for (const s of [-1, 1]) piston.add(mesh(new THREE.CylinderGeometry(rp, rp, L * 0.5, 8), mats.bareTi, { p: [s * rh * 0.45, -L * 0.72, 0] }));
    const padH = 0.1 * k;
    piston.add(mesh(new THREE.CylinderGeometry(leg.pad * 0.8, leg.pad, padH, 14), mats.anodised, { p: [0, -L + padH / 2, 0] }));
    let light = null;
    if (leg.main) { light = mesh(new THREE.SphereGeometry(0.07 * k, 8, 6), mats.landing, { p: [0, -L * 0.5, -rh * 1.3] }); pivot.add(light); }
    // bay doors, flush with the skin, hinged along the bay's long sides
    const bayLen = L + 0.3 * k, bayW = Math.max(leg.pad * 2.1, rh * 4), bz = z - fold * L / 2;
    const doors = [];
    for (const s of [-1, 1]) {
      const hinge = new THREE.Group();
      hinge.position.set(x + s * bayW / 2, belly - 0.02, bz);
      hinge.add(mesh(box(bayW / 2, 0.035, bayLen), mats.secondary, { p: [-s * bayW / 4, 0, 0] }));
      parent.add(hinge);
      doors.push({ g: hinge, s });
    }
    recs.push({ leg, pivot, piston, light, doors, travel, fold, L, padH });
  }
  const gear = {
    t: -1,
    legs: legs.map((l) => ({ attach: l.p.slice(), length: l.len, main: !!l.main })),
    landingLights: false,
    setDeploy(t) {
      t = clamp01(Number(t) || 0);
      if (t === gear.t) return;
      gear.t = t;
      const d = ease(t / 0.22), s = ease((t - 0.22) / 0.56), o = ease((t - 0.78) / 0.22);
      for (const r of recs) {
        r.pivot.visible = t > 0.2;
        r.pivot.rotation.x = r.fold * (Math.PI / 2) * (1 - s);
        r.piston.position.y = r.travel * (1 - o);
        for (const door of r.doors) door.g.rotation.z = -door.s * 1.75 * d;
      }
    },
  };
  gear.recs = recs;
  return gear;
}

// ---------------------------------------------------------------- runtime

/**
 * Per-frame driver. parts = { engines, rcs, nav, gear, mats, coreScale, extras: { ringInner, conduit } }.
 * thrusters = flight-control createThrusterState() shape: main (0..boostMult), retro, boost, RCS channels 0..1.
 */
export function createRuntime(parts) {
  const { engines, rcs, nav, gear, mats } = parts;
  const st = { time: 0, engineOn: false, coreFade: 0, temp: 0, boost: 0, flying: false, reducedMotion: false, strobes: true };
  const cs = parts.coreScale || 1;
  const applyEngines = (thr, dt) => {
    const on = st.engineOn;
    st.coreFade = on ? 1 : Math.max(0, st.coreFade - dt / 0.6);
    st.temp = on ? Math.min(1, st.temp + dt * 2) : Math.max(0, st.temp - dt / 7);
    // cold: dark; idle 0.3; cruise 3..6; boost doubles (10-12)
    const running = on ? (thr > 0.01 ? 3 + 3 * thr : 0.3) : 0;
    let core = running * (1 + st.boost) * cs;
    if (!on && st.temp > 0) {
      // shutdown: the core fades in 0.6 s, then the throat glows blackbody orange and decays over 7 s
      core = 0.3 * st.coreFade * cs;
      mats.engineCore.emissive.set(st.coreFade > 0.05 ? parts.coreHex : '#FF6A2A');
      if (st.coreFade <= 0.05) core = 0.5 * st.temp;
    } else mats.engineCore.emissive.set(parts.coreHex);
    setEmissive(mats.engineCore, core);
    const showPlume = on && thr > 0.01;
    const len = (0.25 + 0.75 * Math.pow(thr, 0.7)) * (1 + 0.6 * st.boost);
    setEmissive(mats.plumeHalo, showPlume ? 1.2 * (1 + st.boost) * cs : 0);
    setEmissive(mats.plumeCore, showPlume ? (2 + 3 * thr) * (1 + st.boost) * cs : 0);
    mats.plumeHalo.opacity = 0.3;
    for (const e of engines) {
      e.plume.visible = showPlume;
      if (showPlume) e.plume.scale.set(e.slotScale[0], e.slotScale[1], e.baseLen * e.lenScale * len);
      if (e.petal) { const f = 1 + 0.08 * st.boost; e.petal.scale.set(f, f, 1); }
    }
    if (parts.extras.ringInner) setEmissive(parts.extras.ringInner, 0.1 + 0.5 * st.boost);
    if (parts.extras.conduit) setEmissive(parts.extras.conduit, 0.25 * (1 + st.boost * (0.5 + 0.5 * Math.sin(st.time * 12))));
  };
  const applyRcs = (th, dt) => {
    const active = new Array(rcs.quadCount).fill(0);
    for (const n of rcs.nozzles) if (n.life > 0) active[n.quad]++;
    for (const n of rcs.nozzles) {
      let a = 0;
      for (const c of n.channels) { const v = Number(th[c]) || 0; if (v > a) a = v; }
      // a puff fires only on a rising input, at most 2 per quad at a time, and lasts 120 ms
      if (a > 0.05 && a - n.prev > 0.15 && n.life <= 0 && active[n.quad] < 2) { n.life = 0.12; active[n.quad]++; }
      n.prev = a;
      if (n.life > 0) {
        n.life -= dt;
        const p = clamp01(1 - n.life / 0.12);
        n.mesh.visible = n.life > 0;
        n.mesh.scale.set(0.5 + 0.5 * p, 0.5 + 0.5 * p, 0.4 + 0.6 * p);
        n.mat.opacity = 0.25 * (1 - p * 0.8);
      } else n.mesh.visible = false;
    }
  };
  const applyLights = () => {
    // anti-collision strobe: two 50 ms flashes 150 ms apart every 1.6 s (steady 2.0 with reduced motion)
    const ph = st.time % 1.6;
    const flash = (ph < 0.05) || (ph > 0.2 && ph < 0.25);
    setEmissive(mats.strobe, !st.strobes || !st.flying ? 0 : st.reducedMotion ? 2 : flash ? 20 : 0);
    if (nav.beacon) setEmissive(mats.beacon, 1.5 + 1.5 * Math.sin(st.time * Math.PI * 2));
    const transit = gear.t > 0 && gear.t < 1;
    setEmissive(mats.amber, transit ? 0.75 + 0.75 * Math.sin(st.time * Math.PI) : 0);
    const landing = gear.landingLights || (st.flying && gear.t >= 0.98);
    setEmissive(mats.landing, landing ? 6 : 0);
  };
  return {
    state: st,
    setThrusters(th, dt) {
      dt = Math.max(0, Math.min(0.1, Number(dt) || 0));
      st.time += dt;
      if (!st.flying) { st.flying = true; st.engineOn = true; }
      const main = th ? Math.max(0, Number(th.main) || 0) : 0;
      const boostOn = !!(th && th.boost);
      st.boost = boostOn ? Math.min(1, st.boost + dt / 0.25) : Math.max(0, st.boost - dt / 0.25);
      applyEngines(Math.min(1, main), dt);
      if (th) applyRcs(th, dt);
      applyLights();
    },
    setEngineState(on) { st.engineOn = !!on; if (on) st.flying = true; },
    reset() { st.flying = false; st.engineOn = false; st.temp = 0; st.coreFade = 0; st.boost = 0; applyEngines(0, 0); applyLights(); },
  };
}
