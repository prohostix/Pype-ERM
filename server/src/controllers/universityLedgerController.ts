import { Response } from 'express';
import prisma from '../lib/prisma.js';
import type { Prisma } from '../generated/client/index.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import type { PageRequest } from '../access/pageGuard.js';
import { studentBranchWhere } from '../access/studentRules.js';
import { LedgerError, money, postEntry, resolveAccount } from '../utils/bankLedger.js';
import { PAYMENT_MODES, amountsFor, readDay, structureFor } from '../utils/universityFees.js';

type Kind = 'payments' | 'commissions';

const feeFields = { id: true, sessionId: true, specialisation: true, universityFee: true, commissionRate: true, yearlyFees: true, billingCycle: true } as const;

const paging = (req: PageRequest) => ({
  page: Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1),
  limit: Math.min(100, Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10)),
  search: String(req.query.search || '').trim().slice(0, 100),
});

/** Students the caller may see, narrowed by the search box. The search also matches recorded references. */
const studentWhere = (req: PageRequest, kind: Kind, search: string): Prisma.StudentWhereInput => {
  const organizationId = req.user.organizationId;
  const contains = { contains: search, mode: 'insensitive' as const };
  const records = kind === 'payments' ? 'universityPayments' : 'commissions';
  // Payments: only programs that carry a university fee. Commission can be logged for any student, even before a rate is set.
  const feeOnly: Prisma.StudentWhereInput = kind === 'payments'
    ? { program: { feeStructures: { some: { organizationId, OR: [{ universityFee: { gt: 0 } }, { yearlyFees: { not: [] } }] } } } }
    : {};
  const searchWhere: Prisma.StudentWhereInput = search ? {
    OR: [
      { name: contains }, { email: contains }, { phone: contains }, { enrollmentNo: contains },
      { program: { name: contains } },
      { program: { university: { name: contains } } },
      { [records]: { some: kind === 'payments' ? { OR: [{ referenceNo: contains }, { notes: contains }] } : { notes: contains } } },
    ],
  } : {};
  // The branch rule and the search each have their own OR, so they are joined with AND
  return { organizationId, ...feeOnly, AND: [req.ownBranchOnly ? studentBranchWhere(req.user.branchId) : {}, searchWhere] };
};

/** Expected totals over every matching student, from a count per program/session/specialisation. */
const expectedTotals = async (organizationId: string, where: any) => {
  const groups = await prisma.student.groupBy({ by: ['programId', 'sessionId', 'specialisation'], where, _count: { _all: true } });
  if (!groups.length) return { fee: 0, commission: 0 };
  const structures = await prisma.feeStructure.findMany({
    where: { organizationId, programId: { in: [...new Set(groups.map((g) => g.programId))] } },
    select: { ...feeFields, programId: true },
  });
  let fee = 0;
  let commission = 0;
  for (const g of groups) {
    const a = amountsFor(structureFor(structures.filter((s) => s.programId === g.programId), g.sessionId, g.specialisation));
    fee += a.universityFee * g._count._all;
    commission += a.expectedCommission * g._count._all;
  }
  return { fee: money(fee), commission: money(commission) };
};

const standing = (due: number, received: number) =>
  received >= due && due > 0 ? 'full' : received > 0 ? 'partial' : 'unpaid';

const studentSelect = {
  id: true, name: true, email: true, phone: true, enrollmentNo: true, sessionId: true, specialisation: true,
  program: { select: { name: true, university: { select: { id: true, name: true, isAcademicPartnerOnly: true } } } },
} as const;

export const getUniversityPayments = asyncHandler(async (req: PageRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { page, limit, search } = paging(req);
  const where = studentWhere(req, 'payments', search);

  const [students, total, expected, received] = await Promise.all([
    prisma.student.findMany({
      where, select: { ...studentSelect, programId: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit,
    }),
    prisma.student.count({ where }),
    expectedTotals(organizationId, where),
    prisma.universityPayment.aggregate({ where: { organizationId, student: where }, _sum: { amountPaid: true } }),
  ]);

  const ids = students.map((s) => s.id);
  const [structures, sums, history] = await Promise.all([
    prisma.feeStructure.findMany({ where: { organizationId, programId: { in: [...new Set(students.map((s) => s.programId))] } }, select: { ...feeFields, programId: true } }),
    prisma.universityPayment.groupBy({ by: ['studentId'], where: { organizationId, studentId: { in: ids } }, _sum: { amountPaid: true } }),
    prisma.universityPayment.findMany({
      where: { organizationId, studentId: { in: ids } },
      select: { id: true, studentId: true, amountPaid: true, datePaid: true, status: true, paymentMode: true, referenceNo: true, notes: true },
      orderBy: [{ datePaid: 'desc' }, { id: 'desc' }], take: 500,
    }),
  ]);

  const data = students.map((s) => {
    const { universityFee } = amountsFor(structureFor(structures.filter((f) => f.programId === s.programId), s.sessionId, s.specialisation));
    const paid = money(sums.find((x) => x.studentId === s.id)?._sum.amountPaid || 0);
    return {
      id: s.id, name: s.name, email: s.email, phone: s.phone, enrollmentNo: s.enrollmentNo,
      program: s.program?.name || null, university: s.program?.university || null,
      universityFee, paid, balance: money(Math.max(0, universityFee - paid)), standing: standing(universityFee, paid),
      payments: history.filter((h) => h.studentId === s.id).slice(0, 10),
    };
  });

  const receivedTotal = money(received._sum.amountPaid || 0);
  res.json({ success: true, data, total, stats: { expected: expected.fee, received: receivedTotal, pending: money(Math.max(0, expected.fee - receivedTotal)) } });
});

/** What this student owes the university and has paid so far, for checks before saving. */
const loadFee = async (organizationId: string, studentId: string) => {
  const student = await prisma.student.findFirst({
    where: { id: studentId, organizationId },
    select: { id: true, programId: true, sessionId: true, specialisation: true, program: { select: { universityId: true } } },
  });
  if (!student) return null;
  const structures = await prisma.feeStructure.findMany({ where: { organizationId, programId: student.programId }, select: feeFields });
  return { student, amounts: amountsFor(structureFor(structures, student.sessionId, student.specialisation)) };
};

export const recordUniversityPayment = asyncHandler(async (req: PageRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { studentId, notes } = req.body;
  const amount = money(req.body.amountPaid);
  const mode = String(req.body.paymentMode || '').toLowerCase();
  const date = readDay(req.body.datePaid);
  const reference = String(req.body.referenceNo || '').trim().slice(0, 80) || null;
  const status = req.body.status === 'pending' ? 'pending' : 'paid';

  if (!studentId || !(amount > 0) || amount > 1e10) {
    res.status(400).json({ success: false, message: 'Student and an amount greater than zero are required' });
    return;
  }
  if (!(PAYMENT_MODES as readonly string[]).includes(mode)) {
    res.status(400).json({ success: false, message: 'Choose how the payment was made' });
    return;
  }
  if (date === 'invalid') {
    res.status(400).json({ success: false, message: 'Payment date must be a valid date that is not in the future' });
    return;
  }
  // Cash has no reference; anything else needs one to be traceable
  if (mode !== 'cash' && !reference) {
    res.status(400).json({ success: false, message: 'Enter the reference number (UTR, cheque number or similar)' });
    return;
  }

  const reachable = await prisma.student.findFirst({
    where: { id: studentId, organizationId, ...(req.ownBranchOnly && studentBranchWhere(req.user.branchId)) }, select: { id: true },
  });
  const fee = reachable ? await loadFee(organizationId, studentId) : null;
  if (!fee) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  try {
    const payment = await prisma.$transaction(async (tx) => {
      const paidSoFar = money((await tx.universityPayment.aggregate({ where: { organizationId, studentId }, _sum: { amountPaid: true } }))._sum.amountPaid || 0);
      if (fee.amounts.universityFee > 0 && money(paidSoFar + amount) > fee.amounts.universityFee) {
        throw new LedgerError(`This is more than the balance of ${money(Math.max(0, fee.amounts.universityFee - paidSoFar))}`);
      }
      // The university is always the one the student's program belongs to, never what the form says
      const created = await tx.universityPayment.create({
        data: {
          organizationId, studentId, universityId: fee.student.program.universityId, amountPaid: amount, datePaid: date,
          status, notes: String(notes || '').slice(0, 300) || null, paymentMode: mode, referenceNo: reference, recordedBy: req.user.id,
        },
      });
      // Money leaves an account only once the payment has cleared
      if (status === 'paid') {
        const account = await resolveAccount(tx, organizationId, req.body.bankAccountId, mode);
        if (account) {
          await postEntry(tx, {
            organizationId, accountId: account.id, direction: 'out', amount, entryDate: date, description: 'University fee payment',
            reference, sourceType: 'university', sourceId: created.id, userId: req.user.id,
          });
        }
      }
      return created;
    });
    res.status(201).json({ success: true, data: payment });
  } catch (err) {
    if (err instanceof LedgerError) {
      res.status(err.status).json({ success: false, message: err.message });
      return;
    }
    throw err;
  }
});

export const getUniversityCommissions = asyncHandler(async (req: PageRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { page, limit, search } = paging(req);
  const where = studentWhere(req, 'commissions', search);

  const [students, total, expected, received] = await Promise.all([
    prisma.student.findMany({
      where, select: { ...studentSelect, programId: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit,
    }),
    prisma.student.count({ where }),
    expectedTotals(organizationId, where),
    prisma.universityCommission.aggregate({ where: { organizationId, student: where }, _sum: { amountReceived: true } }),
  ]);

  const ids = students.map((s) => s.id);
  const [structures, sums, history] = await Promise.all([
    prisma.feeStructure.findMany({ where: { organizationId, programId: { in: [...new Set(students.map((s) => s.programId))] } }, select: { ...feeFields, programId: true } }),
    prisma.universityCommission.groupBy({ by: ['studentId'], where: { organizationId, studentId: { in: ids } }, _sum: { amountReceived: true } }),
    prisma.universityCommission.findMany({
      where: { organizationId, studentId: { in: ids } },
      select: { id: true, studentId: true, amountReceived: true, dateReceived: true, status: true, notes: true },
      orderBy: [{ dateReceived: 'desc' }, { id: 'desc' }], take: 500,
    }),
  ]);

  const data = students.map((s) => {
    const a = amountsFor(structureFor(structures.filter((f) => f.programId === s.programId), s.sessionId, s.specialisation));
    const got = money(sums.find((x) => x.studentId === s.id)?._sum.amountReceived || 0);
    return {
      id: s.id, name: s.name, email: s.email, phone: s.phone, enrollmentNo: s.enrollmentNo,
      program: s.program?.name || null, university: s.program?.university || null,
      universityFee: a.universityFee, commissionRate: a.commissionRate, expectedCommission: a.expectedCommission,
      received: got, balance: money(Math.max(0, a.expectedCommission - got)), standing: standing(a.expectedCommission, got),
      commissions: history.filter((h) => h.studentId === s.id).slice(0, 10),
    };
  });

  const receivedTotal = money(received._sum.amountReceived || 0);
  res.json({ success: true, data, total, stats: { expected: expected.commission, received: receivedTotal, pending: money(Math.max(0, expected.commission - receivedTotal)) } });
});

export const recordUniversityCommission = asyncHandler(async (req: PageRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { studentId, notes } = req.body;
  const amount = money(req.body.amountReceived);
  const date = readDay(req.body.dateReceived);

  if (!studentId || !(amount > 0) || amount > 1e10) {
    res.status(400).json({ success: false, message: 'Student and a commission amount greater than zero are required' });
    return;
  }
  if (date === 'invalid') {
    res.status(400).json({ success: false, message: 'Date received must be a valid date that is not in the future' });
    return;
  }
  const reachable = await prisma.student.findFirst({
    where: { id: studentId, organizationId, ...(req.ownBranchOnly && studentBranchWhere(req.user.branchId)) }, select: { id: true },
  });
  const fee = reachable ? await loadFee(organizationId, studentId) : null;
  if (!fee) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }
  const commission = await prisma.universityCommission.create({
    data: {
      organizationId, studentId, universityId: fee.student.program.universityId, amountReceived: amount, dateReceived: date,
      status: req.body.status === 'pending' ? 'pending' : 'received', notes: String(notes || '').slice(0, 300),
    },
  });
  res.status(201).json({ success: true, data: commission });
});
