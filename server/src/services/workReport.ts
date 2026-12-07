/** Numbers behind the Work Report, calculated from the records themselves. */
import prisma from '../lib/prisma.js';
import { OPS_PENDING_STATUSES } from '../controllers/enrollmentReviewController.js';
import { resolveTimezone, zonedTimeToInstant, localDateKey, effectiveOfficeHours } from '../utils/orgTime.js';
import {
  AGE_BUCKETS, LATE_AFTER_DAYS, STALE_AFTER_DAYS, Team, addDays, ageBucket, daysBetween, enrollmentOrigin, enteredAt, forecast, isLate, targetWindow, teamOf,
} from '../utils/workReportRules.js';

export const QUEUES = {
  sales: ['sales_verification_pending', 'sales_admin_review'],
  operations: OPS_PENDING_STATUSES,
  finance: ['finance_review', 'provisional_finance_pending'],
};
export const REJECTED = ['rejected', 'ops_rejected', 'provisional_finance_rejected', 'dropped'];
export const ENROLLED = ['enrolled', 'completed'];

export const orgTimezone = async (organizationId: string): Promise<string> => {
  const settings = await prisma.hRSettings.findFirst({ where: { organizationId } });
  return resolveTimezone(settings ? effectiveOfficeHours(settings) : null);
};

const startOf = (date: string, tz: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return zonedTimeToInstant(y, m, d, 0, 0, 0, tz);
};

/** Instants covering the local dates from..to, both included */
export const between = (from: string, to: string, tz: string) => ({ gte: startOf(from, tz), lt: startOf(addDays(to, 1), tz) });

export const staffOf = async (organizationId: string, branchId?: string) => {
  const users = await prisma.user.findMany({
    where: { organizationId, status: { not: 'resigned' }, role: { not: 'student' }, ...(branchId && { branchId }) },
    select: { id: true, name: true, role: true, designation: true, department: { select: { type: true } }, branch: { select: { name: true } } },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return users.flatMap((u) => {
    const team = teamOf(u.role, u.department?.type);
    return team ? [{ id: u.id, name: u.name, designation: u.designation || '', branch: u.branch?.name || '', team }] : [];
  });
};

export type Row = Record<string, string | number | null> & { id: string; name: string };

interface Scope { organizationId: string; from: string; to: string; tz: string; branchId?: string }

const round = (value: number) => Math.round(value * 10) / 10;
const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : null);

/** Adds `value` to `field` of the person's row, if they are in this report */
const adder = (rows: Map<string, Row>) => (userId: string | null | undefined, field: string, value = 1) => {
  const row = userId ? rows.get(userId) : undefined;
  if (row) row[field] = round(Number(row[field] || 0) + value);
};

const salesWork = async (scope: Scope, ids: string[], rows: Map<string, Row>) => {
  const { organizationId, from, to, tz } = scope;
  const range = between(from, to, tz);
  const add = adder(rows);
  const [enrollments, invites, payments] = await Promise.all([
    prisma.enrollment.findMany({
      where: { organizationId, salesUserId: { in: ids }, createdAt: range },
      select: { salesUserId: true, status: true, statusHistory: true },
    }),
    prisma.studyCenterInvite.findMany({ where: { organizationId, referredBy: { in: ids }, createdAt: range }, select: { referredBy: true, usedAt: true } }),
    prisma.paymentEntry.findMany({
      where: { organizationId, receivedAt: range, invoice: { student: { OR: [{ enrolledBy: { in: ids } }, { referredBy: { in: ids } }] } } },
      select: { amount: true, invoice: { select: { student: { select: { enrolledBy: true, referredBy: true } } } } },
    }),
  ]);
  for (const e of enrollments) {
    add(e.salesUserId, 'enrollments');
    add(e.salesUserId, enrollmentOrigin(e.statusHistory));
    if (ENROLLED.includes(e.status)) add(e.salesUserId, 'enrolled');
    if (REJECTED.includes(e.status)) add(e.salesUserId, 'rejected');
  }
  for (const i of invites) {
    add(i.referredBy, 'linksSent');
    if (i.usedAt) add(i.referredBy, 'linksUsed');
  }
  for (const p of payments) {
    const student = p.invoice.student;
    // One person is credited, even when two are named on the student
    add(student?.enrolledBy && rows.has(student.enrolledBy) ? student.enrolledBy : student?.referredBy, 'collected', p.amount);
  }
  await targetProgress(scope, ids, rows);
};

/** Progress against enrollment ("students") and amount ("revenue") targets, for the period containing `to` */
const targetProgress = async ({ organizationId, to, tz }: Scope, ids: string[], rows: Map<string, Row>) => {
  const targets = await prisma.target.findMany({
    where: { organizationId, employeeId: { in: ids }, type: { in: ['students', 'revenue'] } },
    select: { employeeId: true, type: true, period: true, target: true },
    orderBy: { createdAt: 'asc' },
  });
  // The newest target of each kind is the one in force
  const current = new Map(targets.map((t) => [`${t.employeeId}:${t.type}`, t]));
  const groups = new Map<string, typeof targets>();
  for (const t of current.values()) groups.set(`${t.type}:${t.period}`, [...(groups.get(`${t.type}:${t.period}`) || []), t]);

  for (const group of groups.values()) {
    const { type, period } = group[0];
    const window = targetWindow(period, to);
    const range = between(window.from, window.to, tz);
    const people = group.map((t) => t.employeeId as string);
    const done = new Map<string, number>();
    if (type === 'students') {
      const found = await prisma.enrollment.findMany({
        where: { organizationId, salesUserId: { in: people }, createdAt: range, status: { notIn: REJECTED } },
        select: { salesUserId: true },
      });
      for (const e of found) done.set(e.salesUserId!, (done.get(e.salesUserId!) || 0) + 1);
    } else {
      const found = await prisma.paymentEntry.findMany({
        where: { organizationId, receivedAt: range, invoice: { student: { OR: [{ enrolledBy: { in: people } }, { referredBy: { in: people } }] } } },
        select: { amount: true, invoice: { select: { student: { select: { enrolledBy: true, referredBy: true } } } } },
      });
      for (const p of found) {
        const s = p.invoice.student;
        const who = s?.enrolledBy && people.includes(s.enrolledBy) ? s.enrolledBy : s?.referredBy;
        if (who) done.set(who, (done.get(who) || 0) + p.amount);
      }
    }
    const field = type === 'students' ? 'enrollmentTarget' : 'amountTarget';
    for (const t of group) {
      const row = rows.get(t.employeeId as string);
      if (!row) continue;
      row[field] = percent(done.get(t.employeeId as string) || 0, t.target);
      const projected = row[field] === null ? null : forecast(Number(row[field]), window.from, window.to, localDateKey(new Date(), tz));
      row[type === 'students' ? 'enrollmentForecast' : 'amountForecast'] = projected;
    }
  }
};

const reviewWork = async (team: 'operations' | 'finance', scope: Scope, ids: string[], rows: Map<string, Row>) => {
  const { organizationId, from, to, tz } = scope;
  const range = between(from, to, tz);
  const add = adder(rows);
  const by = team === 'operations' ? 'departmentReviewedBy' : 'financeReviewedBy';
  const at = team === 'operations' ? 'departmentReviewedAt' : 'financeReviewedAt';
  const reviewed = await prisma.enrollment.findMany({
    where: { organizationId, [by]: { in: ids }, [at]: range },
    select: { status: true, statusHistory: true, createdAt: true, departmentReviewedBy: true, departmentReviewedAt: true, financeReviewedBy: true, financeReviewedAt: true },
  });
  const spent = new Map<string, number>();
  for (const e of reviewed) {
    const who = e[by] as string;
    const when = e[at] as Date;
    add(who, 'reviewed');
    if (REJECTED.includes(e.status)) add(who, 'rejected');
    spent.set(who, (spent.get(who) || 0) + daysBetween(enteredAt(e.statusHistory, QUEUES[team], e.createdAt, when), when));
  }
  for (const [who, days] of spent) {
    const row = rows.get(who);
    if (row) row.averageDays = round(days / Number(row.reviewed));
  }
  if (team === 'operations') {
    const logs = await prisma.documentLog.groupBy({ by: ['loggedBy', 'type'], where: { organizationId, loggedBy: { in: ids }, createdAt: range }, _count: true });
    for (const log of logs) add(log.loggedBy, log.type === 'dispatched' ? 'documentsOut' : 'documentsIn', log._count);
    return;
  }
  const [receipts, payments] = await Promise.all([
    prisma.enrollment.groupBy({ by: ['receiptVerifiedBy'], where: { organizationId, receiptVerifiedBy: { in: ids }, receiptVerifiedAt: range }, _count: true }),
    prisma.paymentEntry.groupBy({ by: ['receivedBy'], where: { organizationId, receivedBy: { in: ids }, createdAt: range }, _count: true, _sum: { amount: true } }),
  ]);
  for (const r of receipts) add(r.receiptVerifiedBy, 'receiptsVerified', r._count);
  for (const p of payments) {
    add(p.receivedBy, 'payments', p._count);
    add(p.receivedBy, 'paymentAmount', p._sum.amount || 0);
  }
};

/** Tasks and attendance, shown for every team */
const commonWork = async ({ organizationId, from, to, tz }: Scope, ids: string[], rows: Map<string, Row>) => {
  const add = adder(rows);
  const [completed, overdue, attendance] = await Promise.all([
    prisma.task.groupBy({ by: ['assignedTo'], where: { organizationId, assignedTo: { in: ids }, completedAt: between(from, to, tz) }, _count: true }),
    prisma.task.groupBy({ by: ['assignedTo'], where: { organizationId, assignedTo: { in: ids }, status: { not: 'completed' }, deadline: { lt: new Date() } }, _count: true }),
    // Attendance dates are stored as the calendar day itself
    prisma.attendance.groupBy({
      by: ['employeeId', 'status'],
      where: { organizationId, employeeId: { in: ids }, date: { gte: new Date(`${addDays(from, -1)}T12:00:00Z`), lt: new Date(`${to}T12:00:00Z`) } },
      _count: true,
    }),
  ]);
  for (const t of completed) add(t.assignedTo, 'tasksDone', t._count);
  for (const t of overdue) add(t.assignedTo, 'tasksOverdue', t._count);
  for (const a of attendance) {
    const worth = ['present', 'late', 'wfh'].includes(a.status) ? 1 : a.status === 'half_day' ? 0.5 : 0;
    if (worth) add(a.employeeId, 'daysPresent', worth * a._count);
  }
};

const ZERO_FIELDS: Record<Team, string[]> = {
  sales: ['enrollments', 'direct', 'link', 'enrolled', 'rejected', 'linksSent', 'linksUsed', 'collected'],
  operations: ['reviewed', 'rejected', 'documentsIn', 'documentsOut'],
  finance: ['reviewed', 'rejected', 'receiptsVerified', 'payments', 'paymentAmount'],
  others: [],
};
/** The figure each team is ordered and trended by */
export const MAIN_FIELD: Record<Team, string> = { sales: 'enrollments', operations: 'reviewed', finance: 'reviewed', others: 'tasksDone' };

export const teamReport = async (team: Team, scope: Scope, people: Awaited<ReturnType<typeof staffOf>>): Promise<Row[]> => {
  const rows = new Map<string, Row>(people.map((p) => [p.id, {
    id: p.id, name: p.name, designation: p.designation, branch: p.branch,
    ...Object.fromEntries([...ZERO_FIELDS[team], 'tasksDone', 'tasksOverdue', 'daysPresent'].map((f) => [f, 0])),
  } as Row]));
  const ids = [...rows.keys()];
  if (!ids.length) return [];
  await Promise.all([
    commonWork(scope, ids, rows),
    team === 'sales' ? salesWork(scope, ids, rows) : team === 'others' ? null : reviewWork(team, scope, ids, rows),
  ]);
  const main = MAIN_FIELD[team];
  for (const row of rows.values()) {
    // Output per day present, so leave does not count against anyone
    row.perDay = Number(row.daysPresent) ? round(Number(row[main] || 0) / Number(row.daysPresent)) : null;
    if (team === 'sales') row.conversion = percent(Number(row.linksUsed), Number(row.linksSent));
  }
  return [...rows.values()].sort((a, b) => Number(b[main] || 0) - Number(a[main] || 0) || a.name.localeCompare(b.name));
};

export const STAGES = { sales: 'Sales verification', operations: 'Operations review', finance: 'Finance verification' };
export type Stage = keyof typeof STAGES;

/** Every application waiting now, with its stage, age and the money tied to it */
export const waitingApplications = async (organizationId: string, branchId?: string) => {
  const waiting = await prisma.enrollment.findMany({
    where: {
      organizationId,
      status: { in: [...QUEUES.sales, ...QUEUES.operations, ...QUEUES.finance] },
      ...(branchId && { salesUser: { branchId } }),
    },
    select: {
      id: true, studentName: true, status: true, statusHistory: true, createdAt: true, salesUserId: true, initialPaymentAmount: true,
      program: { select: { name: true } }, salesUser: { select: { name: true } }, payment: { select: { amount: true } },
    },
  });
  const now = new Date();
  return waiting.map((e) => ({
    id: e.id,
    student: e.studentName,
    program: e.program?.name || '',
    salesUserId: e.salesUserId,
    salesPerson: e.salesUser?.name || '',
    status: e.status,
    stage: (Object.keys(STAGES) as Stage[]).find((stage) => QUEUES[stage].includes(e.status))!,
    days: Math.floor(daysBetween(enteredAt(e.statusHistory, [e.status], e.createdAt), now)),
    amount: e.payment?.amount ?? e.initialPaymentAmount ?? 0,
  }));
};

/** Applications waiting now at each stage, by how long they have waited */
export const pipeline = async (organizationId: string, branchId?: string) => {
  const all = await waitingApplications(organizationId, branchId);
  return (Object.keys(STAGES) as Stage[]).map((team) => {
    const items = all.filter((e) => e.stage === team);
    const buckets = AGE_BUCKETS.map(() => 0);
    items.forEach((e) => { buckets[ageBucket(e.days)] += 1; });
    const late = items.filter((e) => isLate(e.days));
    return {
      team,
      label: STAGES[team],
      waiting: items.length,
      late: late.length,
      stale: items.filter((e) => e.days > STALE_AFTER_DAYS).length,
      oldestDays: Math.max(0, ...late.map((e) => e.days)),
      amount: Math.round(items.reduce((sum, e) => sum + e.amount, 0)),
      buckets,
    };
  });
};

export const attention = async (organizationId: string, branchId?: string) => {
  const tz = await orgTimezone(organizationId);
  const today = localDateKey(new Date(), tz);
  const people = await staffOf(organizationId, branchId);
  const sales = people.filter((p) => p.team === 'sales').map((p) => p.id);
  const [stages, active, overdue] = await Promise.all([
    pipeline(organizationId, branchId),
    prisma.enrollment.groupBy({ by: ['salesUserId'], where: { organizationId, salesUserId: { in: sales }, createdAt: between(addDays(today, -6), today, tz) } }),
    prisma.task.count({ where: { organizationId, assignedTo: { in: people.map((p) => p.id) }, status: { not: 'completed' }, deadline: { lt: new Date() } } }),
  ]);
  const items = stages.filter((s) => s.late).map((s) => ({
    team: s.team as Team,
    text: `${s.late} waiting in ${s.label.toLowerCase()} for over ${LATE_AFTER_DAYS} days (oldest ${s.oldestDays})`,
  }));
  const idle = sales.length - active.length;
  if (idle > 0) items.push({ team: 'sales', text: `${idle} of ${sales.length} sales staff have no enrollment in the last 7 days` });
  if (overdue > 0) items.push({ team: 'others', text: `${overdue} tasks are past their deadline` });
  return { stages, items };
};

/** The main figure of one person for each of the last six months */
export const monthlyTrend = async (team: Team, scope: Omit<Scope, 'from' | 'to'>, person: Awaited<ReturnType<typeof staffOf>>[number], to: string) => {
  const [y, m] = to.split('-').map(Number);
  const months = [5, 4, 3, 2, 1, 0].map((back) => new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 10));
  const trend = [];
  // One month at a time, to leave database connections for everyone else
  for (const first of months) {
    const [row] = await teamReport(team, { ...scope, ...targetWindow('monthly', first) }, [person]);
    trend.push({ month: first.slice(0, 7), value: Number(row?.[MAIN_FIELD[team]] || 0) });
  }
  return trend;
};
