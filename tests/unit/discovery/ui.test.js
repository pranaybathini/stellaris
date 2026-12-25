import { describe, it, expect } from 'vitest';
import { fmtDuration, fmtKm, rewardLine, statusOf, unlockName } from '../../../public/js/discovery/ui.js';
import * as L from '../../../public/js/discovery/logic.js';
import { DISCOVERIES } from '../../../public/js/gameplay/journal.js';

const hermit = DISCOVERIES.find((d) => d.id === 'ring-hermit');

describe('journal text helpers', () => {
  it('formats distance and time flown', () => {
    expect(fmtKm(3)).toBe('3.0 km');
    expect(fmtKm(12345)).toBe('12,345 km');
    expect(fmtKm(2.5e6)).toBe('2.50 million km');
    expect(fmtDuration(19.4)).toBe('19 s');
    expect(fmtDuration(125)).toBe('2 min 05 s');
    expect(fmtDuration(3 * 3600 + 7 * 60)).toBe('3 h 07 min');
  });
  it('labels a discovery by stage, and only built ones as a live signal', () => {
    expect(statusOf(-1, true)).toBe('rumour');
    expect(statusOf(0, false)).toBe('rumour');
    expect(statusOf(0, true)).toBe('signal');
    expect(statusOf(1, true)).toBe('located');
    expect(statusOf(2, true)).toBe('logged');
    expect(unlockName('storm-forecast')).toBe('Azure storm forecasts');
  });
  it('reports what the ledger paid across all stages, not a made-up figure', () => {
    let p = L.advance(L.createProgress(), hermit, 2, 1, () => false).progress;
    expect(rewardLine(hermit, p)).toMatch(/^Reward 400 CR, 100 XP: pays when/);
    p = L.markPaid(p, 'discovery:ring-hermit:1', { granted: true, credits: 0, xp: 20 });
    p = L.markPaid(p, 'discovery:ring-hermit:2', { granted: true, credits: 400, xp: 80 });
    expect(rewardLine(hermit, p)).toBe('Reward paid: 400 CR, 100 XP · unlocked: Azure storm forecasts');
    let q = L.advance(L.createProgress(), hermit, 2, 1, () => false).progress;
    q = L.markPaid(q, 'discovery:ring-hermit:1', { granted: false, credits: 0, xp: 0 });
    q = L.markPaid(q, 'discovery:ring-hermit:2', { granted: false, credits: 0, xp: 0 });
    expect(rewardLine(hermit, q)).toMatch(/^Logged \(reward was already on your account\)/);
  });
});
