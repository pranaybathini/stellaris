import { describe, it, expect } from 'vitest';
import { closestText, farFromBody } from '../../../public/js/game/hud-panels.js';
import { flightView, warningList, gearStatus } from '../../../public/js/game/hud-flight.js';
import { landingCardModel } from '../../../public/js/game/hud-toast.js';
import { FAR_ALTITUDE_M } from '../../../public/js/game/hud-format.js';

describe('HUD readouts that only make sense locally', () => {
  it('ALT / V/S / pitch hide far from the dominant body', () => {
    expect(farFromBody({ altitude: 1200 })).toBe(false);
    expect(farFromBody({ altitude: FAR_ALTITUDE_M + 1 })).toBe(true);
    expect(farFromBody({ altitude: Infinity })).toBe(true);
    expect(farFromBody(null)).toBe(true);
  });
  it('CLOSEST shows "--" unless closing, and IMPACT when the path hits the target', () => {
    expect(closestText({ closingSpeed: 0.2, closestApproachM: 500, closestApproachT: 10 })).toBe('--');
    expect(closestText({ closingSpeed: -40, closestApproachM: 500, closestApproachT: 10 })).toBe('--');
    expect(closestText({ closingSpeed: 40, closestApproachM: 500, closestApproachT: -3 })).toBe('--');
    expect(closestText({ closingSpeed: 40, closestApproachM: 500, closestApproachT: 12 })).toBe('500 m in 12 s');
    expect(closestText({ closingSpeed: 40, closestApproachM: -20, closestApproachT: 4 })).toBe('IMPACT in 4.0 s');
    expect(closestText({ closingSpeed: 40, closestApproachM: 3e6, closestApproachT: 1e9 })).toBe('3,000 km');
    expect(closestText(null)).toBe('--');
  });
});

describe('flight view model', () => {
  it('is null without a live flight and tolerates missing telemetry', () => {
    expect(flightView(null)).toBeNull();
    expect(flightView({ active: false })).toBeNull();
    const v = flightView({ active: true });
    expect(v.altitude).toBe(Infinity);
    expect(Number.isNaN(v.speed)).toBe(true);
    expect(v.cruise).toBeNull();
    expect(v.warnings).toEqual([]);
  });
  it('orders warnings by priority and keeps SIM-only warnings out of FLIGHT', () => {
    const w = { lowFuel: true, impact: true, impactTime: 3.25, saturated: true };
    expect(warningList(w).map((x) => x.label)).toEqual(['IMPACT 3.3 s', 'LOW FUEL']);
    expect(warningList(w, true).map((x) => x.id)).toEqual(['impact', 'lowFuel', 'saturated']);
  });
  it('gear status', () => {
    expect(gearStatus({ deployed: true, t: 1 })).toEqual({ label: 'DOWN', level: 'safe' });
    expect(gearStatus({ deployed: false, t: 0 })).toEqual({ label: 'UP', level: 'off' });
    expect(gearStatus({ deployed: true, t: 0.4 }).label).toBe('TRANSIT');
    expect(gearStatus(null).label).toBe('--');
  });
});

describe('landing grade card', () => {
  it('builds the card from the sim landing report', () => {
    const m = landingCardModel({ score: 93.6, grade: 'A', outcome: 'LANDED', damage: 0, verticalSpeed: 0.84, drift: 0.12, tiltDeg: -2.2 });
    expect(m).toMatchObject({ grade: 'A', level: 'safe', title: 'Landed', score: 94 });
    expect(m.rows).toEqual([['SINK', '0.8 m/s'], ['DRIFT', '0.1 m/s'], ['TILT', '2\u00B0']]);
  });
  it('marks hard and damaging touchdowns and shows hull loss', () => {
    expect(landingCardModel({ grade: 'C', outcome: 'HARD', score: 55 }).level).toBe('caution');
    const d = landingCardModel({ grade: 'D', outcome: 'DAMAGED', score: 30, damage: 0.124 });
    expect(d.level).toBe('danger');
    expect(d.rows.at(-1)).toEqual(['HULL', '\u221212%']);
  });
  it('ignores reports that are not a touchdown and sanitises odd fields', () => {
    expect(landingCardModel({ outcome: 'NONE' })).toBeNull();
    expect(landingCardModel(null)).toBeNull();
    const m = landingCardModel({ outcome: 'CRASH', grade: '<b>', score: 900, verticalSpeed: NaN });
    expect(m.grade).toBe('F');
    expect(m.score).toBe(100);
    expect(m.rows[0]).toEqual(['SINK', '--']);
  });
});
