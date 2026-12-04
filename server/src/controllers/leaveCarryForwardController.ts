import { Response } from 'express';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { refuseOwnRecord, type PageRequest } from '../access/pageGuard.js';
import { branchUserFilter, isUserInScope } from '../utils/branchScope.js';
import { orgToday, ELIGIBLE } from '../services/leaveAllocationService.js';
import { allocationScope } from './salaryController.js';
import { CARRY_TYPES, MAX_CARRY_DAYS, dayNumber, summarizeGrants } from '../utils/leaveCarryForward.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const toDate = (v: unknown): Date | null => {
  if (typeof v !== 'string' || !DATE.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : d;
};
const validDays = (n: number) => Number.isFinite(n) && n > 0 && n <= MAX_CARRY_DAYS && Math.round(n * 2) === n * 2;
const bad = (res: Response, message: string) => { res.status(400).json({ success: false, message }); };

/** Carry-forward grants, a page at a time, with what each has used. */
export const getCarryForwards = asyncHandler(async (req: PageRequest, res: Response) => {
  const orgId = req.user.organizationId;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));
  const today = await orgToday(orgId);
  const q = req.query as Record<string, string | undefined>;

  const where: any = { organizationId: orgId, ...branchUserFilter(req, { includeGeneralManager: true }) };
  if (q.userId) where.userId = q.userId;
  if (q.leaveType && (CARRY_TYPES as readonly string[]).includes(q.leaveType)) where.leaveType = q.leaveType;
  if (q.search?.trim()) where.user = { ...(where.user || {}), name: { contains: q.search.trim(), mode: 'insensitive' } };
  if (q.status === 'cancelled') where.status = 'cancelled';
  else if (q.status && q.status !== 'all') {
    where.status = 'active';
    if (q.status === 'active') Object.assign(where, { startDate: { lte: today }, expiresOn: { gte: today } });
    if (q.status === 'upcoming') where.startDate = { gt: today };
    if (q.status === 'expired') where.expiresOn = { lt: today };
  }

  const [total, rows] = await Promise.all([
    prisma.leaveCarryForward.count({ where }),
    prisma.leaveCarryForward.findMany({
      where, orderBy: [{ expiresOn: 'asc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit,
      select: { id: true, userId: true, leaveType: true, days: true, startDate: true, expiresOn: true, reason: true, status: true, createdAt: true, user: { select: { name: true, branch: { select: { name: true } } } } },
    }),
  ]);
  const summary = await summarizeGrants(rows.map(r => ({ ...r })), today);
  res.json({
    success: true, total, page, limit,
    data: rows.map(r => {
      const s = summary.get(r.id);
      return { id: r.id, userId: r.userId, employee: r.user.name, branch: r.user.branch?.name ?? null, leaveType: r.leaveType, days: r.days, used: s?.used ?? 0, remaining: s?.remaining ?? r.days, startDate: r.startDate, expiresOn: r.expiresOn, reason: r.reason, state: r.status === 'cancelled' ? 'cancelled' : s?.state ?? 'active', createdAt: r.createdAt };
    }),
  });
});

export const createCarryForward = asyncHandler(async (req: PageRequest, res: Response) => {
  const orgId = req.user.organizationId;
  const { userId, leaveType, reason } = req.body || {};
  const days = Number(req.body?.days);
  const start = toDate(req.body?.startDate);
  const expires = toDate(req.body?.expiresOn);
  if (typeof userId !== 'string' || !userId) return bad(res, 'Employee is required.');
  if (!(CARRY_TYPES as readonly string[]).includes(leaveType)) return bad(res, 'Leave type must be sick, casual, earned or WFH.');
  if (!validDays(days)) return bad(res, `Days must be between 0.5 and ${MAX_CARRY_DAYS}, in steps of 0.5.`);
  if (!start || !expires) return bad(res, 'Start and expiry dates are required (YYYY-MM-DD).');
  if (expires < start) return bad(res, 'The expiry date cannot be before the start date.');
  if (typeof reason !== 'string' || !reason.trim()) return bad(res, 'A reason is required.');
  // A grant that has already expired would silently cover leave taken in the past
  if (dayNumber(expires) < dayNumber(await orgToday(orgId))) return bad(res, 'The expiry date cannot be in the past.');
  if (!(await isUserInScope(req, userId, { includeGeneralManager: true }))) { res.status(404).json({ success: false, message: 'Employee not found' }); return; }
  if (refuseOwnRecord(req, res, userId, 'carry-forward leave')) return;
  const emp = await prisma.user.findFirst({ where: { id: userId, organizationId: orgId }, select: { role: true, status: true } });
  if (!emp || ['superadmin', 'student', 'center_admin'].includes(emp.role) || emp.status === 'resigned') return bad(res, 'This employee cannot be given leave.');

  const grant = await prisma.leaveCarryForward.create({
    data: { organizationId: orgId, userId, leaveType, days, startDate: start, expiresOn: expires, reason: reason.trim(), createdBy: req.user.id },
  });
  res.status(201).json({ success: true, data: grant });
});

/** The grant if it exists in this organisation and the requester may manage its employee. */
const findGrant = async (req: PageRequest, id: string) => {
  const grant = await prisma.leaveCarryForward.findFirst({ where: { id, organizationId: req.user.organizationId } });
  if (!grant || !(await isUserInScope(req, grant.userId, { includeGeneralManager: true }))) return null;
  return grant;
};

export const updateCarryForward = asyncHandler(async (req: PageRequest, res: Response) => {
  const grant = await findGrant(req, req.params.id);
  if (!grant) { res.status(404).json({ success: false, message: 'Carry-forward leave not found' }); return; }
  if (refuseOwnRecord(req, res, grant.userId, 'carry-forward leave')) return;
  if (grant.status === 'cancelled') return bad(res, 'A cancelled carry-forward cannot be edited.');
  const today = await orgToday(req.user.organizationId);
  if (dayNumber(grant.expiresOn) < dayNumber(today)) return bad(res, 'An expired carry-forward cannot be edited.');

  const body = req.body || {};
  const days = body.days !== undefined ? Number(body.days) : grant.days;
  const start = body.startDate !== undefined ? toDate(body.startDate) : grant.startDate;
  const expires = body.expiresOn !== undefined ? toDate(body.expiresOn) : grant.expiresOn;
  const reason = body.reason !== undefined ? String(body.reason).trim() : grant.reason;
  if (!validDays(days)) return bad(res, `Days must be between 0.5 and ${MAX_CARRY_DAYS}, in steps of 0.5.`);
  if (!start || !expires) return bad(res, 'Dates must be YYYY-MM-DD.');
  if (expires < start) return bad(res, 'The expiry date cannot be before the start date.');
  if (!reason) return bad(res, 'A reason is required.');
  if (dayNumber(expires) < dayNumber(today)) return bad(res, 'The expiry date cannot be in the past.');

  // Leave already charged to it must stay covered
  const use = (await summarizeGrants([{ ...grant }], today)).get(grant.id);
  if (use && use.used > 0) {
    if (days < use.used) return bad(res, `${use.used} day${use.used === 1 ? ' is' : 's are'} already used, so it cannot be lowered below that.`);
    if (use.firstDay !== null && dayNumber(start) > use.firstDay) return bad(res, 'The start date is after leave that has already used this carry-forward.');
    if (use.lastDay !== null && dayNumber(expires) < use.lastDay) return bad(res, 'The expiry date is before leave that has already used this carry-forward.');
  }
  const updated = await prisma.leaveCarryForward.update({ where: { id: grant.id }, data: { days, startDate: start, expiresOn: expires, reason } });
  res.json({ success: true, data: updated });
});

/** Cancels a grant (it is kept for the record). Blocked while leave has used it. */
export const cancelCarryForward = asyncHandler(async (req: PageRequest, res: Response) => {
  const grant = await findGrant(req, req.params.id);
  if (!grant) { res.status(404).json({ success: false, message: 'Carry-forward leave not found' }); return; }
  if (refuseOwnRecord(req, res, grant.userId, 'carry-forward leave')) return;
  if (grant.status === 'cancelled') { res.json({ success: true, data: grant }); return; }
  const today = await orgToday(req.user.organizationId);
  const use = (await summarizeGrants([{ ...grant }], today)).get(grant.id);
  if (use && use.used > 0) return bad(res, `${use.used} day${use.used === 1 ? ' has' : 's have'} already been used. Cancel or withdraw that leave first.`);
  const updated = await prisma.leaveCarryForward.update({ where: { id: grant.id }, data: { status: 'cancelled' } });
  res.json({ success: true, data: updated });
});

/** Employees HR may give carried-forward leave to: in their branch, and eligible for leave. Searched on the server. */
export const searchCarryForwardEmployees = asyncHandler(async (req: PageRequest, res: Response) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const where: any = { organizationId: req.user.organizationId, ...ELIGIBLE, ...allocationScope(req) };
  // Someone acting on given access may not give themselves leave
  if (search) where.AND = [{ OR: [{ name: { contains: search, mode: 'insensitive' } }, { userId: { contains: search, mode: 'insensitive' } }] }];
  const rows = await prisma.user.findMany({
    where, take: 20, orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, designation: true, branch: { select: { name: true } } },
  });
  res.json({ success: true, data: rows.map(r => ({ id: r.id, name: r.name, designation: r.designation, branch: r.branch?.name ?? null })) });
});
