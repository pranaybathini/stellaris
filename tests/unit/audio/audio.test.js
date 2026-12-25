import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { FakeAudioContext } from './fake-audio-context.js';
import { CockpitAudio } from '../../../public/js/game/audio.js';
import { volumeToGain, readVolumes, createCooldowns, voiceFor, windLevel } from '../../../public/js/game/audio-mix.js';
import { createFlightWatcher } from '../../../public/js/game/audio-flight.js';
import { resolveRadio, radioDuration } from '../../../public/js/game/audio-radio.js';
import { CUE_NAMES } from '../../../public/js/game/audio-cues.js';

const CONTRACT_CUES = ['gearDown', 'gearUp', 'cruiseSpool', 'cruiseEngage', 'cruiseExit', 'warning', 'caution',
  'uiClick', 'uiBack', 'dock', 'touchdown', 'radio'];

function thrusters(over = {}) {
  return { main: 0, retro: 0, boost: false, pitchUp: 0, pitchDown: 0, yawLeft: 0, yawRight: 0, rollLeft: 0, rollRight: 0,
    strafeLeft: 0, strafeRight: 0, strafeUp: 0, strafeDown: 0, ...over };
}
function flight(over = {}) {
  const telemetry = { cruiseState: 'IDLE', cruiseSpool: 0, cruiseSpeed: 0, dynamicPressure: 0, landed: false, gearDeployed: true, ...(over.telemetry || {}) };
  const warnings = { overheat: false, lowFuel: false, hullCritical: false, massLocked: false, overshoot: false, obstruction: false,
    lowTWR: false, gearUp: false, entryHeat: false, impact: false, impactTime: Infinity, saturated: false, ...(over.warnings || {}) };
  return {
    active: true, sim: { params: { classId: over.classId || 'NOVA' } }, thrusters: thrusters(over.thrusters), telemetry, warnings,
    gear: { deployed: over.gear ?? true, t: 1 }, camera: { mode: over.camera || 'CHASE', fov: 60 },
  };
}
function ready() {
  const a = new CockpitAudio();
  a.bindState({ settings: { masterVolume: 1, musicVolume: 1, sfxVolume: 1 }, shipConfig: { shipClass: 'NOVA' } });
  a.init();
  return a;
}

beforeEach(() => { FakeAudioContext.instances.length = 0; vi.stubGlobal('AudioContext', FakeAudioContext); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('volume mapping', () => {
  it('maps 0..1 and percent to a squared gain, clamped', () => {
    expect(volumeToGain(1)).toBe(1);
    expect(volumeToGain(0)).toBe(0);
    expect(volumeToGain(0.5)).toBeCloseTo(0.25);
    expect(volumeToGain(50)).toBeCloseTo(0.25);
    expect(volumeToGain(-3)).toBe(0);
    expect(volumeToGain(undefined, 0.8)).toBeCloseTo(0.64);
    expect(volumeToGain('nope', 1)).toBe(1);
  });
  it('reads settings, with mute forcing master to zero', () => {
    expect(readVolumes(null)).toEqual({ master: 1, music: 1, sfx: 1, muted: false });
    const v = readVolumes({ masterVolume: 0.5, musicVolume: 0, sfxVolume: 1, muted: true });
    expect(v.master).toBe(0); expect(v.music).toBe(0); expect(v.sfx).toBe(1); expect(v.muted).toBe(true);
  });
  it('applies settings to the bus gains and follows live changes', () => {
    const a = ready();
    const st = a._state;
    st.settings = { masterVolume: 0.5, musicVolume: 0.2, sfxVolume: 0.8 };
    a.updateFlight(null, 0.016);
    expect(a.bus.master.gain.value).toBeCloseTo(0.25);
    expect(a.bus.music.gain.value).toBeCloseTo(0.04);
    expect(a.bus.sfx.gain.value).toBeCloseTo(0.64);
    st.settings.masterVolume = 100; // percent scale
    a.updateEngine(0, false, 0, 'hangar');
    expect(a.bus.master.gain.value).toBe(1);
  });
  it('mute via enabled=false silences master and keeps silence across settings sync', () => {
    const a = ready();
    a.enabled = false;
    expect(a.bus.master.gain.value).toBe(0);
    a._state.settings.masterVolume = 0.9;
    a.updateFlight(flight(), 0.016);
    expect(a.bus.master.gain.value).toBe(0);
    expect(a.cue('uiClick')).toBe(false);
    a.enabled = true;
    expect(a.bus.master.gain.value).toBeCloseTo(0.81);
  });
});

describe('cooldowns', () => {
  it('blocks repeats inside the gap and allows after it', () => {
    const cd = createCooldowns({ warning: 2.5 });
    expect(cd.ready('warning', 10)).toBe(true);
    expect(cd.ready('warning', 11)).toBe(false);
    expect(cd.ready('warning', 12.49)).toBe(false);
    expect(cd.ready('warning', 12.5)).toBe(true);
    expect(cd.ready('other', 12.5)).toBe(true);
  });
  it('a spammed cue plays once per cooldown window', () => {
    const a = ready(), c = a.ctx;
    let played = 0;
    for (let i = 0; i < 100; i++) { if (a.cue('warning')) played++; c.advance(0.05); } // 5 s of spam
    expect(played).toBe(2); // t=0 and t=2.5
    expect(a.cue('caution')).toBe(true);
    expect(a.cue('caution')).toBe(false);
  });
  it('every contract cue exists and plays on a running context', () => {
    const a = ready();
    expect(CUE_NAMES.sort()).toEqual([...CONTRACT_CUES].sort());
    for (const name of CONTRACT_CUES) { expect(a.cue(name)).toBe(true); a.ctx.advance(0.001); }
    expect(a.cue('noSuchCue')).toBe(false);
  });
  it('a held warning flag alerts once, re-arms only after it clears', () => {
    const w = createFlightWatcher();
    const on = flight({ warnings: { impact: true, lowFuel: true } }), off = flight();
    expect(w.update(on, 0).sort()).toEqual(['caution', 'warning']);
    for (let t = 0.1; t < 20; t += 0.1) expect(w.update(on, t)).toEqual([]);
    expect(w.update(off, 20)).toEqual([]);
    expect(w.update(on, 20.5)).toEqual([]); // cleared for only 0.5 s: no re-alert
    expect(w.update(off, 21)).toEqual([]);
    expect(w.update(off, 23)).toEqual([]);
    expect(w.update(on, 23.1)).toEqual(['warning', 'caution']);
  });
  it('derives gear, touchdown and cruise cues from transitions, not the first frame', () => {
    const w = createFlightWatcher();
    expect(w.update(flight({ gear: false, telemetry: { landed: true, cruiseState: 'CRUISING' } }), 0)).toEqual([]);
    expect(w.update(flight({ gear: true }), 0.1)).toEqual(['gearDown', 'cruiseExit']);
    expect(w.update(flight({ gear: true, telemetry: { landed: true } }), 0.2)).toEqual(['touchdown']);
    expect(w.update(flight({ telemetry: { cruiseState: 'SPOOLING', cruiseSpool: 0.5 } }), 0.3)).toEqual([]);
    expect(w.update(flight({ telemetry: { cruiseState: 'CRUISING' } }), 0.4)).toEqual(['cruiseEngage']);
    expect(w.update(flight({ gear: false, telemetry: { cruiseState: 'CRUISING' } }), 0.5)).toEqual(['gearUp']);
  });
});

describe('null safety and gating', () => {
  it('every API is a no-op before init and with no AudioContext', () => {
    vi.stubGlobal('AudioContext', undefined);
    const a = new CockpitAudio();
    expect(() => {
      a.updateFlight(null, 0.016); a.updateFlight(undefined, 0.016); a.updateFlight({ active: false }, 0.016);
      a.updateFlight(flight(), 0.016); a.updateFlight({ active: true }, NaN);
      a.updateEngine(0.5, true, 0, 'flight'); a.impact(0.5); a.playBeep(); a.playHyperSweep(true);
      a.init();
    }).not.toThrow();
    expect(a.ctx).toBe(null);
    expect(a.cue('warning')).toBe(false);
    expect(a.debug().context).toBe('none');
  });
  it('radio returns text even when silent, and null for unknown or unfillable lines', () => {
    const a = new CockpitAudio();
    expect(a.radio('atc_landing:0', { callsign: 'Kite 7', pad: 3, windDir: 'west', wind: 12 })).toBe('Kite 7, Azure Tower. Pad 3 is yours. Wind west at 12 knots.');
    expect(a.radio('atc_landing:0', { callsign: 'Kite 7' })).toBe(null);
    expect(a.radio('nope:3')).toBe(null);
    expect(a.radio(null)).toBe(null);
    expect(a.radio({ text: 'Picked line', speaker: 'TRAFFIC' })).toBe('Picked line');
  });
  it('tolerates a partial flight object (no thrusters, telemetry, camera, sim)', () => {
    const a = ready();
    expect(() => { a.updateFlight({ active: true }, 0.016); a.updateFlight({ active: true, frame: {} }, 0.016); }).not.toThrow();
    expect(a.layers).not.toBe(null);
  });
  it('does not create a context before a user gesture when the activation API says none happened', () => {
    vi.stubGlobal('navigator', { userActivation: { isActive: false, hasBeenActive: false } });
    const a = new CockpitAudio();
    a.init();
    expect(a.ctx).toBe(null);
    expect(FakeAudioContext.instances.length).toBe(0);
    vi.stubGlobal('navigator', { userActivation: { isActive: true, hasBeenActive: true } });
    a.init();
    expect(a.ctx).toBeInstanceOf(FakeAudioContext);
  });
});

describe('flight layers', () => {
  it('builds layers once on the first active frame and silences them when flight ends', () => {
    const a = ready();
    a.updateFlight(null, 0.016);
    expect(a.layers).toBe(null);
    a.updateFlight(flight({ thrusters: { main: 1 } }), 0.016);
    const total = a.debug().totalNodes;
    expect(a.layers.gains.humGain.gain.value).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) a.updateFlight(flight({ thrusters: { main: 1 } }), 0.016);
    expect(a.debug().totalNodes).toBe(total); // no per-frame node churn without RCS
    a.updateFlight({ active: false }, 0.016);
    for (const g of Object.values(a.layers.gains)) expect(g.gain.value).toBe(0);
  });
  it('voices Titan deeper than Wraith, and Wraith gets the whine', () => {
    expect(voiceFor('TITAN').base).toBeLessThan(voiceFor('NOVA').base);
    expect(voiceFor('WRAITH').base).toBeGreaterThan(voiceFor('NOVA').base);
    expect(voiceFor('wraith').whineLevel).toBeGreaterThan(0);
    expect(voiceFor('TITAN').whineLevel).toBe(0);
    expect(voiceFor('???')).toBe(voiceFor('NOVA'));
    const t = ready(), w = ready();
    t.updateFlight(flight({ classId: 'TITAN', thrusters: { main: 0.5 } }), 0.016);
    w.updateFlight(flight({ classId: 'WRAITH', thrusters: { main: 0.5 } }), 0.016);
    expect(t.layers.gains.humGain.gain.value).toBeGreaterThan(0);
    const freq = (a) => a.ctx.nodes.find((n) => n.kind === 'oscillator' && n.type === 'sawtooth' && n.frequency.events.some((e) => e.type === 'target')).frequency.value;
    expect(freq(t)).toBeLessThan(freq(w));
  });
  it('rate-limits RCS puffs per channel and overall', () => {
    const a = ready(), c = a.ctx;
    const allOn = { pitchUp: 1, pitchDown: 1, yawLeft: 1, yawRight: 1, rollLeft: 1, rollRight: 1, strafeLeft: 1, strafeRight: 1, strafeUp: 1, strafeDown: 1 };
    for (let i = 0; i < 120; i++) { a.updateFlight(flight({ thrusters: allOn }), 1 / 60); c.advance(1 / 60); } // 2 s
    const puffs = a.layers.puffs;
    expect(puffs).toBeGreaterThan(10);
    expect(puffs).toBeLessThanOrEqual(4 + 14 * 2 + 1); // token bucket: burst 4 + 14/s
    const b = ready();
    for (let i = 0; i < 60; i++) { b.updateFlight(flight({ thrusters: { yawLeft: 1 } }), 1 / 60); b.ctx.advance(1 / 60); } // 1 s, one channel
    expect(b.layers.puffs).toBeGreaterThanOrEqual(5);
    expect(b.layers.puffs).toBeLessThanOrEqual(10);
    expect(b.debug().liveVoices).toBeLessThan(5); // ended puffs are released
  });
  it('cockpit camera muffles the flight bus; chase opens it', () => {
    const a = ready();
    a.updateFlight(flight({ camera: 'COCKPIT' }), 0.016);
    expect(a.bus.cockpit.frequency.value).toBeLessThan(2000);
    a.updateFlight(flight({ camera: 'CHASE' }), 0.016);
    expect(a.bus.cockpit.frequency.value).toBeGreaterThan(10000);
  });
  it('wind follows dynamic pressure; cruise drive replaces most of the main hum', () => {
    expect(windLevel(0)).toBe(0);
    expect(windLevel(10)).toBe(0);
    expect(windLevel(30000)).toBeGreaterThan(0.95);
    const a = ready();
    a.updateFlight(flight({ telemetry: { dynamicPressure: 8000 } }), 0.016);
    expect(a.layers.gains.windGain.gain.value).toBeGreaterThan(0.1);
    a.updateFlight(flight({ thrusters: { main: 1 } }), 0.016);
    const hum = a.layers.gains.humGain.gain.value;
    a.updateFlight(flight({ thrusters: { main: 1 }, telemetry: { cruiseState: 'CRUISING', cruiseSpeed: 3e6 } }), 0.016);
    expect(a.layers.gains.driveGain.gain.value).toBeGreaterThan(0);
    expect(a.layers.gains.humGain.gain.value).toBeLessThan(hum);
    a.updateFlight(flight({ telemetry: { cruiseState: 'SPOOLING', cruiseSpool: 0.6 } }), 0.016);
    expect(a.layers.gains.spoolGain.gain.value).toBeGreaterThan(0);
  });
  it('flight drive takes the legacy engine voice down while active', () => {
    const a = ready();
    a.updateEngine(1, false, 0, 'flight');
    expect(a.engineGain.gain.value).toBeGreaterThan(0.05);
    a.updateFlight(flight(), 0.016);
    a.updateEngine(1, false, 0, 'flight');
    expect(a.engineGain.gain.value).toBe(0);
  });
  it('never schedules an exponential ramp to zero (WebAudio throws on that)', () => {
    const a = ready();
    for (const name of CONTRACT_CUES) { a.cue(name); a.ctx.advance(0.001); }
    a.radio('traffic:5'); a.impact(0.3); a.playBeep(); a.playHyperSweep(false);
    expect(a.debug().cuesPlayed).toBe(CONTRACT_CUES.length);
  });
});

describe('radio', () => {
  it('resolves picker keys, categories and objects', () => {
    expect(resolveRadio('traffic:5')).toMatchObject({ key: 'traffic:5', speaker: 'TRAFFIC', speakerName: 'Traffic' });
    const picked = resolveRadio('ambient', { body: 'Thalassa', base: 'Azure', station: 'Kestrel' });
    expect(picked && picked.key.startsWith('ambient:')).toBe(true);
    expect(radioDuration('')).toBe(1.2);
    expect(radioDuration('x'.repeat(1000))).toBe(6);
  });
  it('plays chirp + static, and a new line interrupts the old one', () => {
    const a = ready();
    const before = a.debug().totalNodes;
    expect(a.radio('traffic:5')).toMatch(/Courier skiff/);
    expect(a.debug().totalNodes).toBeGreaterThan(before);
    const first = a._radio;
    const stop = vi.spyOn(first, 'stop');
    a.ctx.advance(0.5);
    a.radio('weather:3');
    expect(stop).toHaveBeenCalled();
    expect(a.debug().cuesPlayed).toBe(0); // radio lines are not counted as cues
  });
});
