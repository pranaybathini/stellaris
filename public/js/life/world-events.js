// World events runtime: runs the director (events.js) on the live context (context.js) and stages each event in
// the world, in context: a freighter that crosses from far off, a distress beacon well off the nose, a storm cell
// over Azure Deep Port, a race course west of the station, a drifting cargo pod and a patrol pass. Every event is
// ignorable and ends by itself; rewards go through window.STELLARIS.career.claim when the career layer is present.
import { THREE } from '../engine/three.js';
import { metreGroup } from '../game/world-kit.js';
import { createRng } from '../gameplay/rng.js';
import { createDirector, EVENTS } from './events.js';
import { buildBeacon, buildPod, buildGate, buildStorm } from './meshes.js';
import { offAxisPoint, crossingLine, raceCourse, passedGate, holdTimer } from './staging.js';

export const REWARD = { distress: { credits: 900, xp: 60 }, race: { credits: 300, xp: 30 }, pod: { credits: 400, xp: 25 } };
const STATION_SITE = { kestrel: 'kestrel', amber: 'amber' };
const WIND_DIRS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const DISTRESS_SHIPS = ['Little Wren', 'Saltmarsh Kettle', 'Quiet Lantern', 'Copper Finch', 'Brannoch Twelve', 'Old Tessaly'];
const RACERS = ['Swiftlet', 'Redline Juno', 'Hare and Hound', 'Pell Kestrel'];
const km = (m) => (m >= 10000 ? `${Math.round(m / 1000)} km` : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);

export function createWorldEvents(S, { seed, level = 'CALM', context, traffic, radio, ui }) {
  const director = createDirector({ seed, level });
  const markers = []; // { kind, label, pos: {x,y,z} sim metres }
  let stage = null, clock = 0;
  const tmpL = [0, 0, 0], tmpP = { x: 0, y: 0, z: 0 };
  const fwd = new THREE.Vector3();

  function forward() { fwd.set(0, 0, -1).applyQuaternion(S.state.shipQuat); return [fwd.x, fwd.y, fwd.z]; }

  /** A metre-scale group placed in the system at a fixed sim position each frame. */
  function simObject(mesh, pos) {
    const g = metreGroup(); g.add(mesh); g.userData.lifeEvent = true;
    if (S.system) S.system.add(g);
    return { g, pos: { x: pos[0], y: pos[1], z: pos[2] }, vel: { x: 0, y: 0, z: 0 } };
  }
  function placeSim(o, dt) {
    o.pos.x += o.vel.x * dt; o.pos.y += o.vel.y * dt; o.pos.z += o.vel.z * dt;
    const so = S.originShift;
    o.g.position.set(o.pos.x / 100 - so.x, o.pos.y / 100 - so.y, o.pos.z / 100 - so.z);
    if (S.system && o.g.parent !== S.system) S.system.add(o.g);
  }
  function drop(o) { if (o && o.g && o.g.parent) o.g.parent.remove(o.g); }

  function pay(kind, title) {
    const c = S.career;
    if (!c || typeof c.claim !== 'function') return null;
    const ev = director.active;
    try { return c.claim(`event:${kind}:${context.c.day}:${ev ? ev.seq : 0}:${ev ? ev.seed : 0}`, REWARD[kind], title); } catch (e) { return null; }
  }

  // ---------------------------------------------------------------------------------------------------- staging
  const STAGE = {
    freighter(ev, c, rng) {
      const site = STATION_SITE[c.station]; const s = site && traffic.sites[site];
      if (!s || !s.bound) return null;
      const [a, b] = crossingLine(rng, s.player, [c.vel.x, c.vel.y, c.vel.z], 2500 + rng.float() * 1500, 26000);
      const v = traffic.model.spawnRoute(site, 'bulk', [a, b], 210, 'Long-haul transit');
      const name = v.name;
      radio.say('freighter_pass', { ctx: c, where: site, fill: { vessel: name }, allowRepeat: true });
      ui.setChip(`Heavy traffic: ${name}, ${v.C.lengthM} m bulk carrier crossing`, null, 14);
      return { site, vessel: v, update() {}, end() {} };
    },
    distress(ev, c, rng) {
      const P = [c.pos.x, c.pos.y, c.pos.z];
      const pos = offAxisPoint(rng, P, forward(), 30000 + rng.float() * 50000, 55);
      const o = simObject(buildBeacon(), pos);
      const name = rng.pick(DISTRESS_SHIPS);
      radio.say('emergency', { ctx: c, fill: { vessel: name }, allowRepeat: true, priority: 2 });
      const st = { o, name, hold: 0, answered: false };
      const answer = () => { if (!st.answered) { st.answered = true; director.engage(); ui.setChip(`Answering ${name}: close to 1 km and hold under 30 m/s`, null, 0, 'caution'); } };
      ui.setChip(`Distress call: ${name}`, { label: 'Answer', onPress: answer }, 0, 'danger');
      markers.push({ kind: 'distress', label: name, pos: o.pos });
      st.update = (dt, cc) => {
        placeSim(o, dt);
        const d = Math.hypot(o.pos.x - cc.pos.x, o.pos.y - cc.pos.y, o.pos.z - cc.pos.z);
        if (!st.answered && d < 15000) answer();
        st.hold = holdTimer(st.hold, dt, d, cc.speed, 1000, 30);
        if (st.hold >= 5) {
          const r = pay('distress', `Rescue: ${name}`);
          radio.say('rescue_complete', { ctx: cc, fill: { vessel: name }, allowRepeat: true, priority: 1 });
          ui.setChip(r && r.granted ? `Rescue complete: +${r.credits} cr` : 'Rescue complete', null, 8, 'safe');
          return 'completed';
        }
        return null;
      };
      st.end = (how) => { drop(o); if (how === 'expired') { radio.say('distress_resolved', { ctx: c, fill: { vessel: name }, allowRepeat: true }); ui.setChip(null); } };
      return st;
    },
    storm(ev, c, rng) {
      const s = traffic.sites.azure; if (!s || !s.bound) return null;
      const mesh = buildStorm();
      const off = [(rng.chance(0.5) ? 1 : -1) * (5000 + rng.float() * 4000), 0, -6000 - rng.float() * 6000];
      mesh.position.set(off[0], off[1], off[2]);
      s.root.add(mesh);
      const dir = WIND_DIRS[rng.int(0, 7)], windKt = 26 + rng.int(0, 14);
      S.life.weather = { base: 'Azure Deep Port', storm: true, windKt, dir };
      radio.say('weather_alert', { ctx: c, where: 'azure', allowRepeat: true, priority: 2, fill: { wind: windKt, windDir: dir } });
      ui.setChip(`Storm cell over Azure Deep Port: wind ${dir} ${windKt} kt`, null, 20, 'caution');
      let flash = 0;
      return {
        mesh,
        update(dt) {
          flash -= dt;
          const b = mesh.userData.bolt;
          if (flash < -2 - rng.float() * 5) flash = 0.18;
          if (b) b.emissiveStrength = flash > 0 ? 9 : 0;
          if (mesh.parent !== s.root) s.root.add(mesh);
          return null;
        },
        end() {
          if (mesh.parent) mesh.parent.remove(mesh);
          S.life.weather = { base: 'Azure Deep Port', storm: false, windKt: 0, dir: '' };
          radio.say('weather_clear', { ctx: context.c, where: 'azure', allowRepeat: true });
        },
      };
    },
    race(ev, c, rng) {
      const site = STATION_SITE[c.station]; const s = site && traffic.sites[site];
      if (!s || !s.bound) return null;
      const { gates, lengthM } = raceCourse(rng, 6);
      const meshes = gates.map((g, i) => { const m = buildGate(42); m.position.set(g[0], g[1], g[2]); const n = gates[(i + 1) % gates.length]; m.rotation.y = Math.atan2(-(n[0] - g[0]), -(n[2] - g[2])); s.root.add(m); return m; });
      const racer = rng.pick(RACERS);
      radio.say('race_challenge', { ctx: c, where: site, fill: { vessel: racer }, allowRepeat: true });
      ui.setChip(`Race challenge from ${racer}: fly through the first gate to start`, null, 0);
      const st = { next: 0, started: false, t: 0, racerT: lengthM / 150, prev: [s.player[0], s.player[1], s.player[2]], racerV: null };
      const gpos = gates.map(() => ({ x: 0, y: 0, z: 0 }));
      markers.push({ kind: 'gate', label: 'Gate 1', pos: gpos[0] });
      const mk = markers[markers.length - 1];
      st.update = (dt) => {
        const P = s.player;
        for (let i = 0; i < gates.length; i++) traffic.toSim(site, gates[i], gpos[i]);
        if (passedGate(st.prev, P, gates[st.next], 45)) {
          if (!st.started) {
            st.started = true; director.engage();
            st.racerV = traffic.model.spawnRoute(site, 'racer', gates.map((g) => [g[0], g[1], g[2]]), 150, 'Racing', { name: racer });
          }
          meshes[st.next].visible = false;
          st.next++;
          if (st.next >= gates.length) {
            const won = st.t <= st.racerT;
            const r = won ? pay('race', `Race win against ${racer}`) : null;
            radio.say(won ? 'race_win' : 'race_lose', { ctx: context.c, where: site, fill: { vessel: racer }, allowRepeat: true });
            ui.setChip(won ? `You beat ${racer}${r && r.granted ? `: +${r.credits} cr` : ''}` : `${racer} took it by ${(st.t - st.racerT).toFixed(1)} s`, null, 8, won ? 'safe' : '');
            return won ? 'completed' : 'failed';
          }
          mk.pos = gpos[st.next]; mk.label = `Gate ${st.next + 1}`;
          ui.setChip(`Race: gate ${st.next + 1} of ${gates.length}`, null, 0);
        }
        if (st.started) { st.t += dt; if (st.t > st.racerT + 120) { ui.setChip('Race abandoned', null, 5); return 'failed'; } }
        st.prev[0] = P[0]; st.prev[1] = P[1]; st.prev[2] = P[2];
        return null;
      };
      st.end = (how) => { for (const m of meshes) if (m.parent) m.parent.remove(m); if (how === 'expired') ui.setChip(null); };
      return st;
    },
    pod(ev, c, rng) {
      const P = [c.pos.x, c.pos.y, c.pos.z];
      const pos = offAxisPoint(rng, P, forward(), 6000 + rng.float() * 6000, 60);
      const o = simObject(buildPod(), pos);
      o.vel.x = (rng.float() - 0.5) * 4; o.vel.y = (rng.float() - 0.5) * 2; o.vel.z = (rng.float() - 0.5) * 4;
      radio.say('cargo_pod', { ctx: c, allowRepeat: true });
      ui.setChip('Lost cargo pod on scope: match speed within 60 m to recover it', null, 16);
      markers.push({ kind: 'pod', label: 'Cargo pod', pos: o.pos });
      const st = { o, hold: 0, engaged: false };
      st.update = (dt, cc) => {
        placeSim(o, dt);
        o.g.rotation.y += dt * 0.2; o.g.rotation.x += dt * 0.07;
        const d = Math.hypot(o.pos.x - cc.pos.x, o.pos.y - cc.pos.y, o.pos.z - cc.pos.z);
        if (!st.engaged && d < 3000) { st.engaged = true; director.engage(); }
        const rel = Math.hypot(cc.vel.x - o.vel.x, cc.vel.y - o.vel.y, cc.vel.z - o.vel.z);
        st.hold = holdTimer(st.hold, dt, d, rel, 60, 8);
        if (st.hold >= 2) {
          const r = pay('pod', 'Salvaged cargo pod');
          radio.say('salvage_done', { ctx: cc, allowRepeat: true });
          ui.setChip(r && r.granted ? `Pod recovered: +${r.credits} cr` : 'Pod recovered', null, 8, 'safe');
          return 'completed';
        }
        if (st.engaged && d > 25000) return 'abandoned';
        return null;
      };
      st.end = (how) => { drop(o); if (how === 'expired') radio.say('cargo_pod_gone', { ctx: context.c, allowRepeat: true }); };
      return st;
    },
    patrol(ev, c, rng) {
      radio.say('patrol', { ctx: c, allowRepeat: true });
      const site = STATION_SITE[c.station]; const s = site && traffic.sites[site];
      if (s && s.bound && c.stationDistM < 40000) {
        const [a, b] = crossingLine(rng, s.player, [c.vel.x, c.vel.y, c.vel.z], 1800, 9000);
        traffic.model.spawnRoute(site, 'patrol', [a, b], 160, 'Lane patrol');
      }
      return { update() { return null; }, end() {} };
    },
  };

  function finish(how) {
    const st = stage; stage = null;
    markers.length = 0;
    const r = director.resolve(how);
    if (st && st.end) try { st.end(how); } catch (e) { console.warn('[life] event cleanup failed', e); }
    return r;
  }

  function begin(ev, c) {
    const fn = STAGE[ev.id];
    let st = null;
    try { st = fn ? fn(ev, c, createRng(`${seed}:${ev.id}:${ev.seq}:${ev.seed}`)) : null; } catch (e) { console.warn('[life] could not stage', ev.id, e); st = null; }
    if (!st) { director.resolve('cancelled'); markers.length = 0; return; }
    stage = st;
  }

  function update(dt, c) {
    clock += dt > 0 ? dt : 0;
    if (stage && dt > 0) {
      let how = null;
      try { how = stage.update ? stage.update(dt, c) : null; } catch (e) { console.warn('[life] event update failed', e); how = 'cancelled'; }
      if (how) { finish(how); return; }
    }
    // leaving the system or hyperspace cancels what is staged here
    if (stage && director.active && (c.sys !== director.active.sys || c.hyperspace)) { finish('cancelled'); return; }
    if (stage && !director.active) { // a forced (trigger) event runs outside the director, with the same ttl
      if (stage.until && clock > stage.until && !stage.started && !stage.answered && !stage.engaged) { const st = stage; stage = null; markers.length = 0; if (st.end) st.end('expired'); }
      return;
    }
    const r = director.step(dt, c);
    if (!r) return;
    if (r.type === 'start') begin(r.event, c);
    else if (r.type === 'end') { // expired by itself
      const st = stage; stage = null; markers.length = 0;
      if (st && st.end) try { st.end('expired'); } catch (e) { /* ignore */ }
    }
  }

  /** Force an event now (debug and verification; production play never calls this). */
  function trigger(id, c = context.c) {
    if (stage) finish('cancelled');
    const ev = { id, name: id, seq: 900 + Math.floor(clock), sys: c.sys, startedAt: clock, ttl: 300, expiresAt: Infinity, engaged: false, seed: Math.floor(clock * 1000) >>> 0 };
    begin(ev, c);
    const def = EVENTS.find((e) => e.id === id);
    if (stage) stage.until = clock + (def ? def.ttl : 120);
    return !!stage;
  }

  return { director, update, markers, trigger, cancel: () => stage && finish('cancelled'), get stage() { return stage; } };
}
