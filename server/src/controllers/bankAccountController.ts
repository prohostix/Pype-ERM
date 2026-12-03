import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { balancesFor, ensureDefaultAccounts, LedgerError, money, postEntry, reverseEntries } from '../utils/bankLedger.js';

const ACCOUNT_TYPES = ['savings', 'current', 'other'];

const fields = {
  id: true, accountName: true, bankName: true, accountNumber: true, ifscCode: true,
  branchName: true, accountType: true, upiId: true, isPrimary: true, isActive: true,
  kind: true, openingBalance: true, openingDate: true,
} as const;

const text = (value: unknown) => String(value ?? '').trim().slice(0, 120);

/** Cleans the submitted form; returns a message instead when something is wrong. */
const readAccount = (body: any) => {
  const data = {
    accountName: text(body.accountName),
    bankName: text(body.bankName),
    accountNumber: text(body.accountNumber).replace(/[\s-]/g, '').toUpperCase(),
    ifscCode: text(body.ifscCode).toUpperCase() || null,
    branchName: text(body.branchName) || null,
    accountType: ACCOUNT_TYPES.includes(body.accountType) ? String(body.accountType) : 'current',
    upiId: text(body.upiId) || null,
    isPrimary: body.isPrimary === true,
    isActive: body.isActive !== false,
    openingBalance: money(body.openingBalance || 0),
    openingDate: body.openingDate ? new Date(`${String(body.openingDate).slice(0, 10)}T00:00:00Z`) : null,
  };
  if (!Number.isFinite(data.openingBalance)) return { error: 'Opening balance must be a number' };
  if (data.openingDate && isNaN(data.openingDate.getTime())) return { error: 'Opening date is not valid' };
  if (data.openingBalance !== 0 && !data.openingDate) return { error: 'Opening date is required with an opening balance' };
  if (!data.accountName || !data.bankName || !data.accountNumber) {
    return { error: 'Account holder name, bank name and account number are required' };
  }
  if (!/^[A-Z0-9]{5,34}$/.test(data.accountNumber)) {
    return { error: 'Account number must be 5 to 34 letters or digits' };
  }
  if (data.isPrimary && !data.isActive) {
    return { error: 'An inactive account cannot be the primary account' };
  }
  return { data };
};

/** Saves an account, taking the primary mark off any other account when this one takes it. */
const save = (organizationId: string, isPrimary: boolean, write: (tx: any) => Promise<any>) =>
  prisma.$transaction(async (tx) => {
    if (isPrimary) {
      await tx.orgBankAccount.updateMany({ where: { organizationId, isPrimary: true }, data: { isPrimary: false } });
    }
    return write(tx);
  });

const duplicate = (res: Response) =>
  res.status(409).json({ success: false, message: 'This account number is already added' });

export const getBankAccounts = asyncHandler(async (req: AuthRequest, res: Response) => {
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10));
  const search = String(req.query.search || '').trim();

  const scope = { organizationId: req.user.organizationId };
  const contains = { contains: search, mode: 'insensitive' as const };
  const where = {
    ...scope,
    ...(search && {
      OR: [
        { accountName: contains },
        { bankName: contains },
        { accountNumber: contains },
        { ifscCode: contains },
        { branchName: contains },
      ],
    }),
  };

  // Cash in hand and a bank account always exist
  await ensureDefaultAccounts(prisma, req.user.organizationId);

  const [rows, total, overall] = await Promise.all([
    prisma.orgBankAccount.findMany({
      where,
      select: fields,
      orderBy: [{ kind: 'desc' }, { isPrimary: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.orgBankAccount.count({ where }),
    prisma.orgBankAccount.count({ where: scope }),
  ]);

  const balances = await balancesFor(req.user.organizationId, rows);
  const accounts = rows.map((a) => ({ ...a, balance: balances.get(a.id) ?? 0 }));
  res.json({ success: true, data: accounts, total, overall });
});

export const createBankAccount = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { data, error } = readAccount(req.body);
  if (!data) {
    res.status(400).json({ success: false, message: error });
    return;
  }
  const organizationId = req.user.organizationId;
  try {
    const account = await save(organizationId, data.isPrimary, (tx) =>
      tx.orgBankAccount.create({ data: { ...data, organizationId }, select: fields }));
    res.status(201).json({ success: true, data: account });
  } catch (err: any) {
    if (err?.code !== 'P2002') throw err;
    duplicate(res);
  }
});

export const updateBankAccount = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { data, error } = readAccount(req.body);
  if (!data) {
    res.status(400).json({ success: false, message: error });
    return;
  }
  const organizationId = req.user.organizationId;
  const existing = await prisma.orgBankAccount.findFirst({ where: { id: req.params.id, organizationId }, select: { id: true, kind: true } });
  if (!existing) {
    res.status(404).json({ success: false, message: 'Bank account not found' });
    return;
  }
  // Cash in hand: only the opening balance can change
  if (existing.kind === 'cash') {
    const account = await prisma.orgBankAccount.update({
      where: { id: existing.id },
      data: { openingBalance: data.openingBalance, openingDate: data.openingDate },
      select: fields,
    });
    res.json({ success: true, data: account });
    return;
  }
  try {
    const account = await save(organizationId, data.isPrimary, (tx) =>
      tx.orgBankAccount.update({ where: { id: existing.id }, data, select: fields }));
    res.json({ success: true, data: account });
  } catch (err: any) {
    if (err?.code !== 'P2002') throw err;
    duplicate(res);
  }
});

export const deleteBankAccount = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const account = await prisma.orgBankAccount.findFirst({ where: { id: req.params.id, organizationId }, select: { id: true, kind: true } });
  if (!account) {
    res.status(404).json({ success: false, message: 'Bank account not found' });
    return;
  }
  if (account.kind === 'cash') {
    res.status(400).json({ success: false, message: 'Cash in hand cannot be deleted' });
    return;
  }
  if (await prisma.bankLedgerEntry.count({ where: { accountId: account.id } })) {
    res.status(409).json({ success: false, message: 'This account has transactions. Mark it inactive instead of deleting it.' });
    return;
  }
  await prisma.orgBankAccount.delete({ where: { id: account.id } });
  res.json({ success: true });
});

// ---------- Statement ----------

const parseDay = (value: unknown, endOfDay = false) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  return new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`);
};

const statementWhere = (accountId: string, organizationId: string, query: any) => {
  const from = parseDay(query.from);
  const to = parseDay(query.to, true);
  const search = String(query.search || '').trim();
  const contains = { contains: search, mode: 'insensitive' as const };
  return {
    organizationId, accountId,
    ...(['in', 'out'].includes(query.direction) && { direction: query.direction }),
    ...(['payment', 'expense', 'manual', 'transfer', 'adjustment', 'university'].includes(query.sourceType) && { sourceType: query.sourceType }),
    ...(query.includeReversed !== 'true' && { reversedAt: null }),
    ...((from || to) && { entryDate: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
    ...(search && { OR: [{ description: contains }, { reference: contains }] }),
  };
};

const entryFields = {
  id: true, direction: true, amount: true, entryDate: true, description: true, reference: true,
  sourceType: true, sourceId: true, transferId: true, createdAt: true, reversedAt: true, reverseReason: true,
} as const;

export const getStatement = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const account = await prisma.orgBankAccount.findFirst({ where: { id: req.params.id, organizationId }, select: fields });
  if (!account) {
    res.status(404).json({ success: false, message: 'Bank account not found' });
    return;
  }
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10));
  const where = statementWhere(account.id, organizationId, req.query);

  const [rows, total, sums, balances] = await Promise.all([
    prisma.bankLedgerEntry.findMany({
      where, select: entryFields,
      orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit, take: limit,
    }),
    prisma.bankLedgerEntry.count({ where }),
    prisma.bankLedgerEntry.groupBy({ by: ['direction'], where: { ...where, reversedAt: null }, _sum: { amount: true } }),
    balancesFor(organizationId, [account]),
  ]);
  const sum = (d: string) => money(sums.find((s) => s.direction === d)?._sum.amount || 0);
  res.json({
    success: true, data: rows, total,
    account: { ...account, balance: balances.get(account.id) ?? 0 },
    totals: { in: sum('in'), out: sum('out') },
  });
});

const csvCell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;

/** All rows matching the filters, as a CSV file. A separate request from the page on screen. */
export const exportStatement = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const account = await prisma.orgBankAccount.findFirst({ where: { id: req.params.id, organizationId }, select: { id: true, bankName: true, accountNumber: true } });
  if (!account) {
    res.status(404).json({ success: false, message: 'Bank account not found' });
    return;
  }
  const rows = await prisma.bankLedgerEntry.findMany({
    where: statementWhere(account.id, organizationId, req.query), select: entryFields,
    orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], take: 50000,
  });
  const lines = [['Date', 'Description', 'Reference', 'Source', 'Money in', 'Money out', 'Status'].map(csvCell).join(',')];
  for (const r of rows) {
    lines.push([
      r.entryDate.toISOString().slice(0, 10), r.description, r.reference, r.sourceType,
      r.direction === 'in' ? r.amount : '', r.direction === 'out' ? r.amount : '', r.reversedAt ? 'Reversed' : '',
    ].map(csvCell).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="statement-${account.accountNumber}.csv"`);
  res.send(lines.join('\n'));
});

// ---------- Manual entries and transfers ----------

const entryDay = (value: unknown) => {
  const day = parseDay(String(value || '').slice(0, 10));
  if (!day) return null;
  day.setUTCHours(12);
  return day.getTime() > Date.now() + 86400000 ? null : day;
};

const fail = (res: Response, err: unknown) => {
  if (err instanceof LedgerError) {
    res.status(err.status).json({ success: false, message: err.message });
    return true;
  }
  return false;
};

export const createManualEntry = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const account = await prisma.orgBankAccount.findFirst({ where: { id: req.params.id, organizationId } });
  if (!account) {
    res.status(404).json({ success: false, message: 'Bank account not found' });
    return;
  }
  const direction = req.body.direction === 'out' ? 'out' : req.body.direction === 'in' ? 'in' : null;
  const description = text(req.body.description);
  const date = entryDay(req.body.date);
  if (!direction || !description || !date) {
    res.status(400).json({ success: false, message: 'Direction, description and a valid date (not in the future) are required' });
    return;
  }
  if (!account.isActive) {
    res.status(400).json({ success: false, message: 'This account is inactive' });
    return;
  }
  try {
    const entry = await postEntry(prisma, {
      organizationId, accountId: account.id, direction, amount: Number(req.body.amount), entryDate: date,
      description, reference: text(req.body.reference) || null, sourceType: 'manual', userId: req.user.id,
    });
    res.status(201).json({ success: true, data: entry });
  } catch (err) {
    if (!fail(res, err)) throw err;
  }
});

export const createTransfer = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { fromAccountId, toAccountId } = req.body;
  const date = entryDay(req.body.date);
  if (!fromAccountId || !toAccountId || fromAccountId === toAccountId || !date) {
    res.status(400).json({ success: false, message: 'Choose two different accounts and a valid date (not in the future)' });
    return;
  }
  const accounts = await prisma.orgBankAccount.findMany({ where: { organizationId, id: { in: [fromAccountId, toAccountId] }, isActive: true } });
  const from = accounts.find((a) => a.id === fromAccountId);
  const to = accounts.find((a) => a.id === toAccountId);
  if (!from || !to) {
    res.status(400).json({ success: false, message: 'Both accounts must exist and be active' });
    return;
  }
  const transferId = crypto.randomUUID();
  const description = text(req.body.description) || `Transfer ${from.bankName} to ${to.bankName}`;
  try {
    await prisma.$transaction(async (tx) => {
      const base = { organizationId, amount: Number(req.body.amount), entryDate: date, description, reference: text(req.body.reference) || null, sourceType: 'transfer' as const, transferId, userId: req.user.id };
      await postEntry(tx, { ...base, accountId: from.id, direction: 'out' });
      await postEntry(tx, { ...base, accountId: to.id, direction: 'in' });
    });
    res.status(201).json({ success: true });
  } catch (err) {
    if (!fail(res, err)) throw err;
  }
});

/** Reverses a manual entry or a whole transfer. Payments and expenses are reversed from their own screens. */
export const reverseManualEntry = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const entry = await prisma.bankLedgerEntry.findFirst({
    where: { id: req.params.entryId, organizationId, accountId: req.params.id },
    select: { id: true, sourceType: true, transferId: true, reversedAt: true },
  });
  if (!entry) {
    res.status(404).json({ success: false, message: 'Entry not found' });
    return;
  }
  if (entry.sourceType !== 'manual' && entry.sourceType !== 'transfer') {
    res.status(400).json({ success: false, message: 'Change the payment or expense itself to reverse this entry' });
    return;
  }
  if (entry.reversedAt) {
    res.status(409).json({ success: false, message: 'This entry is already reversed' });
    return;
  }
  const reason = text(req.body?.reason) || 'Reversed';
  await reverseEntries(prisma, entry.transferId ? { organizationId, transferId: entry.transferId } : { id: entry.id }, req.user.id, reason);
  res.json({ success: true });
});

/**
 * Sets a bank account to the balance the person read off the bank. Nothing is overwritten: the gap
 * between the entered figure and the ledger is posted as an "adjustment" line, so the statement still adds up.
 */
export const setBankBalance = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const target = Number(req.body.balance);
  const seen = req.body.expectedBalance === undefined ? null : Number(req.body.expectedBalance);
  if (req.body.balance === '' || req.body.balance === null || !Number.isFinite(target) || Math.abs(target) > 1e12) {
    res.status(400).json({ success: false, message: 'Enter the balance as a number' });
    return;
  }
  const note = text(req.body.note) || null;
  try {
    const result = await prisma.$transaction(async (tx) => {
      const account = await tx.orgBankAccount.findFirst({ where: { id: req.params.id, organizationId } });
      if (!account) throw Object.assign(new LedgerError('Bank account not found'), { status: 404 });
      if (account.kind !== 'bank') throw new LedgerError('Only bank accounts can be updated here');
      if (!account.isActive) throw new LedgerError('This account is inactive');
      const current = (await balancesFor(organizationId, [account])).get(account.id) ?? 0;
      // Someone moved money since the screen was loaded: ask them to look again
      if (seen !== null && Number.isFinite(seen) && money(seen) !== current) {
        throw Object.assign(new LedgerError('The balance changed since you opened this. Refresh and try again.'), { status: 409 });
      }
      const diff = money(money(target) - current);
      if (diff === 0) return { changed: false, balance: current };
      await postEntry(tx, {
        organizationId, accountId: account.id, direction: diff > 0 ? 'in' : 'out', amount: Math.abs(diff), entryDate: new Date(),
        description: `Balance updated to ${money(target)}${note ? `: ${note}` : ''}`, reference: note,
        sourceType: 'adjustment', userId: req.user.id,
      });
      return { changed: true, balance: money(target) };
    });
    res.json({ success: true, data: result });
  } catch (err) {
    if (!fail(res, err)) throw err;
  }
});
