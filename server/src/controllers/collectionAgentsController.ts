import { Response } from 'express';
import prisma from '../lib/prisma.js';
import { Prisma } from '../generated/client/index.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import type { AuthRequest } from '../middleware/auth.js';

const GLOBAL_ROLES = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
// Roles that see every agent. Any other collection agent sees only their own figures.
const SEE_ALL_ROLES = [...GLOBAL_ROLES, 'finance_admin', 'finance_sub_admin', 'collections_admin'];

const round = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

/** Today, This Week (from Sunday), This Month or a custom day range. `null` when a custom range is not valid. */
const readPeriod = (query: any): { from: Date; to: Date; range: string } | null => {
  const now = new Date();
  const range = ['today', 'this_week', 'this_month', 'custom'].includes(query.range) ? String(query.range) : 'this_month';
  if (range === 'today') return { from: startOfDay(now), to: endOfDay(now), range };
  if (range === 'this_week') return { from: startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay())), to: endOfDay(now), range };
  if (range === 'this_month') return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: endOfDay(now), range };
  const ok = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (!ok(query.from) || !ok(query.to)) return null;
  const from = new Date(`${query.from}T00:00:00`);
  const to = new Date(`${query.to}T23:59:59.999`);
  if (isNaN(from.getTime()) || isNaN(to.getTime()) || from > to || to.getTime() - from.getTime() > 400 * 86400000) return null;
  return { from, to, range };
};

/** Branch-limited people only see money from students of their own branch, the same students the Collections panel shows. */
const branchCondition = (req: AuthRequest) => {
  const branchId = !GLOBAL_ROLES.includes(req.user.role) ? req.user.branchId : null;
  if (!branchId) return Prisma.empty;
  return Prisma.sql`AND (s."branchId" = ${branchId}
    OR EXISTS (SELECT 1 FROM "User" eu WHERE eu.id = s."enrolledBy" AND eu."branchId" = ${branchId})
    OR EXISTS (SELECT 1 FROM "Enrollment" e JOIN "User" su ON su.id = e."salesUserId" WHERE e."studentId" = s.id AND su."branchId" = ${branchId}))`;
};

interface AgentFigures { total: number; transactions: number; students: number; pending: number; today: number; reminders: number; markedPaid: number }
const NONE: AgentFigures = { total: 0, transactions: 0, students: 0, pending: 0, today: 0, reminders: 0, markedPaid: 0 };

/** One row per agent. Aggregated in the database, so the size follows the number of agents, not payments. */
const figures = async (req: AuthRequest, from: Date, to: Date): Promise<Map<string, AgentFigures>> => {
  const org = req.user.organizationId;
  const branch = branchCondition(req);
  const day = new Date();
  const [main, today, pending, reminders, marked] = await Promise.all([
    prisma.$queryRaw<{ agent: string; total: number; transactions: bigint; students: bigint }[]>`
      SELECT COALESCE(p."collectedBy", p."receivedBy") AS agent, COALESCE(SUM(p.amount), 0) AS total, COUNT(*) AS transactions, COUNT(DISTINCT i."studentId") AS students
      FROM "PaymentEntry" p
      JOIN "Invoice" i ON i.id = p."invoiceId"
      LEFT JOIN "Student" s ON s.id = i."studentId"
      WHERE p."organizationId" = ${org} AND p."receivedAt" >= ${from} AND p."receivedAt" <= ${to} ${branch}
      GROUP BY COALESCE(p."collectedBy", p."receivedBy")`,
    prisma.$queryRaw<{ agent: string; total: number }[]>`
      SELECT COALESCE(p."collectedBy", p."receivedBy") AS agent, COALESCE(SUM(p.amount), 0) AS total
      FROM "PaymentEntry" p
      JOIN "Invoice" i ON i.id = p."invoiceId"
      LEFT JOIN "Student" s ON s.id = i."studentId"
      WHERE p."organizationId" = ${org} AND p."receivedAt" >= ${startOfDay(day)} AND p."receivedAt" <= ${endOfDay(day)} ${branch}
      GROUP BY COALESCE(p."collectedBy", p."receivedBy")`,
    // Dues still open (as in the Collections panel) for the students each agent collected from in this period
    prisma.$queryRaw<{ agent: string; total: number }[]>`
      SELECT c.agent, COALESCE(SUM(ps.amount), 0) AS total
      FROM (
        SELECT DISTINCT COALESCE(p."collectedBy", p."receivedBy") AS agent, i."studentId" AS student_id
        FROM "PaymentEntry" p
        JOIN "Invoice" i ON i.id = p."invoiceId"
        LEFT JOIN "Student" s ON s.id = i."studentId"
        WHERE p."organizationId" = ${org} AND p."receivedAt" >= ${from} AND p."receivedAt" <= ${to} AND i."studentId" IS NOT NULL ${branch}
      ) c
      JOIN "PaymentSchedule" ps ON ps."studentId" = c.student_id AND ps."organizationId" = ${org} AND ps.status <> 'paid'
      GROUP BY c.agent`,
    // Fee reminders each agent sent from Collections
    prisma.$queryRaw<{ agent: string; total: bigint }[]>`
      SELECT "sentBy" AS agent, COUNT(*) AS total FROM "CommunicationLog"
      WHERE "organizationId" = ${org} AND category = 'PAYMENT_REMINDER' AND "sentBy" IS NOT NULL AND "createdAt" >= ${from} AND "createdAt" <= ${to}
      GROUP BY "sentBy"`,
    // Schedules each agent marked paid
    prisma.$queryRaw<{ agent: string; total: bigint }[]>`
      SELECT ps."paidMarkedBy" AS agent, COUNT(*) AS total
      FROM "PaymentSchedule" ps
      LEFT JOIN "Student" s ON s.id = ps."studentId"
      WHERE ps."organizationId" = ${org} AND ps."paidMarkedBy" IS NOT NULL AND ps.status = 'paid' AND ps."paidAt" >= ${from} AND ps."paidAt" <= ${to} ${branch}
      GROUP BY ps."paidMarkedBy"`,
  ]);
  const result = new Map<string, AgentFigures>();
  const entry = (id: string) => {
    if (!result.has(id)) result.set(id, { ...NONE });
    return result.get(id)!;
  };
  main.forEach((r) => Object.assign(entry(r.agent), { total: round(r.total), transactions: Number(r.transactions), students: Number(r.students) }));
  today.forEach((r) => { entry(r.agent).today = round(r.total); });
  pending.forEach((r) => { entry(r.agent).pending = round(r.total); });
  reminders.forEach((r) => { entry(r.agent).reminders = Number(r.total); });
  marked.forEach((r) => { entry(r.agent).markedPaid = Number(r.total); });
  return result;
};

// GET /collections/agents?range=&from=&to=&page=&limit=&search=&ids=a,b
export const getCollectionAgents = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const period = readPeriod(req.query);
  if (!period) {
    res.status(400).json({ success: false, message: 'Choose a valid date range (From not after To, within about a year)' });
    return;
  }
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10));
  const search = String(req.query.search || '').trim().slice(0, 100);
  const wanted = String(req.query.ids || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 4);
  const seesAll = SEE_ALL_ROLES.includes(req.user.role);

  const byAgent = await figures(req, period.from, period.to);
  // Everyone who collected in this period, plus appointed agents who have not collected yet
  const appointed = (await prisma.collectionOverseer.findMany({ where: { organizationId }, select: { userId: true }, take: 1000 })).map((o) => o.userId);
  let universe = [...new Set([...byAgent.keys(), ...appointed])];
  if (!seesAll) universe = universe.filter((id) => id === req.user.id);
  if (wanted.length) universe = universe.filter((id) => wanted.includes(id));

  const of = (id: string) => byAgent.get(id) || NONE;
  const rank = (a: string, b: string) => of(b).total - of(a).total || (of(b).reminders + of(b).markedPaid) - (of(a).reminders + of(a).markedPaid) || a.localeCompare(b);
  const userFields = { id: true, name: true, email: true, role: true } as const;

  let pageUsers: { id: string; name: string; email: string; role: string }[];
  let total: number;
  if (search && !wanted.length) {
    const contains = { contains: search, mode: 'insensitive' as const };
    const matched = await prisma.user.findMany({ where: { organizationId, id: { in: universe }, OR: [{ name: contains }, { email: contains }] }, select: userFields, take: 1000 });
    matched.sort((a, b) => rank(a.id, b.id));
    total = matched.length;
    pageUsers = matched.slice((page - 1) * limit, page * limit);
  } else {
    const ordered = universe.sort(rank);
    total = ordered.length;
    const slice = wanted.length ? ordered : ordered.slice((page - 1) * limit, page * limit);
    const users = await prisma.user.findMany({ where: { organizationId, id: { in: slice } }, select: userFields });
    pageUsers = slice.map((id) => users.find((u) => u.id === id)).filter((u): u is NonNullable<typeof u> => Boolean(u));
  }

  const sum = (pick: (f: AgentFigures) => number) => round(universe.reduce((t, id) => t + pick(of(id)), 0));
  res.json({
    success: true,
    total,
    period: { range: period.range, from: period.from, to: period.to },
    seesAll,
    stats: { seesAll, collected: sum((f) => f.total), today: sum((f) => f.today), pending: sum((f) => f.pending), students: sum((f) => f.students), transactions: sum((f) => f.transactions), reminders: sum((f) => f.reminders), markedPaid: sum((f) => f.markedPaid) },
    data: pageUsers.map((u) => ({ ...u, totalCollected: of(u.id).total, todayCollected: of(u.id).today, pending: of(u.id).pending, students: of(u.id).students, transactions: of(u.id).transactions, reminders: of(u.id).reminders, markedPaid: of(u.id).markedPaid })),
  });
});
