// Contextual radio for the living universe. Lines come from gameplay/radio-lines.js through the speaker-filtered
// picker (radio-pick.js); each spoken line goes to the audio bed (S.audio.radio) and the subtitle panel (ui.js).
// Watchers here cover station clearance at Kestrel and Amber, approach and departure at Azure Deep Port, traffic
// warnings from the civilian traffic model and an ambient chatter scheduler. Event lines (distress, storm, race...)
// are spoken by world-events.js through say(). The per-frame path allocates nothing unless a line is spoken.
import { createRng } from '../gameplay/rng.js';
import { createLinePicker } from './radio-pick.js';
import { LOD_FULL } from './model.js';
import { STATION } from './routes.js';

const CLOCK = ['twelve', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven'];
const STATION_NAME = { kestrel: 'Kestrel Relay', amber: 'Amber Gate' };
const SPEAKS = { kestrel: 'KESTREL_CONTROL', amber: 'AMBER_GATE' };
const WIND_DIRS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const QUIET_PHASES = { DOCKED: 1, LANDED: 1, SPAWN: 1, ANCHORED: 1 };
export const AMBIENT_MIN_S = 90, AMBIENT_MAX_S = 200;

export function rangeWords(m) {
  if (m < 950) return `${Math.max(100, Math.round(m / 100) * 100)} metres`;
  const k = Math.round(m / 500) / 2;
  return k === 1 ? 'one kilometre' : `${k} kilometres`;
}

/** Speakers that can plausibly be on the band here. */
export function speakersFor(sys, where) {
  const s = ['TRAFFIC', 'SHIP', 'PATROL', 'DISTRESS', 'CORRIDOR', 'SANCTUM'];
  if (sys === 'SOLARIS') {
    s.push('HARBOUR_WEATHER');
    if (where === 'azure') s.push('AZURE_APPROACH', 'AZURE_TOWER'); else s.push('KESTREL_CONTROL');
  } else if (sys === 'HELIOS') s.push('AMBER_GATE');
  return s;
}

function qrot(q, v) { // rotate v by unit quaternion q, in place
  const tx = 2 * (q.y * v[2] - q.z * v[1]), ty = 2 * (q.z * v[0] - q.x * v[2]), tz = 2 * (q.x * v[1] - q.y * v[0]);
  const a = v[0] + q.w * tx + q.y * tz - q.z * ty, b = v[1] + q.w * ty + q.z * tx - q.x * tz, c = v[2] + q.w * tz + q.x * ty - q.y * tx;
  v[0] = a; v[1] = b; v[2] = c;
}
function qrotInv(q, v) { // rotate v by the inverse of unit quaternion q (plain object), in place
  const x = -q.x, y = -q.y, z = -q.z, w = q.w;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  const a = v[0] + w * tx + y * tz - z * ty, b = v[1] + w * ty + z * tx - x * tz, c = v[2] + w * tz + x * ty - y * tx;
  v[0] = a; v[1] = b; v[2] = c;
}

export function createRadio(S, { seed = 'stellaris-life', traffic = null, ui = null, getSettings = () => ({}) } = {}) {
  const rng = createRng(`${seed}:radio`);
  const picker = createLinePicker(rng.fork('lines'), { memory: 24, windowS: 480 });
  const history = [];
  const fill = { callsign: '', pad: 3, wind: 8, windDir: 'south-west', heading: 'two-seven-zero', speed: 120, station: 'Kestrel Relay', base: 'Azure Deep Port', body: 'Thalassa IV', sys: '', vessel: '', port: 'D1', clock: 'twelve', range: '' };
  let clock = 0, nextAmbient = 60 + rng.float() * 60, lastSpoke = -99, lastWarn = -99;
  const warnedAt = new Map();
  const W = { inBay: false, departArmed: true, arriveArmed: { kestrel: false, amber: false }, azureArmed: true, azureLanded: false, prevStation: null };
  const r = [0, 0, 0], pv = [0, 0, 0], az = [0, 0, 0];
  let appliedVol = -1;

  function prepare(c, extra) {
    fill.callsign = c ? c.callsign : 'Kestrel Two-Nine';
    fill.sys = c ? c.sys : '';
    fill.station = c && c.station ? STATION_NAME[c.station] : 'Kestrel Relay';
    fill.body = (c && c.nearestBody) || 'Thalassa IV';
    const wx = S.life && S.life.weather;
    fill.wind = wx && wx.windKt ? Math.round(wx.windKt) : 6 + (Math.floor(clock / 300) % 9);
    fill.windDir = wx && wx.dir ? wx.dir : WIND_DIRS[(Math.floor(clock / 600) + 5) % 8];
    fill.vessel = ''; fill.port = 'D1'; fill.range = '';
    if (extra) for (const k in extra) fill[k] = extra[k];
  }

  /**
   * Speak one line. opts: { speakers, where, ctx (life context), fill: {placeholders}, allowRepeat, priority, vessel }.
   * Returns the spoken line or null when nothing fits.
   */
  function say(category, opts = {}) {
    const c = opts.ctx || lastCtx;
    prepare(c, opts.fill);
    const speakers = opts.speakers || speakersFor(c ? c.sys : 'SOLARIS', opts.where || null);
    const line = picker.pick(category, fill, clock, { speakers, allowRepeat: !!opts.allowRepeat });
    if (!line) return null;
    if (line.speaker === 'SHIP' && fill.vessel) line.speakerName = fill.vessel;
    if (line.speaker === 'TRAFFIC' && fill.vessel && line.text.startsWith(fill.vessel)) line.speakerName = fill.vessel;
    line.category = category; line.at = clock;
    try { if (S.audio && S.audio.radio) S.audio.radio(line); } catch (e) { /* audio is optional */ }
    if (ui) ui.subtitle(line, opts.priority || 0);
    history.push(line); if (history.length > 40) history.shift();
    lastSpoke = clock;
    return line;
  }

  function applyVolume() {
    const st = getSettings();
    const bus = S.audio && S.audio.bus && S.audio.bus.radio;
    if (!bus || !bus.gain) return;
    const v = Math.max(0, Math.min(1, st.radioVolume ?? 0.8));
    if (v === appliedVol) return;
    appliedVol = v;
    const g = v * v * 1.5625; // 0.8 (default) -> unity gain
    try {
      const ctx = S.audio.ctx;
      if (ctx && bus.gain.setTargetAtTime) bus.gain.setTargetAtTime(g, ctx.currentTime, 0.05); else bus.gain.value = g;
    } catch (e) { bus.gain.value = g; }
  }

  function freePort(site) {
    const slots = traffic && traffic.model.slots;
    if (!slots) return 'D1';
    const d1 = slots[`${site}:D1`] == null, d2 = slots[`${site}:D2`] == null;
    return d1 || !d2 ? 'D1' : 'D2';
  }

  // --- station clearance (Kestrel, Amber) ---------------------------------------------------------------------
  function stationWatch(c) {
    const st = c.station, L = c.stationLocal;
    const inBay = !!st && c.stationDistM < 600 && L[2] > STATION.mouthZ && Math.abs(L[0]) < 300 && Math.abs(L[1]) < 200;
    if (inBay) W.departArmed = true;
    if (W.inBay && !inBay && st && L[2] < STATION.mouthZ && W.departArmed && !c.missionActive) {
      say('kestrel_departure', { speakers: [SPEAKS[st]], allowRepeat: true, priority: 1 });
      W.departArmed = false;
      W.arriveArmed[st] = false;
    }
    W.inBay = inBay;
    for (const k in W.arriveArmed) if (k !== st || c.stationDistM > 14000) W.arriveArmed[k] = true;
    if (st && W.arriveArmed[st] && c.stationDistM < 9000 && c.stationDistM > 2000 && !c.missionActive) {
      const closing = (L[0] * c.vel.x + L[1] * c.vel.y + L[2] * c.vel.z) / Math.max(1, c.stationDistM);
      if (closing < -15) {
        say('kestrel_arrival', { speakers: [SPEAKS[st]], allowRepeat: true, priority: 1, fill: { port: freePort(st) } });
        W.arriveArmed[st] = false;
      }
    }
  }

  // --- Azure Deep Port approach and departure -------------------------------------------------------------------
  function azureWatch(c) {
    if (c.sys !== 'SOLARIS' || !traffic || !traffic.toLocal('azure', c.pos, az)) return;
    const d = Math.hypot(az[0], az[1], az[2]);
    if (d > 45000) W.azureArmed = true;
    if (W.azureArmed && d < 30000 && c.thalassaAltM < 12000 && !c.missionActive) {
      say('azure_arrival', { where: 'azure', speakers: ['AZURE_APPROACH', 'AZURE_TOWER'], allowRepeat: true, priority: 1, fill: { pad: 3 } });
      W.azureArmed = false;
    }
    const onDeck = c.landed && d < 700;
    if (onDeck) { W.azureLanded = true; W.azureArmed = false; }
    else if (W.azureLanded && !c.landed && az[1] > 60) {
      W.azureLanded = false;
      if (!c.missionActive) say('azure_departure', { where: 'azure', speakers: ['AZURE_TOWER', 'AZURE_APPROACH'], allowRepeat: true, priority: 1 });
    }
  }

  // --- traffic warnings: closest approach of a nearby vessel within 40 s -----------------------------------------
  function trafficWatch(c) {
    if (!traffic || !traffic.enabled || c.landed || clock - lastWarn < 30) return;
    const vs = traffic.model.vessels;
    let best = null, bestT = 0;
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i];
      if (!v.active || v.hidden || v.lod !== LOD_FULL || v.dist > 4000 || QUIET_PHASES[v.phase] || v.cls === 'racer') continue;
      const s = traffic.sites[v.site]; if (!s || !s.bound) continue;
      const at = warnedAt.get(v.id); if (at !== undefined && clock - at < 90) continue;
      pv[0] = c.vel.x; pv[1] = c.vel.y; pv[2] = c.vel.z; qrotInv(s.q, pv);
      r[0] = v.pos[0] - s.player[0]; r[1] = v.pos[1] - s.player[1]; r[2] = v.pos[2] - s.player[2];
      const ux = v.vel[0] - pv[0], uy = v.vel[1] - pv[1], uz = v.vel[2] - pv[2];
      const uu = ux * ux + uy * uy + uz * uz; if (uu < 4) continue;
      const t = -(r[0] * ux + r[1] * uy + r[2] * uz) / uu;
      if (t < 0 || t > 40) continue;
      const mx = r[0] + ux * t, my = r[1] + uy * t, mz = r[2] + uz * t;
      if (Math.sqrt(mx * mx + my * my + mz * mz) > v.C.radiusM + 150) continue;
      if (!best || t < bestT) { best = v; bestT = t; }
    }
    if (!best) return;
    const s = traffic.sites[best.site];
    // bearing in the ship's frame: site -> system -> ship
    r[0] = best.pos[0] - s.player[0]; r[1] = best.pos[1] - s.player[1]; r[2] = best.pos[2] - s.player[2];
    qrot(s.q, r); // site -> system
    const sq = S.state.shipQuat; qrotInv(sq, r);
    let b = Math.atan2(r[0], -r[2]); if (b < 0) b += Math.PI * 2;
    const hour = Math.round(b / (Math.PI / 6)) % 12;
    const where = best.site === 'azure' ? 'azure' : best.site;
    const speakers = best.site === 'azure' ? ['AZURE_APPROACH', 'TRAFFIC'] : best.site === 'amber' ? ['TRAFFIC'] : ['KESTREL_CONTROL', 'TRAFFIC'];
    const line = say('traffic_warning', { where, speakers, allowRepeat: true, priority: 2, fill: { vessel: best.name, clock: CLOCK[hour], range: rangeWords(best.dist) } });
    if (line) { warnedAt.set(best.id, clock); lastWarn = clock; }
  }

  // --- ambient chatter --------------------------------------------------------------------------------------------
  function ambientWatch(c) {
    if (clock < nextAmbient) return;
    nextAmbient = clock + AMBIENT_MIN_S + rng.float() * (AMBIENT_MAX_S - AMBIENT_MIN_S);
    if (c.missionActive || c.combat || clock - lastSpoke < 20) return;
    let cats;
    if (c.station && c.stationDistM < 30000) cats = ['chatter', 'traffic', 'faction', 'chatter'];
    else if (c.overThalassa) cats = ['weather', 'chatter', 'traffic'];
    else cats = ['ambient', 'chatter', 'faction'];
    const where = c.overThalassa && c.thalassaAltM < 60000 ? 'azure' : null;
    const first = rng.int(0, cats.length - 1);
    for (let i = 0; i < cats.length; i++) if (say(cats[(first + i) % cats.length], { ctx: c, where })) return;
  }

  let lastCtx = null;
  function update(dt, c) {
    applyVolume();
    if (!(dt > 0)) return;
    clock += dt;
    lastCtx = c;
    if (!c.flying) { W.inBay = false; return; }
    stationWatch(c);
    azureWatch(c);
    trafficWatch(c);
    ambientWatch(c);
  }

  return { say, update, history, applyVolume, get clock() { return clock; }, watch: W };
}
