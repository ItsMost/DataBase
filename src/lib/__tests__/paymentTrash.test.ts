import { describe, it, expect } from 'vitest';
import type { Player, HistoryEntry } from '../../types';
import { buildDeletion, restoreEntry, addToTrash } from '../paymentTrash';
import { computeMonthlyTotals, getSettings, DEFAULT_SETTINGS, SINGLE_SESSION } from '../subscription';

const settings = { ...getSettings([]), ...DEFAULT_SETTINGS, v2From: '2026-01-01' };
const entry = (date: string, subType: string, paid: number, cost: number, timestamp: number, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({
  date, subType, paid, cost, desc: subType, timestamp, ...extra,
});

describe('payment trash: delete then restore gives back the exact same numbers', () => {
  it('single session: money, gym share and attendance come back', () => {
    const p: Player = {
      id: 'S', name: 'Sara', subType: SINGLE_SESSION, startDate: '2026-12-05', paid: 100, cost: 60,
      attendance: ['2026-12-05'], history: [entry('2026-12-05', SINGLE_SESSION, 100, 60, 7)],
    };
    const del = buildDeletion(p, 7, 1000)!;
    expect(del.item).toMatchObject({ playerName: 'Sara', removedAttendance: '2026-12-05', before: { subType: SINGLE_SESSION } });
    expect(computeMonthlyTotals([del.updated], settings)['2026-12'] ?? { revenue: 0, cost: 0 }).toMatchObject({ revenue: 0, cost: 0 });

    const back = restoreEntry(del.updated, del.item);
    if ('error' in back) throw new Error(back.error);
    expect(back.player).toMatchObject({ subType: SINGLE_SESSION, startDate: '2026-12-05', paid: 100, cost: 60, attendance: ['2026-12-05'] });
    expect(computeMonthlyTotals([back.player], settings)).toEqual(computeMonthlyTotals([p], settings));
  });

  it('package: the player gets the subscription back', () => {
    const p: Player = {
      id: 'P', name: 'P', subType: '12 حصة', startDate: '2026-12-01', paid: 1200, cost: 720, endMode: 'sessions', attendance: ['2026-12-02'],
      history: [entry('2026-11-01', '8 حصص', 800, 480, 1), entry('2026-12-01', '12 حصة', 1200, 720, 2, { endMode: 'sessions' })],
    };
    const del = buildDeletion(p, 2)!;
    expect(del.updated.subType).toBe('8 حصص');
    const back = restoreEntry(del.updated, del.item);
    if ('error' in back) throw new Error(back.error);
    expect(back.player).toMatchObject({ subType: '12 حصة', startDate: '2026-12-01', paid: 1200, cost: 720 });
    expect(back.player.attendance).toEqual(['2026-12-02']);
  });

  it('never restores twice, and never a second single session the same day', () => {
    const p: Player = {
      id: 'S', name: 'S', subType: SINGLE_SESSION, startDate: '2026-12-05', paid: 100, cost: 60,
      attendance: ['2026-12-05'], history: [entry('2026-12-05', SINGLE_SESSION, 100, 60, 7)],
    };
    const del = buildDeletion(p, 7)!;
    const back = restoreEntry(del.updated, del.item);
    if ('error' in back) throw new Error(back.error);
    expect(restoreEntry(back.player, del.item)).toHaveProperty('error');

    const registeredAgain: Player = { ...del.updated, history: [entry('2026-12-05', SINGLE_SESSION, 100, 60, 9)], attendance: ['2026-12-05'] };
    expect(restoreEntry(registeredAgain, del.item)).toHaveProperty('error');
  });

  it('if the player changed since, the money comes back but his current subscription is left alone', () => {
    const p: Player = {
      id: 'P', name: 'P', subType: '12 حصة', startDate: '2026-12-01', paid: 1200, cost: 720, attendance: [],
      history: [entry('2026-11-01', '8 حصص', 800, 480, 1), entry('2026-12-01', '12 حصة', 1200, 720, 2)],
    };
    const del = buildDeletion(p, 2)!;
    const changed: Player = { ...del.updated, subType: '16 حصة', startDate: '2026-12-04', paid: 1600, cost: 900, history: [...del.updated.history!, entry('2026-12-04', '16 حصة', 1600, 900, 3)] };
    const back = restoreEntry(changed, del.item);
    if ('error' in back) throw new Error(back.error);
    expect(back.player.subType).toBe('16 حصة');
    expect(back.player.history).toHaveLength(3);
  });

  it('keeps 90 days in the trash', () => {
    const now = Date.UTC(2026, 11, 5);
    const old = { ...buildDeletion({ id: 'x', name: 'x', history: [entry('2026-01-01', SINGLE_SESSION, 1, 1, 1)] }, 1, now - 91 * 86400000)!.item };
    const fresh = buildDeletion({ id: 'y', name: 'y', history: [entry('2026-12-01', SINGLE_SESSION, 1, 1, 2)] }, 2, now)!.item;
    expect(addToTrash([old], fresh, now).map(i => i.playerId)).toEqual(['y']);
  });
});
