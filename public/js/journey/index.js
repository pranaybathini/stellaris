// Flagship journey runtime: Azure Approach (Kestrel Relay bay to pad AZ-3 at Azure Deep Port, flown by hand).
// Attaches to window.STELLARIS through hooks.update / hooks.hud and reads only public state. The ship is moved only by
// a checkpoint restore (canonical poses, world.js). Boot is idempotent: importing this module twice does nothing more.
import * as G from './geometry.js';
import { BEATS, KESTREL, track, endFrame, failCheck, route } from './beats.js';
import { createJourney, startJourney, stepJourney, restoreCheckpoint, saveCheckpoint, takeEvents, objectives, currentBeat, beatIndex, STATUS } from './machine.js';
import { createCtx, readWorld, checkpointPose, applyPose } from './world.js';
import { createUI, injectHangarEntry, drawHud, radioText } from './ui.js';
import { settle, loadRecord } from './persist.js';
import { CONTRACT } from './scoring.js';
import { setPayload } from '../sim/index.js';

/** The contract cargo (six buoy cores, 5 t) rides in the sim's hold from the bay to the pad. */
export const CARGO_KG = Math.round(((CONTRACT.cargo && CONTRACT.cargo.massT) || 0) * 1000);

export const CHECKPOINT_NAMES = { start: 'Kestrel bay', departure: 'Departure lane end', entry: 'Entry interface', final: 'Final approach' };
const RETRY_WINDOW = 1.5; // s between the two U presses
const CRASH_RETRY_DELAY = 3; // s of game time before a crash puts you back at the checkpoint

function safeStorage() { try { const s = window.localStorage; s.getItem('x'); return s; } catch { return null; } }

export function createRuntime(S, doc = document) {
  const ui = createUI(doc);
  const ctx = createCtx();
  const R = {
    J: null, active: false, practice: false, pending: null, skip: 0, deferred: null,
    edges: { T: false, O: false, U: false }, uAt: -10, failAt: null, last: null, now: 0,
  };
  const callsign = () => (S.state.shipConfig && S.state.shipConfig.shipName) || 'Kestrel Two-Nine';

  const fx = {
    radio(id, extra = {}) {
      const c = { callsign: callsign(), station: 'Kestrel Relay', base: 'Azure Deep Port', pad: 3, ...extra };
      const line = radioText(id, c);
      if (line) ui.radio(line.speaker, line.text);
      try { if (S.audio && S.audio.radio) S.audio.radio(id, c); } catch { /* audio optional */ }
    },
    toast: (t, tone) => ui.toast(t, tone),
    cue(name) { try { if (S.audio && S.audio.cue) S.audio.cue(name); } catch { /* audio optional */ } },
    checkpoint(id) {
      if (!R.J) return;
      saveCheckpoint(R.J, id, { pose: checkpointPose(id, ctx), hull: ctx.ship.hullPct });
      if (R.J.t > 0.5) ui.checkpoint(CHECKPOINT_NAMES[id] || id);
    },
  };

  // ------------------------------------------------------------------ input (O held via state.keys; T and U edges)
  const typing = () => { const a = doc.activeElement, t = a && a.tagName; return t === 'TEXTAREA' || t === 'SELECT' || (t === 'INPUT' && a.type !== 'button' && a.type !== 'checkbox'); };
  doc.defaultView.addEventListener('keydown', (e) => {
    if (!R.active || e.repeat || typing()) return;
    if (e.code !== 'KeyT' && e.code !== 'KeyU') return;
    // the game's own handler (registered first) records accepted flight keys in state.keys; a key it ignored (help,
    // settings or a menu open) is ignored here too
    if (!S.state.keys[e.code]) return;
    if (e.code === 'KeyT') R.edges.T = true;
    else R.edges.U = true;
  });

  function handleRetryKey() {
    if (!R.J) return;
    if (R.J.status === STATUS.FAILED) { retry(); return; }
    if (R.J.status !== STATUS.RUNNING) return;
    if (R.now - R.uAt < RETRY_WINDOW) { R.uAt = -10; retry(); return; }
    R.uAt = R.now; ui.toast(`Press U again to return to: ${CHECKPOINT_NAMES[R.J.lastCheckpoint] || 'checkpoint'}`, '');
  }

  // ------------------------------------------------------------------ start / restore / abort
  /** A journey is hand-flown: a checkpoint move or a new start hands control back (as a system load does). */
  function stopAutopilot() { if (S.ap && S.ap.on) { S.ap.on = false; if (S.nav2) S.nav2.s = 'SPACEFLIGHT'; } }
  function prepareWorld() {
    if (S.missions && S.missions.run && S.missions.run.m && S.missions.abandon) S.missions.abandon();
    stopAutopilot();
    if (S.state.currentSystemId !== 'SOLARIS') S.loadStarSystem('SOLARIS');
    if (S.state.mode !== 'flight') S.setMode('flight');
  }

  /** Begin the journey (from the bay) or, with `from`, a practice run from that checkpoint (pays nothing). */
  function start(from = null) {
    if (from && !CHECKPOINT_NAMES[from]) throw new Error(`unknown checkpoint ${from}`);
    try { if (S.audio && S.audio.init) S.audio.init(); } catch { /* needs a gesture; harmless */ }
    ui.hideDebrief(); ui.hideFail();
    prepareWorld();
    R.J = createJourney(BEATS, { failCheck });
    R.practice = !!from; R.pending = { kind: 'start', from: from || 'start' }; R.active = true; R.failAt = null;
    R.edges.T = R.edges.U = false;
    ui.show(true);
    return true;
  }

  /** Back to checkpoint `id` (default: the last one). */
  function retry(id) {
    if (!R.J) return false;
    const cid = id || R.J.lastCheckpoint;
    if (!cid || !R.J.checkpoints[cid]) return false;
    ui.hideFail(); R.failAt = null;
    R.pending = { kind: 'restore', from: cid };
    return true;
  }

  function abort(reason) {
    if (!R.active) return;
    R.active = false; R.pending = null;
    if (R.J && R.J.status === STATUS.RUNNING) R.J.status = STATUS.IDLE;
    ui.show(false); ui.hideDebrief();
  }

  /** Put the ship at a checkpoint pose. Cancels a running cruise first (and waits for it to drop). */
  function applyPending() {
    const p = R.pending, cs = ctx.ship.cruise.state;
    if (cs === 'CRUISING' || cs === 'DECELERATING') { if (!R.dropAsked) { S.dropCruise(); R.dropAsked = true; } return false; }
    if (cs === 'ALIGNING' || cs === 'SPOOLING') { S.cruise(); return false; }
    if (cs !== 'IDLE') return false;
    R.dropAsked = false;
    stopAutopilot();
    if (!ctx.kestrel || !ctx.planet || !ctx.base) return false; // world not built yet: wait a frame
    if (p.kind === 'start') {
      const pose = checkpointPose(p.from, ctx); if (!pose) return false;
      if (!applyPose(S, pose, ctx, 100)) return false;
      R.J.mem.lastHull = undefined;
      const at = Math.max(0, BEATS.findIndex((b) => b.checkpoint === p.from));
      startJourney(R.J, ctx, fx, at);
      if (R.practice) {
        R.J.stats.practiceFrom = p.from;
        if (at > beatIndex(R.J, 'atc')) R.J.stats.clearance = true; // a practice final starts with pad 3 already assigned
      }
    } else {
      const cp = R.J.checkpoints[p.from]; if (!cp) { R.pending = null; return false; }
      const pose = (cp.data && cp.data.pose) || checkpointPose(p.from, ctx); if (!pose) return false;
      if (!applyPose(S, pose, ctx, cp.data ? cp.data.hull : undefined)) return false;
      restoreCheckpoint(R.J, p.from, ctx, fx);
      ui.toast(`Back at checkpoint: ${CHECKPOINT_NAMES[p.from] || p.from}`, 'checkpoint');
    }
    R.pending = null; R.skip = 2; // the teleport lands on the next frame; let it settle before beats read positions
    return true;
  }

  // ------------------------------------------------------------------ cargo mass
  /** Load the cargo into the live sim while the run is on; unload it on delivery or when the run ends. */
  function syncPayload() {
    const sim = S.sim; if (!sim || !sim.params) return;
    const aboard = R.active && R.J && R.J.status !== STATUS.COMPLETE && R.J.status !== STATUS.IDLE;
    if (aboard) { if (sim.params.cargoKg < CARGO_KG - 0.5) setPayload(sim, CARGO_KG); R.loaded = sim; }
    else if (R.loaded) { if (R.loaded === sim) setPayload(sim, 0); R.loaded = null; }
  }

  // ------------------------------------------------------------------ frame
  function update(sdt, time) {
    R.now = time;
    syncPayload();
    if (!R.active) return;
    const st = S.state;
    if (st.mode === 'hangar' || st.mode === 'galaxy' || st.mode === 'systems') { abort('left flight'); return; }
    if ((st.hsStage >= 1 && st.hsStage <= 7) || (st.currentSystemId !== 'SOLARIS' && !R.pending)) { abort('hyperspace jump'); ui.toast('Journey abandoned: you left Solaris', 'caution'); return; }
    readWorld(S, ctx);
    if (R.edges.U) { R.edges.U = false; handleRetryKey(); }
    if (R.pending) { if (ctx.flying) applyPending(); return; }
    if (!ctx.flying || sdt <= 0) return; // paused (photo mode, story crawl) or not in flight yet
    if (R.skip > 0) { R.skip--; delete R.J.mem.prevAlong; delete R.J.mem.prevPos; delete R.J.mem.prevSurface; delete R.J.mem.sea; R.J.mem.lastHull = undefined; return; }
    const J = R.J;
    if (J.status === STATUS.FAILED) {
      const crashed = J.fail === 'crash' || (J.stats.water && J.stats.water.kind === 'water-crash');
      if (R.failAt !== null && time - R.failAt >= CRASH_RETRY_DELAY && crashed) retry();
      R.edges.T = false; return;
    }
    if (J.status !== STATUS.RUNNING) return;
    ctx.held.O = !!st.keys.KeyO;
    ctx.pressed.T = R.edges.T; R.edges.T = false;
    track(J, ctx, sdt);
    stepJourney(J, ctx, sdt, fx);
    endFrame(J, ctx);
    for (const e of takeEvents(J)) {
      if (e.type === 'fail') onFail(e.reason, time);
      else if (e.type === 'complete') onComplete();
    }
  }

  function onFail(reason, time) {
    R.failAt = time;
    if (reason === 'crash') {
      const L = R.J.stats.landing;
      ui.showFail(`Hard contact${L ? ` (${L.notes.join(', ') || 'crash'})` : ''}. The tower is clearing the deck. Back to final in a moment.`, { onRetry: () => retry(), onAbort: () => abort('abandoned'), auto: true });
    } else {
      const w = R.J.stats.water, auto = !!(w && w.kind === 'water-crash');
      const title = w ? (auto ? 'Crashed into the sea' : 'Ditched in the sea') : undefined;
      ui.showFail(reason, { onRetry: () => retry(), onAbort: () => abort('abandoned'), auto, title });
    }
  }

  function onComplete() {
    syncPayload(); // delivered: the hold is empty again
    const J = R.J, s = J.stats, L = s.landing || { grade: 'F', notes: [], metrics: [] };
    const result = { grade: L.grade, cargo: s.cargo, handFlown: !s.assistUsed, timeS: J.t, practice: R.practice };
    const out = settle(result, { career: S.career || null, storage: safeStorage() });
    const gates = Object.entries(s.gates).sort((a, b) => a[0].localeCompare(b[0])).map(([id, g]) => ({ id, ...g }));
    const paidText = out.paid.via === 'career'
      ? (out.paid.credits ? `Paid to your career account: ${out.paid.credits} CR, ${out.paid.xp} XP.` : `Not paid: ${out.paid.reason === 'test-flight' ? 'this is a test flight in a ship you do not own' : out.paid.reason}.`)
      : out.paid.via === 'journey' ? (out.paid.credits || out.paid.xp ? `Logged: ${out.paid.credits} CR, ${out.paid.xp} XP (each reward pays once).` : 'Already paid on an earlier run; this one is for the record.')
        : 'Practice run: scored, not paid.';
    R.last = { ...result, notes: L.notes, metrics: L.metrics, touchdown: s.touchdown, gates, reward: out.reward, paid: out.paid, hullPct: ctx.ship.hullPct, restores: J.restores, splits: J.splits.slice(), stats: s };
    ui.showDebrief({ ...R.last, paidText }, {
      onClose: () => { ui.hideDebrief(); abort('complete'); refreshEntry(); },
      onAgain: () => { ui.hideDebrief(); start(); },
    });
    refreshEntry();
  }

  // ------------------------------------------------------------------ HUD overlay
  function hudModel() {
    const J = R.J, b = currentBeat(J); if (!b) return null;
    const markers = [], P = ctx.ship.pos;
    const add = (p, label, kind, r, next) => markers.push({ p, label, kind, r, next, dist: G.dist(P, p) });
    if (ctx.kestrel && (b.id === 'bay' || b.id === 'lane' || b.id === 'clearance')) {
      const k = ctx.kestrel.pos;
      add(G.add(k, G.v(0, 0, KESTREL.exitZ)), 'BAY DOORS', 'gate', 40, b.id !== 'lane');
      add(G.add(k, KESTREL.laneEnd), 'LANE END', 'gate', KESTREL.laneRadius, b.id === 'lane');
    }
    if (ctx.base && ctx.planet) {
      if (b.id === 'cruise' || b.id === 'cruiseExit') {
        const r = route(J, ctx);
        if (r) { if (b.id === 'cruise') add(r.cm1, 'STAGING', 'marker', 0, true); add(r.entry, 'ENTRY', 'marker', 0, b.id === 'cruiseExit'); }
      }
      const atmo = ['entry', 'cloud', 'atc', 'harbour'].includes(b.id);
      if (atmo) {
        let nextSet = false;
        for (const g of G.GATES) {
          if (J.stats.gates[g.id]) continue;
          add(G.gatePoint(ctx.base, ctx.planet, g, ctx.pad ? ctx.pad.x : 0), `${g.id} ${g.label}`, 'gate', g.r, !nextSet); nextSet = true;
        }
      }
      if (ctx.pad && (atmo || b.id === 'final' || b.id === 'landing' || b.id === 'shutdown')) {
        if (b.id === 'final') {
          let nextSet = false;
          for (const g of G.FINAL_GATES) {
            if (J.stats.gates[g.id]) continue;
            add(G.gatePoint(ctx.base, ctx.planet, g, ctx.pad.x, ctx.pad.deck), g.id, 'gate', g.r, !nextSet); nextSet = true;
          }
        }
        add(ctx.pad.pos, 'AZ-3', 'pad', ctx.pad.radius, b.id === 'landing' || b.id === 'harbour');
      }
    }
    const ge = ctx.pad && (b.id === 'final' || b.id === 'landing' || b.id === 'harbour') ? G.glideElevation(ctx.pad, P) : null;
    return { markers, papiElev: ge && ge.range < 12e3 && ge.height > 2 ? ge.elev : null, hudMode: S.state.settings ? S.state.settings.hudMode : 'FLIGHT', time: R.now };
  }

  function hud(c, w, h) {
    if (!R.active || !R.J) return;
    try {
      if (R.J.status === STATUS.RUNNING || R.J.status === STATUS.FAILED) {
        const b = currentBeat(R.J);
        ui.setObjectives(b, R.J.index + 1, BEATS.length, R.J.status === STATUS.FAILED ? [] : objectives(R.J, ctx), R.J.t, R.practice);
        if (R.J.status === STATUS.RUNNING) drawHud(c, w, h, S, hudModel());
      }
    } catch (e) { if (!R.hudWarned) { R.hudWarned = true; console.warn('[journey] hud', e); } }
  }

  function refreshEntry() { injectHangarEntry(doc, () => start(), loadRecord(safeStorage()).best); }

  S.hooks.update.push(update);
  S.hooks.hud.push(hud);
  refreshEntry();

  const api = {
    start: () => start(),
    /** Practice from a checkpoint ('start' | 'departure' | 'entry' | 'final'); scored, never paid. */
    startAt: (id) => start(id),
    retry, abort: () => abort('abandoned'),
    get active() { return R.active; },
    get state() {
      const J = R.J; if (!J) return { status: 'idle' };
      const b = currentBeat(J);
      return {
        status: R.pending ? 'pending' : J.status, beat: b ? b.id : null, index: J.index, t: J.t, fail: J.fail, practice: R.practice,
        lastCheckpoint: J.lastCheckpoint, checkpoints: Object.keys(J.checkpoints), restores: J.restores, splits: J.splits.slice(),
        stats: JSON.parse(JSON.stringify(J.stats)), objectives: objectives(J, ctx),
      };
    },
    get last() { return R.last; },
    /** What the HUD shows: the route markers, gates and pad, with their sim positions (read-only copies). */
    get markers() {
      const m = R.active && R.J && R.J.status === STATUS.RUNNING ? hudModel() : null;
      return m ? m.markers.map((x) => ({ label: x.label, kind: x.kind, next: !!x.next, r: x.r, dist: x.dist, p: { ...x.p } })) : [];
    },
    /** The world snapshot the beats read this frame (a copy). */
    get world() { return JSON.parse(JSON.stringify(ctx)); },
    beats: BEATS.map((b) => b.id),
    checkpoints: Object.keys(CHECKPOINT_NAMES),
    beatIndex: (id) => beatIndex(R.J || { beats: BEATS }, id),
  };
  return api;
}

function linkCss(doc) {
  if (doc.getElementById('journey-css')) return;
  const l = doc.createElement('link'); l.id = 'journey-css'; l.rel = 'stylesheet'; l.href = '/css/journey.css';
  doc.head.appendChild(l);
}

/** Boot once STELLARIS is up (main.js may still be booting when this module runs). */
export function boot(win = window) {
  if (win.__journeyBoot) return win.__journeyBoot;
  win.__journeyBoot = new Promise((resolve) => {
    let tries = 0;
    const tick = () => {
      const S = win.STELLARIS;
      if (S && S.hooks && S.state && win.document.body) {
        if (!S.journey) { linkCss(win.document); S.journey = createRuntime(S, win.document); }
        resolve(S.journey); return;
      }
      if (++tries < 600) setTimeout(tick, 100); else resolve(null);
    };
    tick();
  });
  return win.__journeyBoot;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') boot(window);
