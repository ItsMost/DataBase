/**
 * Payments, extra sessions, attendance and the "expected today" list.
 * Moved out of App.tsx without changing the logic.
 */
import type {
  Player,
  HistoryEntry,
  ExpectedAttendee,
  EndMode,
} from '../types';
import { db } from '../services/db';
import { syncPlayerToCloud, syncExpectedAttendeeToCloud, deleteExpectedAttendeeFromCloud } from '../services/sync';
import {
  SINGLE_SESSION,
  EXTRA_PAYMENT,
  DEFAULT_PLACE,
  ATTEND_ONLY_TYPES,
  suggestGymCost,
  isPackageType,
  packageStart,
  analyzePlayer,
} from '../lib/subscription';
import { ATTEND_ONLY_MONTHLY } from '../lib/constants';
import { localToday, formatDate } from '../lib/dates';
import { deletePayment } from '../services/paymentTrash';
import type { AppContextValue } from './appContext';

// Players being saved right now: a second tap while the first save runs is ignored (no double payments).
const busy = new Set<string>();
async function once<T>(key: string, fn: () => Promise<T>): Promise<T | undefined> {
  if (busy.has(key)) return undefined;
  busy.add(key);
  try {
    return await fn();
  } finally {
    busy.delete(key);
  }
}

export function useSubscriptions(ctx: AppContextValue) {
  const { players, setPlayers, setExpectedAttendees, triggerToast, appSettings, setReceipt, offerUndo } = ctx;
  const getTodayDate = localToday;

  // Save Subscription Payment details
  const handleSaveSubscription = async (
    playerId: string,
    subData: {
      subType: string;
      startDate: string;
      paid: number;
      cost: number;
      endMode?: EndMode;
      place?: string;
      absorbedExtras?: { date: string; gym: number }[];
      prepaid?: boolean; // pay the next package now, it starts after the current one ends
    },
    isEdit = false
  ) => once(playerId, async () => {
    const p = await db.players.get(playerId);
    if (!p) return;

    // --- No double registration ---
    if (!isEdit) {
      const dayLabel = formatDate(subData.startDate);
      if (subData.subType === SINGLE_SESSION) {
        const paidThatDay = (p.history || []).some(h => h.subType === SINGLE_SESSION && h.date === subData.startDate);
        if (paidThatDay || (p.attendance || []).includes(subData.startDate)) {
          triggerToast(`⛔ ${p.name} متسجل يوم ${dayLabel} بالفعل — مينفعش يتسجل مرتين في نفس اليوم`, true);
          return;
        }
      } else {
        const same = (p.history || []).some(
          h => h.date === subData.startDate && h.subType === subData.subType && h.paid === subData.paid && !h.absorbedExtras
        );
        if (same) {
          triggerToast(`⛔ نفس الدفعة (${subData.subType} — ${subData.paid} ج) متسجلة لـ ${p.name} يوم ${dayLabel} بالفعل`, true);
          return;
        }
      }
    }

    const history = p.history ? [...p.history] : [];
    const endMode = isPackageType(subData.subType) ? (subData.endMode || 'sessions') : undefined;
    const place = (subData.place || '').trim() || DEFAULT_PLACE;

    // Index of the entry that represents the current subscription (never a "حصص زيادة" payment)
    let editIdx = -1;
    if (isEdit) {
      const current = analyzePlayer(p, appSettings).currentSub;
      if (current) editIdx = history.findIndex(h => h.timestamp === current.timestamp && h.subType === current.subType);
      if (editIdx < 0) {
        for (let i = history.length - 1; i >= 0; i--) {
          if (history[i].subType !== EXTRA_PAYMENT && !history[i].prepaid) {
            editIdx = i;
            break;
          }
        }
      }
    }

    // Paid in advance: add the package to the history only. The running package stays as it is.
    if (!isEdit && subData.prepaid && isPackageType(subData.subType)) {
      const entry: HistoryEntry = {
        date: subData.startDate,
        subType: subData.subType,
        paid: subData.paid,
        cost: subData.cost,
        timestamp: Date.now(),
        desc: `${subData.subType} (مقدم)`,
        endMode,
        place,
        prepaid: true,
      };
      await syncPlayerToCloud({ ...p, history: [...history, entry] });
      setPlayers(await db.players.toArray());
      triggerToast(`تم تسجيل دفع مقدم (${subData.subType}) ✅ هيبدأ بعد ما الباقة الحالية تخلص`);
      setReceipt({ playerId, amount: subData.paid, subType: subData.subType, date: entry.date });
      return;
    }

    if (isEdit && editIdx >= 0) {
      const old = history[editIdx];
      history[editIdx] = {
        ...old,
        // A full renewal keeps its payment day; only the counting start moves
        ...(old.coverFrom ? { coverFrom: subData.startDate } : { date: subData.startDate }),
        subType: subData.subType,
        paid: subData.paid,
        cost: subData.cost,
        desc: subData.subType,
        endMode,
        place,
        // Keep the original timestamp (and any absorbed extras) to preserve order
      };
    } else {
      const absorbing = !!(subData.absorbedExtras && subData.absorbedExtras.length > 0);
      const newHistoryEntry: HistoryEntry = {
        // Full renewal: money is recorded today (this month's report); sessions count from the first extra
        date: absorbing ? getTodayDate() : subData.startDate,
        subType: subData.subType,
        paid: subData.paid,
        cost: subData.cost,
        timestamp: Date.now(),
        desc: subData.subType,
        endMode,
        place,
      };
      if (absorbing) {
        newHistoryEntry.coverFrom = subData.startDate;
        newHistoryEntry.absorbedExtras = subData.absorbedExtras;
      }
      history.push(newHistoryEntry);
    }

    const attendance = p.attendance ? [...p.attendance] : [];
    if (subData.subType === SINGLE_SESSION) {
      if (!attendance.includes(subData.startDate)) {
        attendance.push(subData.startDate);
      }
    }

    const updatedPlayer: Player = {
      ...p,
      subType: subData.subType,
      startDate: subData.startDate,
      paid: subData.paid,
      cost: subData.cost,
      endMode,
      history,
      attendance,
    };

    await syncPlayerToCloud(updatedPlayer);
    const updatedList = await db.players.toArray();
    setPlayers(updatedList);
    triggerToast(isEdit ? "تم تعديل الاشتراك والدفعة بنجاح ✏️" : "تم تسجيل الدفع وتنشيط الاشتراك بنجاح ✅");
    if (!isEdit) {
      setReceipt({ playerId, amount: subData.paid, subType: subData.subType, date: history[history.length - 1].date });
    }
  });

  // Pay only the extra sessions: records a "حصص زيادة" payment and clears the balance.
  // Gym money for those sessions was already counted on the day they were attended, so cost = 0.
  const handlePayExtras = async (playerId: string, amount: number, extraDates: string[], place?: string) => once(playerId, async () => {
    const p = await db.players.get(playerId);
    if (!p || extraDates.length === 0) return;

    const entry: HistoryEntry = {
      date: getTodayDate(),
      subType: EXTRA_PAYMENT,
      desc: `${EXTRA_PAYMENT} (${extraDates.length})`,
      paid: amount,
      cost: 0,
      timestamp: Date.now(),
      settledExtras: [...extraDates],
      place: (place || '').trim() || DEFAULT_PLACE,
    };

    await syncPlayerToCloud({ ...p, history: [...(p.history || []), entry] });
    const updatedList = await db.players.toArray();
    setPlayers(updatedList);
    triggerToast(`تم تسجيل دفع ${extraDates.length} حصص زيادة (${amount} ج) ✅`);
    setReceipt({ playerId, amount, subType: EXTRA_PAYMENT, date: entry.date });
  });

  // Cancel Active Subscription
  const handleCancelSubscription = async (playerId: string) => {
    const p = await db.players.get(playerId);
    if (!p) return;

    const updatedPlayer: Player = {
      ...p,
      subType: '',
      startDate: '',
      paid: 0,
      cost: 0,
    };

    await syncPlayerToCloud(updatedPlayer);
    const updatedList = await db.players.toArray();
    setPlayers(updatedList);
    triggerToast("تم إيقاف الاشتراك (الفلوس اللي اتدفعت لسه محسوبة)", true);
  };

  // Registered by mistake: delete the current subscription's payment, so its money and gym share
  // leave revenue / profit / gym totals, and the player goes back to the subscription before it.
  const handleDeleteCurrentSubscription = async (playerId: string) => {
    const p = await db.players.get(playerId);
    if (!p) return;
    const history = p.history || [];
    let entry: HistoryEntry | undefined;
    if (p.subType === SINGLE_SESSION) {
      entry = [...history].reverse().find(h => h.subType === SINGLE_SESSION && h.date === p.startDate);
    } else {
      const current = analyzePlayer(p, appSettings).currentSub;
      entry = current ? history.find(h => h.timestamp === current.timestamp && h.subType === current.subType) : undefined;
    }
    if (!entry) {
      triggerToast('مش لاقي دفعة الاشتراك ده في السجل — امسحها من سجل اللاعب', true);
      return;
    }
    // It is the current subscription, so the player always goes back to the one before it.
    const asCurrent: Player = { ...p, subType: entry.subType, startDate: packageStart(entry), paid: entry.paid, cost: entry.cost };
    const item = await deletePayment(p, entry.timestamp, asCurrent);
    setPlayers(await db.players.toArray());
    triggerToast(`اتمسح ${entry.subType} (${entry.paid} ج) من الإيرادات ونصيب الجيم ✅`, true);
    if (item) offerUndo(item);
  };

  // Attendance Controls
  const handleAddAttendance = async (playerId: string, dateStr: string) => once(playerId, async () => {
    const p = await db.players.get(playerId);
    if (!p) return;

    const attendance = p.attendance ? [...p.attendance] : [];
    if (!attendance.includes(dateStr)) {
      attendance.push(dateStr);
      let updatedPlayer: Player = { ...p, attendance };
      // A prepaid package that just started becomes the player's current subscription.
      const a = analyzePlayer(updatedPlayer, appSettings);
      const cur = a.currentSub;
      if (cur?.prepaid && !(p.subType === cur.subType && p.paid === cur.paid && p.cost === cur.cost)) {
        const first = [...a.attendance.entries()].find(([, info]) => info.sub === cur && info.sessionNumber === 1)?.[0];
        if (first) {
          updatedPlayer = { ...updatedPlayer, subType: cur.subType, startDate: first, paid: cur.paid, cost: cur.cost, endMode: cur.endMode };
        }
      }
      await syncPlayerToCloud(updatedPlayer);
      const updatedList = await db.players.toArray();
      setPlayers(updatedList);
      triggerToast(`تم تسجيل حضور يوم ${dateStr} 🟢`);
    } else {
      triggerToast("هذا اليوم مسجل مسبقاً للحضور!", true);
    }
  });

  const handleRemoveAttendance = async (playerId: string, dateStr: string) => {
    const p = await db.players.get(playerId);
    if (!p || !p.attendance) return;
    if (!p.attendance.includes(dateStr)) {
      triggerToast(`${p.name} مش متسجل حضور يوم ${formatDate(dateStr)}`, true);
      return;
    }

    // A single session = attendance + payment: cancelling it removes the money too.
    const single = (p.history || []).find(h => h.subType === SINGLE_SESSION && h.date === dateStr);
    if (single) {
      const item = await deletePayment(p, single.timestamp);
      setPlayers(await db.players.toArray());
      triggerToast(`تم إلغاء الحصة ومسح فلوسها (${single.paid} ج) 🔴`, true);
      if (item) offerUndo(item);
      return;
    }

    const attendance = p.attendance.filter(d => d !== dateStr);
    const updatedPlayer = { ...p, attendance };
    await syncPlayerToCloud(updatedPlayer);
    const updatedList = await db.players.toArray();
    setPlayers(updatedList);
    triggerToast(`تم إلغاء حضور يوم ${formatDate(dateStr)} 🔴`, true);
  };

  const handleDeletePlayerTransaction = async (playerId: string, timestamp: number) => {
    const p = await db.players.get(playerId);
    if (!p || !p.history) return;
    const item = await deletePayment(p, timestamp);
    const updatedList = await db.players.toArray();
    setPlayers(updatedList);
    triggerToast("تم مسح المعاملة وتحديث بيانات اللاعب بنجاح ✅", true);
    if (item) offerUndo(item);
  };

  // --- Expected Attendees Actions ---
  const handleAddExpectedAttendee = async (attendee: Omit<ExpectedAttendee, 'id'>) => {
    const name = attendee.name.trim().toLowerCase();
    const already = (await db.expectedToday.toArray()).find(
      e => !e.isDeleted && e.date === attendee.date &&
        ((attendee.playerId && e.playerId === attendee.playerId) || e.name.trim().toLowerCase() === name)
    );
    if (already) {
      triggerToast(`⛔ ${attendee.name} موجود في قايمة المتوقعين بالفعل`, true);
      return;
    }
    const known = attendee.playerId
      ? players.find(p => p.id === attendee.playerId)
      : players.find(p => !p.isDeleted && !p.isSystem && p.name.trim().toLowerCase() === name);
    if (known?.attendance?.includes(attendee.date)) {
      triggerToast(`⛔ ${known.name} متسجل حضور النهارده بالفعل`, true);
      return;
    }
    const id = crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random());
    const newAttendee: ExpectedAttendee = {
      ...attendee,
      id,
    };
    await syncExpectedAttendeeToCloud(newAttendee);
    const updated = await db.expectedToday.toArray();
    setExpectedAttendees(updated);
    triggerToast("تمت الإضافة للمتوقع حضورهم اليوم 📋");
  };

  const handleDeleteExpectedAttendee = async (id: string) => {
    await deleteExpectedAttendeeFromCloud(id);
    const updated = await db.expectedToday.toArray();
    setExpectedAttendees(updated);
    triggerToast("تم مسح اللاعب من المتوقع حضورهم", true);
  };

  const handleSaveExpectedAttendee = async (attendee: ExpectedAttendee) => {
    await syncExpectedAttendeeToCloud(attendee);
    const updated = await db.expectedToday.toArray();
    setExpectedAttendees(updated);
    triggerToast("تم تعديل موعد وبيانات اللاعب المتوقع بنجاح ✅");
  };

  const handleApplyExpectedAttendee = async (attendee: ExpectedAttendee) => once(`exp:${attendee.id}`, async () => {
    // 1. Check if player already exists in the real players database by ID or name
    let player: Player | undefined;
    if (attendee.playerId) {
      player = await db.players.get(attendee.playerId);
    }
    if (!player) {
      player = players.find(p => !p.isDeleted && !p.isSystem && p.name.trim().toLowerCase() === attendee.name.trim().toLowerCase());
    }
    
    // Already registered that day: never register twice
    if (player && (player.attendance || []).includes(attendee.date)) {
      const paidSingle = (player.history || []).some(h => h.subType === SINGLE_SESSION && h.date === attendee.date);
      if (ATTEND_ONLY_TYPES.includes(attendee.subType) || attendee.subType === SINGLE_SESSION || paidSingle) {
        triggerToast(`⛔ ${player.name} متسجل يوم ${formatDate(attendee.date)} بالفعل — مسجلتوش تاني`, true);
        return;
      }
    }

    if (!player) {
      // Create a brand new player
      let maxNum = 0;
      players.filter(p => !p.isSystem).forEach(p => {
        const num = parseInt(p.number || '0', 10);
        if (!isNaN(num) && num > maxNum) maxNum = num;
      });
      const newNum = String(maxNum + 1).padStart(3, '0');

      const newId = crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random());
      const newPlayer: Player = {
        id: newId,
        number: newNum,
        name: attendee.name,
        sport: attendee.sport || 'العام',
        attendance: [],
        history: [],
      };
      
      await db.players.put(newPlayer);
      player = newPlayer;
    }

    // 2. Register attendance or subscription / payment for them
    if (ATTEND_ONLY_TYPES.includes(attendee.subType)) {
      const attendance = player.attendance ? [...player.attendance] : [];
      if (!attendance.includes(attendee.date)) {
        attendance.push(attendee.date);
      }
      const updatedPlayer: Player = {
        ...player,
        attendance,
      };
      await syncPlayerToCloud(updatedPlayer);
    } else {
      const newHistoryEntry: HistoryEntry = {
        date: attendee.date,
        subType: attendee.subType,
        paid: attendee.paid,
        // Gym/place money typed by the coach; old expected rows fall back to the suggestion
        cost: typeof attendee.cost === 'number'
          ? attendee.cost
          : suggestGymCost(appSettings, attendee.subType, attendee.paid || 0, attendee.date),
        timestamp: Date.now(),
        desc: attendee.subType,
        endMode: isPackageType(attendee.subType) ? (attendee.endMode || 'sessions') : undefined,
        place: (attendee.place || '').trim() || DEFAULT_PLACE,
      };

      const attendance = player.attendance ? [...player.attendance] : [];
      if (!attendance.includes(attendee.date)) {
        attendance.push(attendee.date);
      }

      const updatedPlayer: Player = {
        ...player,
        subType: attendee.subType,
        startDate: attendee.date,
        paid: attendee.paid,
        cost: newHistoryEntry.cost,
        endMode: newHistoryEntry.endMode,
        history: player.history ? [...player.history, newHistoryEntry] : [newHistoryEntry],
        attendance,
      };
      await syncPlayerToCloud(updatedPlayer);
    }

    // 3. Remove from expectedToday
    if (attendee.id !== undefined) {
      await deleteExpectedAttendeeFromCloud(attendee.id);
    }

    // 4. Update states
    const updatedPlayers = await db.players.toArray();
    const updatedExpected = await db.expectedToday.toArray();
    
    setPlayers(updatedPlayers);
    setExpectedAttendees(updatedExpected);
    triggerToast(
      attendee.subType === ATTEND_ONLY_MONTHLY || attendee.subType === 'حضور فقط'
        ? `تم تسجيل حضور اللاعب [${attendee.name}] اليوم بنجاح 🟢`
        : `تم تسجيل الحضور وتفعيل الاشتراك للاعب [${attendee.name}] ✅`
    );
    if (!ATTEND_ONLY_TYPES.includes(attendee.subType) && player) {
      setReceipt({ playerId: player.id, amount: attendee.paid || 0, subType: attendee.subType, date: attendee.date });
    }
  });

  return {
    handleSaveSubscription,
    handlePayExtras,
    handleCancelSubscription,
    handleDeleteCurrentSubscription,
    handleAddAttendance,
    handleRemoveAttendance,
    handleDeletePlayerTransaction,
    handleAddExpectedAttendee,
    handleDeleteExpectedAttendee,
    handleSaveExpectedAttendee,
    handleApplyExpectedAttendee,
  };
}
