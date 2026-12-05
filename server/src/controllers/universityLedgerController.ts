import { Response } from 'express';
import prisma from '../lib/prisma.js';
import type { Prisma } from '../generated/client/index.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import type { PageRequest } from '../access/pageGuard.js';
import { studentBranchWhere } from '../access/studentRules.js';
import { LedgerError, money, postEntry, resolveAccount } from '../utils/bankLedger.js';
import { PAYMENT_MODES, allocatePayments, amountsFor, periodsFor, reachedFee, reachedIndexes, readDay, structureFor } from '../utils/universityFees.js';

type Kind = 'payments' | 'commissions';

/** Students who are enrolled (and those who finished). Provisional, pending, in document review and dropped are left out. */
const ENROLLED = ['active', 'completed'];

const feeFields = { id: true, sessionId: true, specialisation: true, universityFee: true, commissionRate: true, yearlyFees: true, billingCycle: true, dueDate: true } as const;

const paging = (req: PageRequest) => ({
  page: Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1),
  limit: Math.min(100, Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10)),
  search: String(req.query.search || '').trim().slice(0, 100),
});

/** Students the caller may see, narrowed by the search box. The search also matches recorded references. */
const studentWhere = (req: PageRequest, kind: Kind, search: string): Prisma.StudentWhereInput => {
  const universityId = String(req.query.universityId || '').trim();
  const sessionId = String(req.query.sessionId || '').trim();
  const organizationId = req.user.organizationId;
  const contains = { contains: search, mode: 'insensitive' as const };
  const records = kind === 'payments' ? 'universityPayments' : 'commissions';
  // Payments: only programs that carry a university fee. Commission can be logged for any student, even before a rate is set.
  const feeOnly: Prisma.StudentWhereInput = kind === 'payments'
    ? { status: { in: ENROLLED }, program: { feeStructures: { some: { organizationId, OR: [{ universityFee: { gt: 0 } }, { yearlyFees: { not: [] } }] } } } }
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
  const picked: Prisma.StudentWhereInput = {
    ...(universityId ? { program: { universityId } } : {}),
    ...(sessionId ? { sessionId } : {}),
  };
  return { organizationId, ...feeOnly, AND: [req.ownBranchOnly ? studentBranchWhere(req.user.branchId) : {}, searchWhere, picked] };
};

/**
 * Expected totals over every matching student, from a count per program/session/specialisation.
 * With reachedOnly the fee covers only the years or semesters each student has reached, so students who have re-registered are worked out one by one.
 */
const expectedTotals = async (organizationId: string, where: any, reachedOnly = false) => {
  const groupKeys = ['programId', 'sessionId', 'specialisation'] as const;
  const all = await prisma.student.groupBy({ by: [...groupKeys], where, _count: { _all: true } });
  if (!all.length) return { fee: 0, commission: 0 };
  const [structures, programs] = await Promise.all([
    prisma.feeStructure.findMany({
      where: { organizationId, programId: { in: [...new Set(all.map((g) => g.programId))] } },
      select: { ...feeFields, programId: true },
    }),
    prisma.program.findMany({ where: { id: { in: [...new Set(all.map((g) => g.programId))] } }, select: { id: true, hasSemesters: true, semesters: true } }),
  ]);
  const semesterProgram = (id: string) => !!programs.find((p) => p.id === id)?.hasSemesters;
  const structureOf = (programId: string, sessionId: string | null, specialisation: string | null) =>
    structureFor(structures.filter((s) => s.programId === programId), sessionId, specialisation);

  let fee = 0;
  let commission = 0;
  // Students who have re-registered into at least one semester
  const reregs = reachedOnly
    ? await prisma.studentReregistration.findMany({ where: { semester: { gte: 2 }, student: where }, select: { studentId: true, semester: true } })
    : [];
  const reregIds = [...new Set(reregs.map((r) => r.studentId))];
  const individually = reregIds.length
    ? await prisma.student.findMany({ where: { id: { in: reregIds } }, select: { id: true, programId: true, sessionId: true, specialisation: true } })
    : [];
  // Everyone else is counted in groups; those worked out one by one are taken out of their group
  const counts = new Map<string, number>(all.map((g) => [`${g.programId}|${g.sessionId}|${g.specialisation}`, g._count._all]));
  for (const st of individually) {
    const key = `${st.programId}|${st.sessionId}|${st.specialisation}`;
    counts.set(key, (counts.get(key) || 0) - 1);
    const structure = structureOf(st.programId, st.sessionId, st.specialisation);
    const done = reregs.filter((r) => r.studentId === st.id).map((r) => r.semester);
    fee += reachedFee(structure, semesterProgram(st.programId), done);
    commission += amountsFor(structure).expectedCommission;
  }
  for (const g of all) {
    const n = counts.get(`${g.programId}|${g.sessionId}|${g.specialisation}`) || 0;
    if (n <= 0) continue;
    const structure = structureOf(g.programId, g.sessionId, g.specialisation);
    const a = amountsFor(structure);
    fee += (reachedOnly ? reachedFee(structure, semesterProgram(g.programId), []) : a.universityFee) * n;
    commission += a.expectedCommission * n;
  }
  return { fee: money(fee), commission: money(commission) };
};

const standing = (due: number, received: number) =>
  received >= due && due > 0 ? 'full' : received > 0 ? 'partial' : 'unpaid';

const studentSelect = {
  id: true, name: true, email: true, phone: true, enrollmentNo: true, sessionId: true, specialisation: true,
  program: { select: { name: true, hasSemesters: true, university: { select: { id: true, name: true, isAcademicPartnerOnly: true } } } },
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
    expectedTotals(organizationId, where, true),
    prisma.universityPayment.aggregate({ where: { organizationId, status: 'paid', student: where }, _sum: { amountPaid: true } }),
  ]);

  const ids = students.map((s) => s.id);
  const [structures, sums, history, reregs] = await Promise.all([
    prisma.feeStructure.findMany({ where: { organizationId, programId: { in: [...new Set(students.map((s) => s.programId))] } }, select: { ...feeFields, programId: true } }),
    // Only payments that have cleared count as paid
    prisma.universityPayment.groupBy({ by: ['studentId', 'periodIndex'], where: { organizationId, status: 'paid', studentId: { in: ids } }, _sum: { amountPaid: true } }),
    prisma.universityPayment.findMany({
      where: { organizationId, studentId: { in: ids } },
      select: { id: true, studentId: true, amountPaid: true, datePaid: true, status: true, paymentMode: true, referenceNo: true, notes: true, periodIndex: true },
      orderBy: [{ datePaid: 'desc' }, { id: 'desc' }], take: 500,
    }),
    prisma.studentReregistration.findMany({ where: { studentId: { in: ids }, semester: { gte: 2 } }, select: { studentId: true, semester: true } }),
  ]);

  const data = students.map((s) => {
    const structure = structureFor(structures.filter((f) => f.programId === s.programId), s.sessionId, s.specialisation);
    const mine = sums.filter((x) => x.studentId === s.id);
    const paid = money(mine.reduce((t, x) => t + (x._sum.amountPaid || 0), 0));
    const base = periodsFor(structure);
    const open = reachedIndexes(base, structure?.billingCycle, !!s.program?.hasSemesters, reregs.filter((r) => r.studentId === s.id).map((r) => r.semester));
    const periods = allocatePayments(base, mine.map((x) => ({ periodIndex: x.periodIndex, amount: x._sum.amountPaid || 0 })))
      .map((p) => ({ ...p, locked: !open.has(p.index) }));
    const reached = periods.filter((p) => !p.locked);
    // The fee, balance and standing cover the years or semesters reached; locked ones open after re-registration
    const universityFee = money(reached.reduce((t, p) => t + p.fee, 0));
    const balance = money(reached.reduce((t, p) => t + p.balance, 0));
    const paidReached = money(reached.reduce((t, p) => t + p.paid, 0));
    return {
      periods, billingCycle: structure?.billingCycle || null, matched: !structure || !structure.sessionId || structure.sessionId === s.sessionId,
      courseFee: amountsFor(structure).universityFee,
      id: s.id, name: s.name, email: s.email, phone: s.phone, enrollmentNo: s.enrollmentNo,
      program: s.program?.name || null, university: s.program?.university || null,
      universityFee, paid, balance, standing: standing(universityFee, paidReached),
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
    select: { id: true, programId: true, sessionId: true, specialisation: true, program: { select: { universityId: true, hasSemesters: true } }, reregistrations: { where: { semester: { gte: 2 } }, select: { semester: true } } },
  });
  if (!student) return null;
  const structures = await prisma.feeStructure.findMany({ where: { organizationId, programId: student.programId }, select: feeFields });
  const structure = structureFor(structures, student.sessionId, student.specialisation);
  const periods = periodsFor(structure);
  const open = reachedIndexes(periods, structure?.billingCycle, !!student.program.hasSemesters, student.reregistrations.map((r) => r.semester));
  return { student, amounts: amountsFor(structure), periods, open };
};

export const recordUniversityPayment = asyncHandler(async (req: PageRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const { studentId, notes } = req.body;
  const amount = money(req.body.amountPaid);
  const mode = String(req.body.paymentMode || '').toLowerCase();
  const date = readDay(req.body.datePaid);
  const reference = String(req.body.referenceNo || '').trim().slice(0, 80) || null;
  const status = req.body.status === 'pending' ? 'pending' : 'paid';
  const period = req.body.periodIndex === undefined || req.body.periodIndex === null || req.body.periodIndex === '' ? null : Number(req.body.periodIndex);

  if (period !== null && !(Number.isInteger(period) && period >= 0 && period < 100)) {
    res.status(400).json({ success: false, message: 'Choose a valid year or semester' });
    return;
  }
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

  if (period !== null && period >= fee.periods.length) {
    res.status(400).json({ success: false, message: 'Choose a valid year or semester' });
    return;
  }

  try {
    const payment = await prisma.$transaction(async (tx) => {
      // Cleared and pending payments both count against the balance, so a pending one is not paid twice
      const groups = await tx.universityPayment.groupBy({ by: ['periodIndex'], where: { organizationId, studentId }, _sum: { amountPaid: true } });
      const rows = allocatePayments(fee.periods, groups.map((g) => ({ periodIndex: g.periodIndex, amount: g._sum.amountPaid || 0 })));
      const target = period ?? rows.find((r) => r.balance > 0 && fee.open.has(r.index))?.index ?? null;
      if (fee.amounts.universityFee > 0) {
        const row = target === null ? undefined : rows[target];
        if (!row) throw new LedgerError('Every year or semester reached is already paid');
        if (!fee.open.has(row.index)) throw new LedgerError(`${row.name} opens after the student re-registers into it`);
        if (money(amount) > row.balance) throw new LedgerError(`This is more than the balance of ${row.balance} for ${row.name}`);
      }
      // The university is always the one the student's program belongs to, never what the form says
      const created = await tx.universityPayment.create({
        data: {
          organizationId, studentId, universityId: fee.student.program.universityId, amountPaid: amount, datePaid: date,
          status, periodIndex: fee.amounts.universityFee > 0 ? target : null, notes: String(notes || '').slice(0, 300) || null, paymentMode: mode, referenceNo: reference, recordedBy: req.user.id,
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
