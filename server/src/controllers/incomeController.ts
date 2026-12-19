import { Response } from 'express';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import type { PageRequest } from '../access/pageGuard.js';
import { LedgerError, money, postEntry, resolveAccount, reverseEntries, syncSourceEntry } from '../utils/bankLedger.js';

const paging = (req: PageRequest) => ({
  page: Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1),
  limit: Math.min(100, Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10)),
  search: String(req.query.search || '').trim().slice(0, 100),
});

const parseDay = (value: unknown, endOfDay = false) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  return new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`);
};

/** The day money was received: a real date, not in the future. */
const receivedDay = (value: unknown) => {
  const day = parseDay(String(value || '').slice(0, 10));
  if (!day) return null;
  day.setUTCHours(12);
  return day.getTime() > Date.now() + 86400000 ? null : day;
};

const clip = (value: unknown, max: number) => String(value ?? '').trim().slice(0, max) || null;

const FROM_PAYMENT = 'This income comes from a verified student payment. Change or delete the payment instead.';

const MAX_AMOUNT = 1_000_000_000;

const select = {
  id: true, amount: true, receivedOn: true, payerName: true, reference: true, notes: true, attachment: true,
  accountId: true, headId: true, paymentId: true, head: { select: { id: true, name: true, parent: { select: { name: true } } } },
} as const;

const fail = (res: Response, err: unknown) => {
  if (err instanceof LedgerError) {
    res.status(err.status).json({ success: false, message: err.message });
    return true;
  }
  return false;
};

// GET /finance/income
export const getIncomes = asyncHandler(async (req: PageRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { page, limit, search } = paging(req);
  const from = parseDay(req.query.from);
  const to = parseDay(req.query.to, true);
  const headId = req.query.headId ? String(req.query.headId) : null;
  const accountId = req.query.accountId ? String(req.query.accountId) : null;
  const contains = { contains: search, mode: 'insensitive' as const };
  const where = {
    organizationId,
    // Picking a head also covers its sub-heads
    ...(headId && { head: { OR: [{ id: headId }, { parentId: headId }] } }),
    ...(accountId && { accountId }),
    ...((from || to) && { receivedOn: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
    ...(search && { OR: [{ payerName: contains }, { reference: contains }, { notes: contains }, { head: { name: contains } }] }),
  };
  const [rows, total, sum] = await Promise.all([
    prisma.incomeEntry.findMany({ where, select, orderBy: [{ receivedOn: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit }),
    prisma.incomeEntry.count({ where }),
    prisma.incomeEntry.aggregate({ where, _sum: { amount: true } }),
  ]);
  const accounts = await prisma.orgBankAccount.findMany({
    where: { organizationId, id: { in: [...new Set(rows.map((r) => r.accountId))] } },
    select: { id: true, accountName: true, bankName: true, accountNumber: true, kind: true },
  });
  const data = rows.map((r) => ({ ...r, account: accounts.find((a) => a.id === r.accountId) || null }));
  res.json({ success: true, count: data.length, total, stats: { totalAmount: money(sum._sum.amount || 0) }, data });
});

interface Fields { headId: string; amount: number; receivedOn: Date; payerName: string | null; reference: string | null; notes: string | null; attachment: string | null }

/** Cleans the submitted form; returns a message instead when something is wrong. */
const readIncome = async (organizationId: string, body: any, current?: { headId: string }) => {
  const amount = money(body.amount);
  if (!Number.isFinite(amount) || !(amount > 0) || amount > MAX_AMOUNT) return { error: 'Amount must be more than zero' };
  const receivedOn = receivedDay(body.receivedOn);
  if (!receivedOn) return { error: 'Enter a valid date that is not in the future' };
  const head = await prisma.financeHead.findFirst({ where: { id: String(body.headId || ''), organizationId }, select: { id: true, type: true, isActive: true, name: true } });
  if (!head || head.type !== 'income') return { error: 'Choose an income head' };
  // A saved record may keep a head that was switched off later
  if (!head.isActive && head.id !== current?.headId) return { error: `The head "${head.name}" is switched off` };
  const data: Fields = {
    headId: head.id, amount, receivedOn, payerName: clip(body.payerName, 120), reference: clip(body.reference, 120),
    notes: clip(body.notes, 500), attachment: clip(body.attachment, 500),
  };
  return { data, headName: head.name };
};

const describe = (headName: string, payerName: string | null) => `${headName}${payerName ? ` - ${payerName}` : ''}`;

// POST /finance/income
export const createIncome = asyncHandler(async (req: PageRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const read = await readIncome(organizationId, req.body);
  if ('error' in read) {
    res.status(400).json({ success: false, message: read.error });
    return;
  }
  try {
    const created = await prisma.$transaction(async (tx) => {
      const account = await resolveAccount(tx, organizationId, req.body.bankAccountId, req.body.method);
      if (!account) throw new LedgerError('There is no account to deposit to. Add one under Bank Accounts');
      const entry = await tx.incomeEntry.create({ data: { ...read.data, organizationId, accountId: account.id, createdBy: req.user.id }, select });
      await postEntry(tx, {
        organizationId, accountId: account.id, direction: 'in', amount: read.data.amount, entryDate: read.data.receivedOn,
        description: describe(read.headName, read.data.payerName), reference: read.data.reference,
        sourceType: 'income', sourceId: entry.id, userId: req.user.id,
      });
      return entry;
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    if (!fail(res, err)) throw err;
  }
});

// PUT /finance/income/:id
export const updateIncome = asyncHandler(async (req: PageRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const existing = await prisma.incomeEntry.findFirst({ where: { id: req.params.id, organizationId }, select: { id: true, headId: true, accountId: true, paymentId: true } });
  if (!existing) {
    res.status(404).json({ success: false, message: 'Income not found' });
    return;
  }
  if (existing.paymentId) {
    res.status(409).json({ success: false, message: FROM_PAYMENT });
    return;
  }
  const read = await readIncome(organizationId, req.body, existing);
  if ('error' in read) {
    res.status(400).json({ success: false, message: read.error });
    return;
  }
  try {
    const updated = await prisma.$transaction(async (tx) => {
      const account = req.body.bankAccountId ? await resolveAccount(tx, organizationId, req.body.bankAccountId, undefined) : null;
      const accountId = account?.id || existing.accountId;
      const entry = await tx.incomeEntry.update({ where: { id: existing.id }, data: { ...read.data, accountId }, select });
      await syncSourceEntry(tx, {
        organizationId, accountId, direction: 'in', amount: read.data.amount, entryDate: read.data.receivedOn,
        description: describe(read.headName, read.data.payerName), reference: read.data.reference,
        sourceType: 'income', sourceId: entry.id, userId: req.user.id, reason: 'Income edited',
      });
      return entry;
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    if (!fail(res, err)) throw err;
  }
});

// DELETE /finance/income/:id
export const deleteIncome = asyncHandler(async (req: PageRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const existing = await prisma.incomeEntry.findFirst({ where: { id: req.params.id, organizationId }, select: { id: true, paymentId: true } });
  if (!existing) {
    res.status(404).json({ success: false, message: 'Income not found' });
    return;
  }
  if (existing.paymentId) {
    res.status(409).json({ success: false, message: FROM_PAYMENT });
    return;
  }
  await prisma.$transaction(async (tx) => {
    await reverseEntries(tx, { organizationId, sourceType: 'income', sourceId: existing.id }, req.user.id, 'Income deleted');
    await tx.incomeEntry.delete({ where: { id: existing.id } });
  });
  res.json({ success: true, data: {} });
});
