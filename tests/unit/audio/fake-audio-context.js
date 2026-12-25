// Minimal fake WebAudio for unit tests: records nodes, connections and scheduled parameter values.
// currentTime is set by the test; nothing is rendered.

class FakeParam {
  constructor(v = 0) { this.value = v; this.events = []; }
  _ev(type, v, t, extra) { this.events.push({ type, v, t, extra }); return this; }
  setValueAtTime(v, t) { this.value = v; return this._ev('set', v, t); }
  linearRampToValueAtTime(v, t) { this.value = v; return this._ev('linear', v, t); }
  exponentialRampToValueAtTime(v, t) {
    if (!(v > 0)) throw new RangeError('exponential ramp target must be positive');
    this.value = v; return this._ev('exp', v, t);
  }
  setTargetAtTime(v, t, tc) { this.value = v; return this._ev('target', v, t, tc); }
  cancelScheduledValues(t) { return this._ev('cancel', null, t); }
}

class FakeNode {
  constructor(ctx, kind) { this.ctx = ctx; this.kind = kind; this.outputs = []; ctx.nodes.push(this); }
  connect(n) { this.outputs.push(n); return n; }
  disconnect() { this.outputs = []; }
}

class FakeSource extends FakeNode {
  constructor(ctx, kind) { super(ctx, kind); this.started = null; this.stopped = null; this.onended = null; }
  start(t = 0, offset = 0) { if (this.started != null) throw new Error('start twice'); this.started = t; this.offset = offset; }
  stop(t = 0) { this.stopped = t; this.ctx.pendingEnds.push(this); }
}

export class FakeAudioContext {
  constructor() {
    this.nodes = []; this.pendingEnds = []; this.currentTime = 0; this.sampleRate = 8000;
    this.state = 'running';
    this.destination = new FakeNode(this, 'destination');
    FakeAudioContext.instances.push(this);
  }
  createGain() { const n = new FakeNode(this, 'gain'); n.gain = new FakeParam(1); return n; }
  createOscillator() { const n = new FakeSource(this, 'oscillator'); n.type = 'sine'; n.frequency = new FakeParam(440); n.detune = new FakeParam(0); return n; }
  createBiquadFilter() { const n = new FakeNode(this, 'biquad'); n.type = 'lowpass'; n.frequency = new FakeParam(350); n.Q = new FakeParam(1); n.gain = new FakeParam(0); return n; }
  createBufferSource() { const n = new FakeSource(this, 'bufferSource'); n.buffer = null; n.loop = false; return n; }
  createBuffer(ch, len, rate) { const data = new Float32Array(len); return { numberOfChannels: ch, length: len, sampleRate: rate, getChannelData: () => data }; }
  createDynamicsCompressor() {
    const n = new FakeNode(this, 'compressor');
    for (const k of ['threshold', 'knee', 'ratio', 'attack', 'release']) n[k] = new FakeParam(0);
    return n;
  }
  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  /** Advance the clock and fire onended for sources whose stop time has passed. */
  advance(dt) {
    this.currentTime += dt;
    const due = this.pendingEnds.filter((s) => s.stopped <= this.currentTime);
    this.pendingEnds = this.pendingEnds.filter((s) => s.stopped > this.currentTime);
    for (const s of due) s.onended?.();
  }
  count(kind) { return this.nodes.filter((n) => n.kind === kind).length; }
}
FakeAudioContext.instances = [];
