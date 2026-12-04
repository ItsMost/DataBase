/**
 * Pure helpers for changing a player's payments (no database), so they can be unit-tested.
 */
import type { Player } from '../types';
import { SINGLE_SESSION, EXTRA_PAYMENT } from './constants';
import { packageStart } from './subscription';

/**
 * Removes one payment from a player's history and puts the player's current subscription
 * back to the one before it. A single session also loses its attendance that day,
 * so its money and gym share leave every report.
 */
export function withoutEntry(p: Player, timestamp: number): Player {
  // Only the first entry with this timestamp (old imported entries can share one)
  const idx = (p.history || []).findIndex(h => h.timestamp === timestamp);
  const deletedEntry = idx >= 0 ? p.history![idx] : undefined;
  const history = (p.history || []).filter((_, i) => i !== idx);

  let { subType, startDate, paid, cost, endMode } = p;
  let attendance = p.attendance ? [...p.attendance] : [];

  const isCurrentSub =
    !!deletedEntry &&
    p.subType === deletedEntry.subType &&
    p.startDate === packageStart(deletedEntry) &&
    p.paid === deletedEntry.paid &&
    p.cost === deletedEntry.cost;

  if (isCurrentSub) {
    // Back to the previous subscription (skip "حصص زيادة" payments and packages not started yet)
    const prevEntry = history.filter(h => h.subType !== EXTRA_PAYMENT && !h.prepaid).pop();
    if (prevEntry) {
      subType = prevEntry.subType;
      startDate = packageStart(prevEntry);
      paid = prevEntry.paid;
      cost = prevEntry.cost;
      endMode = prevEntry.endMode;
    } else {
      subType = '';
      startDate = '';
      paid = 0;
      cost = 0;
      endMode = undefined;
    }
  }

  if (deletedEntry?.subType === SINGLE_SESSION) {
    attendance = attendance.filter(date => date !== deletedEntry.date);
  }

  return { ...p, subType, startDate, paid, cost, endMode, history, attendance, last_updated: Date.now() };
}

