/** What lies behind the Work Report figures: money overdue, flow, drop-off and rejections. */
import prisma from '../lib/prisma.js';
import { ENROLLED, QUEUES, REJECTED, between, staffOf, waitingApplications } from './workReport.js';
import { localDateKey, zonedTimeToInstant } from '../utils/orgTime.js';
import { addDays, enrollmentOrigin, enteredAt, isLate, targetWindow } from '../utils/workReportRules.js';

type Waiting = Awaited<ReturnType<typeof waitingApplications>>;
interface Scope { organizationId: string; from: string; to: string; tz: string; branchId?: string }

/** Unpaid fees past their due date, by the person named on the student */
export const overdueFees = async ({ organizationId, tz, branchId }: Scope) => {
  const [y, m, d] = localDateKey(new Date(), tz).split('-').map(Number);
  const [schedules, people] = await Promise.all([
    prisma.paymentSchedule.findMany({
      where: {
        organizationId,
        status: { not: 'paid' },
        dueDate: { lt: zonedTimeToInstant(y, m, d, 0, 0, 0, tz) },
        ...(branchId && { student: { OR: [{ branchId }, { enrolledByUser: { branchId } }] } }),
      },
      select: { amount: true, studentId: true, student: { select: { enrolledBy: true, referredBy: true } } },
    }),
    staffOf(organizationId, branchId),
  ]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const byPerson = new Map<string, { name: string; amount: number; students: Set<string> }>();
  for (const s of schedules) {
    const id = [s.student?.enrolledBy, s.student?.referredBy].find((value) => value && names.has(value)) || '';
    const row = byPerson.get(id) || { name: id ? names.get(id)! : 'No staff member named', amount: 0, students: new Set<string>() };
    row.amount += s.amount;
    if (s.studentId) row.students.add(s.studentId);
    byPerson.set(id, row);
  }
  return [...byPerson.entries()]
    .map(([id, r]) => ({ id: id || 'none', name: r.name, amount: Math.round(r.amount), students: r.students.size }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
};

/** Applications arriving at and cleared from each review stage, for the last eight weeks */
export const backlogFlow = async ({ organizationId, tz, branchId }: Scope, waiting: Waiting) => {
  const monday = targetWindow('weekly', localDateKey(new Date(), tz)).from;
  const weeks = [7, 6, 5, 4, 3, 2, 1, 0].map((back) => addDays(monday, -7 * back));
  const since = between(weeks[0], addDays(monday, 6), tz);
  const flow = [];
  for (const stage of ['operations', 'finance'] as const) {
    const at = stage === 'operations' ? 'departmentReviewedAt' : 'financeReviewedAt';
    const reviewed = await prisma.enrollment.findMany({
      where: { organizationId, [at]: since, ...(branchId && { salesUser: { branchId } }) },
      select: { statusHistory: true, createdAt: true, departmentReviewedAt: true, financeReviewedAt: true },
    });
    const week = (date: Date) => targetWindow('weekly', localDateKey(date, tz)).from;
    const arrived = [
      ...reviewed.map((e) => enteredAt(e.statusHistory, QUEUES[stage], e.createdAt, e[at] as Date)),
      ...waiting.filter((e) => e.stage === stage).map((e) => new Date(Date.now() - e.days * 86_400_000)),
    ].map(week);
    const cleared = reviewed.map((e) => week(e[at] as Date));
    flow.push({
      stage,
      weeks: weeks.map((start) => ({ start, arrived: arrived.filter((w) => w === start).length, cleared: cleared.filter((w) => w === start).length })),
    });
  }
  return flow;
};

/** Links sent through to students enrolled, and why applications were rejected, in the period */
export const funnelAndRejections = async ({ organizationId, from, to, tz, branchId }: Scope) => {
  const range = between(from, to, tz);
  const [invites, applications] = await Promise.all([
    prisma.studyCenterInvite.findMany({
      where: { organizationId, createdAt: range, ...(branchId && { referrer: { branchId } }) },
      select: { usedAt: true },
    }),
    prisma.enrollment.findMany({
      where: { organizationId, createdAt: range, ...(branchId && { salesUser: { branchId } }) },
      select: { status: true, statusHistory: true, departmentRemarks: true, financeRemarks: true, salesUser: { select: { name: true } } },
    }),
  ]);
  const viaLink = applications.filter((a) => enrollmentOrigin(a.statusHistory) === 'link');
  const rejected = applications.filter((a) => REJECTED.includes(a.status));
  const top = (values: string[]) => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const label of values) {
      const key = label.toLowerCase();
      counts.set(key, { label: counts.get(key)?.label || label, count: (counts.get(key)?.count || 0) + 1 });
    }
    return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 8);
  };
  return {
    funnel: [
      { label: 'Links sent', count: invites.length },
      { label: 'Links used', count: invites.filter((i) => i.usedAt).length },
      { label: 'Applications via link', count: viaLink.length },
      { label: 'Enrolled via link', count: viaLink.filter((a) => ENROLLED.includes(a.status)).length },
    ],
    rejectionReasons: top(rejected.map((a) => (a.departmentRemarks || a.financeRemarks || '').trim() || 'No reason written')),
    rejectionPeople: top(rejected.map((a) => a.salesUser?.name || 'No sales person')),
  };
};

/** Branches side by side; empty when there is nothing to compare */
export const branchComparison = async ({ organizationId, from, to, tz, branchId }: Scope, waiting: Waiting) => {
  if (branchId) return [];
  const branches = await prisma.branch.findMany({ where: { organizationId }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  if (branches.length < 2) return [];
  const range = between(from, to, tz);
  const [applications, payments, people] = await Promise.all([
    prisma.enrollment.findMany({ where: { organizationId, createdAt: range }, select: { salesUserId: true } }),
    prisma.paymentEntry.findMany({ where: { organizationId, receivedAt: range }, select: { amount: true, invoice: { select: { student: { select: { branchId: true } } } } } }),
    prisma.user.findMany({ where: { organizationId, branchId: { not: null }, role: { not: 'student' } }, select: { id: true, branchId: true } }),
  ]);
  const branchOf = new Map(people.map((p) => [p.id, p.branchId]));
  return branches.map((b) => ({
    id: b.id,
    name: b.name,
    enrollments: applications.filter((a) => branchOf.get(a.salesUserId || '') === b.id).length,
    collected: Math.round(payments.filter((p) => p.invoice.student?.branchId === b.id).reduce((sum, p) => sum + p.amount, 0)),
    late: waiting.filter((w) => branchOf.get(w.salesUserId || '') === b.id && isLate(w.days)).length,
  }));
};
