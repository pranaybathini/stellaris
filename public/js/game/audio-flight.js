// Flight sound: continuous layers (engine hum by class, boost, retro, cruise spool and drive, atmosphere wind, RCS puffs)
// and a watcher that turns state.flight transitions into one-shot cue names (the only cue source).
// Both are null-safe.
import { clamp01, voiceFor, windLevel, envelope, RCS_CHANNELS } from './audio-mix.js';

const WARNING_FLAGS = ['impact', 'hullCritical', 'obstruction', 'overshoot'];
const CAUTION_FLAGS = ['lowFuel', 'overheat', 'gearUp', 'lowTWR', 'entryHeat', 'massLocked'];
const REARM_S = 1.5; // a flag must stay clear this long before it can alert again

const thrustersOf = (fl) => (fl && (fl.thrusters || (fl.frame && fl.frame.thrusters))) || null;
const telemetryOf = (fl) => (fl && (fl.telemetry || (fl.frame && fl.frame.telemetry))) || null;
const warningsOf = (fl) => (fl && (fl.warnings || (fl.frame && fl.frame.warnings))) || null;
const isCruising = (s) => s === 'CRUISING' || s === 'DECELERATING';

/** Turns flight-state edges into cue names. update(flight, now) -> string[] (usually empty). */
export function createFlightWatcher() {
  let prev = null; // { gear, landed, cruise } from the last active frame
  const clearSince = {};
  const armed = {};
  const w = {
    update(flight, now) {
      const out = [];
      if (!flight || !flight.active) { prev = null; return out; }
      const T = telemetryOf(flight) || {}, W = warningsOf(flight) || {};
      const gear = flight.gear ? !!flight.gear.deployed : (T.gearDeployed ?? null);
      const cur = { gear, landed: !!T.landed, cruise: T.cruiseState || 'IDLE' };
      if (prev) {
        if (cur.gear !== null && prev.gear !== null && cur.gear !== prev.gear) out.push(cur.gear ? 'gearDown' : 'gearUp');
        if (cur.landed && !prev.landed) out.push('touchdown');
        if (cur.cruise === 'CRUISING' && prev.cruise !== 'CRUISING' && prev.cruise !== 'DECELERATING') out.push('cruiseEngage');
        if (isCruising(prev.cruise) && !isCruising(cur.cruise)) out.push('cruiseExit');
      }
      prev = cur;
      const scan = (flags, cue) => {
        let fire = false;
        for (const k of flags) {
          if (W[k]) {
            if (armed[k] !== false) { fire = true; armed[k] = false; }
            clearSince[k] = null;
          } else {
            if (clearSince[k] == null) clearSince[k] = now;
            if (now - clearSince[k] >= REARM_S) armed[k] = true;
          }
        }
        if (fire) out.push(cue);
      };
      scan(WARNING_FLAGS, 'warning');
      scan(CAUTION_FLAGS, 'caution');
      return out;
    },
    reset() { prev = null; for (const k in armed) delete armed[k]; for (const k in clearSince) delete clearSince[k]; },
  };
  return w;
}

/** Continuous flight layers on `out`. Nodes are made once; inactive flight just fades everything to silence. */
export function createFlightLayers(f, out) {
  const ctx = f.ctx, t0 = ctx.currentTime;
  const loopNoise = (offset) => { const n = f.noise(true); n.start(t0, offset); return n; };
  const start = (...oscs) => oscs.forEach((o) => o.start(t0));

  const hum = f.osc('sawtooth', 48), sub = f.osc('sine', 24), humLp = f.filter('lowpass', 260, 0.9), humGain = f.gain(0);
  hum.connect(humLp); sub.connect(humLp); humLp.connect(humGain); humGain.connect(out);
  const whine = f.osc('triangle', 950), whineBp = f.filter('bandpass', 950, 6), whineGain = f.gain(0);
  whine.connect(whineBp); whineBp.connect(whineGain); whineGain.connect(out);
  const boostN = loopNoise(0.3), boostBp = f.filter('bandpass', 200, 0.8), boostGain = f.gain(0);
  boostN.connect(boostBp); boostBp.connect(boostGain); boostGain.connect(out);
  const retroN = loopNoise(0.9), retroBp = f.filter('bandpass', 650, 0.9), retroGain = f.gain(0);
  retroN.connect(retroBp); retroBp.connect(retroGain); retroGain.connect(out);
  const spool = f.osc('sawtooth', 110), spoolLp = f.filter('lowpass', 2400, 0.7), spoolGain = f.gain(0);
  spool.connect(spoolLp); spoolLp.connect(spoolGain); spoolGain.connect(out);
  const driveA = f.osc('sine', 58), driveB = f.osc('sine', 58.7), drive3 = f.osc('triangle', 174), driveGain = f.gain(0);
  driveA.connect(driveGain); driveB.connect(driveGain); drive3.connect(driveGain); driveGain.connect(out);
  const windN = loopNoise(1.4), windBp = f.filter('bandpass', 400, 0.5), windGain = f.gain(0);
  windN.connect(windBp); windBp.connect(windGain); windGain.connect(out);
  const rcsBus = f.gain(1); rcsBus.connect(out);
  start(hum, sub, whine, spool, driveA, driveB, drive3);

  const gains = { humGain, whineGain, boostGain, retroGain, spoolGain, driveGain, windGain };
  const lastPuff = {}, prevRcs = {};
  let tokens = 4, gust = 0, puffs = 0, silent = false;
  const set = (param, v, now, tc = 0.08) => param.setTargetAtTime(v, now, tc);

  function puff(ch, v, now) {
    const rot = ch.startsWith('pitch') || ch.startsWith('yaw') || ch.startsWith('roll');
    const dur = 0.08 + 0.06 * v;
    const n = f.noise(false), bp = f.filter('bandpass', rot ? 2600 : 1700, 1.3), g = f.gain(0);
    envelope(g.gain, now, 0.03 * (0.5 + v), 0.004, now + dur);
    n.connect(bp); bp.connect(g); g.connect(rcsBus);
    f.voice(n, now + dur + 0.02);
    puffs++;
  }

  return {
    gains,
    get puffs() { return puffs; },
    silence(now) { if (silent) return; silent = true; for (const k in gains) set(gains[k].gain, 0, now, 0.25); },
    /** opts: { classId } fallback when flight.sim.params has none. */
    update(flight, dt, now, opts = {}) {
      if (!flight || !flight.active) { this.silence(now); return; }
      silent = false;
      const th = thrustersOf(flight) || {}, T = telemetryOf(flight) || {};
      const v = voiceFor((flight.sim && flight.sim.params && flight.sim.params.classId) || opts.classId);
      const main = Math.max(0, Math.min(2, Number(th.main) || 0)), thr = Math.min(1, main);
      const boost = th.boost ? 1 : 0, retro = clamp01(Number(th.retro) || 0);
      const cruise = T.cruiseState || 'IDLE', cruising = isCruising(cruise);
      const spoolAmt = clamp01(Number(T.cruiseSpool) || 0);

      const humF = v.base * (1 + v.span * thr + 0.25 * boost);
      set(hum.frequency, humF, now); set(sub.frequency, humF * v.sub, now);
      set(humLp.frequency, v.cut * (1 + 3 * thr + 2 * boost), now);
      set(humGain.gain, v.level * (0.05 + 0.09 * thr + 0.04 * retro) * (cruising ? 0.4 : 1), now, 0.12);
      if (v.whine) {
        const wf = v.whine * (1 + 0.6 * thr + 0.3 * boost);
        set(whine.frequency, wf, now); set(whineBp.frequency, wf, now);
      }
      set(whineGain.gain, v.whineLevel * (0.008 + 0.03 * thr), now, 0.12);
      set(boostBp.frequency, v.base * 4, now);
      set(boostGain.gain, boost * 0.12 * (0.6 + 0.4 * v.level), now, 0.1);
      set(retroGain.gain, 0.05 * retro, now, 0.06);

      const spooling = (cruise === 'SPOOLING' || cruise === 'ALIGNING') && spoolAmt > 0;
      set(spool.frequency, 110 + 900 * Math.pow(spoolAmt, 1.5), now, 0.1);
      set(spoolGain.gain, spooling ? 0.04 * (0.3 + spoolAmt) : 0, now, 0.15);
      const sp = Math.log10(1 + Math.max(0, Number(T.cruiseSpeed) || 0)) / 8;
      const df = 52 + 14 * clamp01(sp);
      set(driveA.frequency, df, now, 0.3); set(driveB.frequency, df * 1.012, now, 0.3); set(drive3.frequency, df * 3, now, 0.3);
      set(driveGain.gain, cruising ? (cruise === 'DECELERATING' ? 0.05 : 0.08) : 0, now, 0.4);

      gust += (Number(dt) || 0) * 0.7;
      const wl = windLevel(T.dynamicPressure);
      const g = 0.85 + 0.15 * Math.sin(gust * 2.1) * Math.sin(gust * 0.77);
      set(windBp.frequency, 250 + 1600 * wl * g, now, 0.2);
      set(windGain.gain, 0.22 * wl * g, now, 0.2);

      // RCS: a puff on each onset, then retriggered while held, faster when firing harder; a token bucket caps the total.
      tokens = Math.min(4, tokens + (Number(dt) || 0) * 14);
      for (const ch of RCS_CHANNELS) {
        const a = clamp01(Number(th[ch]) || 0), was = prevRcs[ch] || 0;
        prevRcs[ch] = a;
        if (a < 0.12 || tokens < 1) continue;
        const gap = was < 0.12 ? 0.06 : 0.3 - 0.18 * a;
        if (lastPuff[ch] != null && now - lastPuff[ch] < gap && now >= lastPuff[ch]) continue;
        lastPuff[ch] = now; tokens -= 1;
        puff(ch, a, now);
      }
    },
  };
}
