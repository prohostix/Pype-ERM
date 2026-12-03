import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { LedgerError, ensureDefaultAccounts, liveEntry, resolveAccount, reverseEntries, syncSourceEntry, money } from '../utils/bankLedger.js';
import { hashPassword, generateUserId } from '../utils/authUtils.js';
import { sendEmail, sendBrandedFeeReceipt } from '../utils/emailService.js';
import { sendFeeReceiptWhatsApp } from '../utils/whatsappService.js';
import { enqueueNotification } from '../utils/notificationQueue.js';

// Invoices
/** The invoice named in the URL, only if it is in the caller's organization and branch */
const invoiceById = (req: AccessRequest): any => {
  const scope = invoiceScope(req);
  return { id: req.params.id, organizationId: req.user.organizationId, ...(scope && { AND: [scope] }) };
};

export const getInvoices = asyncHandler(async (req: AccessRequest, res: Response) => {
  const where: any = { organizationId: req.user.organizationId };
  const andConditions: any[] = [];

  if (req.query.studentId) where.studentId = req.query.studentId as string;
  if (req.query.status && req.query.status !== 'all') where.status = req.query.status as string;

  const scope = invoiceScope(req);
  if (scope) andConditions.push(scope);

  // Filter specifically by admission / enrollment number
  if (req.query.admissionNo) {
    const adm = String(req.query.admissionNo).trim();
    andConditions.push({
      student: {
        OR: [
          { admissionNo: { contains: adm, mode: 'insensitive' } },
          { enrollmentNo: { contains: adm, mode: 'insensitive' } }
        ]
      }
    });
  }

  // General search query (invoice number, admission number, enrollment number, student name, center name/code)
  const searchQuery = (req.query.search || req.query.q) as string | undefined;
  if (searchQuery && searchQuery.trim()) {
    const q = searchQuery.trim();
    andConditions.push({
      OR: [
        { invoiceNo: { contains: q, mode: 'insensitive' } },
        { student: { admissionNo: { contains: q, mode: 'insensitive' } } },
        { student: { enrollmentNo: { contains: q, mode: 'insensitive' } } },
        { student: { name: { contains: q, mode: 'insensitive' } } },
        { center: { name: { contains: q, mode: 'insensitive' } } },
        { center: { code: { contains: q, mode: 'insensitive' } } }
      ]
    });
  }

  if (andConditions.length > 0) {
    where.AND = andConditions;
  }

  // Payments only needs enough to pick an invoice
  if (req.summaryOnly) {
    const summary = await prisma.invoice.findMany({
      where,
      select: {
        id: true, invoiceNo: true, amount: true, total: true, status: true, studentId: true, centerId: true,
        student: { select: { name: true } }, center: { select: { name: true } }
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json({ success: true, count: summary.length, data: summary });
    return;
  }

  const invoices = await prisma.invoice.findMany({
    where,
    include: {
      center: { select: { name: true, code: true } },
      student: { select: { name: true, admissionNo: true, enrollmentNo: true } },
      payments: { select: { amount: true, receivedAt: true, createdAt: true } }
    },
    orderBy: { createdAt: 'desc' }
  });
  res.json({ success: true, count: invoices.length, data: invoices });
});
export const getInvoice = asyncHandler(async (req: AccessRequest, res: Response) => {
  const invoice = await prisma.invoice.findFirst({
    where: invoiceById(req),
    include: {
      student: {
        select: {
          name: true,
          email: true,
          phone: true,
          admissionNo: true,
          enrollmentNo: true,
          address: true,
          branchId: true,
          program: { select: { name: true } },
          university: { select: { name: true } }
        }
      },
      center: { select: { name: true, code: true, email: true, contact: true, address: true, city: true, state: true } },
      organization: { select: { name: true, logo: true, address: true, email: true, phone: true } },
      payments: true
    }
  });
  if (!invoice) {
    res.status(404).json({ success: false, message: 'Invoice not found' });
    return;
  }

  res.json({ success: true, data: invoice });
});

/** Why a new invoice may not be raised against this student or partner; null when it may. */
const invoiceTargetError = async (req: AccessRequest): Promise<string | null> => {
  const { studentId, centerId } = req.body;
  const organizationId = req.user.organizationId;
  // Users allowed by an Org Admin may only bill within their own branch
  const branchId = req.access?.invoices?.create?.byDefault ? null : req.user.branchId;
  if (studentId) {
    const student = await prisma.student.findFirst({
      where: { id: studentId, organizationId, ...(branchId && { OR: [{ branchId }, { enrolledByUser: { branchId } }] }) },
      select: { id: true }
    });
    if (!student) return 'You cannot raise an invoice for this student';
  }
  if (centerId) {
    const center = await prisma.studyCenter.findFirst({
      where: { id: centerId, organizationId, ...(branchId && { OR: [{ referrer: { branchId } }, { students: { some: { branchId } } }] }) },
      select: { id: true }
    });
    if (!center) return 'You cannot raise an invoice for this academic partner';
  }
  if (branchId && !studentId && !centerId) return 'Choose a student or academic partner from your branch';
  return null;
};

export const createInvoice = asyncHandler(async (req: AccessRequest, res: Response) => {
  if (req.body.status === 'approved' && !can(req.access!, 'invoices', 'approve')) {
    res.status(403).json({ success: false, message: 'You do not have permission to approve invoices' });
    return;
  }
  const denied = await invoiceTargetError(req);
  if (denied) {
    res.status(403).json({ success: false, message: denied });
    return;
  }
  const invoice = await prisma.invoice.create({ data: { ...req.body, organizationId: req.user.organizationId } });
  res.status(201).json({ success: true, data: invoice });
});
export const updateInvoice = asyncHandler(async (req: AccessRequest, res: Response) => {
  const exists = await prisma.invoice.findFirst({ where: invoiceById(req) });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Invoice not found' });
    return;
  }
  const { status, amount, tax, total, items, notes } = req.body;
  // Editing must not be a way around approval
  if (status === 'approved' && exists.status !== 'approved' && !can(req.access!, 'invoices', 'approve')) {
    res.status(403).json({ success: false, message: 'You do not have permission to approve invoices' });
    return;
  }
  const updateData: any = {};
  if (status !== undefined) updateData.status = status;
  if (amount !== undefined) updateData.amount = Number(amount);
  if (tax !== undefined) updateData.tax = Number(tax);
  if (total !== undefined) updateData.total = Number(total);
  if (items !== undefined) updateData.items = items;
  if (notes !== undefined) updateData.notes = notes;
  const invoice = await prisma.invoice.update({ where: { id: req.params.id }, data: updateData });
  res.json({ success: true, data: invoice });
});
export const deleteInvoice = asyncHandler(async (req: AccessRequest, res: Response) => {
  const exists = await prisma.invoice.findFirst({ where: invoiceById(req) });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Invoice not found' });
    return;
  }
  await prisma.invoice.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});
export const approveInvoice = asyncHandler(async (req: AccessRequest, res: Response) => {
  const exists = await prisma.invoice.findFirst({ where: invoiceById(req), select: { id: true } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Invoice not found' });
    return;
  }
  const invoice = await prisma.invoice.update({ where: { id: req.params.id }, data: { status: 'approved' } });
  res.json({ success: true, data: invoice });
});

// Payments
export const getPayments = asyncHandler(async (req: PageRequest, res: Response) => {
  const where: any = { organizationId: req.user.organizationId };

  // Branch-level isolation for payments list
  const globalRoles = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
  if (!globalRoles.includes(req.user.role) && req.user.branchId) {
    where.invoice = {
      OR: [
        { student: { branchId: req.user.branchId } },
        { student: { enrolledByUser: { branchId: req.user.branchId } } },
        { centerId: { not: null } },
        { studentId: null, centerId: null }
      ]
    };
  }

  // Someone given this page sees only their branch
  if (req.ownBranchOnly) {
    const branchInvoices = invoiceBranchWhere(req.user, true);
    if (branchInvoices) where.invoice = branchInvoices;
  }

  const payments = await prisma.paymentEntry.findMany({
    where,
    include: {
      invoice: {
        include: {
          // Never the whole student record, which holds the portal password
          student: { select: { id: true, name: true, email: true, phone: true, admissionNo: true, enrollmentNo: true, branchId: true } }
        }
      }
    }
  });
  res.json({ success: true, count: payments.length, data: payments });
});
export const getPayment = asyncHandler(async (req: AuthRequest, res: Response) => {
  const payment = await prisma.paymentEntry.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId }
  });
  if (!payment) {
    res.status(404).json({ success: false, message: 'Payment not found' });
    return;
  }
  res.json({ success: true, data: payment });
});
/** Why a payment may not be recorded against what the request names; null when it may */
const paymentTargetError = async (req: PageRequest): Promise<string | null> => {
  const { invoiceId, scheduleId, studentId } = req.body;
  const own = req.user.role === 'superadmin' ? {} : { organizationId: req.user.organizationId };
  const scope = req.ownBranchOnly ? invoiceBranchWhere(req.user, true) : null;
  const student = req.ownBranchOnly ? studentBranchWhere(req.user.branchId) : null;
  if (invoiceId && !(await prisma.invoice.findFirst({ where: { id: invoiceId, ...own, ...(scope && { AND: [scope] }) }, select: { id: true } }))) return 'Invoice not found';
  if (scheduleId && !(await prisma.paymentSchedule.findFirst({ where: { id: scheduleId, ...own, ...(student && { student }) }, select: { id: true } }))) return 'Payment schedule not found';
  if (studentId && !(await prisma.student.findFirst({ where: { id: studentId, ...own, ...(student && student) }, select: { id: true } }))) return 'Student not found';
  return null;
};

/** The optional "collected by" agent of a receipt: blank, or one of the organization's appointed Collection Agents. */
const readCollectedBy = async (organizationId: string, value: unknown): Promise<string | null | 'invalid'> => {
  if (value === undefined || value === null || value === '') return null;
  const agent = await prisma.collectionOverseer.findFirst({ where: { organizationId, userId: String(value) }, select: { userId: true } });
  return agent ? agent.userId : 'invalid';
};

// GET /finance/collection-agents : the people a receipt can be credited to
export const getCollectionAgentOptions = asyncHandler(async (req: AuthRequest, res: Response) => {
  const rows = await prisma.collectionOverseer.findMany({
    where: { organizationId: req.user.organizationId, user: { status: 'active' } },
    select: { user: { select: { id: true, name: true } } },
    take: 200,
  });
  res.json({ success: true, data: rows.map((r) => r.user).sort((a, b) => a.name.localeCompare(b.name)) });
});

export const createPayment = asyncHandler(async (req: PageRequest, res: Response) => {
  const denied = await paymentTargetError(req);
  if (denied) {
    res.status(404).json({ success: false, message: denied });
    return;
  }
  let invoiceId = req.body.invoiceId;
  const scheduleId = req.body.scheduleId;

  // Where the money goes: chosen account, cash in hand for cash, else the primary account
  let depositAccount: { id: string } | null = null;
  try {
    depositAccount = await resolveAccount(prisma, req.user.organizationId, req.body.bankAccountId, req.body.method || 'cash');
  } catch (err) {
    if (err instanceof LedgerError) {
      res.status(400).json({ success: false, message: err.message });
      return;
    }
    throw err;
  }

  // If a schedule is specified, try to find an existing invoice for it, or we will create one below
  if (!invoiceId && scheduleId) {
    const existingInvoice = await prisma.invoice.findFirst({ where: { scheduleId } });
    if (existingInvoice) {
      invoiceId = existingInvoice.id;
    }
  }

  // Auto-generate invoice if payment is recorded directly against student (no invoice selected)
  if (!invoiceId && req.body.studentId) {
    const student = await prisma.student.findUnique({
      where: { id: req.body.studentId },
      include: { program: true }
    });

    if (!student) {
      res.status(404).json({ success: false, message: 'Student not found' });
      return;
    }

    // Branch-level isolation check
    const globalRoles = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
    if (!globalRoles.includes(req.user.role) && req.user.branchId) {
      if (student.branchId && student.branchId !== req.user.branchId) {
        res.status(403).json({ success: false, message: 'Access denied: Student belongs to another branch' });
        return;
      }
    }

    // Attempt to resolve program fee structure from db
    let invoiceTotal = Number(req.body.amount);
    let feeDescription = 'Program Admission Fees / Custom Invoice Item';
    let targetScheduleId: string | undefined = undefined;

    if (scheduleId) {
      const schedule = await prisma.paymentSchedule.findUnique({ where: { id: scheduleId } });
      if (schedule) {
        invoiceTotal = schedule.amount;
        feeDescription = schedule.title;
        targetScheduleId = schedule.id;
      }
    } else if (student.programId) {
      let feeStructure = await prisma.feeStructure.findFirst({
        where: { programId: student.programId, sessionId: student.sessionId || undefined, specialisation: student.specialisation || null }
      });
      if (!feeStructure && student.specialisation) {
        feeStructure = await prisma.feeStructure.findFirst({
          where: { programId: student.programId, sessionId: student.sessionId || undefined, specialisation: null }
        });
      }
      if (!feeStructure) {
        feeStructure = await prisma.feeStructure.findFirst({
          where: { programId: student.programId }
        });
      }
      if (feeStructure) {
        const base = (feeStructure.registrationFee || 0) + (feeStructure.tuitionFee || 0) + (feeStructure.examFee || 0);
        const gst = feeStructure.gstPercentage || 0;
        invoiceTotal = base + Math.round((base * gst) / 100);
        feeDescription = `Admission Fees for ${student.program?.name || 'Program'}`;
      }
    }

    // Auto-generate unique invoice number
    const random = Math.floor(1000 + Math.random() * 9000);
    const invoiceNo = `INV-AUTO-${Date.now().toString().slice(-4)}-${random}`;

    const rawDate = req.body.date || req.body.paymentDate || req.body.receivedAt;
    let paymentDate = new Date();
    if (rawDate) {
      if (typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
        paymentDate = new Date(`${rawDate}T12:00:00Z`);
      } else {
        const parsed = new Date(rawDate);
        if (!isNaN(parsed.getTime())) paymentDate = parsed;
      }
    }

    const newInvoice = await prisma.invoice.create({
      data: {
        organizationId: req.user.organizationId,
        studentId: student.id,
        centerId: student.centerId,
        scheduleId: targetScheduleId,
        invoiceNo,
        amount: invoiceTotal,
        tax: 0,
        total: invoiceTotal,
        status: 'approved',
        createdAt: paymentDate,
        dueDate: paymentDate,
        paidAt: paymentDate,
        notes: req.body.notes || undefined,
        items: [{
          description: feeDescription,
          quantity: 1,
          rate: invoiceTotal,
          amount: invoiceTotal
        }]
      }
    });
    invoiceId = newInvoice.id;
  }

  if (!invoiceId) {
    res.status(400).json({ success: false, message: 'Invoice ID or Student ID is required' });
    return;
  }

  const rawDate = req.body.date || req.body.paymentDate || req.body.receivedAt;
  let paymentDate = new Date();
  if (rawDate) {
    if (typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      paymentDate = new Date(`${rawDate}T12:00:00Z`);
    } else {
      const parsed = new Date(rawDate);
      if (!isNaN(parsed.getTime())) paymentDate = parsed;
    }
  }

  const collectedBy = await readCollectedBy(req.user.organizationId, req.body.collectedBy);
  if (collectedBy === 'invalid') {
    res.status(400).json({ success: false, message: 'Choose one of the appointed collection agents' });
    return;
  }

  const payment = await prisma.$transaction(async (tx) => {
    const created = await tx.paymentEntry.create({
      data: {
        collectedBy,
        amount: Number(req.body.amount),
        method: req.body.method || 'cash',
        referenceNo: req.body.referenceNo || null,
        receivedAt: paymentDate,
        notes: req.body.notes || null,
        invoiceId,
        organizationId: req.user.organizationId,
        receivedBy: req.user.id
      }
    });
    await syncSourceEntry(tx, {
      organizationId: req.user.organizationId, accountId: depositAccount?.id ?? null, direction: 'in',
      amount: created.amount, entryDate: paymentDate, description: `Fee payment ${created.method}`,
      reference: created.referenceNo, sourceType: 'payment', sourceId: created.id, userId: req.user.id, reason: 'Payment recorded',
    });
    return created;
  });

  // Auto-update invoice status based on total payments received
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: { payments: true }
  });
  if (invoice) {
    const totalPaid = invoice.payments.reduce((sum, p) => sum + p.amount, 0);
    let newStatus = invoice.status;
    if (totalPaid >= invoice.total) {
      newStatus = 'paid';
    } else if (totalPaid > 0) {
      newStatus = 'partial';
    }
    if (newStatus !== invoice.status || totalPaid >= invoice.total) {
      await prisma.invoice.update({
        where: { id: invoice.id },
        data: { 
          status: newStatus, 
          paidAt: totalPaid >= invoice.total ? paymentDate : invoice.paidAt 
        }
      });
    }
    
    if (newStatus === 'paid' && invoice.scheduleId) {
      await prisma.paymentSchedule.update({
        where: { id: invoice.scheduleId },
        data: { status: 'paid', paidAt: paymentDate }
      });
    }
  }

  // Include populated invoice in response to generate receipt immediately
  const populatedPayment = await prisma.paymentEntry.findUnique({
    where: { id: payment.id },
    include: {
      invoice: {
        include: {
          student: {
            include: {
              program: true,
              center: true
            }
          }
        }
      }
    }
  });

  // Send response immediately to client (0ms wait time)
  res.status(201).json({ success: true, data: populatedPayment });

  // Trigger automated fee receipt notifications asynchronously (Branded Email + Gupshup WhatsApp)
  try {
    const student = populatedPayment?.invoice?.student;
    const invNo = populatedPayment?.invoice?.invoiceNo || `REC-${payment.id.slice(-6).toUpperCase()}`;
    const orgId = req.user.organizationId;

    if (student && orgId) {
      enqueueNotification({
        type: 'FEE_RECEIPT',
        data: {
          to: student.email || undefined,
          recipientName: student.name,
          amount: populatedPayment.amount,
          receiptNo: invNo,
          paymentDate: new Date(populatedPayment.receivedAt).toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' }),
          paymentMode: populatedPayment.method || 'Online',
          organizationId: orgId,
          paymentId: populatedPayment.id,
          admissionNo: student.admissionNo || undefined,
          programName: student.program?.name || undefined,
          studentPhone: student.phone || undefined
        }
      });
    }
  } catch (notifErr: any) {
    console.error('[Finance] Notification error in recordPayment:', notifErr?.message);
  }
});
export const updatePayment = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.paymentEntry.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Payment not found' });
    return;
  }
  const { amount, method, referenceNo, notes, date, paymentDate, receivedAt } = req.body;
  const updateData: any = {};
  if (req.body.collectedBy !== undefined) {
    const collectedBy = await readCollectedBy(req.user.organizationId, req.body.collectedBy);
    if (collectedBy === 'invalid') {
      res.status(400).json({ success: false, message: 'Choose one of the appointed collection agents' });
      return;
    }
    updateData.collectedBy = collectedBy;
  }
  if (amount !== undefined) updateData.amount = Number(amount);
  if (method !== undefined) updateData.method = method;
  if (referenceNo !== undefined) updateData.referenceNo = referenceNo;
  if (notes !== undefined) updateData.notes = notes;
  const rawDate = date || paymentDate || receivedAt;
  if (rawDate !== undefined) {
    if (typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      updateData.receivedAt = new Date(`${rawDate}T12:00:00Z`);
    } else {
      const parsed = new Date(rawDate);
      if (!isNaN(parsed.getTime())) updateData.receivedAt = parsed;
    }
  }
  try {
    const payment = await prisma.$transaction(async (tx) => {
      const updated = await tx.paymentEntry.update({ where: { id: req.params.id }, data: updateData });
      const current = await liveEntry(tx, req.user.organizationId, 'payment', updated.id);
      const requested = req.body.bankAccountId;
      // Keep the account already used unless a new one is chosen or the method changes to cash
      const account = requested || method !== undefined && !current
        ? await resolveAccount(tx, req.user.organizationId, requested, updated.method)
        : current ? { id: current.accountId } : null;
      await syncSourceEntry(tx, {
        organizationId: req.user.organizationId, accountId: account?.id ?? null, direction: 'in',
        amount: updated.amount, entryDate: updated.receivedAt, description: `Fee payment ${updated.method}`,
        reference: updated.referenceNo, sourceType: 'payment', sourceId: updated.id, userId: req.user.id, reason: 'Payment edited',
      });
      return updated;
    });
    res.json({ success: true, data: payment });
  } catch (err) {
    if (err instanceof LedgerError) {
      res.status(400).json({ success: false, message: err.message });
      return;
    }
    throw err;
  }
});
export const deletePayment = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.paymentEntry.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Payment not found' });
    return;
  }
  await prisma.$transaction(async (tx) => {
    await reverseEntries(tx, { organizationId: req.user.organizationId, sourceType: 'payment', sourceId: req.params.id }, req.user.id, 'Payment deleted');
    await tx.paymentEntry.delete({ where: { id: req.params.id } });
  });
  res.json({ success: true, data: {} });
});

/** Accounts a payment can be deposited to or an expense paid from. Cash in hand comes first. */
export const getPostingAccounts = asyncHandler(async (req: AuthRequest, res: Response) => {
  await ensureDefaultAccounts(prisma, req.user.organizationId);
  const accounts = await prisma.orgBankAccount.findMany({
    where: { organizationId: req.user.organizationId, isActive: true },
    select: { id: true, accountName: true, bankName: true, accountNumber: true, kind: true, isPrimary: true },
    orderBy: [{ kind: 'desc' }, { isPrimary: 'desc' }, { bankName: 'asc' }, { id: 'asc' }],
    take: 100,
  });
  res.json({ success: true, data: accounts });
});

// Expenses
export const getExpenses = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10));
  const search = String(req.query.search || '').trim().slice(0, 100);
  const scope: any = { organizationId };
  // Branch-level isolation
  const globalRoles = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
  if (!globalRoles.includes(req.user.role) && req.user.branchId) {
    scope.user = { branchId: req.user.branchId };
  }
  const contains = { contains: search, mode: 'insensitive' as const };
  const where: any = {
    ...scope,
    ...(req.query.status && { status: req.query.status as any }),
    ...(req.query.category && { category: String(req.query.category) }),
    ...(req.query.expenseType && { expenseType: String(req.query.expenseType) }),
    ...(search && { OR: [{ description: contains }, { category: contains }, { user: { name: contains } }] }),
  };
  const [expenses, total, byStatus] = await Promise.all([
    prisma.expenseClaim.findMany({
      where,
      select: {
        id: true, amount: true, category: true, expenseType: true, description: true, receipts: true, status: true,
        remarks: true, submittedAt: true, employeeId: true, user: { select: { id: true, name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.expenseClaim.count({ where }),
    prisma.expenseClaim.groupBy({ by: ['status'], where: scope, _count: { _all: true } }),
  ]);
  const counts = Object.fromEntries(byStatus.map((g) => [g.status, g._count._all]));
  res.json({ success: true, count: expenses.length, total, counts, data: expenses });
});
export const getExpense = asyncHandler(async (req: AuthRequest, res: Response) => {
  const expense = await prisma.expenseClaim.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
    include: {
      user: {
        select: { id: true, name: true, email: true }
      }
    }
  });
  if (!expense) {
    res.status(404).json({ success: false, message: 'Expense not found' });
    return;
  }
  res.json({ success: true, data: expense });
});
// The expense date picked on the form (YYYY-MM-DD). Stored as the claim's date; it can't be in the future.
const parseExpenseDate = (value: unknown): Date | null | 'invalid' => {
  if (value === undefined || value === null || value === '') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!m) return 'invalid';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0); // midday keeps the day stable across time zones
  if (Number.isNaN(d.getTime()) || d.getTime() > Date.now() + 24 * 60 * 60 * 1000) return 'invalid';
  return d;
};

/** Checks the category, type and bill list of a claim. Returns a message when something is wrong. */
const expenseFieldProblem = async (p: { organizationId: string; category?: unknown; expenseType?: unknown; receipts?: unknown; keepCategory?: string }): Promise<string | null> => {
  if (p.category !== undefined && p.category !== p.keepCategory && !(await categoryAllowed(p.organizationId, String(p.category)))) return 'Choose a category from the list';
  if (p.expenseType !== undefined && p.expenseType !== '' && p.expenseType !== null && !isKnownType(String(p.expenseType))) return 'Choose an expense type from the list';
  if (p.receipts !== undefined) {
    if (!Array.isArray(p.receipts) || p.receipts.length > 5) return 'Attach up to 5 bills';
    // New bills must come from the bill upload; older receipt links are kept as they are
    if (p.receipts.some((r) => typeof r !== 'string' || !(BILL_KEY.test(r) || r.startsWith('/uploads/') || /^https?:\/\//.test(r)))) return 'A bill file is not valid';
  }
  return null;
};

const mayApproveExpenses = (req: PageRequest): boolean => can(req.access!, 'expenses', 'approve');

export const createExpense = asyncHandler(async (req: PageRequest, res: Response) => {
  const { amount, category, expenseType, description, title, receipts, receiptUrl, status, remarks } = req.body;

  if (amount === undefined || amount === null || isNaN(Number(amount))) {
    res.status(400).json({ success: false, message: 'Valid amount is required' });
    return;
  }

  const expenseDate = parseExpenseDate(req.body.date);
  if (expenseDate === 'invalid') {
    res.status(400).json({ success: false, message: 'Expense date must be a valid date that is not in the future' });
    return;
  }
  if (!(Number(amount) > 0) || Number(amount) > 1e10) {
    res.status(400).json({ success: false, message: 'Amount must be greater than zero' });
    return;
  }
  const problem = await expenseFieldProblem({ organizationId: req.user.organizationId, category, expenseType, receipts });
  if (problem) {
    res.status(400).json({ success: false, message: problem });
    return;
  }

  const expense = await prisma.expenseClaim.create({
    data: {
      ...(expenseDate ? { submittedAt: expenseDate } : {}),
      amount: Number(amount),
      category: category || 'other',
      ...(expenseType ? { expenseType } : {}),
      description: description || title || '',
      receipts: receipts || (receiptUrl ? [receiptUrl] : []),
      // Only an approver may file a claim that is already decided, or file it for someone else
      status: (mayApproveExpenses(req) && status) || 'pending',
      ...(remarks ? { remarks } : {}),
      organizationId: req.user.organizationId,
      employeeId: (mayApproveExpenses(req) && !req.ownBranchOnly && req.body.employeeId) || req.user.id
    }
  });
  res.status(201).json({ success: true, data: expense });
});
export const updateExpense = asyncHandler(async (req: PageRequest, res: Response) => {
  const exists = await prisma.expenseClaim.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Expense not found' });
    return;
  }
  const { title, description, amount, category, expenseType, receipts, receiptUrl, status, remarks } = req.body;
  if (!mayApproveExpenses(req)) {
    const refusal = status !== undefined && status !== exists.status ? 'Only an approver can change the status of an expense'
      : exists.status !== 'pending' ? 'Only an approver can change an expense that has been decided'
      : exists.employeeId !== req.user.id && !can(req.access!, 'expenses', 'edit') ? 'You can only change your own expense'
      : null;
    if (refusal) {
      res.status(403).json({ success: false, message: refusal });
      return;
    }
  }
  // Paid claims are locked; the payment has to be reversed first
  if (exists.status === 'reimbursed' && (amount !== undefined || status !== undefined && status !== 'reimbursed')) {
    res.status(409).json({ success: false, message: 'This expense is paid. Reverse the payment before changing the amount or status.' });
    return;
  }
  if (status === 'reimbursed' && exists.status !== 'reimbursed') {
    res.status(400).json({ success: false, message: 'Use Mark as paid to pay an expense' });
    return;
  }
  const problem = await expenseFieldProblem({ organizationId: req.user.organizationId, category, expenseType, receipts, keepCategory: exists.category });
  if (problem) {
    res.status(400).json({ success: false, message: problem });
    return;
  }
  if (amount !== undefined && (!(Number(amount) > 0) || Number(amount) > 1e10)) {
    res.status(400).json({ success: false, message: 'Amount must be greater than zero' });
    return;
  }
  // The bill is evidence for the decision: once decided, only an approver may swap it
  if (receipts !== undefined && exists.status !== 'pending' && !mayApproveExpenses(req)) {
    res.status(403).json({ success: false, message: 'The bill cannot be changed after the expense is decided' });
    return;
  }
  const updateData: any = {};
  if (expenseType !== undefined) updateData.expenseType = expenseType || null;
  if (description !== undefined) updateData.description = description;
  else if (title !== undefined) updateData.description = title;
  if (amount !== undefined) updateData.amount = Number(amount);
  if (category !== undefined) updateData.category = category;
  if (receipts !== undefined) updateData.receipts = receipts;
  else if (receiptUrl !== undefined) updateData.receipts = [receiptUrl];
  if (status !== undefined) updateData.status = status;
  if (remarks !== undefined) updateData.remarks = remarks;
  const expenseDate = parseExpenseDate(req.body.date);
  if (expenseDate === 'invalid') {
    res.status(400).json({ success: false, message: 'Expense date must be a valid date that is not in the future' });
    return;
  }
  if (expenseDate) updateData.submittedAt = expenseDate;

  const expense = await prisma.expenseClaim.update({ where: { id: req.params.id }, data: updateData });
  res.json({ success: true, data: expense });
});
export const deleteExpense = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.expenseClaim.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Expense not found' });
    return;
  }
  await prisma.$transaction(async (tx) => {
    await reverseEntries(tx, { organizationId: req.user.organizationId, sourceType: 'expense', sourceId: req.params.id }, req.user.id, 'Expense deleted');
    await tx.expenseClaim.delete({ where: { id: req.params.id } });
  });
  res.json({ success: true, data: {} });
});
export const approveExpense = asyncHandler(async (req: PageRequest, res: Response) => {
  const exists = await prisma.expenseClaim.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Expense not found' });
    return;
  }
  if (req.ownBranchOnly && exists.employeeId === req.user.id) {
    res.status(403).json({ success: false, message: 'You cannot decide your own expense' });
    return;
  }
  if (exists.status === 'reimbursed') {
    res.status(409).json({ success: false, message: 'This expense is already paid. Reverse the payment first.' });
    return;
  }
  const { action, remarks } = req.body || {};
  const status = action === 'reject' ? 'rejected' : 'approved';
  const expense = await prisma.expenseClaim.update({
    where: { id: req.params.id },
    data: {
      status,
      approvedBy: req.user.id,
      approvedAt: new Date(),
      ...(remarks ? { remarks } : {})
    }
  });
  res.json({ success: true, data: expense });
});

import { BILL_KEY, isKnownType } from '../utils/expenseCategories.js';
import { categoryAllowed } from './expenseCategoryController.js';
import { handleTargetRollup, syncParentTargets } from '../utils/targetUtils.js';
import { invoiceScope, type AccessRequest } from '../access/guard.js';
import { can } from '../access/resolve.js';
import { userInReach, enrollmentBranchWhere, partnerBranchWhere, withoutPasswords, type PageRequest } from '../access/pageGuard.js';
import { invoiceBranchWhere } from '../access/invoiceRules.js';
import { studentBranchWhere } from '../access/studentRules.js';
import { getOrgPortalUrl } from '../utils/portalUrl.js';

// Targets
export const getTargets = asyncHandler(async (req: AuthRequest, res: Response) => {
  const where: any = { organizationId: req.user.organizationId };
  // Branch-level isolation
  const globalRoles = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
  if (!globalRoles.includes(req.user.role) && req.user.branchId) {
    where.employee = { branchId: req.user.branchId };
  }
  const targets = await prisma.target.findMany({ where, include: { employee: true } });
  res.json({ success: true, count: targets.length, data: targets });
});
export const getTarget = asyncHandler(async (req: AuthRequest, res: Response) => {
  const target = await prisma.target.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
    include: { employee: true }
  });
  if (!target) {
    res.status(404).json({ success: false, message: 'Target not found' });
    return;
  }
  res.json({ success: true, data: target });
});
export const createTarget = asyncHandler(async (req: PageRequest, res: Response) => {
  const { branchId: _branchId, ...fields } = req.body;
  // Someone given this page sets targets for people of their own branch
  if (req.ownBranchOnly && req.user.branchId && !(await userInReach(req, fields.employeeId))) {
    res.status(404).json({ success: false, message: 'Choose a person from your branch' });
    return;
  }
  const target = await prisma.target.create({
    data: { ...fields, organizationId: req.user.organizationId }
  });
  await handleTargetRollup(target.id, req.user.organizationId);
  await syncParentTargets(req.user.organizationId);
  res.status(201).json({ success: true, data: target });
});
export const updateTarget = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.target.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Target not found' });
    return;
  }
  const { title, targetAmount, period, employeeId } = req.body;
  if (employeeId && !(await userInReach(req as PageRequest, employeeId))) {
    res.status(404).json({ success: false, message: 'That person was not found' });
    return;
  }
  const updateData: any = {};
  if (title !== undefined) updateData.title = title;
  if (targetAmount !== undefined) updateData.targetAmount = Number(targetAmount);
  if (period !== undefined) updateData.period = period;
  if (employeeId !== undefined) updateData.employeeId = employeeId;
  const target = await prisma.target.update({ where: { id: req.params.id }, data: updateData });
  await handleTargetRollup(target.id, req.user.organizationId);
  await syncParentTargets(req.user.organizationId);
  res.json({ success: true, data: target });
});
export const deleteTarget = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.target.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Target not found' });
    return;
  }
  await prisma.target.delete({ where: { id: req.params.id } });
  await syncParentTargets(req.user.organizationId);
  res.json({ success: true, data: {} });
});

// Fee Structures
export const getFeeStructures = asyncHandler(async (req: AuthRequest, res: Response) => {
  const fees = await prisma.feeStructure.findMany({
    where: { organizationId: req.user.organizationId },
    include: {
      program: {
        include: { university: true }
      },
      session: true
    }
  });
  res.json({ success: true, count: fees.length, data: fees });
});
/** The fee structure named in the URL, only within the caller's organization */
const ownFee = (req: AuthRequest) => ({
  id: req.params.id,
  ...(req.user.role !== 'superadmin' && { organizationId: req.user.organizationId })
});

export const getFeeStructure = asyncHandler(async (req: AuthRequest, res: Response) => {
  const fee = await prisma.feeStructure.findFirst({
    where: ownFee(req),
    include: {
      program: {
        include: { university: true }
      },
      session: true
    }
  });
  if (!fee) {
    res.status(404).json({ success: false, message: 'Fee structure not found' });
    return;
  }
  res.json({ success: true, data: fee });
});

// A fee structure keeps the program total twice: the base fees and the per-year
// rows. Receipts and the enrollment form read the per-year rows, so if someone
// edits only one of them the totals drift apart (e.g. base 20,498 vs yearly
// 19,000). Refuse to save such a structure and say what to fix.
const feeTotalsMismatch = (data: any): string | null => {
  const rows: any[] = Array.isArray(data.yearlyFees) ? data.yearlyFees : [];
  if (rows.length === 0) return null;
  const yearly = rows.reduce(
    (sum, r) => sum + (Number(r?.registrationFee) || 0) + (Number(r?.tuitionFee) || 0) + (Number(r?.examFee) || 0),
    0
  );
  const base = (Number(data.registrationFee) || 0) + (Number(data.tuitionFee) || 0) + (Number(data.examFee) || 0);
  if (yearly > 0 && base > 0 && Math.abs(yearly - base) > 0.5) {
    const fmt = (n: number) => n.toLocaleString('en-IN');
    return `The yearly fee rows add up to ${fmt(yearly)} but the base fees add up to ${fmt(base)}. Make them match before saving (receipts and enrollment use the yearly rows).`;
  }
  return null;
};
export const createFeeStructure = asyncHandler(async (req: AuthRequest, res: Response) => {
  const {
    programId,
    universityId,
    feeLevel,
    sessionId,
    registrationFee,
    tuitionFee,
    examFee,
    universityFee,
    commissionRate,
    yearlyFees,
    gstPercentage,
    billingCycle,
    currency,
    effectiveFrom,
    dueDate,
    additionalFees,
    allowInitialFee,
    specialisation,
    installments
  } = req.body;

  const data: any = {
    organizationId: req.user.organizationId,
    createdBy: req.user.id,
    feeLevel: feeLevel || 'program',
    programId: feeLevel === 'program' ? programId : null,
    specialisation: specialisation || null,
    universityId: universityId || null,
    sessionId: sessionId === '' || !sessionId ? null : sessionId,
    registrationFee: registrationFee ? parseFloat(registrationFee) : 0,
    tuitionFee: tuitionFee ? parseFloat(tuitionFee) : 0,
    examFee: examFee ? parseFloat(examFee) : 0,
    universityFee: universityFee ? parseFloat(universityFee) : 0,
    commissionRate: commissionRate ? parseFloat(commissionRate) : 0,
    yearlyFees: yearlyFees || [],
    gstPercentage: gstPercentage ? parseFloat(gstPercentage) : 18,
    billingCycle: billingCycle || 'per_year',
    currency: currency || 'INR',
    allowInitialFee: allowInitialFee === true || allowInitialFee === 'true',
    additionalFees: additionalFees || [],
    installments: installments || []
  };

  const mismatchCreate = feeTotalsMismatch(data);
  if (mismatchCreate) {
    res.status(400).json({ success: false, message: mismatchCreate });
    return;
  }

  if (effectiveFrom) {
    data.effectiveFrom = new Date(effectiveFrom);
  }

  const fee = await prisma.feeStructure.create({ data });
  res.status(201).json({ success: true, data: fee });
});

export const updateFeeStructure = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.feeStructure.findFirst({ where: ownFee(req) });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Fee structure not found' });
    return;
  }

  const {
    programId,
    universityId,
    feeLevel,
    sessionId,
    registrationFee,
    tuitionFee,
    examFee,
    universityFee,
    commissionRate,
    yearlyFees,
    gstPercentage,
    billingCycle,
    currency,
    effectiveFrom,
    dueDate,
    additionalFees,
    allowInitialFee,
    specialisation,
    installments
  } = req.body;

  const data: any = {
    feeLevel: feeLevel || 'program',
    programId: feeLevel === 'program' ? programId : null,
    specialisation: specialisation || null,
    universityId: universityId || null,
    sessionId: sessionId === '' || !sessionId ? null : sessionId,
    registrationFee: registrationFee ? parseFloat(registrationFee) : 0,
    tuitionFee: tuitionFee ? parseFloat(tuitionFee) : 0,
    examFee: examFee ? parseFloat(examFee) : 0,
    universityFee: universityFee ? parseFloat(universityFee) : 0,
    commissionRate: commissionRate ? parseFloat(commissionRate) : 0,
    yearlyFees: yearlyFees || [],
    gstPercentage: gstPercentage ? parseFloat(gstPercentage) : 18,
    billingCycle: billingCycle || 'per_year',
    currency: currency || 'INR',
    allowInitialFee: allowInitialFee === true || allowInitialFee === 'true',
    additionalFees: additionalFees || [],
    installments: installments || []
  };

  const mismatchUpdate = feeTotalsMismatch(data);
  if (mismatchUpdate) {
    res.status(400).json({ success: false, message: mismatchUpdate });
    return;
  }

  if (effectiveFrom) {
    data.effectiveFrom = new Date(effectiveFrom);
  } else {
    data.effectiveFrom = null;
  }

  const fee = await prisma.feeStructure.update({ where: { id: req.params.id }, data });
  res.json({ success: true, data: fee });
});
export const deleteFeeStructure = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.feeStructure.findFirst({ where: ownFee(req) });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Fee structure not found' });
    return;
  }
  await prisma.feeStructure.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});

// Auth Fees
export const getAuthFees = asyncHandler(async (req: AuthRequest, res: Response) => {
  const fees = await prisma.universityAuthFee.findMany({
    where: { organizationId: req.user.organizationId },
    include: { university: { select: { id: true, name: true, code: true } } },
    orderBy: { updatedAt: 'desc' }
  });
  // Flatten feeDetails JSON into top-level fields for UI compatibility
  const mapped = fees.map(f => ({
    ...f,
    universityId: f.university,
    amount: (f.feeDetails as any)?.amount ?? 0,
    currency: (f.feeDetails as any)?.currency ?? 'INR',
  }));
  res.json({ success: true, data: mapped });
});
export const createAuthFee = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { universityId, amount, currency } = req.body;
  if (!universityId || !amount) return res.status(400).json({ success: false, message: 'universityId and amount are required' }) as any;
  const fee = await prisma.universityAuthFee.upsert({
    where: { organizationId_universityId: { organizationId: req.user.organizationId, universityId } },
    create: { organizationId: req.user.organizationId, universityId, feeDetails: { amount: Number(amount), currency: currency || 'INR' }, configuredBy: req.user.id },
    update: { feeDetails: { amount: Number(amount), currency: currency || 'INR' }, configuredBy: req.user.id },
    include: { university: { select: { id: true, name: true, code: true } } }
  });
  res.status(201).json({ success: true, data: { ...fee, universityId: fee.university, amount: Number(amount), currency: currency || 'INR' } });
});
export const updateAuthFee = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { amount, currency } = req.body;
  const existing = await prisma.universityAuthFee.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!existing) return res.status(404).json({ success: false, message: 'Auth fee not found' }) as any;
  const prevDetails = existing.feeDetails as any;
  const fee = await prisma.universityAuthFee.update({
    where: { id: req.params.id },
    data: { feeDetails: { amount: Number(amount ?? prevDetails.amount), currency: currency || prevDetails.currency || 'INR' }, configuredBy: req.user.id },
    include: { university: { select: { id: true, name: true, code: true } } }
  });
  res.json({ success: true, data: { ...fee, universityId: fee.university, amount: Number(amount ?? prevDetails.amount), currency: currency || prevDetails.currency } });
});

// Centers
export const getPendingPaymentCenters = asyncHandler(async (req: PageRequest, res: Response) => {
  const centers = await prisma.studyCenter.findMany({
    where: { organizationId: req.user.organizationId, status: 'pending_payment', ...(req.ownBranchOnly && partnerBranchWhere(req.user.branchId)) }
  });
  res.json({ success: true, data: withoutPasswords(req, centers as any[]) });
});
export const financeVerifyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const center = await prisma.studyCenter.update({ where: { id: req.params.id }, data: { status: 'active', financeApprovedBy: req.user.id, financeApprovedAt: new Date() } });
  res.json({ success: true, data: center });
});

export const createStudyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { name, code, email, contact, ...rest } = req.body;
  const targetEmail = email || `admin.${code}@example.com`;
  const generatedPassword = `Center@${Math.floor(100000 + Math.random() * 900000)}`;
  
  const center = await prisma.studyCenter.create({
    data: {
      ...rest,
      name,
      code,
      email,
      contact,
      organizationId: req.user.organizationId,
      status: 'active',
      financeApprovedBy: req.user.id,
      financeApprovedAt: new Date(),
      credentials: { email: targetEmail, password: generatedPassword }
    }
  });

  const hashedPassword = await hashPassword(generatedPassword);
  const userId = await generateUserId();

  const user = await prisma.user.create({
    data: {
      userId,
      organizationId: req.user.organizationId,
      studyCenterId: center.id,
      email: targetEmail,
      password: hashedPassword,
      name: `${name} Admin`,
      role: 'center_admin',
      phone: contact,
      status: 'active'
    }
  });

  // Send credentials email
  const portalUrl = await getOrgPortalUrl(req.user.organizationId);
  await sendEmail(
    targetEmail,
    'Your Study Center Portal Credentials',
    `Hello ${name} Admin,\n\nYour study center account has been created.\n\nLogin URL: ${portalUrl}\nEmail: ${targetEmail}\nPassword: ${generatedPassword}\n\nRegards,\nSchool Administration`,
    `<p>Hello <strong>${name} Admin</strong>,</p><p>Your study center account has been created.</p><p><strong>Login URL:</strong> <a href="${portalUrl}">${portalUrl}</a><br/><strong>Email:</strong> ${targetEmail}<br/><strong>Password:</strong> ${generatedPassword}</p><p>Regards,<br/>School Administration</p>`
  );

  res.status(201).json({ success: true, data: { center, user } });
});

// Reports
export const getIncomeExpenditureReport = asyncHandler(async (req: PageRequest, res: Response) => {
  const { from, to } = req.query;
  const organizationId = req.user.organizationId;
  
  const fromDate = from ? new Date(from as string) : new Date(new Date().getFullYear(), 3, 1);
  const toDate = to ? new Date(to as string) : new Date();
  toDate.setHours(23, 59, 59, 999);

  // Someone given the report sees their own branch, or every branch if they have none
  const branch = req.ownBranchOnly ? req.user.branchId || null : null;
  const invoiceScoped = branch ? invoiceBranchWhere(req.user, true) : null;
  const staffScoped = branch ? { user: { branchId: branch } } : {};

  // 1. Get Invoices (billed amount)
  const invoices = await prisma.invoice.findMany({
    where: {
      organizationId,
      createdAt: { gte: fromDate, lte: toDate },
      status: { not: 'cancelled' },
      ...(invoiceScoped && { AND: [invoiceScoped] })
    }
  });

  // 2. Get Payments (actual received money)
  const payments = await prisma.paymentEntry.findMany({
    where: {
      organizationId,
      receivedAt: { gte: fromDate, lte: toDate },
      ...(invoiceScoped && { invoice: invoiceScoped })
    }
  });

  // 3. Get Enrollment Payments
  const enrollments = await prisma.enrollmentPayment.findMany({
    where: {
      enrollment: { organizationId, ...enrollmentBranchWhere(branch) },
      debitedAt: { gte: fromDate, lte: toDate }
    },
    include: { enrollment: true }
  });

  // 4. Get Expenses
  const expenses = await prisma.expenseClaim.findMany({
    where: {
      organizationId,
      status: { in: ['approved', 'reimbursed'] },
      ...staffScoped,
      createdAt: { gte: fromDate, lte: toDate }
    }
  });

  // 5. Get Payrolls
  const payrolls = await prisma.payroll.findMany({
    where: {
      organizationId,
      status: { in: ['paid', 'transferred_to_finance'] },
      ...staffScoped,
      updatedAt: { gte: fromDate, lte: toDate }
    }
  });

  // Aggregate by month (YYYY-MM)
  const monthlyData: Record<string, any> = {};

  const getMonthKey = (d: Date | string) => {
    const dt = new Date(d);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
  };

  const ensureMonth = (key: string) => {
    if (!monthlyData[key]) {
      monthlyData[key] = {
        month: key,
        income: { invoices: 0, enrollments: 0, payments: 0, total: 0 },
        expenditure: { expenses: 0, salaries: 0, total: 0 },
        net: 0
      };
    }
  };

  invoices.forEach(inv => {
    const m = getMonthKey(inv.createdAt);
    ensureMonth(m);
    monthlyData[m].income.invoices += inv.total;
    monthlyData[m].income.total += inv.total;
  });

  payments.forEach(pay => {
    const m = getMonthKey(pay.receivedAt);
    ensureMonth(m);
    monthlyData[m].income.payments += pay.amount;
    monthlyData[m].income.total += pay.amount;
  });

  enrollments.forEach(enr => {
    const m = getMonthKey(enr.debitedAt);
    ensureMonth(m);
    monthlyData[m].income.enrollments += enr.amount;
    monthlyData[m].income.total += enr.amount;
  });

  expenses.forEach(exp => {
    const m = getMonthKey(exp.createdAt);
    ensureMonth(m);
    monthlyData[m].expenditure.expenses += exp.amount;
    monthlyData[m].expenditure.total += exp.amount;
  });

  payrolls.forEach(pay => {
    const m = getMonthKey(pay.updatedAt);
    ensureMonth(m);
    monthlyData[m].expenditure.salaries += pay.netSalary;
    monthlyData[m].expenditure.total += pay.netSalary;
  });

  const totals = {
    income: 0,
    expenditure: 0,
    netProfit: 0,
    profitMargin: 0
  };

  const incomeBreakdown = {
    invoices: 0,
    enrollments: 0,
    payments: 0
  };

  const expenditureBreakdown = {
    salaries: 0,
    expenses: 0,
    byCategory: [] as any[]
  };

  const expenseCategories: Record<string, { amount: number; count: number }> = {};

  Object.values(monthlyData).forEach((row: any) => {
    row.net = row.income.total - row.expenditure.total;
    
    totals.income += row.income.total;
    totals.expenditure += row.expenditure.total;
    totals.netProfit += row.net;
    
    incomeBreakdown.invoices += row.income.invoices;
    incomeBreakdown.enrollments += row.income.enrollments;
    incomeBreakdown.payments += row.income.payments;
    
    expenditureBreakdown.salaries += row.expenditure.salaries;
    expenditureBreakdown.expenses += row.expenditure.expenses;
  });

  expenses.forEach(exp => {
    if (!expenseCategories[exp.category]) expenseCategories[exp.category] = { amount: 0, count: 0 };
    expenseCategories[exp.category].amount += exp.amount;
    expenseCategories[exp.category].count += 1;
  });
  
  expenditureBreakdown.byCategory = Object.keys(expenseCategories).map(k => ({
    id: k,
    amount: expenseCategories[k].amount,
    count: expenseCategories[k].count
  })).sort((a, b) => b.amount - a.amount);

  if (totals.income > 0) {
    totals.profitMargin = (totals.netProfit / totals.income) * 100;
  }

  // Sort monthly
  const monthly = Object.values(monthlyData).sort((a: any, b: any) => a.month.localeCompare(b.month));

  res.json({
    success: true,
    data: {
      period: { from: fromDate.toISOString(), to: toDate.toISOString() },
      monthly,
      totals,
      incomeBreakdown,
      expenditureBreakdown
    }
  });
});

export const getFinanceSalesUsers = asyncHandler(async (req: PageRequest, res: Response) => {
  const users = await prisma.user.findMany({
    where: {
      organizationId: req.user.organizationId,
      status: { not: 'resigned' },
      // Someone given the page picks from their own branch
      ...(req.ownBranchOnly && req.user.branchId && { branchId: req.user.branchId }),
      OR: [
        { role: { in: ['sales_admin', 'sales_sub_admin', 'sales'] } },
        { department: { type: 'sales' } }
      ]
    },
    include: {
      department: true
    }
  });
  res.json({ success: true, data: users });
});

/** The student belongs to the caller's organization, and to their branch if they were given the page */
const studentIsReachable = async (req: PageRequest, studentId: string): Promise<boolean> =>
  Boolean(await prisma.student.findFirst({
    where: {
      id: studentId,
      ...(req.user.role !== 'superadmin' && { organizationId: req.user.organizationId }),
      ...(req.ownBranchOnly && studentBranchWhere(req.user.branchId))
    },
    select: { id: true }
  }));

// Collection Report
export const getCollectionReport = asyncHandler(async (req: PageRequest, res: Response) => {
  const { organizationId } = req.user;
  const { startDate, endDate, receivedBy } = req.query;

  const where: any = { organizationId };

  // Branch-level isolation for finance users
  const globalRoles = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
  if (!globalRoles.includes(req.user.role) && req.user.branchId) {
    where.invoice = {
      OR: [
        { student: { branchId: req.user.branchId } },
        { student: { enrolledByUser: { branchId: req.user.branchId } } },
        { centerId: { not: null } },
        { studentId: null, centerId: null }
      ]
    };
  }

  if (req.ownBranchOnly) {
    const branchInvoices = invoiceBranchWhere(req.user, true);
    if (branchInvoices) where.invoice = branchInvoices;
  }

  if (startDate && endDate) {
    where.receivedAt = {
      gte: new Date(startDate as string),
      lte: new Date(endDate as string)
    };
  } else if (startDate) {
    where.receivedAt = { gte: new Date(startDate as string) };
  } else if (endDate) {
    where.receivedAt = { lte: new Date(endDate as string) };
  }

  if (receivedBy && receivedBy !== 'all') {
    where.receivedBy = receivedBy as string;
  }

  const payments = await prisma.paymentEntry.findMany({
    where,
    include: {
      receiver: { select: { name: true } },
      invoice: {
        include: {
          student: { select: { name: true, enrollmentNo: true } }
        }
      }
    },
    orderBy: { receivedAt: 'desc' }
  });

  const totalCollected = payments.reduce((sum, p) => sum + p.amount, 0);

  res.json({
    success: true,
    data: {
      summary: {
        totalCollected,
        transactionCount: payments.length
      },
      ledger: payments
    }
  });
});

/** Marks an approved expense as paid and takes the money out of the chosen account. */
export const payExpense = asyncHandler(async (req: PageRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const expense = await prisma.expenseClaim.findFirst({ where: { id: req.params.id, organizationId } });
  if (!expense) {
    res.status(404).json({ success: false, message: 'Expense not found' });
    return;
  }
  if (expense.status !== 'approved') {
    res.status(409).json({ success: false, message: expense.status === 'reimbursed' ? 'This expense is already paid' : 'Only an approved expense can be paid' });
    return;
  }
  if (!req.body.bankAccountId) {
    res.status(400).json({ success: false, message: 'Choose the account the money was paid from' });
    return;
  }
  const rawDate = String(req.body.date || '').slice(0, 10);
  const paidOn = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? new Date(`${rawDate}T12:00:00Z`) : new Date();
  if (isNaN(paidOn.getTime()) || paidOn.getTime() > Date.now() + 86400000) {
    res.status(400).json({ success: false, message: 'Payment date cannot be in the future' });
    return;
  }
  try {
    const updated = await prisma.$transaction(async (tx) => {
      const account = await resolveAccount(tx, organizationId, req.body.bankAccountId);
      // Claim only moves once, even when two people press pay together
      const { count } = await tx.expenseClaim.updateMany({ where: { id: expense.id, status: 'approved' }, data: { status: 'reimbursed' } });
      if (!count) throw new LedgerError('This expense was just updated by someone else');
      await syncSourceEntry(tx, {
        organizationId, accountId: account?.id ?? null, direction: 'out', amount: money(expense.amount), entryDate: paidOn,
        description: `Expense: ${expense.description || expense.category}`.slice(0, 200), reference: req.body.reference || null,
        sourceType: 'expense', sourceId: expense.id, userId: req.user.id, reason: 'Expense paid',
      });
      return tx.expenseClaim.findUnique({ where: { id: expense.id } });
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    if (err instanceof LedgerError) {
      res.status(err.message.includes('someone else') ? 409 : 400).json({ success: false, message: err.message });
      return;
    }
    throw err;
  }
});

/** Undoes a payment made by mistake: the money goes back to the account and the claim is approved again. */
export const unpayExpense = asyncHandler(async (req: PageRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const expense = await prisma.expenseClaim.findFirst({ where: { id: req.params.id, organizationId } });
  if (!expense) {
    res.status(404).json({ success: false, message: 'Expense not found' });
    return;
  }
  if (expense.status !== 'reimbursed') {
    res.status(409).json({ success: false, message: 'This expense is not marked as paid' });
    return;
  }
  await prisma.$transaction(async (tx) => {
    await reverseEntries(tx, { organizationId, sourceType: 'expense', sourceId: expense.id }, req.user.id, String(req.body?.reason || 'Payment reversed').slice(0, 120));
    await tx.expenseClaim.update({ where: { id: expense.id }, data: { status: 'approved' } });
  });
  res.json({ success: true });
});
