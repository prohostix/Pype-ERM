import prisma from '../lib/prisma.js';
import { syncPaymentIncome } from './admissionIncome.js';

/** Works with either the shared client or a transaction client. */
type Db = any;

export const CASH_ACCOUNT_NUMBER = 'CASHINHAND';

export const money = (value: unknown) => Math.round(Number(value) * 100) / 100;

/** The cash-in-hand account is created the first time it is needed. */
export const ensureCashAccount = async (db: Db, organizationId: string) => {
  const existing = await db.orgBankAccount.findFirst({ where: { organizationId, kind: 'cash' } });
  if (existing) return existing;
  return db.orgBankAccount.upsert({
    where: { organizationId_accountNumber: { organizationId, accountNumber: CASH_ACCOUNT_NUMBER } },
    update: { kind: 'cash' },
    create: {
      organizationId, kind: 'cash', accountName: 'Cash in hand', bankName: 'Cash in hand',
      accountNumber: CASH_ACCOUNT_NUMBER, accountType: 'other',
    },
  });
};

export const DUMMY_ACCOUNT_NUMBER = 'DUMMYACCOUNT';

/**
 * Every organization always has cash in hand and at least one bank account, so a payment never
 * finds nowhere to go. The placeholder bank is a normal account: edit it to the real details,
 * or add real accounts and delete it while it has no transactions.
 */
export const ensureDefaultAccounts = async (db: Db, organizationId: string) => {
  const cash = await ensureCashAccount(db, organizationId);
  let bank = await db.orgBankAccount.findFirst({ where: { organizationId, kind: 'bank', isActive: true }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] });
  if (!bank) {
    const hasAny = await db.orgBankAccount.findFirst({ where: { organizationId, kind: 'bank' }, select: { id: true } });
    // Only add the placeholder when the organization has no bank account at all (not when all are inactive)
    if (!hasAny) {
      bank = await db.orgBankAccount.upsert({
        where: { organizationId_accountNumber: { organizationId, accountNumber: DUMMY_ACCOUNT_NUMBER } },
        update: {},
        create: {
          organizationId, kind: 'bank', accountName: 'Default account', bankName: 'Default Bank (replace with real details)',
          accountNumber: DUMMY_ACCOUNT_NUMBER, accountType: 'current', isPrimary: true,
        },
      });
    }
  }
  return { cash, bank };
};

export class LedgerError extends Error {
  status = 400;
}

/**
 * Picks the account for a movement. An explicit choice must be an active account of this organization.
 * Without one, cash goes to cash in hand and anything else to the primary account (or nowhere, when none exists).
 */
export const resolveAccount = async (db: Db, organizationId: string, requestedId: unknown, method?: string | null) => {
  if (requestedId) {
    const account = await db.orgBankAccount.findFirst({ where: { id: String(requestedId), organizationId } });
    if (!account) throw new LedgerError('Selected account was not found');
    if (!account.isActive) throw new LedgerError('Selected account is inactive');
    return account;
  }
  if (String(method || '').toLowerCase() === 'cash') return ensureCashAccount(db, organizationId);
  const primary = await db.orgBankAccount.findFirst({ where: { organizationId, isActive: true, kind: 'bank', isPrimary: true } });
  if (primary) return primary;
  return (await ensureDefaultAccounts(db, organizationId)).bank
    ?? db.orgBankAccount.findFirst({ where: { organizationId, isActive: true, kind: 'bank' }, orderBy: { createdAt: 'asc' } });
};

interface Post {
  organizationId: string;
  accountId: string;
  direction: 'in' | 'out';
  amount: number;
  entryDate: Date;
  description: string;
  reference?: string | null;
  sourceType: 'payment' | 'expense' | 'manual' | 'transfer' | 'adjustment' | 'university' | 'income';
  sourceId?: string | null;
  transferId?: string | null;
  userId: string;
}

export const postEntry = async (db: Db, p: Post) => {
  const amount = money(p.amount);
  if (!(amount > 0)) throw new LedgerError('Amount must be greater than zero');
  const account = await db.orgBankAccount.findFirst({ where: { id: p.accountId, organizationId: p.organizationId } });
  if (!account) throw new LedgerError('Account not found');
  if (account.openingDate && p.entryDate < account.openingDate) {
    throw new LedgerError('Date is before the account opening date');
  }
  return db.bankLedgerEntry.create({
    data: {
      organizationId: p.organizationId, accountId: p.accountId, direction: p.direction, amount,
      entryDate: p.entryDate, description: p.description.slice(0, 200), reference: p.reference || null,
      sourceType: p.sourceType, sourceId: p.sourceId || null, transferId: p.transferId || null, createdBy: p.userId,
    },
  });
};

/** The live (not reversed) line of a payment or expense, if any. */
export const liveEntry = (db: Db, organizationId: string, sourceType: string, sourceId: string) =>
  db.bankLedgerEntry.findFirst({ where: { organizationId, sourceType, sourceId, reversedAt: null } });

export const reverseEntries = (db: Db, where: Record<string, unknown>, userId: string, reason: string) =>
  db.bankLedgerEntry.updateMany({
    where: { ...where, reversedAt: null },
    data: { reversedAt: new Date(), reversedBy: userId, reverseReason: reason },
  });

/**
 * Makes the ledger match a payment or expense: reverses the old line and posts a fresh one.
 * Passing no account (or a zero amount) just removes the line.
 */
export const syncSourceEntry = async (db: Db, p: Omit<Post, 'accountId'> & { accountId: string | null; reason: string }) => {
  const sourceId = p.sourceId as string;
  const current = await liveEntry(db, p.organizationId, p.sourceType, sourceId);
  const unchanged = current && p.accountId === current.accountId && p.direction === current.direction
    && money(p.amount) === current.amount && current.entryDate.getTime() === p.entryDate.getTime()
    && (current.reference || null) === (p.reference || null) && current.description === p.description.slice(0, 200);
  if (unchanged) return current;
  if (current) await reverseEntries(db, { id: current.id }, p.userId, p.reason);
  if (!p.accountId) return null;
  return postEntry(db, { ...p, accountId: p.accountId });
};

/** Balance of each account: opening balance plus live money in, minus live money out, from the opening date on. */
export const balancesFor = async (organizationId: string, accounts: { id: string; openingBalance: number; openingDate: Date | null }[]) => {
  const result = new Map<string, number>();
  await Promise.all(accounts.map(async (a) => {
    const sums = await prisma.bankLedgerEntry.groupBy({
      by: ['direction'],
      where: { organizationId, accountId: a.id, reversedAt: null, ...(a.openingDate && { entryDate: { gte: a.openingDate } }) },
      _sum: { amount: true },
    });
    const total = (d: string) => sums.find((s) => s.direction === d)?._sum.amount || 0;
    result.set(a.id, money(a.openingBalance + total('in') - total('out')));
  }));
  return result;
};

/**
 * For payments created by the enrollment flows: resolves the account up front so a bad choice fails
 * before anything is saved. Money sent online goes to the chosen account, else the primary account.
 */
export const enrollmentAccount = async (organizationId: string, requestedId: unknown) =>
  resolveAccount(prisma, organizationId, requestedId, 'online');

/** Posts the money-in line for a payment that already exists, with its Income entry. Safe to call twice. */
export const postPaymentLedger = async (
  db: Db, organizationId: string, paymentId: string | undefined, accountId: string | null | undefined, userId: string, reason: string,
) => {
  if (!paymentId || !accountId) return null;
  const payment = await db.paymentEntry.findUnique({ where: { id: paymentId } });
  if (!payment) return null;
  const line = await syncSourceEntry(db, {
    organizationId, accountId, direction: 'in', amount: payment.amount, entryDate: payment.receivedAt,
    description: `Enrollment payment ${payment.method}`, reference: payment.referenceNo,
    sourceType: 'payment', sourceId: payment.id, userId, reason,
  });
  // A verified student payment is income: show it in the Income panel too
  await syncPaymentIncome(db, payment.id, userId, true);
  return line;
};

/** Who last set each account's balance by hand, and when. Taken from the latest live adjustment line. */
export const lastAdjustments = async (organizationId: string, accountIds: string[]) => {
  const result = new Map<string, { at: Date; by: string; byName: string | null }>();
  if (!accountIds.length) return result;
  const rows = await prisma.bankLedgerEntry.findMany({
    where: { organizationId, accountId: { in: accountIds }, sourceType: 'adjustment', reversedAt: null },
    select: { accountId: true, createdAt: true, createdBy: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 500,
  });
  for (const r of rows) if (!result.has(r.accountId)) result.set(r.accountId, { at: r.createdAt, by: r.createdBy, byName: null });
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set([...result.values()].map((v) => v.by))] } },
    select: { id: true, name: true },
  });
  const names = new Map(users.map((u) => [u.id, u.name]));
  for (const v of result.values()) v.byName = names.get(v.by) ?? null;
  return result;
};

/** Cash and bank balances for the dashboard, each account with its last manual update. */
export const balanceSummary = async (organizationId: string) => {
  const accounts = await prisma.orgBankAccount.findMany({
    where: { organizationId, isActive: true },
    select: { id: true, accountName: true, bankName: true, accountNumber: true, kind: true, isPrimary: true, openingBalance: true, openingDate: true },
    orderBy: [{ kind: 'desc' }, { isPrimary: 'desc' }, { bankName: 'asc' }, { id: 'asc' }],
    take: 100,
  });
  const [balances, adjusted] = await Promise.all([balancesFor(organizationId, accounts), lastAdjustments(organizationId, accounts.map((a) => a.id))]);
  const rows = accounts.map((a) => {
    const last = adjusted.get(a.id);
    return {
      id: a.id, kind: a.kind, isPrimary: a.isPrimary, bankName: a.bankName, accountName: a.accountName,
      accountNumber: a.accountNumber, balance: balances.get(a.id) ?? 0,
      updatedAt: last?.at ?? null, updatedByName: last?.byName ?? null,
    };
  });
  const sum = (kind: string) => money(rows.filter((r) => r.kind === kind).reduce((t, r) => t + r.balance, 0));
  const bankRows = rows.filter((r) => r.kind === 'bank');
  const latest = bankRows.filter((r) => r.updatedAt).sort((a, b) => +b.updatedAt! - +a.updatedAt!)[0];
  return {
    cash: sum('cash'), bank: sum('bank'), accounts: rows,
    bankUpdatedAt: latest?.updatedAt ?? null, bankUpdatedByName: latest?.updatedByName ?? null,
  };
};
