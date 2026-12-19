import { liveEntry, money } from './bankLedger.js';

/** Works with either the shared client or a transaction client. */
type Db = any;

export const ADMISSION_CATEGORY = 'Student Fees';
export const ADMISSION_HEAD = 'Admission Payments';

/** The income head for verified student payments. Made the first time it is needed. */
const admissionHead = async (db: Db, organizationId: string, userId: string) => {
  const category = await db.financeHead.upsert({
    where: { organizationId_type_name: { organizationId, type: 'income', name: ADMISSION_CATEGORY } },
    update: {},
    create: { organizationId, type: 'income', name: ADMISSION_CATEGORY, createdBy: userId },
  });
  return db.financeHead.upsert({
    where: { organizationId_type_name: { organizationId, type: 'income', name: ADMISSION_HEAD } },
    update: {},
    create: { organizationId, type: 'income', name: ADMISSION_HEAD, parentId: category.id, createdBy: userId },
  });
};

/**
 * Keeps the Income entry of a student payment in step with the payment. It is only a record: the money-in
 * line in the bank ledger is the payment's own, so nothing is posted here. Safe to call twice.
 * With create false, an entry is only updated when it already exists.
 */
export const syncPaymentIncome = async (db: Db, paymentId: string | undefined, userId: string, create: boolean) => {
  if (!paymentId) return null;
  const existing = await db.incomeEntry.findUnique({ where: { paymentId }, select: { id: true } });
  if (!existing && !create) return null;
  const payment = await db.paymentEntry.findUnique({
    where: { id: paymentId },
    select: {
      id: true, organizationId: true, amount: true, receivedAt: true, referenceNo: true, notes: true,
      invoice: { select: { invoiceNo: true, student: { select: { name: true } } } },
    },
  });
  if (!payment) return null;
  const line = await liveEntry(db, payment.organizationId, 'payment', payment.id);
  // No money-in line means no account: the payment is not in the books, so it is not income yet
  if (!line) return null;
  const data = {
    amount: money(payment.amount),
    receivedOn: payment.receivedAt,
    accountId: line.accountId,
    payerName: payment.invoice?.student?.name?.slice(0, 120) || null,
    reference: (payment.referenceNo || payment.invoice?.invoiceNo || '').slice(0, 120) || null,
    notes: payment.notes ? String(payment.notes).slice(0, 500) : null,
  };
  if (existing) return db.incomeEntry.update({ where: { id: existing.id }, data });
  const head = await admissionHead(db, payment.organizationId, userId);
  return db.incomeEntry.create({
    data: { ...data, organizationId: payment.organizationId, headId: head.id, paymentId: payment.id, createdBy: userId },
  });
};

export const removePaymentIncome = (db: Db, paymentId: string) => db.incomeEntry.deleteMany({ where: { paymentId } });
