import { describe, it, expect } from 'vitest';
import {
  fmtDistance, fmtSpeed, fmtRate, fmtSigned, fmtTime, fmtHeading, fmtAngle, fmtPct, AU, C_LIGHT, MAX_TIME_S,
} from '../../../public/js/game/hud-format.js';

const MINUS = '\u2212';
const noNegZero = (s) => !new RegExp(`^[-${MINUS}]0(?:[.,]0+)?$`).test(s);

describe('fmtDistance', () => {
  it('picks the unit after rounding, so a value never prints as 10,000 m', () => {
    expect(fmtDistance(9999.4)).toEqual(['9,999', 'm']);
    expect(fmtDistance(9999.6)).toEqual(['10.00', 'km']);
    expect(fmtDistance(99_999)).toEqual(['100.0', 'km']);
    expect(fmtDistance(999_999)).toEqual(['1,000', 'km']);
    expect(fmtDistance(9_999_999)).toEqual(['10.0', 'Mm']);
  });
  it('switches to AU for interplanetary distances instead of six-digit megametres', () => {
    expect(fmtDistance(AU)).toEqual(['1.00', 'AU']);
    expect(fmtDistance(40 * AU)).toEqual(['40.0', 'AU']);
    expect(fmtDistance(2500 * AU)).toEqual(['2,500', 'AU']);
    expect(fmtDistance(0.05 * AU)[1]).toBe('Mm');
  });
  it('never prints a negative zero and keeps the sign of real negatives', () => {
    expect(fmtDistance(-0.3)).toEqual(['0', 'm']);
    expect(fmtDistance(-50_000)).toEqual([MINUS + '50.00', 'km']);
  });
  it('shows a placeholder for non-numbers', () => {
    for (const v of [NaN, Infinity, -Infinity, null, undefined, '12']) expect(fmtDistance(v)).toEqual(['---', '']);
  });
});

describe('fmtSpeed and fmtRate', () => {
  it('rounds before choosing decimals and units', () => {
    expect(fmtSpeed(99.96)).toEqual(['100', 'm/s']);
    expect(fmtSpeed(9999.6)).toEqual(['10.00', 'km/s']);
    expect(fmtSpeed(12.34)).toEqual(['12.3', 'm/s']);
    expect(fmtSpeed(1_234_567)).toEqual(['1,235', 'km/s']);
  });
  it('uses multiples of c for cruise-drive speeds', () => {
    expect(fmtSpeed(0.5 * C_LIGHT)).toEqual(['0.50', 'c']);
    expect(fmtSpeed(120 * C_LIGHT)).toEqual(['120', 'c']);
  });
  it('has no negative zero', () => {
    for (const v of [-0.04, -0, -0.0001]) expect(noNegZero(fmtSpeed(v)[0])).toBe(true);
  });
  it('fmtRate scales like fmtSpeed and adds an explicit sign', () => {
    expect(fmtRate(3.21)).toEqual(['+3.2', 'm/s']);
    expect(fmtRate(-25_000)).toEqual([MINUS + '25.00', 'km/s']);
    expect(fmtRate(-0.02)).toEqual(['0.0', 'm/s']);
    expect(fmtRate(NaN)).toEqual(['--', 'm/s']);
  });
});

describe('fmtSigned, fmtTime and angles', () => {
  it('fmtSigned only signs values that do not round to zero', () => {
    expect(fmtSigned(0.04)).toBe('0.0');
    expect(fmtSigned(-0.04)).toBe('0.0');
    expect(fmtSigned(-0.06)).toBe(MINUS + '0.1');
    expect(fmtSigned(0.3, 0)).toBe('0');
    expect(fmtSigned(2.5)).toBe('+2.5');
  });
  it('fmtTime rounds across unit boundaries and caps absurd ETAs', () => {
    expect(fmtTime(4.24)).toBe('4.2 s');
    expect(fmtTime(9.96)).toBe('10 s');
    expect(fmtTime(59.6)).toBe('1:00');
    expect(fmtTime(3599.9)).toBe('1 h 00 m');
    expect(fmtTime(MAX_TIME_S)).toBe('99 h 00 m');
    expect(fmtTime(MAX_TIME_S + 1)).toBe('--');
    expect(fmtTime(1e12)).toBe('--');
    expect(fmtTime(-1)).toBe('--');
    expect(fmtTime(Infinity)).toBe('--');
  });
  it('fmtAngle and fmtHeading never print -00', () => {
    expect(fmtAngle(-0.4)).toBe('+00\u00B0');
    expect(fmtAngle(-0.6)).toBe(MINUS + '01\u00B0');
    expect(fmtAngle(12.4)).toBe('+12\u00B0');
    expect(fmtHeading(359.6)).toBe('000');
    expect(fmtHeading(-0.4)).toBe('000');
    expect(fmtHeading(NaN)).toBe('---');
    expect(fmtPct(0.456)).toBe('46%');
  });
});
