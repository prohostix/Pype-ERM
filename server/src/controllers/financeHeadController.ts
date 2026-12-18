import { Response } from 'express';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import type { PageRequest } from '../access/pageGuard.js';
import { storedEntries } from './expenseCategoryController.js';

const HEAD_TYPES = ['income', 'expense'];

/** Income heads every organization starts with. Expense heads start as its existing expense categories. */
const STARTER_INCOME = ['Other Income', 'Interest', 'Rent Received', 'Sponsorship', 'Scrap Sale', 'Miscellaneous Income'];

const paging = (req: PageRequest) => ({
  page: Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1),
  limit: Math.min(100, Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10)),
  search: String(req.query.search || '').trim().slice(0, 100),
});

const cleanName = (value: unknown) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);

/** The first time an organization opens Finance Heads, its heads are filled in once. */
const seedHeads = async (organizationId: string, userId: string) => {
  if (await prisma.financeHead.count({ where: { organizationId } })) return;
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { metadata: true } });
  const expense = storedEntries(org?.metadata).map((e) => ({ name: cleanName(e.name), isActive: e.active }));
  await prisma.financeHead.createMany({
    data: [
      ...STARTER_INCOME.map((name) => ({ name, type: 'income', isActive: true })),
      ...expense.filter((e) => e.name).map((e) => ({ name: e.name, type: 'expense', isActive: e.isActive })),
    ].map((h) => ({ ...h, organizationId, createdBy: userId })),
    skipDuplicates: true,
  });
};

// GET /finance/heads  (one page, for the Heads page)
export const getHeads = asyncHandler(async (req: PageRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { page, limit, search } = paging(req);
  await seedHeads(organizationId, req.user.id);

  const type = HEAD_TYPES.includes(String(req.query.type)) ? String(req.query.type) : undefined;
  const status = String(req.query.status || '');
  const contains = { contains: search, mode: 'insensitive' as const };
  const where = {
    organizationId,
    ...(type && { type }),
    ...(status === 'active' && { isActive: true }),
    ...(status === 'inactive' && { isActive: false }),
    ...(search && { OR: [{ name: contains }, { parent: { name: contains } }] }),
  };
  const [rows, total, byType] = await Promise.all([
    prisma.financeHead.findMany({
      where,
      select: { id: true, name: true, type: true, parentId: true, isActive: true, parent: { select: { name: true } }, _count: { select: { incomes: true, children: true } } },
      orderBy: [{ type: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.financeHead.count({ where }),
    prisma.financeHead.groupBy({ by: ['type'], where: { organizationId }, _count: { _all: true } }),
  ]);
  const counts = Object.fromEntries(byType.map((g) => [g.type, g._count._all]));
  res.json({ success: true, count: rows.length, total, counts, data: rows });
});

// GET /finance/heads/options?type=income&include=<id>  (active heads for a dropdown)
export const getHeadOptions = asyncHandler(async (req: PageRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  await seedHeads(organizationId, req.user.id);
  const type = HEAD_TYPES.includes(String(req.query.type)) ? String(req.query.type) : undefined;
  const include = req.query.include ? String(req.query.include) : null;
  const rows = await prisma.financeHead.findMany({
    where: { organizationId, ...(type && { type }), OR: [{ isActive: true }, ...(include ? [{ id: include }] : [])] },
    select: { id: true, name: true, type: true, parentId: true, isActive: true, parent: { select: { name: true } } },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    take: 500,
  });
  res.json({ success: true, data: rows });
});

/** Cleans the submitted head; returns a message instead when something is wrong. */
const readHead = async (organizationId: string, body: any, existing?: { id: string; type: string }) => {
  const name = cleanName(body.name);
  if (!name) return { error: 'Name is required' };
  const type = existing ? existing.type : String(body.type);
  if (!HEAD_TYPES.includes(type)) return { error: 'Type must be income or expense' };

  let parentId: string | null = null;
  if (body.parentId) {
    const parent = await prisma.financeHead.findFirst({ where: { id: String(body.parentId), organizationId }, select: { id: true, type: true, parentId: true } });
    if (!parent) return { error: 'Parent head not found' };
    if (parent.type !== type) return { error: 'A sub-head must have the same type as its parent' };
    if (parent.parentId) return { error: 'Sub-heads can only go one level deep' };
    if (existing && parent.id === existing.id) return { error: 'A head cannot be its own parent' };
    if (existing && await prisma.financeHead.count({ where: { parentId: existing.id } })) return { error: 'This head has sub-heads, so it cannot become a sub-head itself' };
    parentId = parent.id;
  }
  const clash = await prisma.financeHead.findFirst({
    where: { organizationId, type, name: { equals: name, mode: 'insensitive' }, ...(existing && { id: { not: existing.id } }) },
    select: { id: true },
  });
  if (clash) return { error: `An ${type} head named "${name}" already exists` };
  return { data: { name, type, parentId } };
};

// POST /finance/heads
export const createHead = asyncHandler(async (req: PageRequest, res: Response) => {
  const read = await readHead(req.user.organizationId, req.body);
  if ('error' in read) {
    res.status(400).json({ success: false, message: read.error });
    return;
  }
  const head = await prisma.financeHead.create({
    data: { ...read.data, organizationId: req.user.organizationId, createdBy: req.user.id },
    select: { id: true, name: true, type: true, parentId: true, isActive: true },
  });
  res.status(201).json({ success: true, data: head });
});

// PUT /finance/heads/:id  (rename, move under another head, switch on or off)
export const updateHead = asyncHandler(async (req: PageRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const existing = await prisma.financeHead.findFirst({ where: { id: req.params.id, organizationId }, select: { id: true, type: true } });
  if (!existing) {
    res.status(404).json({ success: false, message: 'Head not found' });
    return;
  }
  const read = await readHead(organizationId, req.body, existing);
  if ('error' in read) {
    res.status(400).json({ success: false, message: read.error });
    return;
  }
  const isActive = req.body.isActive === undefined ? undefined : req.body.isActive === true;
  const head = await prisma.financeHead.update({
    where: { id: existing.id },
    data: { name: read.data.name, parentId: read.data.parentId, ...(isActive !== undefined && { isActive }) },
    select: { id: true, name: true, type: true, parentId: true, isActive: true },
  });
  res.json({ success: true, data: head });
});
