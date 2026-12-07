import { Response } from 'express';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import type { AuthRequest } from '../middleware/auth.js';
import { STAGES, type Stage, attention, between, monthlyTrend, orgTimezone, staffOf, teamReport, waitingApplications } from '../services/workReport.js';
import { backlogFlow, branchComparison, funnelAndRejections, overdueFees } from '../services/workInsights.js';
import { sendPushNotification } from '../services/notification.service.js';
import { localDateKey } from '../utils/orgTime.js';
import { LATE_AFTER_DAYS, STALE_AFTER_DAYS, TEAMS, Team, addDays, daysBetween, isLate } from '../utils/workReportRules.js';

const fail = (res: Response, status: number, message: string) => { res.status(status).json({ success: false, message }); };

/** CEO and General Manager see the organization; a Branch Manager their branch. Null: not allowed. */
const reach = async (req: AuthRequest): Promise<{ branchId?: string } | null> => {
  if (['ceo', 'general_manager'].includes(req.user.role)) return {};
  const managed = await prisma.branch.findFirst({ where: { branchManagerId: req.user.id }, select: { id: true } });
  const branchId = managed?.id || (req.user.role === 'branch_manager' ? req.user.branchId : null);
  return branchId ? { branchId } : null;
};

const period = async (req: AuthRequest) => {
  const tz = await orgTimezone(req.user.organizationId);
  const today = localDateKey(new Date(), tz);
  const date = (value: unknown) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : null);
  const to = date(req.query.to) || today;
  let from = date(req.query.from) || `${to.slice(0, 8)}01`;
  if (from > to) from = to;
  // A year is the longest report
  if (daysBetween(new Date(from), new Date(to)) > 366) from = addDays(to, -366);
  return { tz, from, to };
};

const totalsOf = (rows: Record<string, unknown>[]) => {
  const totals: Record<string, number> = {};
  for (const row of rows) {
    for (const [key, value] of Object.entries(row)) {
      if (typeof value === 'number') totals[key] = Math.round(((totals[key] || 0) + value) * 10) / 10;
    }
  }
  return totals;
};

export const getWorkReport = asyncHandler(async (req: AuthRequest, res: Response) => {
  const access = await reach(req);
  if (!access) return fail(res, 403, 'You do not have permission to do this');
  const team = TEAMS.includes(req.query.team as Team) ? (req.query.team as Team) : 'sales';
  const organizationId = req.user.organizationId;
  const branchId = access.branchId || (typeof req.query.branchId === 'string' && req.query.branchId) || undefined;
  const { tz, from, to } = await period(req);
  const search = String(req.query.search || '').trim().toLowerCase();

  const everyone = (await staffOf(organizationId, branchId)).filter((p) => p.team === team);
  const people = everyone.filter((p) => p.name.toLowerCase().includes(search));
  // The period of the same length just before, to compare with
  const length = Math.round(daysBetween(new Date(from), new Date(to))) + 1;
  const rows = await teamReport(team, { organizationId, from, to, tz, branchId }, people);
  const before = await teamReport(team, { organizationId, from: addDays(from, -length), to: addDays(from, -1), tz, branchId }, people);

  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));
  const all = req.query.export === '1';
  res.json({
    success: true,
    data: all ? rows : rows.slice((page - 1) * limit, page * limit),
    total: rows.length,
    totals: totalsOf(rows),
    previous: totalsOf(before),
    from,
    to,
  });
});

export const getWorkReportOverview = asyncHandler(async (req: AuthRequest, res: Response) => {
  const access = await reach(req);
  if (!access) return fail(res, 403, 'You do not have permission to do this');
  const branchId = access.branchId || (typeof req.query.branchId === 'string' && req.query.branchId) || undefined;
  const [overview, branches] = await Promise.all([
    attention(req.user.organizationId, branchId),
    access.branchId ? [] : prisma.branch.findMany({ where: { organizationId: req.user.organizationId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  res.json({ success: true, data: { ...overview, branches } });
});

const paging = (req: AuthRequest) => ({
  page: Math.max(1, Number(req.query.page) || 1),
  limit: Math.min(100, Math.max(1, Number(req.query.limit) || 10)),
});

const branchFor = (req: AuthRequest, own?: string, asked: unknown = req.query.branchId) =>
  own || (typeof asked === 'string' && asked) || undefined;

/** The applications waiting at one stage: late, stale or all, longest first */
export const getWorkReportWaiting = asyncHandler(async (req: AuthRequest, res: Response) => {
  const access = await reach(req);
  if (!access) return fail(res, 403, 'You do not have permission to do this');
  const stage = String(req.query.stage) as Stage;
  if (!(stage in STAGES)) return fail(res, 400, 'Choose a stage');
  const group = String(req.query.group || 'late');
  const rows = (await waitingApplications(req.user.organizationId, branchFor(req, access.branchId)))
    .filter((r) => r.stage === stage && (group === 'late' ? isLate(r.days) : group === 'stale' ? r.days > STALE_AFTER_DAYS : true))
    .sort((a, b) => b.days - a.days || a.id.localeCompare(b.id));
  const { page, limit } = paging(req);
  res.json({ success: true, data: req.query.export === '1' ? rows : rows.slice((page - 1) * limit, page * limit), total: rows.length });
});

/** Reminds whoever holds a stage's late applications, at most once a day each */
export const nudgeWorkReport = asyncHandler(async (req: AuthRequest, res: Response) => {
  const access = await reach(req);
  if (!access) return fail(res, 403, 'You do not have permission to do this');
  const stage = String(req.body.stage) as Stage;
  if (!(stage in STAGES)) return fail(res, 400, 'Choose a stage');
  const organizationId = req.user.organizationId;
  const branchId = branchFor(req, access.branchId, req.body.branchId);
  const late = (await waitingApplications(organizationId, branchId)).filter((r) => r.stage === stage && isLate(r.days));
  if (!late.length) return fail(res, 400, 'Nothing is late at this stage');

  // Sales applications belong to a person; the other queues belong to the whole team
  const counts = new Map<string, number>();
  if (stage === 'sales') late.forEach((r) => { if (r.salesUserId) counts.set(r.salesUserId, (counts.get(r.salesUserId) || 0) + 1); });
  else (await staffOf(organizationId, branchId)).filter((p) => p.team === stage).forEach((p) => counts.set(p.id, late.length));

  const title = `Late applications: ${STAGES[stage]}`;
  const recent = await prisma.notification.findMany({
    where: { organizationId, title, userId: { in: [...counts.keys()] }, createdAt: { gte: new Date(Date.now() - 86_400_000) } },
    select: { userId: true },
  });
  recent.forEach((n) => counts.delete(n.userId));
  if (!counts.size) return fail(res, 400, counts.size === 0 && recent.length ? 'They were already reminded in the last 24 hours' : 'There is no one to remind');

  const text = (count: number) => `${count} application${count === 1 ? ' is' : 's are'} waiting more than ${LATE_AFTER_DAYS} days. Please clear them.`;
  await prisma.notification.createMany({
    data: [...counts].map(([userId, count]) => ({ organizationId, userId, title, message: text(count), type: 'system' as const })),
  });
  counts.forEach((count, userId) => sendPushNotification(userId, title, text(count), { type: 'work_report' }).catch(console.error));
  res.json({ success: true, sent: counts.size });
});

export const getWorkReportInsights = asyncHandler(async (req: AuthRequest, res: Response) => {
  const access = await reach(req);
  if (!access) return fail(res, 403, 'You do not have permission to do this');
  const scope = { organizationId: req.user.organizationId, branchId: branchFor(req, access.branchId), ...(await period(req)) };
  // One after another: running them together takes most of the database connections
  const waiting = await waitingApplications(scope.organizationId, scope.branchId);
  const overdue = await overdueFees(scope);
  const flow = await backlogFlow(scope, waiting);
  const rest = await funnelAndRejections(scope);
  const branches = await branchComparison(scope, waiting);
  const { page, limit } = paging(req);
  res.json({
    success: true,
    data: {
      ...rest,
      flow,
      branches,
      overdue: {
        rows: overdue.slice((page - 1) * limit, page * limit),
        total: overdue.length,
        amount: overdue.reduce((sum, r) => sum + r.amount, 0),
      },
    },
  });
});

/** One person: figures, six-month trend and the applications behind them */
const personReport = async (req: AuthRequest, res: Response, userId: string, branchId?: string) => {
  const organizationId = req.user.organizationId;
  const person = (await staffOf(organizationId, branchId)).find((p) => p.id === userId);
  if (!person) return fail(res, 404, 'No report is kept for this person');
  const { tz, from, to } = await period(req);
  const scope = { organizationId, tz, branchId };
  const column = person.team === 'operations' ? 'departmentReviewedBy' : person.team === 'finance' ? 'financeReviewedBy' : 'salesUserId';
  const dateColumn = person.team === 'operations' ? 'departmentReviewedAt' : person.team === 'finance' ? 'financeReviewedAt' : 'createdAt';
  const where = { organizationId, [column]: userId, [dateColumn]: between(from, to, tz) };
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));

  const rows = await teamReport(person.team, { ...scope, from, to }, [person]);
  const trend = await monthlyTrend(person.team, scope, person, to);
  const [records, total] = await Promise.all([
    prisma.enrollment.findMany({
      where,
      select: { id: true, status: true, createdAt: true, studentName: true, program: { select: { name: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.enrollment.count({ where }),
  ]);
  res.json({
    success: true,
    data: {
      person,
      figures: rows[0],
      trend,
      records: records.map((r) => ({ id: r.id, student: r.studentName, program: r.program?.name || '', status: r.status, date: r.createdAt })),
      total,
    },
  });
};

export const getWorkReportPerson = asyncHandler(async (req: AuthRequest, res: Response) => {
  const access = await reach(req);
  if (!access) return fail(res, 403, 'You do not have permission to do this');
  await personReport(req, res, req.params.id, access.branchId);
});

export const getMyWorkReport = asyncHandler(async (req: AuthRequest, res: Response) => {
  await personReport(req, res, req.user.id);
});
