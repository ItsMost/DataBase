import { describe, it, expect } from 'vitest';
import type { Player, HistoryEntry } from '../../types';
import { withoutEntry } from '../payments';
import { computeMonthlyTotals, getSettings, DEFAULT_SETTINGS, SINGLE_SESSION } from '../subscription';

const settings = { ...getSettings([]), ...DEFAULT_SETTINGS, v2From: '2026-01-01' };
const entry = (date: string, subType: string, paid: number, cost: number, timestamp: number, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({
  date, subType, paid, cost, desc: subType, timestamp, ...extra,
});

describe('deleting a payment registered by mistake', () => {
  it('a single session: money, gym share and that day attendance all go', () => {
    const p: Player = {
      id: 'S', name: 'S', subType: SINGLE_SESSION, startDate: '2026-12-05', paid: 100, cost: 60,
      attendance: ['2026-12-01', '2026-12-05'],
      history: [entry('2026-12-01', SINGLE_SESSION, 100, 60, 1), entry('2026-12-05', SINGLE_SESSION, 100, 60, 2)],
    };
    const before = computeMonthlyTotals([p], settings)['2026-12'];
    const after = computeMonthlyTotals([withoutEntry(p, 2)], settings)['2026-12'];
    expect(before).toMatchObject({ revenue: 200, cost: 120, profit: 80 });
    expect(after).toMatchObject({ revenue: 100, cost: 60, profit: 40 });
    expect(withoutEntry(p, 2).attendance).toEqual(['2026-12-01']);
    expect(withoutEntry(p, 2).startDate).toBe('2026-12-01'); // back to the previous one
  });

  it('a package: the player goes back to the subscription before it', () => {
    const p: Player = {
      id: 'P', name: 'P', subType: '12 حصة', startDate: '2026-12-04', paid: 1200, cost: 720, endMode: 'sessions',
      attendance: [],
      history: [entry('2026-11-01', '8 حصص', 800, 480, 1, { endMode: 'month' }), entry('2026-12-04', '12 حصة', 1200, 720, 2)],
    };
    const q = withoutEntry(p, 2);
    expect(q).toMatchObject({ subType: '8 حصص', startDate: '2026-11-01', paid: 800, cost: 480, endMode: 'month' });
    expect(computeMonthlyTotals([q], settings)['2026-12']).toBeUndefined();
  });

  it('a prepaid package that has not started is never the one we go back to', () => {
    const p: Player = {
      id: 'Q', name: 'Q', subType: '12 حصة', startDate: '2026-12-04', paid: 1200, cost: 720, attendance: [],
      history: [
        entry('2026-11-01', '8 حصص', 800, 480, 1),
        entry('2026-11-20', '8 حصص', 800, 480, 2, { prepaid: true }),
        entry('2026-12-04', '12 حصة', 1200, 720, 3),
      ],
    };
    expect(withoutEntry(p, 3)).toMatchObject({ subType: '8 حصص', startDate: '2026-11-01' });
  });
});
