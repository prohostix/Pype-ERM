import prisma from '../lib/prisma.js';
import { enrollmentBranchWhere } from '../access/pageGuard.js';
import { invoiceBranchWhere } from '../access/invoiceRules.js';

export type IncomeKind = 'payments' | 'enrollments' | 'other';
export type ExpenditureKind = 'expenses' | 'salaries';

export interface MoneyEvent {
  at: Date;
  amount: number;
  kind: IncomeKind | ExpenditureKind;
  category?: string;
}

const DAY = 86400000;

/**
 * Every income and expenditure event between two moments (from null = since the beginning), one per record,
 * with only the fields the reports need.
 *
 * Income is money received, counted once. An invoice is only a bill, so it is not income, and an admission
 * payment is recorded as a payment entry, an enrollment payment and an Income entry for the same money.
 */
export const moneyEvents = async (
  user: { organizationId: string; branchId?: string | null },
  branch: string | null,
  from: Date | null,
  to: Date,
): Promise<MoneyEvent[]> => {
  const organizationId = user.organizationId;
  const invoiceScoped = branch ? invoiceBranchWhere(user as any, true) : null;
  const staffScoped = branch ? { user: { branchId: branch } } : {};
  const range = (extra = 0) => ({ ...(from && { gte: new Date(from.getTime() - extra) }), lte: new Date(to.getTime() + extra) });

  const [payments, enrollmentRows, otherIncome, expenses, payrolls] = await Promise.all([
    // Student payments received (this covers the admission payments Finance verified)
    prisma.paymentEntry.findMany({
      where: { organizationId, receivedAt: range(), ...(invoiceScoped && { invoice: invoiceScoped }) },
      select: { amount: true, receivedAt: true },
    }),
    prisma.enrollmentPayment.findMany({
      where: { enrollment: { organizationId, ...enrollmentBranchWhere(branch) }, debitedAt: range() },
      select: { amount: true, debitedAt: true },
    }),
    // Other income from the Income page. Entries made from a student payment are already counted as payments.
    // They belong to the organization, not a branch, so a branch-limited view leaves them out.
    branch ? [] : prisma.incomeEntry.findMany({
      where: { organizationId, paymentId: null, receivedOn: range() },
      select: { amount: true, receivedOn: true },
    }),
    // The expense date picked on the form is the claim's submittedAt
    prisma.expenseClaim.findMany({
      where: { organizationId, status: { in: ['approved', 'reimbursed'] }, ...staffScoped, submittedAt: range() },
      select: { amount: true, submittedAt: true, category: true },
    }),
    prisma.payroll.findMany({
      where: { organizationId, status: { in: ['paid', 'transferred_to_finance'] }, ...staffScoped, updatedAt: range() },
      select: { netSalary: true, updatedAt: true },
    }),
  ]);

  // Fees entered by hand on a student have no payment entry. The enrollment payment made with a verified
  // admission payment is that same money, so it is matched to its payment (same amount, within 3 days) and left out.
  const admissionPayments = enrollmentRows.length === 0 ? [] : await prisma.paymentEntry.findMany({
    where: { organizationId, notes: { startsWith: 'Auto-generated during' }, receivedAt: range(3 * DAY) },
    select: { amount: true, receivedAt: true },
  });
  const unmatched = [...admissionPayments];
  const manualFees = enrollmentRows.filter((enr) => {
    const at = unmatched.findIndex((pay) => Math.abs(pay.amount - enr.amount) < 0.01
      && Math.abs(pay.receivedAt.getTime() - enr.debitedAt.getTime()) <= 3 * DAY);
    if (at === -1) return true;
    unmatched.splice(at, 1);
    return false;
  });

  return [
    ...payments.map((p) => ({ at: p.receivedAt, amount: p.amount, kind: 'payments' as const })),
    ...manualFees.map((e) => ({ at: e.debitedAt, amount: e.amount, kind: 'enrollments' as const })),
    ...otherIncome.map((i) => ({ at: i.receivedOn, amount: i.amount, kind: 'other' as const })),
    ...expenses.map((x) => ({ at: x.submittedAt, amount: x.amount, kind: 'expenses' as const, category: x.category })),
    ...payrolls.map((p) => ({ at: p.updatedAt, amount: p.netSalary, kind: 'salaries' as const })),
  ];
};

export const isIncome = (kind: MoneyEvent['kind']) => kind === 'payments' || kind === 'enrollments' || kind === 'other';

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const monthKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
