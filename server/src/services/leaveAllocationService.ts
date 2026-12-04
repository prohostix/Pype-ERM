import prisma from '../lib/prisma.js';
import { leaveMonthOf, type LeaveMonth } from '../utils/leavePeriod.js';
import { leaveMonthFor, orgLeaveCycle } from '../utils/orgLeaveCycle.js';
import { effectiveOfficeHours, resolveTimezone, localDateKey } from '../utils/orgTime.js';

/**
 * Monthly leave allocation is set up by HR, not by a scheduled job: HR is reminded when the
 * leave month is about to end, reviews the proposed numbers and generates the next month.
 */

export const QUOTA_FIELDS = ['sickLeave', 'casualLeave', 'earnedLeave', 'complementaryLeave', 'wfh'] as const;
export type Quota = Record<(typeof QUOTA_FIELDS)[number], number>;

/** Days before the leave month ends from which HR is reminded */
export const REMINDER_DAYS = 3;

/** Staff who are given leave: not students or centre admins; resigned and inactive people are not. */
export const ELIGIBLE = {
  role: { notIn: ['superadmin', 'student', 'center_admin'] as any },
  status: { in: ['active', 'on_leave'] as any },
};

const defaultsOf = (metadata: any): Quota | null => {
  const d = metadata?.leaveAllocationDefaults;
  if (!d || typeof d !== 'object') return null;
  const out: any = {};
  for (const f of QUOTA_FIELDS) {
    const v = Number(d[f] ?? 0);
    if (!Number.isFinite(v) || v < 0) return null;
    out[f] = v;
  }
  return out;
};

/** Today's calendar date in the organisation's own timezone, as midnight UTC. */
export const orgToday = async (organizationId: string, now = new Date()): Promise<Date> => {
  const hr = await prisma.hRSettings.findFirst({ where: { organizationId }, select: { officeHours: true, locations: true, location: true } });
  return new Date(`${localDateKey(now, resolveTimezone(effectiveOfficeHours(hr)))}T00:00:00Z`);
};

const nextMonthOf = ({ year, month }: LeaveMonth): LeaveMonth => (month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 });

/** The leave month an organisation is in, the one after it, and how many days are left. */
export const leaveMonthState = async (organizationId: string, now = new Date()) => {
  const cycle = await orgLeaveCycle(organizationId);
  const today = await orgToday(organizationId, now);
  const current = leaveMonthOf(cycle, today);
  const next = nextMonthOf(current);
  const [cur, nxt] = await Promise.all([leaveMonthFor(organizationId, current), leaveMonthFor(organizationId, next)]);
  const daysLeft = Math.round((new Date(`${cur.to}T00:00:00Z`).getTime() - today.getTime()) / 86400000);
  return { today, current: cur, next: nxt, daysLeft };
};

export interface Proposal extends Quota { userId: string; name: string; designation: string | null; source: 'earlier' | 'default' | 'none' }

/** Employees (within `userWhere`) with no allocation for the month, with the numbers proposed for them. */
export const proposeAllocations = async (
  organizationId: string,
  label: LeaveMonth,
  today: Date,
  userWhere: Record<string, any> = {},
  paging?: { skip: number; take: number; search?: string },
): Promise<{ total: number; rows: Proposal[]; summary: { earlier: number; default: number; none: number } }> => {
  const { year, month } = label;
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { metadata: true } });
  const defaults = defaultsOf(org?.metadata);

  const where: any = {
    organizationId, ...ELIGIBLE, ...userWhere,
    leaveAllocations: { none: { year, month } },
    // Someone who has not joined yet gets nothing
    NOT: [{ employeeProfileDetail: { is: { joinDate: { gt: today } } } }],
  };
  const total = await prisma.user.count({ where });
  const people = await prisma.user.findMany({
    where: paging?.search ? { AND: [where, { name: { contains: paging.search, mode: 'insensitive' } }] } : where,
    select: { id: true, name: true, designation: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    ...(paging ? { skip: paging.skip, take: paging.take } : {}),
  });

  const earlier = people.length ? await prisma.leaveAllocation.findMany({
    where: { organizationId, userId: { in: people.map(p => p.id) }, OR: [{ year: { lt: year } }, { year, month: { lt: month } }] },
    orderBy: [{ year: 'desc' }, { month: 'desc' }],
    distinct: ['userId'],
  }) : [];
  const earlierBy = new Map(earlier.map(a => [a.userId, a]));

  const summary = { earlier: 0, default: 0, none: 0 };
  const rows: Proposal[] = people.map(p => {
    const prev = earlierBy.get(p.id);
    if (prev) { summary.earlier++; return { userId: p.id, name: p.name, designation: p.designation ?? null, source: 'earlier', sickLeave: prev.sickLeave, casualLeave: prev.casualLeave, earnedLeave: prev.earnedLeave, complementaryLeave: prev.complementaryLeave, wfh: prev.wfh }; }
    if (defaults) { summary.default++; return { userId: p.id, name: p.name, designation: p.designation ?? null, source: 'default', ...defaults }; }
    summary.none++;
    return { userId: p.id, name: p.name, designation: p.designation ?? null, source: 'none', sickLeave: 0, casualLeave: 0, earnedLeave: 0, complementaryLeave: 0, wfh: 0 };
  });
  return { total, rows, summary };
};

export const countMissing = async (organizationId: string, label: LeaveMonth, today: Date, userWhere: Record<string, any> = {}) =>
  (await proposeAllocations(organizationId, label, today, userWhere, { skip: 0, take: 0 })).total;
