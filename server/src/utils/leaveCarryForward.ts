import prisma from '../lib/prisma.js';

/**
 * Leave carried forward by HR. A grant is extra days of one leave type that can be used between
 * two dates. Nothing about usage is stored: it is worked out from the leave records, so a
 * withdrawn or rejected leave gives its days back by itself.
 *
 * Leave days are charged to grants first (the one expiring soonest), and only what is left
 * counts against the normal monthly quota.
 */

export const CARRY_TYPES = ['sick', 'casual', 'earned', 'wfh'] as const;
export type CarryType = (typeof CARRY_TYPES)[number];
export const MAX_CARRY_DAYS = 60;

export interface Grant { id: string; leaveType: string; days: number; startDate: Date; expiresOn: Date }
export interface LeaveLike { key: string; type: string; isHalfDay: boolean | null; startDate: Date; endDate: Date }
export interface Charge { grant: number; regular: number }

const HOUR = 3600000;
// Dates are saved at midnight UTC or midnight India time; both fall on the right day 12 hours later
export const dayNumber = (d: Date) => Math.floor((d.getTime() + 12 * HOUR) / (24 * HOUR));

/** Raw days of a leave (a half day is 0.5), as the balance screens count them. */
export const rawDays = (l: { isHalfDay: boolean | null; startDate: Date; endDate: Date }) =>
  l.isHalfDay ? 0.5 : (l.endDate.getTime() - l.startDate.getTime()) / 86400000 + 1;

export interface GrantUse { id: string; used: number; remaining: number; firstDay: number | null; lastDay: number | null }

/**
 * Replays leave days in date order against the grants of the same type.
 * Each day is charged to the usable grant (start <= day <= expiry) that expires first.
 */
export const chargeLeaves = (grants: Grant[], leaves: LeaveLike[]): { byLeave: Map<string, Charge>; byGrant: Map<string, GrantUse> } => {
  const byGrant = new Map<string, GrantUse>(grants.map(g => [g.id, { id: g.id, used: 0, remaining: g.days, firstDay: null, lastDay: null }]));
  const byLeave = new Map<string, Charge>(leaves.map(l => [l.key, { grant: 0, regular: 0 }]));
  const bounds = new Map(grants.map(g => [g.id, { from: dayNumber(g.startDate), to: dayNumber(g.expiresOn) }]));

  const units: { key: string; type: string; day: number; amount: number; order: number }[] = [];
  leaves.forEach((l, order) => {
    if (l.isHalfDay) { units.push({ key: l.key, type: l.type, day: dayNumber(l.startDate), amount: 0.5, order }); return; }
    for (let d = dayNumber(l.startDate); d <= dayNumber(l.endDate); d++) units.push({ key: l.key, type: l.type, day: d, amount: 1, order });
  });
  units.sort((a, b) => a.day - b.day || a.order - b.order);

  for (const u of units) {
    let left = u.amount;
    const usable = grants
      .filter(g => g.leaveType === u.type && bounds.get(g.id)!.from <= u.day && u.day <= bounds.get(g.id)!.to && byGrant.get(g.id)!.remaining > 0)
      .sort((a, b) => a.expiresOn.getTime() - b.expiresOn.getTime() || a.startDate.getTime() - b.startDate.getTime() || a.id.localeCompare(b.id));
    for (const g of usable) {
      if (left <= 0) break;
      const use = byGrant.get(g.id)!;
      const take = Math.min(use.remaining, left);
      use.used += take; use.remaining -= take; left -= take;
      use.firstDay = use.firstDay === null ? u.day : Math.min(use.firstDay, u.day);
      use.lastDay = use.lastDay === null ? u.day : Math.max(use.lastDay, u.day);
      byLeave.get(u.key)!.grant += take;
    }
    byLeave.get(u.key)!.regular += left;
  }
  return { byLeave, byGrant };
};

/** Until HR's table exists in the database, there are simply no grants. */
const missingTable = (e: any) => e?.code === 'P2021' || (/LeaveCarryForward/.test(String(e?.message)) && /does not exist/i.test(String(e?.message)));

export const loadGrants = async (userId: string, type?: string): Promise<Grant[]> => {
  try {
    return await prisma.leaveCarryForward.findMany({
      where: { userId, status: 'active', ...(type ? { leaveType: type } : {}) },
      select: { id: true, leaveType: true, days: true, startDate: true, expiresOn: true },
    });
  } catch (e) {
    if (missingTable(e)) return [];
    throw e;
  }
};

const fetchLeaves = (userId: string, types: string[], statuses: string[], from?: Date) => prisma.leaveRequest.findMany({
  where: { employeeId: userId, type: { in: types as any }, status: { in: statuses as any }, ...(from ? { endDate: { gte: from } } : {}) },
  select: { id: true, type: true, isHalfDay: true, startDate: true, endDate: true },
  orderBy: { startDate: 'asc' },
});

/**
 * Days of a leave type that count against the normal quota, for leaves starting inside `window`.
 * `extra` is a leave being asked for, included as if it were already on record.
 */
export const regularDaysInWindow = async (
  userId: string, type: string, window: { gte: Date; lt: Date }, statuses: string[], extra?: Omit<LeaveLike, 'key' | 'type'>,
): Promise<number> => {
  const grants = await loadGrants(userId, type);
  const inWindow = (d: Date) => d >= window.gte && d < window.lt;

  if (!grants.length) {
    const leaves = await prisma.leaveRequest.findMany({
      where: { employeeId: userId, type: type as any, status: { in: statuses as any }, startDate: window },
      select: { isHalfDay: true, startDate: true, endDate: true },
    });
    return leaves.reduce((s, l) => s + rawDays(l), 0) + (extra && inWindow(extra.startDate) ? rawDays(extra) : 0);
  }

  const earliest = grants.reduce((m, g) => (g.startDate < m ? g.startDate : m), grants[0].startDate);
  const rows = await fetchLeaves(userId, [type], statuses, new Date(Math.min(earliest.getTime(), window.gte.getTime())));
  const leaves: LeaveLike[] = rows.map(r => ({ key: r.id, type: r.type, isHalfDay: r.isHalfDay, startDate: r.startDate, endDate: r.endDate }));
  if (extra) leaves.push({ key: '__new__', type, ...extra });
  const { byLeave } = chargeLeaves(grants, leaves);
  return leaves.filter(l => inWindow(l.startDate)).reduce((s, l) => s + byLeave.get(l.key)!.regular, 0);
};

export type GrantState = 'upcoming' | 'active' | 'expired' | 'used_up';
export interface GrantSummary { id: string; leaveType: string; days: number; used: number; remaining: number; startDate: Date; expiresOn: Date; reason?: string; state: GrantState; firstDay: number | null; lastDay: number | null }

/** Every grant of the given employees with what has been used, as of `today` (midnight UTC of the calendar date). */
export const summarizeGrants = async (
  rows: (Grant & { userId: string; reason?: string; status?: string })[], today: Date,
): Promise<Map<string, GrantSummary>> => {
  const out = new Map<string, GrantSummary>();
  const t = dayNumber(today);
  const byUser = new Map<string, typeof rows>();
  rows.forEach(r => byUser.set(r.userId, [...(byUser.get(r.userId) || []), r]));
  for (const [userId, mine] of byUser) {
    const live = mine.filter(m => m.status !== 'cancelled');
    const leaves = live.length ? await fetchLeaves(userId, [...new Set(live.map(m => m.leaveType))], ['approved', 'dept_approved']) : [];
    const { byGrant } = chargeLeaves(live, leaves.map(r => ({ key: r.id, type: r.type, isHalfDay: r.isHalfDay, startDate: r.startDate, endDate: r.endDate })));
    for (const g of mine) {
      const u = byGrant.get(g.id) ?? { id: g.id, used: 0, remaining: g.days, firstDay: null, lastDay: null };
      const state: GrantState = u.remaining <= 0 ? 'used_up' : dayNumber(g.expiresOn) < t ? 'expired' : dayNumber(g.startDate) > t ? 'upcoming' : 'active';
      out.set(g.id, { id: g.id, leaveType: g.leaveType, days: g.days, used: u.used, remaining: u.remaining, startDate: g.startDate, expiresOn: g.expiresOn, reason: g.reason, state, firstDay: u.firstDay, lastDay: u.lastDay });
    }
  }
  return out;
};

export interface SplitPreview {
  fromGrants: number; fromQuota: number;
  grantsUsed: { expiresOn: Date; days: number }[];
  /** Windows of the grants that still have days, for explaining why dates are not covered */
  windows: { startDate: Date; expiresOn: Date }[];
  /** Requested days that no grant with days left covers, while some grant exists */
  outsideDays: number;
}

/** How a leave being asked for would be split between carried-forward days and the monthly quota. */
export const previewSplit = async (
  userId: string, type: string, statuses: string[], extra: Omit<LeaveLike, 'key' | 'type'>,
): Promise<SplitPreview> => {
  const grants = await loadGrants(userId, type);
  const total = rawDays(extra);
  if (!grants.length) return { fromGrants: 0, fromQuota: total, grantsUsed: [], windows: [], outsideDays: 0 };

  const earliest = grants.reduce((m, g) => (g.startDate < m ? g.startDate : m), grants[0].startDate);
  const rows = await fetchLeaves(userId, [type], statuses, earliest);
  const base: LeaveLike[] = rows.map(r => ({ key: r.id, type: r.type, isHalfDay: r.isHalfDay, startDate: r.startDate, endDate: r.endDate }));
  const before = chargeLeaves(grants, base);
  const after = chargeLeaves(grants, [...base, { key: '__new__', type, ...extra }]);
  const mine = after.byLeave.get('__new__')!;

  const open = grants.filter(g => (before.byGrant.get(g.id)?.remaining ?? 0) > 0);
  let outside = 0;
  const days = extra.isHalfDay ? [dayNumber(extra.startDate)] : Array.from({ length: Math.max(0, dayNumber(extra.endDate) - dayNumber(extra.startDate) + 1) }, (_, i) => dayNumber(extra.startDate) + i);
  for (const d of days) {
    if (!open.some(g => dayNumber(g.startDate) <= d && d <= dayNumber(g.expiresOn))) outside += extra.isHalfDay ? 0.5 : 1;
  }
  return {
    fromGrants: mine.grant, fromQuota: mine.regular,
    grantsUsed: grants.map(g => ({ expiresOn: g.expiresOn, days: (after.byGrant.get(g.id)?.used ?? 0) - (before.byGrant.get(g.id)?.used ?? 0) })).filter(g => g.days > 0),
    windows: open.map(g => ({ startDate: g.startDate, expiresOn: g.expiresOn })),
    outsideDays: outside,
  };
};
