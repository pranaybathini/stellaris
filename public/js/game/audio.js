// Web Audio cockpit synthesiser (CockpitAudio). Procedural only: no audio files.
//
// Graph: destination <- limiter <- master <- { sfx <- { flight <- cockpit lowpass, cues, radio }, music }.
// The AudioContext is created only after a user gesture, suspended while the tab is hidden, and silent when muted.
// Legacy API kept: init(), enabled, impact(sev), updateEngine(...), playBeep(...), playHyperSweep(rising).
// New API: updateFlight(flight, dt), cue(name), radio(lineId, ctx), bindState(state), applySettings(s), debug().
import { createFactory, createCooldowns, readVolumes } from './audio-mix.js';
import { CUES, CUE_COOLDOWNS } from './audio-cues.js';
import { createFlightLayers, createFlightWatcher } from './audio-flight.js';
import { resolveRadio, playRadioBed } from './audio-radio.js';

const MAX_VOICES = 48;           // one-shots beyond this are dropped (alerts excepted)
const COCKPIT_CUTOFF = 1500;     // Hz: hull and canopy muffle the outside world
const EXTERIOR_CUTOFF = 18000;
const ALERTS = new Set(['warning', 'caution']);

export class CockpitAudio {
  constructor() {
    this.ctx = null;
    this._enabled = true;
    this.engineOsc = null;
    this.engineGain = null;
    this.subOsc = null;
    this.f = null;               // node factory (counts nodes)
    this.bus = null;             // { master, sfx, music, flight, cockpit, cues, radio }
    this.layers = null;          // flight layers, built on the first active flight frame
    this.watcher = createFlightWatcher();
    this.cooldowns = createCooldowns(CUE_COOLDOWNS);
    this._state = null;
    this._vol = readVolumes(null);
    this._volKey = '';
    this._gesture = false;
    this._attached = false;
    this._clock = 0;             // seconds, advances with dt even before a context exists
    this._flightUntil = -1;      // ctx time until which updateFlight owns the engine sound
    this._radio = null;
    this._lastCues = [];
    this._cueCount = 0;
  }

  get enabled() { return this._enabled; }
  set enabled(v) {
    this._enabled = !!v;
    this._applyMaster(0.05);
    if (!this.ctx) return;
    if (this._enabled) { if (!this._hidden()) this.ctx.resume?.().catch?.(() => {}); }
    else setTimeout(() => { if (!this._enabled && this.ctx) this.ctx.suspend?.().catch?.(() => {}); }, 150);
  }

  /** Give audio the game state so it can read settings and the ship class (falls back to window.STELLARIS.state). */
  bindState(state) { this._state = state || null; return this; }

  setMuted(m) { this.enabled = !m; }

  init() {
    this._attach();
    if (this.ctx) { this._resumeIfAllowed(); return; }
    if (!this._gestureOk()) return; // the first gesture listener calls init() again
    try {
      const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this._build();
      if (this._hidden()) this.ctx.suspend?.().catch?.(() => {});
    } catch (e) {
      this.ctx = null; // audio blocked or unsupported
    }
  }

  _build() {
    const f = this.f = createFactory(this.ctx), c = this.ctx;
    const master = f.gain(0), sfx = f.gain(1), music = f.gain(1), flight = f.gain(1), cues = f.gain(1), radio = f.gain(1);
    const cockpit = f.filter('lowpass', EXTERIOR_CUTOFF, 0.5);
    let tail = master;
    if (c.createDynamicsCompressor) {
      const lim = c.createDynamicsCompressor(); f.stats.created.compressor = 1; f.stats.total++;
      lim.threshold.value = -6; lim.knee.value = 6; lim.ratio.value = 12; lim.attack.value = 0.003; lim.release.value = 0.2;
      master.connect(lim); tail = lim;
    }
    tail.connect(c.destination);
    sfx.connect(master); music.connect(master);
    flight.connect(cockpit); cockpit.connect(sfx); cues.connect(sfx); radio.connect(sfx);
    this.bus = { master, sfx, music, flight, cockpit, cues, radio };

    // Legacy hangar / hyperspace engine voice.
    this.engineOsc = f.osc('sawtooth', 55);
    this.subOsc = f.osc('sine', 38);
    const lp = f.filter('lowpass', 180, 0.7);
    this.engineGain = f.gain(0);
    this.engineOsc.connect(lp); this.subOsc.connect(lp); lp.connect(this.engineGain); this.engineGain.connect(flight);
    this.engineOsc.start(); this.subOsc.start();
    this._volKey = '';
    this._syncSettings();
    this._applyMaster(0.02);
  }

  // ---- lifecycle helpers ----
  _attach() {
    if (this._attached || typeof window === 'undefined' || !window.addEventListener) return;
    this._attached = true;
    const onGesture = () => {
      this._gesture = true;
      if (this._enabled) this.init();
      if (this.ctx) { ['pointerdown', 'keydown', 'touchend', 'mousedown'].forEach((e) => window.removeEventListener(e, onGesture, true)); }
    };
    ['pointerdown', 'keydown', 'touchend', 'mousedown'].forEach((e) => window.addEventListener(e, onGesture, true));
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx) return;
        if (document.hidden) this.ctx.suspend?.().catch?.(() => {});
        else this._resumeIfAllowed();
      });
    }
  }
  _gestureOk() {
    if (this._gesture) return true;
    const ua = globalThis.navigator && globalThis.navigator.userActivation;
    if (ua) return !!(ua.isActive || ua.hasBeenActive);
    return true; // no activation API: trust callers, which only call init() from input handlers
  }
  _hidden() { return typeof document !== 'undefined' && !!document.hidden; }
  _resumeIfAllowed() {
    if (this.ctx && this._enabled && !this._hidden() && this.ctx.state === 'suspended') this.ctx.resume?.().catch?.(() => {});
  }
  _running() { return !!(this.ctx && this._enabled && this.ctx.state === 'running'); }
  _now() { return this.ctx ? this.ctx.currentTime : this._clock; }

  // ---- settings ----
  _settings() {
    const st = this._state || (globalThis.STELLARIS && globalThis.STELLARIS.state) || null;
    return st ? st.settings : null;
  }
  _syncSettings() { this.applySettings(this._settings()); }
  applySettings(settings) {
    const v = readVolumes(settings);
    const key = `${v.master}|${v.music}|${v.sfx}|${v.muted}`;
    if (key === this._volKey) return;
    this._volKey = key; this._vol = v;
    if (!this.bus) return;
    const t = this.ctx.currentTime;
    this.bus.sfx.gain.setTargetAtTime(v.sfx, t, 0.05);
    this.bus.music.gain.setTargetAtTime(v.music, t, 0.05);
    this._applyMaster(0.05);
  }
  _applyMaster(tc) {
    if (!this.bus) return;
    this.bus.master.gain.setTargetAtTime(this._enabled ? this._vol.master : 0, this.ctx.currentTime, tc);
  }

  // ---- flight ----
  /** Call every frame with state.flight (may be null or inactive). */
  updateFlight(flight, dt) {
    this._attach();
    this._clock += Number(dt) > 0 ? Number(dt) : 0;
    const now = this._now();
    const cues = this.watcher.update(flight, now);
    if (!this.ctx) return;
    this._syncSettings();
    const active = !!(flight && flight.active);
    if (active && !this.layers) this.layers = createFlightLayers(this.f, this.bus.flight);
    if (this.layers) {
      const sc = this._state || (globalThis.STELLARIS && globalThis.STELLARIS.state);
      this.layers.update(flight, dt, now, { classId: sc && sc.shipConfig && sc.shipConfig.shipClass });
    }
    if (active) {
      this._flightUntil = now + 0.3;
      const cockpit = !!(flight.camera && flight.camera.mode === 'COCKPIT');
      this.bus.cockpit.frequency.setTargetAtTime(cockpit ? COCKPIT_CUTOFF : EXTERIOR_CUTOFF, now, 0.08);
    }
    for (const c of cues) this.cue(c);
  }

  /** One-shot by name (see CUE_COOLDOWNS). Returns true if it played. Repeats inside the cooldown are dropped. */
  cue(name) {
    const fn = CUES[name];
    if (!fn || !this._running()) return false;
    if (this.f.stats.voices >= MAX_VOICES && !ALERTS.has(name)) return false;
    const now = this.ctx.currentTime;
    if (!this.cooldowns.ready(name, now)) return false;
    try { fn(this.f, this.bus.cues, now); } catch (e) { return false; }
    this._cueCount++;
    this._lastCues.push(name); if (this._lastCues.length > 8) this._lastCues.shift();
    return true;
  }

  /**
   * Radio line: returns its text for the UI (or null for an unknown or unfillable line) and plays the comms
   * chirp and static bed. lineId: 'atc_landing:0', a category name, or a picked line object. ctx fills {placeholders}.
   */
  radio(lineId, ctx = {}) {
    const line = resolveRadio(lineId, ctx);
    if (!line) return null;
    if (this._running() && this.cooldowns.ready('radio', this.ctx.currentTime)) {
      const now = this.ctx.currentTime;
      if (this._radio && this._radio.end > now) this._radio.stop(now);
      try { this._radio = playRadioBed(this.f, this.bus.radio, now + 0.01, line.text, line.speaker); } catch (e) { this._radio = null; }
    }
    return line.text;
  }

  /** Diagnostics: node counts, live voices, bus gains. Read-only. */
  debug() {
    const s = this.f ? this.f.stats : { created: {}, total: 0, voices: 0, voicesStarted: 0 };
    return {
      context: this.ctx ? this.ctx.state : 'none',
      enabled: this._enabled, gesture: this._gesture,
      nodesCreated: { ...s.created }, totalNodes: s.total, liveVoices: s.voices, voicesStarted: s.voicesStarted,
      flightLayers: !!this.layers, rcsPuffs: this.layers ? this.layers.puffs : 0,
      volumes: { ...this._vol }, cuesPlayed: this._cueCount, lastCues: this._lastCues.slice(),
    };
  }

  // ---- legacy API ----
  impact(sev) {
    if (!this._running()) return;
    try {
      const c = this.ctx, t = c.currentTime, o = this.f.osc('triangle', 90), g = this.f.gain(0);
      o.frequency.setValueAtTime(90 + 60 * (1 - sev), t); o.frequency.exponentialRampToValueAtTime(28, t + 0.35);
      g.gain.setValueAtTime(0.25 + 0.35 * sev, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
      o.connect(g); g.connect(this.bus.flight); this.f.voice(o, t + 0.42);
    } catch (e) {}
  }

  updateEngine(throttleRatio, isBoosting, hyperIntensity, activeMode) {
    this._attach();
    if (!this.ctx) return;
    if (!this._enabled) { this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1); return; }
    this._resumeIfAllowed();
    this._syncSettings();
    const now = this.ctx.currentTime;
    const hyper = Number(hyperIntensity) || 0, thr = Number(throttleRatio) || 0;
    const baseFreq = 46 + thr * 68 + (isBoosting ? 38 : 0) + hyper * 140;
    let vol = (activeMode === 'flight' || activeMode === 'hyperspace' || hyper > 0)
      ? Math.min(0.14, 0.025 + thr * 0.05 + hyper * 0.06)
      : 0.012;
    if (now < this._flightUntil) vol = Math.min(0.14, hyper * 0.08); // updateFlight owns the engine; keep only the jump roar
    this.engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.08);
    this.subOsc.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.08);
    this.engineGain.gain.setTargetAtTime(vol, now, 0.1);
  }

  playBeep(freq = 880, dur = 0.07, type = 'sine', vol = 0.05) {
    if (!this._running()) return;
    try {
      const now = this.ctx.currentTime, osc = this.f.osc(type, freq), g = this.f.gain(0);
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g); g.connect(this.bus.cues);
      this.f.voice(osc, now + dur);
    } catch (e) {}
  }

  playHyperSweep(rising = true) {
    if (!this._running()) return;
    try {
      const now = this.ctx.currentTime, osc = this.f.osc('triangle', rising ? 90 : 520), g = this.f.gain(0);
      osc.frequency.setValueAtTime(rising ? 90 : 520, now);
      osc.frequency.exponentialRampToValueAtTime(rising ? 640 : 65, now + 1.4);
      g.gain.setValueAtTime(0.08, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 1.5);
      osc.connect(g); g.connect(this.bus.cues);
      this.f.voice(osc, now + 1.5);
    } catch (e) {}
  }
}
