// Procedural audio. The engine drone and beeps are the original CockpitAudio; weapons, impacts and
// explosions are new, all synthesized so the game ships with no audio files.

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.master = null;
    this.noise = null;
    this.lastLaser = 0;
    this.volume = 0.8;
  }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const c = this.ctx = new AC();
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -16; comp.ratio.value = 4;
      this.master = c.createGain();
      this.master.gain.value = this.enabled ? this.volume : 0;
      this.master.connect(comp); comp.connect(c.destination);

      // Engine drone (original CockpitAudio): sawtooth + sub sine through a low-pass.
      this.engineOsc = c.createOscillator(); this.engineOsc.type = 'sawtooth'; this.engineOsc.frequency.value = 55;
      this.subOsc = c.createOscillator(); this.subOsc.type = 'sine'; this.subOsc.frequency.value = 38;
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 180;
      this.engineGain = c.createGain(); this.engineGain.gain.value = 0;
      this.engineOsc.connect(f); this.subOsc.connect(f); f.connect(this.engineGain); this.engineGain.connect(this.master);
      this.engineOsc.start(); this.subOsc.start();

      const len = c.sampleRate;
      this.noise = c.createBuffer(1, len, c.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } catch { this.ctx = null; }
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.master) this.master.gain.setTargetAtTime(on ? this.volume : 0, this.ctx.currentTime, 0.05);
  }

  get ok() { return this.ctx && this.enabled && this.ctx.state === 'running'; }

  engine(throttle, boosting, hyper, active) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const base = 46 + throttle * 68 + (boosting ? 38 : 0) + hyper * 140;
    const vol = active ? Math.min(0.14, 0.025 + throttle * 0.05 + hyper * 0.06) : 0.012;
    this.engineOsc.frequency.setTargetAtTime(base, now, 0.08);
    this.subOsc.frequency.setTargetAtTime(base * 0.5, now, 0.08);
    this.engineGain.gain.setTargetAtTime(vol, now, 0.1);
  }

  _env(node, t, peak, dur) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    node.connect(g); g.connect(this.master);
    return g;
  }

  _noise(t, dur, filterType, freq, peak, q = 0.8) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.6 + Math.random() * 0.5;
    const f = this.ctx.createBiquadFilter(); f.type = filterType; f.frequency.value = freq; f.Q.value = q;
    src.connect(f);
    this._env(f, t, peak, dur);
    src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.05);
    return f;
  }

  beep(freq = 880, dur = 0.07, type = 'sine', vol = 0.05) {
    if (!this.ok) return;
    const t = this.ctx.currentTime, o = this.ctx.createOscillator();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    this._env(o, t, vol, dur);
    o.start(t); o.stop(t + dur + 0.02);
  }

  /** Player or enemy laser. `pan` is -1..1, `dist` attenuates far shots. */
  laser(enemy = false, dist = 0) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    if (!enemy && t - this.lastLaser < 0.03) return;
    if (!enemy) this.lastLaser = t;
    const vol = (enemy ? 0.05 : 0.07) / (1 + dist / 120);
    if (vol < 0.004) return;
    const o = this.ctx.createOscillator();
    o.type = enemy ? 'sawtooth' : 'square';
    const f0 = enemy ? 620 : 1450 + Math.random() * 120;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(enemy ? 140 : 260, t + 0.11);
    const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = enemy ? 1800 : 3600;
    o.connect(f);
    this._env(f, t, vol, 0.13);
    o.start(t); o.stop(t + 0.15);
  }

  missile() {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    this._noise(t, 0.7, 'bandpass', 900, 0.16, 0.6);
    const o = this.ctx.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(70, t + 0.5);
    this._env(o, t, 0.08, 0.55); o.start(t); o.stop(t + 0.6);
  }

  hit(shield = false) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    if (shield) {
      const o = this.ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(420, t); o.frequency.exponentialRampToValueAtTime(900, t + 0.12);
      this._env(o, t, 0.08, 0.18); o.start(t); o.stop(t + 0.2);
    } else {
      this._noise(t, 0.18, 'lowpass', 1400, 0.2);
    }
  }

  /** Bigger `size` means a deeper, longer boom. */
  explosion(size = 1, dist = 0) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    const att = 1 / (1 + dist / 260);
    const vol = Math.min(0.55, 0.22 * Math.sqrt(size)) * att;
    if (vol < 0.01) return;
    const dur = 0.6 + 0.5 * Math.min(size, 4);
    this._noise(t, dur, 'lowpass', 700 / Math.sqrt(size) + 120, vol);
    const o = this.ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(110 / Math.sqrt(size) + 30, t); o.frequency.exponentialRampToValueAtTime(24, t + dur);
    this._env(o, t, vol * 0.9, dur); o.start(t); o.stop(t + dur + 0.05);
  }

  impact(sev) {
    if (!this.ok) return;
    const t = this.ctx.currentTime, o = this.ctx.createOscillator();
    o.type = 'triangle'; o.frequency.setValueAtTime(90 + 60 * (1 - sev), t); o.frequency.exponentialRampToValueAtTime(28, t + 0.35);
    this._env(o, t, 0.25 + 0.35 * sev, 0.4); o.start(t); o.stop(t + 0.42);
  }

  lockTone(locked) {
    if (locked) this.beep(1320, 0.09, 'square', 0.035);
    else this.beep(880, 0.04, 'square', 0.02);
  }

  warning() { this.beep(520, 0.16, 'square', 0.04); }

  pickup() {
    this.beep(660, 0.08, 'sine', 0.06);
    setTimeout(() => this.beep(990, 0.12, 'sine', 0.06), 70);
  }

  hyperSweep(rising = true) {
    if (!this.ok) return;
    const t = this.ctx.currentTime, o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(rising ? 90 : 520, t);
    o.frequency.exponentialRampToValueAtTime(rising ? 640 : 65, t + 1.4);
    this._env(o, t, 0.08, 1.5); o.start(t); o.stop(t + 1.5);
  }

  click() { this.beep(1200, 0.03, 'sine', 0.03); }
}
