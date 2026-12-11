import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { provisionStudentAfterApproval } from '../utils/studentProvisioning.js';
import { enqueueNotification } from '../utils/notificationQueue.js';
import { appendHistory } from '../utils/statusHistory.js';
import { enrollmentBranchWhere, withoutPasswords, type PageRequest } from '../access/pageGuard.js';
import { notifySalesAndEnterer } from '../access/salesEntry.js';
import { enrollmentAccount, postPaymentLedger, LedgerError } from '../utils/bankLedger.js';

/** The account chosen on the verify dialog; a bad choice answers 400 before anything is saved. */
const pickAccount = async (req: AuthRequest, res: Response) => {
  try {
    return await enrollmentAccount(req.user.organizationId, req.body?.bankAccountId);
  } catch (err) {
    if (err instanceof LedgerError) res.status(400);
    throw err;
  }
};

export const getAllEnrollments = asyncHandler(async (req: PageRequest, res: Response) => {
  const { status, search } = req.query as Record<string, string>;

  const where: any = { organizationId: req.user.organizationId };
  if (status) where.status = status;
  if (search) {
    where.OR = [
      { studentName: { contains: search, mode: 'insensitive' } },
      { studentEmail: { contains: search, mode: 'insensitive' } },
      { enrollmentNumber: { contains: search, mode: 'insensitive' } },
    ];
  }

  // Branch-level isolation for finance users
  const globalRoles = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
  if (!globalRoles.includes(req.user.role) && req.user.branchId) {
    const branchCondition = { 
      OR: [
        { student: { branchId: req.user.branchId } },
        { salesUser: { branchId: req.user.branchId } },
        { salesUser: { department: { salesBranch: { id: req.user.branchId } } } },
        { salesUser: { department: { opsBranch: { id: req.user.branchId } } } },
        { studyCenterId: { not: null } }
      ]
    };
    if (where.OR) {
      const searchOr = where.OR;
      delete where.OR;
      where.AND = [ { OR: searchOr }, branchCondition ];
    } else {
      where.OR = branchCondition.OR;
    }
  }

  // Someone given this page sees only their branch
  if (req.ownBranchOnly) {
    where.AND = [...(where.AND || []), enrollmentBranchWhere(req.user.branchId)];
  }

  // Create a where clause for the summary that excludes the current status filter
  const summaryWhere = { ...where };
  delete summaryWhere.status;

  const [enrollments, summary] = await Promise.all([
    prisma.enrollment.findMany({
      where,
      include: {
        program: {
          include: {
            university: { select: { id: true, name: true, address: true, code: true } },
            feeStructures: {
              select: {
                id: true, registrationFee: true, tuitionFee: true,
                examFee: true, universityFee: true, billingCycle: true, yearlyFees: true,
                sessionId: true, specialisation: true,
              }
            },
          },
        },
        studyCenter: { select: { name: true, code: true } },
        session: { select: { name: true } },
        student: {
          select: {
            id: true, name: true, email: true, phone: true, altPhone: true,
            dob: true, address: true, pinCode: true,
            fatherName: true, motherName: true, fatherPhone: true, motherPhone: true,
            religion: true, caste: true, photo: true, documents: true,
          }
        },
        payment: true,
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.enrollment.groupBy({
      by: ['status'],
      where: summaryWhere,
      _count: { status: true },
    }),
  ]);

  const summaryMap = summary.reduce((acc: any, s: any) => {
    acc[s.status] = s._count.status;
    return acc;
  }, { payment_pending: 0, receipt_submitted: 0, document_review: 0, finance_review: 0, enrolled: 0, rejected: 0, department_rejected: 0 });

  res.status(200).json({ success: true, count: enrollments.length, data: withoutPasswords(req, enrollments as any[]), summary: summaryMap });
});

export const getFinanceEnrollments = asyncHandler(async (req: PageRequest, res: Response) => {
  const where: any = { organizationId: req.user.organizationId, status: 'finance_review' };
  
  // Enforce branch isolation for finance users
  const globalRoles = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
  if (!globalRoles.includes(req.user.role) && req.user.branchId) {
    where.OR = [
      { student: { branchId: req.user.branchId } },
      { salesUser: { branchId: req.user.branchId } },
      { salesUser: { department: { salesBranch: { id: req.user.branchId } } } },
      { salesUser: { department: { opsBranch: { id: req.user.branchId } } } },
      { studyCenterId: { not: null } }
    ];
  }

  if (req.ownBranchOnly) where.AND = [enrollmentBranchWhere(req.user.branchId)];

  const enrollments = await prisma.enrollment.findMany({
    where,
    include: { program: true, studyCenter: true, student: true },
    orderBy: { createdAt: 'asc' }
  });
  res.json({ success: true, count: enrollments.length, data: withoutPasswords(req, enrollments as any[]) });
});

export const approveFinanceEnrollment = asyncHandler(async (req: AuthRequest, res: Response) => {
  // First, find the enrollment to check if we need to generate an invoice
  const existingEnrollment = await prisma.enrollment.findUnique({
    where: { id: req.params.id },
    include: {
      program: { include: { feeStructures: true } },
      student: true,
      salesUser: true
    }
  });
  
  if (!existingEnrollment) {
    res.status(404);
    throw new Error('Enrollment not found');
  }

  if (existingEnrollment.isProvisional) {
    res.status(400);
    throw new Error('This is a provisional enrollment. Please verify it through the Provisional Verifications tab.');
  }

  // Branch-level isolation check
  const globalRoles = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
  if (!globalRoles.includes(req.user.role) && req.user.branchId) {
    const studentBranch = existingEnrollment.student?.branchId;
    const salesBranch = existingEnrollment.salesUser?.branchId;
    if (studentBranch && salesBranch && studentBranch !== req.user.branchId && salesBranch !== req.user.branchId) {
      res.status(403);
      throw new Error('Access denied: Unauthorized branch');
    }
  }

  let createdInvoice: any = null;
  const depositAccount = await pickAccount(req, res);

  // If receipt hasn't been verified yet, but there is an initial payment amount, generate the invoice
  if (!existingEnrollment.receiptVerified && existingEnrollment.initialPaymentAmount && existingEnrollment.initialPaymentAmount > 0) {
    const amountPaid = existingEnrollment.initialPaymentAmount;
    
    // Create payment record
    await prisma.enrollmentPayment.create({
      data: {
        enrollmentId: existingEnrollment.id,
        amount: amountPaid,
        ...(existingEnrollment.studyCenterId ? { studyCenterId: existingEnrollment.studyCenterId } : {}),
        debitedAt: existingEnrollment.initialPaymentDate ? new Date(existingEnrollment.initialPaymentDate) : new Date()
      }
    });

    // Generate an invoice and payment entry for the initial payment
    const random = Math.floor(Math.random() * 9999).toString().padStart(4, '0');
    const invNo = `INV-AUTO-${Date.now().toString().slice(-4)}-${random}`;
    
    createdInvoice = await prisma.invoice.create({
      data: {
        organizationId: existingEnrollment.organizationId,
        studentId: existingEnrollment.studentId || undefined,
        centerId: existingEnrollment.studyCenterId || undefined,
        invoiceNo: invNo,
        amount: amountPaid,
        tax: 0,
        total: amountPaid,
        status: 'paid',
        dueDate: existingEnrollment.initialPaymentDate ? new Date(existingEnrollment.initialPaymentDate) : new Date(),
        paidAt: existingEnrollment.initialPaymentDate ? new Date(existingEnrollment.initialPaymentDate) : new Date(),
        notes: 'Initial Admission Payment',
        items: [{ description: 'Admission/Initial Fee', amount: amountPaid }],
        payments: {
          create: {
            organizationId: existingEnrollment.organizationId,
            amount: amountPaid,
            method: 'online', 
            referenceNo: 'Admission',
            receivedBy: req.user.id,
            receivedAt: existingEnrollment.initialPaymentDate ? new Date(existingEnrollment.initialPaymentDate) : new Date(),
            notes: 'Auto-generated during finance approval'
          }
        }
      },
      include: { payments: true }
    });
    
    await postPaymentLedger(prisma, existingEnrollment.organizationId, createdInvoice.payments?.[0]?.id, depositAccount?.id, req.user.id, 'Enrollment approved');

    // Mark receipt as verified since we processed the payment
    await prisma.enrollment.update({
      where: { id: existingEnrollment.id },
      data: { receiptVerified: true, receiptVerifiedAt: new Date(), receiptVerifiedBy: req.user.id }
    });
  }

  const enrollment = await prisma.enrollment.update({
    where: { id: req.params.id },
    data: { 
      status: 'enrolled', 
      enrolledAt: (existingEnrollment as any).enrolledAt ?? new Date(),
      financeReviewedBy: req.user.id, 
      financeReviewedAt: new Date(),
      statusHistory: appendHistory(existingEnrollment.statusHistory, { status: 'enrolled', changedAt: new Date().toISOString(), changedBy: req.user.id, actorName: req.user.name, actorRole: req.user.role })
    }
  });

  // Provision student/user account post-approval (generates credentials)
  await provisionStudentAfterApproval(enrollment.id);
  
  // Refetch the updated enrollment with provisioned student info
  const updatedEnrollment = await prisma.enrollment.findUnique({
    where: { id: enrollment.id },
    include: { program: true, studyCenter: true, student: true }
  });

  // If an initial payment invoice was created, link studentId and enqueue FEE_RECEIPT notification with PDF
  if (createdInvoice) {
    if (updatedEnrollment?.studentId) {
      await prisma.invoice.update({
        where: { id: createdInvoice.id },
        data: { studentId: updatedEnrollment.studentId }
      }).catch(err => console.error('[Finance] Error linking studentId to initial invoice:', err?.message));
    }

    enqueueNotification({
      type: 'FEE_RECEIPT',
      data: {
        to: existingEnrollment.studentEmail,
        recipientName: existingEnrollment.studentName,
        amount: existingEnrollment.initialPaymentAmount || 0,
        receiptNo: createdInvoice.invoiceNo,
        paymentDate: (existingEnrollment.initialPaymentDate ? new Date(existingEnrollment.initialPaymentDate) : new Date()).toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' }),
        paymentMode: 'Online / Bank Transfer',
        organizationId: existingEnrollment.organizationId,
        paymentId: createdInvoice.payments?.[0]?.id,
        admissionNo: updatedEnrollment?.student?.admissionNo || undefined,
        programName: updatedEnrollment?.program?.name || undefined,
        studentPhone: existingEnrollment.studentPhone || undefined
      }
    });
  }

  // Notify sales user
  try {
    if (enrollment.salesUserId) {
      await notifySalesAndEnterer(enrollment, {
          organizationId: enrollment.organizationId,
          title: '🎉 Student Enrolled & Credentials Generated!',
          message: `${enrollment.studentName} has been verified by Finance and successfully enrolled.`,
          type: 'general',
          priority: 'high',
          link: 'student-applications',
      });
    }
  } catch (_) { /* non-critical */ }

  res.json({ success: true, data: updatedEnrollment || enrollment });
});

export const rejectFinanceEnrollment = asyncHandler(async (req: AuthRequest, res: Response) => {
  const existingEnrollment = await prisma.enrollment.findUnique({
    where: { id: req.params.id },
    include: { student: true, salesUser: true }
  });

  if (!existingEnrollment) {
    res.status(404);
    throw new Error('Enrollment not found');
  }

  // Branch-level isolation check
  const globalRoles = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
  if (!globalRoles.includes(req.user.role) && req.user.branchId) {
    const studentBranch = existingEnrollment.student?.branchId;
    const salesBranch = existingEnrollment.salesUser?.branchId;
    if (studentBranch && salesBranch && studentBranch !== req.user.branchId && salesBranch !== req.user.branchId) {
      res.status(403);
      throw new Error('Access denied: Unauthorized branch');
    }
  }

  const enrollment = await prisma.enrollment.update({
    where: { id: req.params.id },
    data: { 
      status: 'rejected', 
      financeReviewedBy: req.user.id, 
      financeReviewedAt: new Date(), 
      financeRemarks: req.body.remarks,
      statusHistory: appendHistory(existingEnrollment.statusHistory, { status: 'rejected', changedAt: new Date().toISOString(), changedBy: req.user.id, actorName: req.user.name, actorRole: req.user.role, remarks: req.body.remarks })
    }
  });

  // Notify sales user
  try {
    if (enrollment.salesUserId) {
      await notifySalesAndEnterer(enrollment, {
          organizationId: enrollment.organizationId,
          title: 'Payment Receipt Rejected',
          message: `${enrollment.studentName}'s payment receipt was rejected by Finance. Reason: ${req.body.remarks || 'Receipt rejected'}. Please re-upload the receipt.`,
          type: 'general',
          priority: 'high',
          link: 'student-applications',
      });
    }
  } catch (_) { /* non-critical */ }

  res.json({ success: true, data: enrollment });
});

export const verifyReceipt = asyncHandler(async (req: AuthRequest, res: Response) => {
  const enrollmentId = req.params.id;

  const enrollment = await prisma.enrollment.findUnique({
    where: { id: enrollmentId },
    include: {
      program: {
        include: {
          feeStructures: true
        }
      },
      student: true,
      salesUser: true
    }
  });

  if (!enrollment) {
    res.status(404);
    throw new Error('Enrollment not found');
  }

  if (enrollment.isProvisional) {
    res.status(400);
    throw new Error('This is a provisional enrollment. Please verify it through the Provisional Verifications tab.');
  }

  // Branch-level isolation check
  const globalRoles = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
  if (!globalRoles.includes(req.user.role) && req.user.branchId) {
    const studentBranch = enrollment.student?.branchId;
    const salesBranch = enrollment.salesUser?.branchId;
    if (studentBranch && salesBranch && studentBranch !== req.user.branchId && salesBranch !== req.user.branchId) {
      res.status(403);
      throw new Error('Access denied: Unauthorized branch');
    }
  }

  if (enrollment.receiptVerified) {
    res.status(400);
    throw new Error('Receipt already verified');
  }

  // Finance verifies only after Operations has approved the documents. Both Operations approval
  // paths (and a Finance rejection that Sales fixes) move the enrollment to finance_review, which
  // is also the only status the Finance screen lists.
  if (enrollment.status !== 'finance_review') {
    res.status(409);
    throw new Error(`Operations must verify this enrollment before Finance can. Current status: ${enrollment.status}`);
  }

  // Calculate amount paid based on billing cycle
  let amountPaid = 0;
  let feeStructure = enrollment.sessionId
    ? enrollment.program?.feeStructures?.find((fs: any) => fs.sessionId === enrollment.sessionId && fs.specialisation === enrollment.specialisation)
    : null;
  if (!feeStructure && enrollment.sessionId) {
    feeStructure = enrollment.program?.feeStructures?.find((fs: any) => fs.sessionId === enrollment.sessionId && !fs.specialisation);
  }
  if (!feeStructure && enrollment.specialisation) {
    feeStructure = enrollment.program?.feeStructures?.find((fs: any) => !fs.sessionId && fs.specialisation === enrollment.specialisation);
  }
  if (!feeStructure) {
    feeStructure = enrollment.program?.feeStructures?.find((fs: any) => !fs.sessionId && !fs.specialisation);
  }
  if (!feeStructure) {
    feeStructure = enrollment.program?.feeStructures?.[0];
  }

  if (enrollment.initialPaymentAmount !== null && enrollment.initialPaymentAmount !== undefined) {
    amountPaid = enrollment.initialPaymentAmount;
  } else if (feeStructure) {
    if (feeStructure.billingCycle === 'one_time') {
      amountPaid = feeStructure.registrationFee + feeStructure.tuitionFee + feeStructure.examFee + feeStructure.universityFee;
    } else if (feeStructure.billingCycle === 'per_year') {
      // Use yearlyFees if available, else tuitionFee
      const yearlyFees = (feeStructure.yearlyFees as any[]) || [];
      if (yearlyFees.length > 0 && yearlyFees[0].amount) {
        amountPaid = Number(yearlyFees[0].amount);
      } else {
        amountPaid = feeStructure.tuitionFee;
      }
    } else if (feeStructure.billingCycle === 'per_semester') {
      // First semester fee
      const yearlyFees = (feeStructure.yearlyFees as any[]) || [];
      if (yearlyFees.length > 0 && yearlyFees[0].amount) {
        amountPaid = Number(yearlyFees[0].amount); // Assuming yearlyFees actually holds semester fees if per_semester
      } else {
        amountPaid = feeStructure.tuitionFee / 2;
      }
    } else {
      amountPaid = feeStructure.tuitionFee;
    }
  }

  const depositAccount = await pickAccount(req, res);

  // Create payment record
  await prisma.enrollmentPayment.create({
    data: {
      enrollmentId: enrollment.id,
      amount: amountPaid,
      // studyCenterId and walletId are now optional
      ...(enrollment.studyCenterId ? { studyCenterId: enrollment.studyCenterId } : {}),
      debitedAt: enrollment.initialPaymentDate ? new Date(enrollment.initialPaymentDate) : new Date()
    }
  });

  let createdInvoice: any = null;

  // Generate an invoice and payment entry for the initial payment so it shows in Student Payments Log
  if (amountPaid > 0) {
    const invNo = `INV-${Date.now()}-${Math.floor(Math.random() * 9999)}`;
    createdInvoice = await prisma.invoice.create({
      data: {
        organizationId: enrollment.organizationId,
        studentId: enrollment.studentId || undefined,
        centerId: enrollment.studyCenterId || undefined,
        invoiceNo: invNo,
        amount: amountPaid,
        tax: 0,
        total: amountPaid,
        status: 'paid',
        dueDate: enrollment.initialPaymentDate ? new Date(enrollment.initialPaymentDate) : new Date(),
        paidAt: enrollment.initialPaymentDate ? new Date(enrollment.initialPaymentDate) : new Date(),
        notes: 'Initial Admission Payment',
        items: [{ description: 'Admission/Initial Fee', amount: amountPaid }],
        payments: {
          create: {
            organizationId: enrollment.organizationId,
            amount: amountPaid,
            method: 'online', 
            referenceNo: 'Admission',
            receivedBy: req.user.id,
            receivedAt: enrollment.initialPaymentDate ? new Date(enrollment.initialPaymentDate) : new Date(),
            notes: 'Auto-generated during receipt verification'
          }
        }
      },
      include: { payments: true }
    });
    await postPaymentLedger(prisma, enrollment.organizationId, createdInvoice.payments?.[0]?.id, depositAccount?.id, req.user.id, 'Receipt verified');
  }

  const now = new Date();
  const historyEntry = {
    status: 'enrolled',
    changedAt: now.toISOString(),
    changedBy: req.user.id,
    actorName: req.user.name,
    actorRole: req.user.role,
    remarks: 'Receipt verified by Finance & student enrolled'
  };

  const updatedEnrollment = await prisma.enrollment.update({
    where: { id: enrollment.id },
    data: {
      receiptVerified: true,
      receiptVerifiedAt: now,
      receiptVerifiedBy: req.user.id,
      status: 'enrolled',
      enrolledAt: now,
      financeReviewedBy: req.user.id,
      financeReviewedAt: now,
      statusHistory: appendHistory(enrollment.statusHistory, historyEntry)
    }
  });

  // Provision student/user account post-approval (generates credentials)
  await provisionStudentAfterApproval(updatedEnrollment.id);

  const finalEnrollment = await prisma.enrollment.findUnique({
    where: { id: updatedEnrollment.id },
    include: { program: true, studyCenter: true, student: true }
  });

  // If an initial payment invoice was created, link studentId and enqueue FEE_RECEIPT notification with PDF
  if (createdInvoice) {
    if (finalEnrollment?.studentId) {
      await prisma.invoice.update({
        where: { id: createdInvoice.id },
        data: { studentId: finalEnrollment.studentId }
      }).catch(err => console.error('[Finance] Error linking studentId in verifyReceipt:', err?.message));
    }

    enqueueNotification({
      type: 'FEE_RECEIPT',
      data: {
        to: enrollment.studentEmail,
        recipientName: enrollment.studentName,
        amount: amountPaid,
        receiptNo: createdInvoice.invoiceNo,
        paymentDate: (enrollment.initialPaymentDate ? new Date(enrollment.initialPaymentDate) : new Date()).toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' }),
        paymentMode: 'Online / Bank Transfer',
        organizationId: enrollment.organizationId,
        paymentId: createdInvoice.payments?.[0]?.id,
        admissionNo: finalEnrollment?.student?.admissionNo || undefined,
        programName: finalEnrollment?.program?.name || undefined,
        studentPhone: enrollment.studentPhone || undefined
      }
    });
  }

  // Notify sales user
  try {
    if (updatedEnrollment.salesUserId) {
      await notifySalesAndEnterer(updatedEnrollment, {
          organizationId: updatedEnrollment.organizationId,
          title: '🎉 Student Enrolled & Credentials Generated!',
          message: `${updatedEnrollment.studentName}'s payment receipt has been verified by Finance and the student is officially enrolled.`,
          type: 'general',
          priority: 'high',
          link: 'student-applications',
      });
    }
  } catch (_) { /* non-critical */ }

  res.json({ success: true, data: finalEnrollment || updatedEnrollment });
});

export const getProvisionalEnrollments = asyncHandler(async (req: PageRequest, res: Response) => {
  const where: any = { organizationId: req.user.organizationId, isProvisional: true, status: 'provisional_finance_pending' };

  // Branch-level isolation for finance users
  const globalRoles = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
  if (!globalRoles.includes(req.user.role) && req.user.branchId) {
    where.OR = [
      { student: { branchId: req.user.branchId } },
      { salesUser: { branchId: req.user.branchId } },
      { salesUser: { department: { salesBranch: { id: req.user.branchId } } } },
      { salesUser: { department: { opsBranch: { id: req.user.branchId } } } },
      { studyCenterId: { not: null } }
    ];
  }

  if (req.ownBranchOnly) where.AND = [enrollmentBranchWhere(req.user.branchId)];

  const enrollments = await prisma.enrollment.findMany({
    where,
    include: { program: true, studyCenter: true, student: true, salesUser: { select: { id: true, name: true } } },
    orderBy: { createdAt: 'asc' }
  });
  res.json({ success: true, count: enrollments.length, data: withoutPasswords(req, enrollments as any[]) });
});

// Loads a pending provisional enrollment and applies the branch check shared by
// verify and reject. Sends the error response and returns null when not allowed.
const loadPendingProvisional = async (req: AuthRequest, res: Response) => {
  const enrollment = await prisma.enrollment.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId, isProvisional: true, status: 'provisional_finance_pending' },
    include: {
      student: true,
      salesUser: {
        include: {
          department: {
            include: {
              salesBranch: true,
              opsBranch: true
            }
          }
        }
      }
    }
  });

  if (!enrollment) {
    res.status(404).json({ success: false, message: 'Provisional enrollment not found or already reviewed' });
    return null;
  }

  // Branch-level isolation check
  const globalRoles = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
  if (!globalRoles.includes(req.user.role) && req.user.branchId) {
    const studentBranch = enrollment.student?.branchId;
    const salesBranch = enrollment.salesUser?.branchId ||
                        enrollment.salesUser?.department?.salesBranch?.id ||
                        enrollment.salesUser?.department?.opsBranch?.id;
    if ((studentBranch || salesBranch) && studentBranch !== req.user.branchId && salesBranch !== req.user.branchId) {
      res.status(403).json({ success: false, message: 'Access denied: Unauthorized branch' });
      return null;
    }
  }
  return enrollment;
};

export const verifyProvisionalReceipt = asyncHandler(async (req: AuthRequest, res: Response) => {
  const amountPaid = Number(req.body.amount);
  if (!Number.isFinite(amountPaid) || amountPaid <= 0) {
    res.status(400).json({ success: false, message: 'Verified amount must be greater than 0' });
    return;
  }

  const enrollment = await loadPendingProvisional(req, res);
  if (!enrollment) return;
  const depositAccount = await pickAccount(req, res);

  const historyEntry = {
    status: 'provisional_finance_verified',
    changedAt: new Date().toISOString(),
    changedBy: req.user.id,
    actorName: req.user.name,
    actorRole: req.user.role,
    remarks: 'Provisional receipt verified by Finance',
    amount: amountPaid
  };

  // Status change, invoice and payment succeed or fail together. The status
  // update is conditional, so a second click or a concurrent reject cannot
  // produce a duplicate invoice.
  const updatedEnrollment = await prisma.$transaction(async (tx) => {
    const moved = await tx.enrollment.updateMany({
      where: { id: enrollment.id, status: 'provisional_finance_pending', isProvisional: true },
      data: {
        status: 'provisional_finance_verified',
        receiptVerified: true,
        receiptVerifiedAt: new Date(),
        receiptVerifiedBy: req.user.id,
        financeReviewedBy: req.user.id,
        financeReviewedAt: new Date(),
        financeRemarks: null,
        statusHistory: appendHistory(enrollment.statusHistory, historyEntry)
      }
    });
    if (moved.count === 0) return null;

    const invNo = `INV-PROV-${Date.now()}-${Math.floor(Math.random() * 9999)}`;
    const provisionalInvoice = await tx.invoice.create({
      data: {
        organizationId: enrollment.organizationId,
        studentId: enrollment.studentId || undefined,
        centerId: enrollment.studyCenterId || undefined,
        invoiceNo: invNo,
        amount: amountPaid,
        tax: 0,
        total: amountPaid,
        status: 'paid',
        dueDate: new Date(),
        paidAt: new Date(),
        notes: 'Provisional Admission Payment',
        items: [{ description: 'Provisional Admission Fee', amount: amountPaid }],
        payments: {
          create: {
            organizationId: enrollment.organizationId,
            amount: amountPaid,
            method: 'online',
            referenceNo: 'Provisional Admission',
            receivedBy: req.user.id,
            receivedAt: new Date(),
            notes: 'Auto-generated during provisional receipt verification'
          }
        }
      },
      include: { payments: true }
    });
    await postPaymentLedger(tx, enrollment.organizationId, provisionalInvoice.payments?.[0]?.id, depositAccount?.id, req.user.id, 'Provisional receipt verified');

    await tx.enrollmentPayment.create({
      data: {
        enrollmentId: enrollment.id,
        amount: amountPaid,
        ...(enrollment.studyCenterId ? { studyCenterId: enrollment.studyCenterId } : {}),
        debitedAt: new Date()
      }
    });

    return tx.enrollment.findUnique({ where: { id: enrollment.id } });
  });

  if (!updatedEnrollment) {
    res.status(409).json({ success: false, message: 'This provisional enrollment was already reviewed' });
    return;
  }

  // Notify sales user
  try {
    if (enrollment.salesUserId) {
      await notifySalesAndEnterer(enrollment, {
          organizationId: enrollment.organizationId,
          title: 'Provisional Receipt Verified',
          message: `${enrollment.studentName}'s provisional fee receipt was verified by Finance. Please complete the student application.`,
          type: 'general',
          priority: 'high',
          link: 'student-applications',
      });
    }
  } catch (_) { /* non-critical */ }

  res.json({ success: true, data: updatedEnrollment });
});

export const rejectProvisionalReceipt = asyncHandler(async (req: AuthRequest, res: Response) => {
  const remarks = typeof req.body.remarks === 'string' ? req.body.remarks.trim() : '';
  if (!remarks) {
    res.status(400).json({ success: false, message: 'A rejection reason is required' });
    return;
  }

  const enrollment = await loadPendingProvisional(req, res);
  if (!enrollment) return;

  const historyEntry = {
    status: 'provisional_finance_rejected',
    changedAt: new Date().toISOString(),
    changedBy: req.user.id,
    actorName: req.user.name,
    actorRole: req.user.role,
    remarks,
    // Keep the rejected receipt and amount so earlier attempts stay visible.
    receiptUrl: enrollment.receiptUrl,
    initialPaymentAmount: enrollment.initialPaymentAmount
  };

  const moved = await prisma.enrollment.updateMany({
    where: { id: enrollment.id, status: 'provisional_finance_pending', isProvisional: true },
    data: {
      status: 'provisional_finance_rejected',
      receiptVerified: false,
      financeRemarks: remarks,
      financeReviewedBy: req.user.id,
      financeReviewedAt: new Date(),
      statusHistory: appendHistory(enrollment.statusHistory, historyEntry)
    }
  });
  if (moved.count === 0) {
    res.status(409).json({ success: false, message: 'This provisional enrollment was already reviewed' });
    return;
  }
  const updatedEnrollment = await prisma.enrollment.findUnique({ where: { id: enrollment.id } });

  try {
    if (enrollment.salesUserId) {
      await notifySalesAndEnterer(enrollment, {
          organizationId: enrollment.organizationId,
          title: 'Provisional Receipt Rejected',
          message: `${enrollment.studentName}'s provisional fee receipt was rejected by Finance. Reason: ${remarks}. Please re-upload the receipt.`,
          type: 'general',
          priority: 'high',
          link: 'student-applications',
      });
    }
  } catch (_) { /* non-critical */ }

  res.json({ success: true, data: updatedEnrollment });
});
