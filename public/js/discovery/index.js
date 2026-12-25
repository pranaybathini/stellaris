// Discoveries and the exploration journal. Boots once window.STELLARIS exists, attaches through hooks.update / hooks.hud,
// injects its own DOM and stylesheet, and publishes window.STELLARIS.discovery. Reads public game state only; the one
// world write is adding its site models (and their collision spheres) to the loaded star system.
import { DISCOVERIES, JOURNAL_KEY, deserializeJournal, recordDiscovery, serializeJournal } from '../gameplay/journal.js';
import * as L from './logic.js';
import { SITES } from './sites.js';
import { buildSites } from './world.js';
import { createTracker, flushTracker, stepTracker } from './tracker.js';
import { createDiscoveryUI, unlockName } from './ui.js';
import { drawDiscoveryHud } from './hud.js';
import { SONG, SONG_BEAT } from './models.js';

export const JOURNAL_TOGGLE_CODE = 'Backquote'; // the ` key: every letter is taken (ui.js, flight.js, career, missions)
const SYSTEM_NAMES = { SOLARIS: 'Solaris Prime', HELIOS: 'Helios Binary', PROXIMA: 'Proxima Crimson', CRONUS: 'Cronus Major', TALVAN: 'Talvan Expanse', CRYOS: 'Cryos Terminus', VULCAN: 'Vulcan Forge', AETHERIA: 'Aetheria Veil' };
const JOURNAL_SAVE_S = 10;
const SONG_HEAR_M = 40e3; // the beacon's tune plays on the cockpit speaker inside this range

function safeStorage(win) { try { const s = win.localStorage; s.getItem('x'); return s; } catch { return null; } }
const defOf = (id) => DISCOVERIES.find((d) => d.id === id);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export function createRuntime(S, win = window) {
  const doc = win.document, store = safeStorage(win);
  const read = (k) => { try { return store ? store.getItem(k) : null; } catch { return null; } };
  const write = (k, v) => { try { if (store) store.setItem(k, v); } catch { /* full or blocked */ } };

  // ---------------------------------------------------------------- saves (each keeps a copy of unreadable data)
  const rawP = read(L.DISCOVERY_KEY), loadP = L.deserializeProgress(rawP, DISCOVERIES);
  if (loadP.corrupt) { write(`${L.DISCOVERY_KEY}.corrupt`, String(rawP).slice(0, 200000)); console.warn('[discovery] progress save was unreadable; a copy was kept under', `${L.DISCOVERY_KEY}.corrupt`); }
  if (loadP.repaired.length) console.warn('[discovery] repaired progress fields:', loadP.repaired.join(', '));
  let P = loadP.progress;
  const rawJ = read(JOURNAL_KEY);
  let journal = deserializeJournal(rawJ);
  if (rawJ && !journalReadable(rawJ)) { write(`${JOURNAL_KEY}.corrupt`, String(rawJ).slice(0, 200000)); console.warn('[discovery] journal save was unreadable; a copy was kept under', `${JOURNAL_KEY}.corrupt`); }
  for (const [id, e] of Object.entries(P.entries)) for (let s = 0; s <= e.stage; s++) journal = recordDiscovery(journal, id, s, e.at[s] || 0); // keep the journal in step
  const tracker = createTracker(journal);
  const saveProgress = () => write(L.DISCOVERY_KEY, L.serializeProgress(P));
  const saveJournal = () => { flushTracker(tracker); write(JOURNAL_KEY, serializeJournal(tracker.journal)); tracker.dirty = false; };
  saveProgress();

  const ui = createDiscoveryUI(doc);
  const R = { sysGroup: null, sysId: null, sites: [], arrivedT: 0, scan: {}, scanState: {}, saveT: 0, payT: 0, now: 0, song: { next: 0, i: 0 } };

  // ---------------------------------------------------------------- campaign prerequisites and career
  function isDone(missionId) {
    try { if (S.missions && S.missions.progress && S.missions.progress.isDone(missionId)) return true; } catch { /* missions optional */ }
    try { const c = JSON.parse(read('stellaris.campaign.v1') || 'null'); if (c && Array.isArray(c.done) && c.done.includes(missionId)) return true; } catch { /* unreadable */ }
    try { const led = S.career && S.career.profile && S.career.profile.ledger; if (led && led[`mission:${missionId}`]) return true; } catch { /* career optional */ }
    return false;
  }
  const missionTitle = (id) => ({ m4: 'The Silent Beacon', m6: 'Ice Run', m8: 'Ashfall', m9: 'The Long Quiet' }[id] || id);
  function sensors() {
    try {
      const st = S.career && S.career.state; if (!st) return { fitted: false, range: 1, time: 1 };
      const mods = st.modules || [], tier = mods.includes('sensors-2') ? 2 : mods.includes('sensors-1') ? 1 : 0;
      return { fitted: tier > 0, range: tier === 2 ? 1.9 : tier === 1 ? 1.4 : 1, time: tier === 2 ? 0.55 : tier === 1 ? 0.75 : 1 };
    } catch { return { fitted: false, range: 1, time: 1 }; }
  }
  /** Pay every reached stage the career ledger has not paid. Returns the sums granted now per discovery id. */
  function payPending() {
    const granted = {};
    if (!S.career || typeof S.career.claim !== 'function') return granted;
    for (const c of L.pendingClaims(P, DISCOVERIES)) {
      const d = defOf(c.id);
      let r;
      try { r = S.career.claim(c.key, c.payout, `${d.title || d.id}${c.stage === L.lastStage(d) ? '' : ' (located)'}`); } catch (e) { console.warn('[discovery] claim failed', e); continue; }
      P = L.markPaid(P, c.key, r, Date.now());
      if (r && r.granted) { const g = granted[c.id] || (granted[c.id] = { credits: 0, xp: 0 }); g.credits += r.credits || 0; g.xp += r.xp || 0; }
    }
    saveProgress();
    return granted;
  }

  // ---------------------------------------------------------------- stage changes
  function reach(rec, stage) {
    const d = defOf(rec.site.id), t = Date.now();
    const res = L.advance(P, d, stage, t, isDone);
    if (!res.reached.length) return;
    P = res.progress;
    for (const s of res.reached) tracker.journal = recordDiscovery(tracker.journal, d.id, s, t, rec.site.story && s === L.lastStage(d) ? rec.site.story.join(' ') : undefined);
    tracker.dirty = true;
    saveProgress();
    const top = res.reached[res.reached.length - 1], paid = payPending()[d.id], site = rec.site;
    const reward = paid && (paid.credits || paid.xp) ? `+${paid.credits ? `${paid.credits} CR  +` : ''}${paid.xp} XP` : '';
    if (top === 0) {
      ui.message({ id: d.id, kicker: `${site.speaker} · ${SYSTEM_NAMES[site.sys]}`, title: site.marker.charAt(0) + site.marker.slice(1).toLowerCase(), body: [site.clue, 'Its bearing is marked on your HUD while you are in range.'], tone: 'nav', ms: 12000 });
      cue('radio');
    } else if (top === 1) {
      ui.message({ id: d.id, kicker: 'Located', title: d.title, body: site.found, reward, tone: 'caution', ms: 10000 });
      cue('uiClick');
    } else {
      const unlock = d.unlock ? `Unlocked: ${unlockName(d.unlock)}` : '';
      ui.message({ id: d.id, kicker: 'Discovery logged', title: d.title, body: site.story, reward: [reward, unlock].filter(Boolean).join('   ·   ') || 'Logged in your journal', tone: 'safe', ms: 20000 });
      try { if (S.audio && S.audio.playBeep) { S.audio.playBeep(988, 0.09, 'sine', 0.04); setTimeout(() => S.audio.playBeep(1319, 0.14, 'sine', 0.04), 120); } } catch { /* audio optional */ }
    }
    ui.refresh(model());
  }
  function cue(name) { try { if (S.audio && S.audio.cue) S.audio.cue(name); } catch { /* audio optional */ } }

  // ---------------------------------------------------------------- world
  function syncWorld() {
    const g = S.system;
    if (g === R.sysGroup) return;
    R.sysGroup = g; R.sysId = S.state.currentSystemId; R.sites = []; R.scan = {}; R.scanState = {}; R.arrivedT = 0;
    if (!g) return;
    R.sites = buildSites(S, g, R.sysId, (site) => L.isAvailable(defOf(site.id), isDone));
  }

  function flightSnapshot() {
    const st = S.state, fl = st.flight, f = fl && fl.frame;
    const flying = st.mode === 'flight' && (st.hsStage === 0 || st.hsStage >= 8) && !!(fl && fl.active && f);
    return { st, fl, f, flying };
  }

  function playSong(rec, shipPos, time) {
    if (!shipPos || dist(shipPos, rec.posSim()) > SONG_HEAR_M || !S.audio || !S.audio.playBeep) { R.song.next = time; R.song.i = 0; return; }
    if (time < R.song.next) return;
    const [semi, beats] = SONG[R.song.i], vol = 0.025 * Math.max(0.2, 1 - dist(shipPos, rec.posSim()) / SONG_HEAR_M);
    try { S.audio.playBeep(523.25 * Math.pow(2, semi / 12), beats * SONG_BEAT * 0.8, 'triangle', vol); } catch { /* audio optional */ }
    R.song.next = time + beats * SONG_BEAT;
    R.song.i = (R.song.i + 1) % SONG.length;
    if (R.song.i === 0) R.song.next += 3.5;
  }

  function update(dt, time) {
    R.now = time;
    syncWorld();
    const { st, fl, f, flying } = flightSnapshot();
    const shipPos = flying ? f.pos : null;
    for (const rec of R.sites) rec.update(time, dt, shipPos);
    if (flying && dt > 0) {
      R.arrivedT += dt;
      const sn = sensors(), fwd = L.forwardOf(f.q);
      for (const rec of R.sites) {
        const d = defOf(rec.site.id), site = rec.site, stage = L.stageOf(P, d.id);
        if (stage >= L.lastStage(d)) continue;
        const dBody = dist(shipPos, rec.bodyPos), dSite = dist(shipPos, rec.posSim());
        if (stage < 0 && (dBody < site.clueRange || (sn.fitted && R.arrivedT > 4))) reach(rec, 0);
        if (L.stageOf(P, d.id) < 1 && dSite < site.findRange) reach(rec, 1);
        if (L.stageOf(P, d.id) === 1) {
          const tgt = rec.scanSim(), range = site.scanRange * sn.range;
          const s = L.scanStep(R.scan[d.id] || 0, { dist: dist(shipPos, tgt), cosOff: L.cosToTarget(fwd, shipPos, tgt), range, coneDeg: site.coneDeg, seconds: site.scanSeconds * sn.time, dt });
          R.scan[d.id] = s.progress; R.scanState[d.id] = { ...s, range };
          if (s.progress >= 1) reach(rec, 2);
        }
        if (site.id === 'ring-hermit') playSong(rec, shipPos, time);
      }
    }
    // journal feed
    const sim = S.sim, T = fl && fl.telemetry, simBodies = sim && sim.bodies;
    let padName = null;
    try { const lp = S.landedPad && S.landedPad(); if (lp) padName = lp.name || lp.id || null; } catch { /* nav optional */ }
    const ev = stepTracker(tracker, {
      flying, sysId: st.currentSystemId, pos: shipPos, speed: T ? T.speedAbs : 0, landed: !!(T && T.landed), cruiseState: T ? T.cruiseState : 'IDLE',
      bodies: simBodies ? simBodies.map((b) => ({ name: b.name, kind: b.kind, pos: b.pos, radius: b.radius })) : [],
      touchdowns: sim && sim.state ? sim.state.touchdowns | 0 : null, report: sim ? sim.landingReport : null, padName,
      cameraMode: fl && fl.camera ? fl.camera.mode : null, dominantName: T ? T.dominantName : '', altitude: T ? T.altitude : null, now: Date.now(),
    }, dt);
    if (ev.length && ui.isOpen) ui.refresh(model());
    R.saveT += dt; R.payT += dt;
    if (R.saveT > JOURNAL_SAVE_S && tracker.dirty) { R.saveT = 0; saveJournal(); }
    if (R.payT > 5) { R.payT = 0; if (L.pendingClaims(P, DISCOVERIES).length) payPending(); }
  }

  function markers() {
    const { f, flying } = flightSnapshot();
    if (!flying) return [];
    const out = [], sn = sensors();
    for (const rec of R.sites) {
      const d = defOf(rec.site.id), stage = L.stageOf(P, d.id), site = rec.site;
      if (stage < 0 || stage >= L.lastStage(d)) continue;
      const p = stage === 1 ? rec.scanSim() : rec.posSim(), dm = dist(f.pos, p);
      if (stage === 0 && dm > site.signalRange && !sn.fitted) continue;
      const scan = stage === 1 ? (R.scanState[d.id] || { progress: R.scan[d.id] || 0, inRange: false, onTarget: false, range: site.scanRange * sn.range }) : null;
      out.push({ p, dist: dm, label: stage === 1 ? site.target : site.marker, kind: stage === 1 ? 'target' : 'signal', scan });
    }
    return out;
  }
  function hud(c, w, h, time) {
    try { if (!ui.isOpen) drawDiscoveryHud(c, w, h, S.camera, S.originShift, markers(), S.state.settings ? S.state.settings.hudMode : 'FLIGHT', time); }
    catch (e) { if (!R.hudWarned) { R.hudWarned = true; console.warn('[discovery] hud', e); } }
  }

  // ---------------------------------------------------------------- journal overlay and its key
  function model() {
    const live = {}, { f, flying } = flightSnapshot();
    for (const rec of R.sites) live[rec.site.id] = { distM: flying ? dist(f.pos, rec.scanSim()) : NaN };
    return { journal: flushTracker(tracker), progress: P, built: new Set(SITES.map((s) => s.id)), live, isDone, missionTitle };
  }
  let refreshTimer = 0;
  function open() { if (ui.isOpen) return; ui.open(model(), close); refreshTimer = win.setInterval(() => ui.refresh(model()), 1000); cue('uiClick'); }
  function close() { if (!ui.isOpen) return; ui.close(); win.clearInterval(refreshTimer); saveJournal(); cue('uiBack'); }
  const toggle = () => (ui.isOpen ? close() : open());
  const typing = () => { const a = doc.activeElement, t = a && a.tagName; return t === 'TEXTAREA' || t === 'SELECT' || (t === 'INPUT' && a.type !== 'button' && a.type !== 'checkbox' && a.type !== 'range') || (a && a.isContentEditable); };
  win.addEventListener('keydown', (e) => {
    if (e.code === JOURNAL_TOGGLE_CODE && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (typing()) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) toggle();
      return;
    }
    if (!ui.isOpen) return;
    if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
    if (e.code !== 'Tab' && !e.ctrlKey && !e.metaKey) e.stopImmediatePropagation(); // no flying while reading
  }, true);
  win.addEventListener('pagehide', () => { saveJournal(); saveProgress(); });
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) { saveJournal(); saveProgress(); } });

  S.hooks.update.push(update);
  S.hooks.hud.push(hud);
  syncWorld();
  if (L.pendingClaims(P, DISCOVERIES).length) payPending();

  return {
    key: JOURNAL_TOGGLE_CODE,
    open, close, toggle,
    get isOpen() { return ui.isOpen; },
    get progress() { return JSON.parse(L.serializeProgress(P)); },
    get journal() { return JSON.parse(serializeJournal(flushTracker(tracker))); },
    get unlocks() { return P.unlocks.slice(); },
    has: (flag) => P.unlocks.includes(flag),
    /** Built sites of the loaded system (sim metres, read-only copies) with their stage, ranges and scan progress. */
    get sites() {
      const { f, flying } = flightSnapshot();
      return R.sites.map((rec) => {
        const id = rec.site.id, pos = rec.posSim(), scan = rec.scanSim();
        return {
          id, title: defOf(id).title, sys: rec.site.sys, body: rec.bodyName, stage: L.stageOf(P, id), pos, scanPoint: scan,
          distM: flying ? dist(f.pos, scan) : null, scan: R.scan[id] || 0, visible: rec.root.visible,
          ranges: { clue: rec.site.clueRange, signal: rec.site.signalRange, find: rec.site.findRange, scan: rec.site.scanRange, seconds: rec.site.scanSeconds, coneDeg: rec.site.coneDeg },
        };
      });
    },
    catalogue: DISCOVERIES.map((d) => ({ id: d.id, title: d.title, sys: d.sys, needs: d.needs || null, built: SITES.some((s) => s.id === d.id) })),
    save() { saveProgress(); saveJournal(); },
    elements: ui.elements,
  };
}

function journalReadable(raw) {
  try { const d = JSON.parse(raw); return !!d && typeof d === 'object' && (d.version === 1 || d.version === 2); } catch { return false; }
}

function linkCss(doc) {
  if (doc.getElementById('discovery-css')) return;
  const l = doc.createElement('link'); l.id = 'discovery-css'; l.rel = 'stylesheet'; l.href = '/css/discovery.css';
  doc.head.appendChild(l);
}

/** Boot once STELLARIS is up (main.js may still be booting when this module runs). Idempotent. */
export function boot(win = window) {
  if (win.__discoveryBoot) return win.__discoveryBoot;
  win.__discoveryBoot = new Promise((resolve) => {
    let tries = 0;
    const tick = () => {
      const S = win.STELLARIS;
      if (S && S.hooks && S.state && win.document.body) {
        if (!S.discovery) {
          try { linkCss(win.document); S.discovery = createRuntime(S, win); } catch (e) { console.error('[discovery] failed to start; the game runs without it', e); S.discovery = null; }
        }
        resolve(S.discovery); return;
      }
      if (++tries < 600) setTimeout(tick, 100); else resolve(null);
    };
    tick();
  });
  return win.__discoveryBoot;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') boot(window);
