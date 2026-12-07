import { Response } from 'express';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isAccountDisabled } from '../utils/userGuards.js';
import { allowedActions, isStaff, type ComplaintAction } from '../utils/complaintRules.js';
import { sendPushNotification } from '../services/notification.service.js';
import type { PageRequest } from '../access/pageGuard.js';

const STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
const PRIORITIES = ['low', 'medium', 'high'];
const CATEGORIES = ['general', 'harassment', 'discrimination', 'workplace', 'management', 'other'];
const SENIOR_ROLES = ['ceo', 'general_manager', 'branch_manager'] as const;

const fail = (res: Response, status: number, message: string) => { res.status(status).json({ success: false, message }); };
const text = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 5000) : '');

/** Handles the HR queue: HR by role, or someone an Org Admin gave the page to (own branch only). */
const isHandler = (req: PageRequest) => Boolean(req.access?.complaints?.edit?.allowed);

const queueWhere = (req: PageRequest) => ({
  organizationId: req.user.organizationId,
  confidential: false,
  employeeId: { not: req.user.id },
  ...(req.ownBranchOnly && req.user.branchId && { user: { branchId: req.user.branchId } }),
});

/** Escalated to the caller now, or at some point */
const assignedWhere = (req: PageRequest) => ({
  organizationId: req.user.organizationId,
  employeeId: { not: req.user.id },
  OR: [
    { escalatedToId: req.user.id },
    { events: { some: { OR: [{ toUserId: req.user.id }, { actorId: req.user.id, type: { in: ['escalated', 'sent_back'] } }] } } },
  ],
});

/** The GMs, CEOs and Branch Managers a complaint can be sent to */
const seniorUsers = async (organizationId: string, excludeIds: string[]) => {
  const branches = await prisma.branch.findMany({
    where: { organizationId, branchManagerId: { not: null } },
    select: { name: true, branchManagerId: true },
  });
  const managed = new Map(branches.map((b) => [b.branchManagerId as string, b.name]));
  const users = await prisma.user.findMany({
    where: {
      organizationId,
      id: { notIn: excludeIds },
      OR: [{ role: { in: [...SENIOR_ROLES] } }, { id: { in: [...managed.keys()] } }],
    },
    select: { id: true, name: true, role: true, status: true, branch: { select: { name: true } } },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return users.filter((u) => !isAccountDisabled(u.status)).map((u) => ({
    id: u.id,
    name: u.name,
    title: u.role === 'ceo' ? 'CEO' : u.role === 'general_manager' ? 'General Manager' : 'Branch Manager',
    branch: managed.get(u.id) || u.branch?.name || null,
  }));
};

const namesOf = async (ids: (string | null | undefined)[]) => {
  const wanted = [...new Set(ids.filter(Boolean) as string[])];
  const users = wanted.length ? await prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } }) : [];
  return new Map(users.map((u) => [u.id, u.name]));
};

const hrUserIds = async (organizationId: string) =>
  (await prisma.user.findMany({ where: { organizationId, role: { in: ['hr_admin', 'hr_sub_admin'] } }, select: { id: true } })).map((u) => u.id);

/** A failed notification must not undo or fail the action it reports */
const notify = async (organizationId: string, userIds: (string | null | undefined)[], title: string, message: string, exceptId: string) => {
  try {
    const ids = [...new Set(userIds.filter((id): id is string => Boolean(id) && id !== exceptId))];
    if (!ids.length) return;
    await prisma.notification.createMany({
      data: ids.map((userId) => ({ organizationId, userId, title, message, type: 'complaint' as const, priority: 'medium' as const })),
    });
    ids.forEach((id) => sendPushNotification(id, title, message, { type: 'complaint' }).catch(console.error));
  } catch (error) {
    console.error('Complaint notification failed:', error);
  }
};

export const getComplaintOptions = asyncHandler(async (req: PageRequest, res: Response) => {
  if (!isStaff(req.user.role)) return fail(res, 403, 'Complaints are for staff only');
  const [targets, assigned] = await Promise.all([
    seniorUsers(req.user.organizationId, [req.user.id]),
    prisma.complaint.count({ where: assignedWhere(req) }),
  ]);
  const senior = SENIOR_ROLES.includes(req.user.role) || Boolean(await prisma.branch.findFirst({ where: { branchManagerId: req.user.id }, select: { id: true } }));
  res.json({ success: true, data: { handler: isHandler(req), assigned: senior || assigned > 0, targets } });
});

export const getComplaints = asyncHandler(async (req: PageRequest, res: Response) => {
  if (!isStaff(req.user.role)) return fail(res, 403, 'Complaints are for staff only');
  const view = String(req.query.view || 'mine');
  if (view === 'queue' && !isHandler(req)) return fail(res, 403, 'You do not have permission to do this');

  const scope = view === 'queue' ? queueWhere(req)
    : view === 'assigned' ? assignedWhere(req)
      : { organizationId: req.user.organizationId, employeeId: req.user.id };
  const status = String(req.query.status || '');
  const search = String(req.query.search || '').trim();
  const where = {
    AND: [
      scope,
      ...(STATUSES.includes(status) ? [{ status: status as any }] : []),
      ...(search ? [{ OR: [
        { subject: { contains: search, mode: 'insensitive' as const } },
        // Someone's own list has only their name on it
        ...(view === 'mine' ? [] : [{ user: { name: { contains: search, mode: 'insensitive' as const } } }]),
      ] }] : []),
    ],
  };
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));

  const [rows, total] = await Promise.all([
    prisma.complaint.findMany({
      where,
      select: {
        id: true, subject: true, category: true, priority: true, status: true, submittedAt: true,
        confidential: true, escalatedToId: true, user: { select: { name: true } },
      },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.complaint.count({ where }),
  ]);
  // The filer is told it was escalated, not to whom, unless they chose the person themselves
  const names = await namesOf(rows.map((r) => r.escalatedToId));
  const data = rows.map(({ escalatedToId, ...r }) => ({
    ...r,
    escalated: Boolean(escalatedToId),
    escalatedTo: escalatedToId && (view !== 'mine' || r.confidential) ? names.get(escalatedToId) || null : null,
  }));
  res.json({ success: true, data, total });
});

/** The complaint with its history, if the caller may see it */
const loadVisible = async (req: PageRequest) => {
  const complaint = await prisma.complaint.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
    include: { user: { select: { name: true, branchId: true } }, events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
  });
  if (!complaint || !isStaff(req.user.role)) return null;
  const mine = complaint.employeeId === req.user.id;
  const isHr = isHandler(req) && !complaint.confidential && !mine
    && (!req.ownBranchOnly || !req.user.branchId || complaint.user.branchId === req.user.branchId);
  const involved = complaint.escalatedToId === req.user.id
    || complaint.events.some((e) => e.toUserId === req.user.id || (e.actorId === req.user.id && ['escalated', 'sent_back'].includes(e.type)));
  return mine || isHr || involved ? { complaint, mine, isHr } : null;
};

export const getComplaint = asyncHandler(async (req: PageRequest, res: Response) => {
  const found = await loadVisible(req);
  if (!found) return fail(res, 404, 'Complaint not found');
  const { complaint, mine, isHr } = found;

  // Notes between HR and management are not for the filer
  const events = mine
    ? complaint.events
      .filter((e) => !e.internal)
      .map((e) => (e.type === 'escalated' && !complaint.confidential ? { ...e, note: null, toUserId: null } : e))
    : complaint.events;
  const names = await namesOf([complaint.escalatedToId, ...events.flatMap((e) => [e.actorId, e.toUserId])]);

  res.json({
    success: true,
    data: {
      id: complaint.id,
      subject: complaint.subject,
      description: complaint.description,
      category: complaint.category,
      priority: complaint.priority,
      status: complaint.status,
      resolution: complaint.resolution,
      submittedAt: complaint.submittedAt,
      confidential: complaint.confidential,
      filedBy: complaint.user.name,
      escalated: Boolean(complaint.escalatedToId),
      escalatedTo: complaint.escalatedToId && (!mine || complaint.confidential) ? names.get(complaint.escalatedToId) || null : null,
      actions: allowedActions(complaint, req.user.id, isHr),
      events: events.map((e) => ({
        id: e.id, type: e.type, note: e.note, internal: e.internal, createdAt: e.createdAt,
        actor: names.get(e.actorId) || 'Former user',
        to: e.toUserId ? names.get(e.toUserId) || 'Former user' : null,
      })),
    },
  });
});

export const createComplaint = asyncHandler(async (req: PageRequest, res: Response) => {
  if (!isStaff(req.user.role)) return fail(res, 403, 'Complaints are for staff only');
  const subject = text(req.body.subject).slice(0, 200);
  const description = text(req.body.description);
  const category = req.body.category ?? 'general';
  const priority = req.body.priority ?? 'medium';
  const sendToId = text(req.body.sendToId);
  if (!subject || !description) return fail(res, 400, 'Subject and description are required');
  if (!CATEGORIES.includes(category)) return fail(res, 400, 'Invalid complaint category');
  if (!PRIORITIES.includes(priority)) return fail(res, 400, 'Invalid complaint priority');
  const orgId = req.user.organizationId;
  if (sendToId && !(await seniorUsers(orgId, [req.user.id])).some((u) => u.id === sendToId)) {
    return fail(res, 400, 'Choose a person from the list');
  }

  // Only these fields come from the client: the filer, organization and status are set here
  const complaint = await prisma.complaint.create({
    data: {
      subject, description, category, priority,
      status: 'open',
      organizationId: orgId,
      employeeId: req.user.id,
      confidential: Boolean(sendToId),
      ...(sendToId && { escalatedToId: sendToId, escalatedById: req.user.id, escalatedAt: new Date() }),
      events: { create: { actorId: req.user.id, type: 'raised', toUserId: sendToId || null } },
    },
    select: { id: true },
  });
  await notify(orgId, sendToId ? [sendToId] : await hrUserIds(orgId), 'New complaint', `${req.user.name} raised: ${subject}`, req.user.id);
  res.status(201).json({ success: true, data: complaint });
});

export const actOnComplaint = asyncHandler(async (req: PageRequest, res: Response) => {
  const found = await loadVisible(req);
  if (!found) return fail(res, 404, 'Complaint not found');
  const { complaint, isHr } = found;
  const action = req.body.action as ComplaintAction;
  if (!allowedActions(complaint, req.user.id, isHr).includes(action)) return fail(res, 403, 'You cannot do this to this complaint');

  const note = text(req.body.note);
  if (!note && ['comment', 'escalate', 'send_back', 'resolve', 'close'].includes(action)) return fail(res, 400, 'A note is required');
  const orgId = complaint.organizationId;
  const toUserId = action === 'escalate' ? text(req.body.toUserId) : '';
  if (action === 'escalate') {
    const targets = await seniorUsers(orgId, [req.user.id, complaint.employeeId]);
    if (!targets.some((u) => u.id === toUserId) || toUserId === complaint.escalatedToId) return fail(res, 400, 'Choose a person from the list');
  }
  if (action === 'priority' && !PRIORITIES.includes(req.body.priority)) return fail(res, 400, 'Invalid complaint priority');

  const now = new Date();
  const changes: Record<ComplaintAction, Record<string, unknown>> = {
    start: { status: 'in_progress' },
    priority: { priority: req.body.priority },
    comment: {},
    escalate: { status: 'in_progress', escalatedToId: toUserId, escalatedById: req.user.id, escalatedAt: now },
    send_back: { escalatedToId: null, escalatedById: null, escalatedAt: null },
    resolve: { status: 'resolved', resolution: note, resolvedAt: now },
    close: { status: 'closed', resolution: note, resolvedAt: now },
  };
  const types: Record<ComplaintAction, string> = {
    start: 'started', priority: 'priority', comment: 'comment', escalate: 'escalated', send_back: 'sent_back', resolve: 'resolved', close: 'closed',
  };

  const saved = await prisma.$transaction(async (tx) => {
    // Refused if someone else decided or moved it since it was read
    const { count } = await tx.complaint.updateMany({
      where: { id: complaint.id, status: complaint.status, escalatedToId: complaint.escalatedToId },
      data: { ...changes[action], updatedAt: now },
    });
    if (!count) return false;
    await tx.complaintEvent.create({
      data: {
        complaintId: complaint.id,
        actorId: req.user.id,
        type: types[action],
        note: action === 'priority' ? req.body.priority : note || null,
        toUserId: toUserId || null,
        internal: action === 'send_back' || action === 'priority' || (action === 'comment' && req.body.showFiler !== true),
      },
    });
    return true;
  });
  if (!saved) return fail(res, 409, 'This complaint has just changed. Open it again.');

  const about = complaint.subject;
  // HR is kept out of what was sent straight to management
  const hr = complaint.confidential ? [] : await hrUserIds(orgId);
  if (action === 'escalate') {
    await notify(orgId, [toUserId], 'Complaint escalated to you', about, req.user.id);
    await notify(orgId, [complaint.employeeId], 'Your complaint was escalated', about, req.user.id);
  } else if (action === 'send_back') {
    await notify(orgId, hr, 'Complaint sent back to HR', about, req.user.id);
  } else if (action === 'resolve' || action === 'close') {
    const title = action === 'resolve' ? 'Complaint resolved' : 'Complaint closed';
    await notify(orgId, [complaint.employeeId, ...(complaint.escalatedToId ? hr : [])], title, about, req.user.id);
  } else if (action === 'comment') {
    await notify(orgId, [complaint.escalatedToId, ...(req.body.showFiler === true ? [complaint.employeeId] : [])], 'New note on a complaint', about, req.user.id);
  }
  res.json({ success: true });
});
