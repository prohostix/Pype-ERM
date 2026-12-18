import { Response } from 'express';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import type { AuthRequest } from '../middleware/auth.js';
import {
  COMMON_CATEGORIES, EXPENSE_TYPES, LEGACY_CATEGORIES, cleanName, isKnownType, sameName, universityCategory, type CategoryEntry,
} from '../utils/expenseCategories.js';

/** The organization's own list, or the common categories until it has saved one. */
export const storedEntries = (metadata: unknown): CategoryEntry[] => {
  const saved = (metadata as any)?.expenseCategories;
  if (Array.isArray(saved)) {
    return saved.filter((e) => e && typeof e.name === 'string').map((e) => ({ name: e.name, active: e.active !== false, expenseType: e.expenseType || null }));
  }
  return COMMON_CATEGORIES.map((name) => ({ name, active: true, expenseType: null }));
};

const universityNames = async (organizationId: string) =>
  (await prisma.university.findMany({ where: { organizationId }, select: { name: true }, orderBy: { name: 'asc' }, take: 500 })).map((u) => universityCategory(u.name));

/** Every category a new claim may use: the organization's active ones plus one per university. */
export const allowedCategories = async (organizationId: string): Promise<{ name: string; expenseType: string | null }[]> => {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { metadata: true } });
  const own = storedEntries(org?.metadata).filter((e) => e.active).map((e) => ({ name: e.name, expenseType: e.expenseType || null }));
  const universities = (await universityNames(organizationId)).filter((n) => !own.some((o) => sameName(o.name, n))).map((name) => ({ name, expenseType: null }));
  return [...own, ...universities].sort((a, b) => a.name.localeCompare(b.name));
};

/** Whether a category is acceptable on a claim: offered to the organization, or an older value kept as it was. */
export const categoryAllowed = async (organizationId: string, value: string): Promise<boolean> =>
  (LEGACY_CATEGORIES as readonly string[]).includes(value) || (await allowedCategories(organizationId)).some((c) => c.name === value);

// GET /finance/expense-categories
export const getExpenseCategories = asyncHandler(async (req: AuthRequest, res: Response) => {
  const list = await allowedCategories(req.user.organizationId);
  res.json({ success: true, data: { types: EXPENSE_TYPES, categories: list.map((c) => c.name), defaultTypes: Object.fromEntries(list.filter((c) => c.expenseType).map((c) => [c.name, c.expenseType])) } });
});

// GET /finance/expense-categories/manage
export const getManagedCategories = asyncHandler(async (req: AuthRequest, res: Response) => {
  const org = await prisma.organization.findUnique({ where: { id: req.user.organizationId }, select: { metadata: true } });
  const entries = storedEntries(org?.metadata);
  const counts = await prisma.expenseClaim.groupBy({ by: ['category'], where: { organizationId: req.user.organizationId }, _count: { _all: true } });
  res.json({
    success: true,
    data: {
      types: EXPENSE_TYPES,
      entries: entries.map((e) => ({ ...e, claims: counts.find((c) => c.category === e.name)?._count._all || 0 })),
      universityCategories: await universityNames(req.user.organizationId),
    },
  });
});

/** Reads the list, lets `change` edit it, and saves it again, all in one transaction. */
const editList = async (organizationId: string, change: (entries: CategoryEntry[], tx: any) => Promise<{ error?: string; result?: unknown }>) =>
  prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUnique({ where: { id: organizationId }, select: { metadata: true } });
    const entries = storedEntries(org?.metadata);
    const outcome = await change(entries, tx);
    if (outcome.error) return outcome;
    await tx.organization.update({ where: { id: organizationId }, data: { metadata: { ...((org?.metadata as any) || {}), expenseCategories: entries } } });
    return outcome;
  });

const taken = async (organizationId: string, entries: CategoryEntry[], name: string, ignore?: string) =>
  entries.some((e) => e.name !== ignore && sameName(e.name, name))
  || (await universityNames(organizationId)).some((n) => sameName(n, name))
  || (LEGACY_CATEGORIES as readonly string[]).some((n) => sameName(n, name));

// POST /finance/expense-categories
export const addExpenseCategory = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const name = cleanName(req.body.name);
  const expenseType = req.body.expenseType || null;
  if (!name) { res.status(400).json({ success: false, message: 'Enter a category name' }); return; }
  if (expenseType && !isKnownType(String(expenseType))) { res.status(400).json({ success: false, message: 'Choose an expense type from the list' }); return; }
  const outcome = await editList(organizationId, async (entries) => {
    if (await taken(organizationId, entries, name)) return { error: 'This category already exists' };
    entries.push({ name, active: true, expenseType });
    return {};
  });
  if (outcome.error) { res.status(409).json({ success: false, message: outcome.error }); return; }
  res.status(201).json({ success: true });
});

// PUT /finance/expense-categories  { name, newName?, active?, expenseType? }
export const updateExpenseCategory = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const current = String(req.body.name || '');
  const outcome = await editList(organizationId, async (entries, tx) => {
    const entry = entries.find((e) => e.name === current);
    if (!entry) return { error: 'Category not found' };
    if (req.body.expenseType !== undefined) {
      if (req.body.expenseType && !isKnownType(String(req.body.expenseType))) return { error: 'Choose an expense type from the list' };
      entry.expenseType = req.body.expenseType || null;
    }
    if (typeof req.body.active === 'boolean') entry.active = req.body.active;
    let renamed = 0;
    if (req.body.newName !== undefined) {
      const newName = cleanName(req.body.newName);
      if (!newName) return { error: 'Enter a category name' };
      // Only a change of letters-case or spacing is allowed to match itself
      if (newName !== entry.name) {
        if (await taken(organizationId, entries, newName, entry.name)) return { error: 'This category already exists' };
        // Claims already filed follow the new name, so reports do not split in two
        renamed = (await tx.expenseClaim.updateMany({ where: { organizationId, category: entry.name }, data: { category: newName } })).count;
        entry.name = newName;
      }
    }
    return { result: { renamed } };
  });
  if (outcome.error) { res.status(outcome.error === 'Category not found' ? 404 : 409).json({ success: false, message: outcome.error }); return; }
  res.json({ success: true, data: outcome.result });
});
