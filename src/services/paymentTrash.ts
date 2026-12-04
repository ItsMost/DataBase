/**
 * Deleting / restoring payments through the trash (saved locally first, then synced like any player).
 */
import type { Player, PaymentTrashItem } from '../types';
import { db } from './db';
import { syncPlayerToCloud } from './sync';
import { PAYMENT_TRASH_ID } from '../lib/constants';
import { buildDeletion, restoreEntry, addToTrash } from '../lib/paymentTrash';

// One trash change at a time: two quick taps can't restore twice or lose a trash item.
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

async function trashRecord(): Promise<Player> {
  return (
    (await db.players.get(PAYMENT_TRASH_ID)) || {
      id: PAYMENT_TRASH_ID,
      isSystem: true,
      name: 'الدفعات المحذوفة',
      history: [],
      paymentTrash: [],
    }
  );
}

/** Delete a payment and keep it in the trash. Returns the trash item (for "تراجع"). */
export function deletePayment(p: Player, timestamp: number, asCurrent?: Player): Promise<PaymentTrashItem | null> {
  return serial(async () => {
  const res = buildDeletion(p, timestamp, Date.now(), asCurrent);
  if (!res) return null;
  const trash = await trashRecord();
  // Trash first: if anything stops halfway, the payment is never lost.
  await syncPlayerToCloud({ ...trash, paymentTrash: addToTrash(trash.paymentTrash || [], res.item) });
  await syncPlayerToCloud(res.updated);
  return res.item;
  });
}

/** Restore a trashed payment on its player and take it out of the trash. */
export function restorePayment(itemId: string): Promise<{ ok: true; item: PaymentTrashItem } | { ok: false; error: string }> {
  return serial(async () => {
  const trash = await trashRecord();
  const item = (trash.paymentTrash || []).find(x => x.id === itemId);
  if (!item) return { ok: false as const, error: 'الدفعة دي مش في السلة' };
  const p = await db.players.get(item.playerId);
  if (!p) return { ok: false as const, error: `اللاعب ${item.playerName} مش موجود` };
  const res = restoreEntry(p, item);
  if ('error' in res) return { ok: false as const, error: res.error };
  await syncPlayerToCloud(res.player);
  await syncPlayerToCloud({ ...trash, paymentTrash: (trash.paymentTrash || []).filter(x => x.id !== itemId) });
  return { ok: true as const, item };
  });
}
