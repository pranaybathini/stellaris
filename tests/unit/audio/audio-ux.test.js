import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { FakeAudioContext } from './fake-audio-context.js';
import { CockpitAudio } from '../../../public/js/game/audio.js';
import { createFlightWatcher } from '../../../public/js/game/audio-flight.js';

const flight = (over = {}) => ({
  active: true, sim: { params: { classId: 'NOVA' } },
  thrusters: { main: 0, retro: 0, boost: false, ...(over.thrusters || {}) },
  telemetry: { cruiseState: 'IDLE', cruiseSpool: 0, cruiseSpeed: 0, dynamicPressure: 0, landed: false, gearDeployed: true, ...(over.telemetry || {}) },
  warnings: { impact: false, impactTime: Infinity, ...(over.warnings || {}) },
  gear: { deployed: true, t: 1 }, camera: { mode: 'CHASE', fov: 60 },
});
function ready() {
  const a = new CockpitAudio();
  a.bindState({ settings: { masterVolume: 1, musicVolume: 1, sfxVolume: 1 }, shipConfig: { shipClass: 'NOVA' } });
  a.init();
  return a;
}
beforeEach(() => { FakeAudioContext.instances.length = 0; vi.stubGlobal('AudioContext', FakeAudioContext); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('flight audio is driven every frame', () => {
  it('an inactive frame after an active one fades the flight layers to silence', () => {
    const a = ready();
    a.updateFlight(flight({ thrusters: { main: 1 }, telemetry: { dynamicPressure: 9000 } }), 0.016);
    expect(a.layers.gains.windGain.gain.value).toBeGreaterThan(0.05);
    a.updateFlight({ active: false }, 0.016);
    a.ctx.advance(2);
    for (const k of Object.keys(a.layers.gains)) expect(a.layers.gains[k].gain.value).toBeLessThan(1e-3);
    // repeated inactive frames do not keep rescheduling ramps, and a new active frame wakes the layers again
    expect(() => { for (let i = 0; i < 5; i++) a.updateFlight(null, 0.016); }).not.toThrow();
    a.updateFlight(flight({ telemetry: { dynamicPressure: 9000 } }), 0.016);
    expect(a.layers.gains.windGain.gain.value).toBeGreaterThan(0.05);
  });
  it('the watcher is the single source of transition cues: each edge fires once', () => {
    const w = createFlightWatcher();
    const seq = [
      flight(), flight({ telemetry: { cruiseState: 'SPOOLING', cruiseSpool: 0.3 } }), flight({ telemetry: { cruiseState: 'CRUISING' } }),
      flight({ telemetry: { cruiseState: 'CRUISING' } }), flight({ telemetry: { cruiseState: 'IDLE' } }),
    ];
    const cues = seq.flatMap((f, i) => w.update(f, i * 0.1));
    expect(cues.filter((c) => c === 'cruiseEngage')).toHaveLength(1);
    expect(cues.filter((c) => c === 'cruiseExit')).toHaveLength(1);
  });
});
