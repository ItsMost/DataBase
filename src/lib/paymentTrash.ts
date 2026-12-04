/**
 * Trash for deleted payments / expenses (pure functions, no database).
 *
 * Deleting moves the entry into the trash record together with what is needed to undo it:
 * the player's subscription fields before/after, and a single session's attendance day.
 * Restoring puts all of that back, so every report returns to the exact same numbers.
 */
import type { Player, PaymentTrashItem, SubFields } from '../types';
import { SINGLE_SESSION } from './constants';
import { withoutEntry } from './payments';

const KEEP_DAYS = 90;
const KEEP_MAX = 300;

const fieldsOf = (p: Player): SubFields => ({
  subType: p.subType || '',
  startDate: p.startDate || '',
  paid: p.paid || 0,
  cost: p.cost || 0,
  endMode: p.endMode,
});
const sameFields = (a: SubFields, b: SubFields) =>
  a.subType === b.subType && a.startDate === b.startDate && a.paid === b.paid && a.cost === b.cost && a.endMode === b.endMode;

const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

/**
 * Delete one entry. `asCurrent` (optional) is the same player with its fields set to the
 * entry, used when the entry must be treated as the current subscription.
 */
export function buildDeletion(
  p: Player,
  timestamp: number,
  now = Date.now(),
  asCurrent: Player = p
): { updated: Player; item: PaymentTrashItem } | null {
  const entry = (p.history || []).find(h => h.timestamp === timestamp);
  if (!entry) return null;
  const updated = withoutEntry(asCurrent, timestamp);
  const removedAttendance =
    entry.subType === SINGLE_SESSION && (p.attendance || []).includes(entry.date) && !(updated.attendance || []).includes(entry.date)
      ? entry.date
      : undefined;
  return {
    updated,
    item: {
      id: newId(),
      playerId: p.id,
      playerName: p.name,
      entry,
      deletedAt: now,
      removedAttendance,
      before: fieldsOf(p),
      after: fieldsOf(updated),
    },
  };
}

/** Put a trashed entry back on its player. */
export function restoreEntry(p: Player, item: PaymentTrashItem): { player: Player } | { error: string } {
  const history = p.history || [];
  const e = item.entry;
  if (history.some(h => h.timestamp === e.timestamp && h.subType === e.subType && h.date === e.date && h.paid === e.paid)) {
    return { error: 'الدفعة دي موجودة بالفعل' };
  }
  if (e.subType === SINGLE_SESSION && history.some(h => h.subType === SINGLE_SESSION && h.date === e.date)) {
    return { error: `${p.name} عنده حصة متسجلة يوم ${e.date} بالفعل — مينفعش يتسجل مرتين` };
  }
  const attendance = [...(p.attendance || [])];
  if (item.removedAttendance && !attendance.includes(item.removedAttendance)) attendance.push(item.removedAttendance);
  // Put the subscription back only if nothing changed on the player since the delete.
  const fields = sameFields(fieldsOf(p), item.after) ? item.before : {};
  return { player: { ...p, ...fields, history: [...history, e], attendance } };
}

/** Add to the trash list, dropping items older than 90 days (and keeping at most 300). */
export function addToTrash(list: PaymentTrashItem[], item: PaymentTrashItem, now = Date.now()): PaymentTrashItem[] {
  const minTime = now - KEEP_DAYS * 86400000;
  return [item, ...list.filter(x => x.deletedAt >= minTime)].slice(0, KEEP_MAX);
}
