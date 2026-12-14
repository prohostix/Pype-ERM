import { recordCommunicationAudit } from '../utils/communicationAudit.js';
import { readCustomFieldDefinitions, validateCustomFieldAnswers, mergeCustomFieldAnswers, loadUniversityCustomFields } from '../utils/customFields.js';
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { appendHistory } from '../utils/statusHistory.js';
import { setVideoBlock } from '../utils/videoBlock.js';
import { Prisma } from '../generated/client/index.js';
import { asyncHandler, asyncHandlerWithoutDeleteApproval } from '../utils/asyncHandler.js';
import { hashPassword, generateUserId } from '../utils/authUtils.js';
import { enqueueNotification } from '../utils/notificationQueue.js';
import { normalizeEmail, normalizePhone, checkStudentOrEnrollmentExists } from '../utils/studentValidation.js';

import { findCurrency, getOrgCurrencyCode } from '../utils/currency.js';
import { loadGapStatuses } from '../utils/videoGap.js';
import { isOwnStudentAccount } from '../utils/userGuards.js';
import { deleteStudentAndDisableLogin } from '../utils/studentDeletion.js';
import type { StudentRequest } from '../access/studentGuard.js';
import { restrictEnrollment, restrictStudent, studentBranchWhere } from '../access/studentRules.js';
import { isEntryUser, salesPersonWhere } from '../access/salesEntry.js';
import { sendStudentWelcomeOnce } from '../utils/welcomeEmail.js';
import { redactLog } from '../utils/communicationSecrets.js';
const SALES_ROLES = ['sales_admin', 'sales_sub_admin', 'sales', 'employee', 'student'];

/** Which students a person's role covers. Shared with the dashboard, so its counts match the lists. */
export const applyStudentScope = async (req: Pick<StudentRequest, 'user'> & { query: any }, where: any) => {
  // Branch-level isolation for students list
  const globalRoles = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
  if (!globalRoles.includes(req.user.role) && req.user.branchId && !req.query.centerId) {
    where.branchId = req.user.branchId;
  }

  // Sales users only see students they personally enrolled or referred, plus those of their subordinates
  if (SALES_ROLES.includes(req.user.role)) {
    let allowedIds = [req.user.id];
    
    if (['sales_admin', 'sales_sub_admin'].includes(req.user.role)) {
      const targetRoles = (req.user.role === 'sales_admin' ? ['sales_sub_admin', 'sales', 'employee'] : ['sales', 'employee']) as any;
      const subordinates = await prisma.user.findMany({
        where: { role: { in: targetRoles as any }, organizationId: req.user.organizationId },
        select: { id: true }
      });
      allowedIds = [...allowedIds, ...subordinates.map(s => s.id)];
    }

    if (!where.AND) where.AND = [];
    where.AND.push({
      OR: [
        { enrolledBy: { in: allowedIds } },
        { referredBy: { in: allowedIds } }
      ]
    });
  } else if (req.user.role === 'ops_sub_admin') {
    const opsSubAdmin = await prisma.user.findUnique({ where: { id: req.user.id }, select: { assignedSalesUsers: true } });
    const assignedIds = Array.isArray(opsSubAdmin?.assignedSalesUsers) ? opsSubAdmin.assignedSalesUsers as string[] : [];
    
    if (assignedIds.length > 0) {
      delete where.branchId;

      const opsSubAdminFilter: any = { 
        OR: [
          { enrolledBy: { in: assignedIds } }, 
          { referredBy: { in: assignedIds } }
        ] 
      };
      if (!where.AND) where.AND = [];
      where.AND.push(opsSubAdminFilter);
    }
  } else if (req.user.role === 'ops_admin') {
    if (req.user.branchId) {
      const opsSubAdmins = await prisma.user.findMany({
        where: { role: 'ops_sub_admin', organizationId: req.user.organizationId, branchId: req.user.branchId },
        select: { assignedSalesUsers: true }
      });
      
      let assignedIds: string[] = [];
      opsSubAdmins.forEach(sub => {
        if (Array.isArray(sub.assignedSalesUsers)) {
          assignedIds.push(...(sub.assignedSalesUsers as string[]));
        }
      });
      
      if (assignedIds.length > 0) {
        const branchRestriction = where.branchId;
        delete where.branchId;

        const opsAdminFilter: any = {
          OR: [
            { enrolledBy: { in: assignedIds } },
            { referredBy: { in: assignedIds } },
            { branchId: branchRestriction }
          ]
        };
        if (!where.AND) where.AND = [];
        where.AND.push(opsAdminFilter);
      }
    }
  }
};

export const getStudents = asyncHandler(async (req: StudentRequest, res: Response) => {
  const where: any = { organizationId: req.user.organizationId };
  if (req.query.status) where.status = req.query.status as string;
  if (req.query.missingEnrollment === 'true') {
    where.enrollmentNo = null;
  } else if (req.query.hasEnrollment === 'true') {
    where.enrollmentNo = { not: null };
  }
  
  if (req.query.centerId) {
    const cId = req.query.centerId as string;
    delete where.branchId;
    if (!where.AND) where.AND = [];
    where.AND.push({
      OR: [
        { centerId: cId },
        { enrollments: { some: { studyCenterId: cId } } }
      ]
    });
  }

  if (req.query.startDate || req.query.endDate) {
    const dateFilter: any = {};
    if (req.query.startDate) {
      dateFilter.gte = new Date(req.query.startDate as string);
    }
    if (req.query.endDate) {
      const end = new Date(req.query.endDate as string);
      end.setHours(23, 59, 59, 999);
      dateFilter.lte = end;
    }
    if (!where.AND) where.AND = [];
    where.AND.push({
      OR: [
        { enrolledAt: dateFilter },
        { admissionDate: dateFilter },
        { createdAt: dateFilter }
      ]
    });
  }

  await applyStudentScope(req, where);

  // Whatever else was asked for (such as ?centerId), granted users only see their own branch
  if (req.studentLimits) {
    if (!where.AND) where.AND = [];
    where.AND.push(studentBranchWhere(req.studentLimits.branchId));
  }

  const students = await prisma.student.findMany({
    where,
    include: {
      // Only what the screens show: never the whole account, which holds the password hash
      enrolledByUser: { select: { id: true, name: true, email: true, role: true, branchId: true } },
      enrollments: { include: { payment: true } },
      program: { include: { feeStructures: true, university: { select: { idCardEnabled: true } } } },
      center: true,
      university: { include: { feeStructures: true } },
      session: true,
      branch: true,
      paymentSchedules: { orderBy: { dueDate: 'asc' } },
      invoices: { include: { payments: true } },
      filterValues: { select: { filterTypeId: true, optionId: true } }
    },
    orderBy: { createdAt: 'desc' }
  });
  const limits = req.studentLimits;
  res.status(200).json({ success: true, count: students.length, data: limits ? students.map((s) => restrictStudent(s, limits)) : students });
});

export const getStudent = asyncHandler(async (req: StudentRequest, res: Response) => {
  let whereClause: any = { id: req.params.id };
  // Enforce branch isolation for students list
  const globalRoles = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
  if (!globalRoles.includes(req.user.role) && req.user.branchId) {
    whereClause.branchId = req.user.branchId;
  }

  if (req.user.role === 'ops_sub_admin') {
    const opsSubAdmin = await prisma.user.findUnique({ where: { id: req.user.id }, select: { assignedSalesUsers: true } });
    const assignedIds = Array.isArray(opsSubAdmin?.assignedSalesUsers) ? opsSubAdmin.assignedSalesUsers as string[] : [];
    
    if (assignedIds.length > 0) {
      delete whereClause.branchId;

      const opsSubAdminFilter: any = { 
        OR: [
          { enrolledBy: { in: assignedIds } }, 
          { referredBy: { in: assignedIds } }
        ] 
      };
      if (!whereClause.AND) whereClause.AND = [];
      whereClause.AND.push(opsSubAdminFilter);
    }
  } else if (req.user.role === 'ops_admin') {
    if (req.user.branchId) {
      const opsSubAdmins = await prisma.user.findMany({
        where: { role: 'ops_sub_admin', organizationId: req.user.organizationId, branchId: req.user.branchId },
        select: { assignedSalesUsers: true }
      });
      
      let assignedIds: string[] = [];
      opsSubAdmins.forEach(sub => {
        if (Array.isArray(sub.assignedSalesUsers)) {
          assignedIds.push(...(sub.assignedSalesUsers as string[]));
        }
      });
      
      if (assignedIds.length > 0) {
        const branchRestriction = whereClause.branchId;
        delete whereClause.branchId;

        const opsAdminFilter: any = {
          OR: [
            { enrolledBy: { in: assignedIds } },
            { referredBy: { in: assignedIds } },
            { branchId: branchRestriction }
          ]
        };
        if (!whereClause.AND) whereClause.AND = [];
        whereClause.AND.push(opsAdminFilter);
      }
    }
  }

  // Granted users stay inside their branch
  if (req.studentLimits) {
    whereClause.organizationId = req.user.organizationId;
  }

  const student = await prisma.student.findFirst({
    where: whereClause,
    include: { enrollments: { include: { payment: true } }, program: { include: { feeStructures: true, university: { select: { idCardEnabled: true } } } }, center: true, university: { include: { feeStructures: true } }, session: true, branch: true, paymentSchedules: { orderBy: { dueDate: 'asc' } }, invoices: { include: { payments: true }, orderBy: { createdAt: 'asc' } } }
  });
  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }
  res.status(200).json({ success: true, data: req.studentLimits ? restrictStudent(student, req.studentLimits) : student });
});

export const createStudent = asyncHandler(async (req: AuthRequest, res: Response) => {
  const {
    email,
    name,
    phone,
    centerId,
    branchId,
    universityId,
    programId,
    sessionId,
    dob,
    admissionDate,
    admissionNo,
    isPrevious,
    fatherName,
    fatherPhone,
    motherName,
    motherPhone,
    religion,
    caste,
    address,
    pinCode,
    altPhone,
    photo,
    documents,
    status,
    paymentPlan,
    gender,
    category,
    maritalStatus,
    employmentStatus,
    guardianName,
    familyPhone,
    specialisation
  } = req.body;
  
  // Data-entry staff enrol for a sales employee, who gets the credit; the choice is required
  let creditUserId: string = req.user.id;
  let creditBranchId: string | null = null;
  let creditName: string | null = null;
  let enteredBy: string | null = null;
  if (isEntryUser(req.user)) {
    const person = await prisma.user.findFirst({
      where: { id: String(req.body.salesUserId || ''), ...salesPersonWhere(req.user.organizationId, req.user.branchId) },
      select: { id: true, name: true, branchId: true },
    });
    if (!person) {
      res.status(400).json({ success: false, message: 'Choose the sales employee this enrollment is for' });
      return;
    }
    creditUserId = person.id;
    creditBranchId = person.branchId;
    creditName = person.name;
    enteredBy = req.user.id;
  }

  const cleanEmail = normalizeEmail(email);
  const cleanPhone = (phone || '').trim();

  if (!cleanEmail) {
    res.status(400).json({ success: false, message: 'Student email is required' });
    return;
  }
  if (!cleanPhone) {
    res.status(400).json({ success: false, message: 'Student phone number is required' });
    return;
  }

  const isUpgrade = Boolean(req.body.isUpgrade);
  const existingStudentId = req.body.existingStudentId || (isUpgrade ? req.body.studentId : undefined);

  // Enforce uniqueness across existing students and active enrollments
  const uniquenessCheck = await checkStudentOrEnrollmentExists({
    email: cleanEmail,
    phone: cleanPhone,
    organizationId: req.user.organizationId,
    existingStudentId: isUpgrade && existingStudentId ? existingStudentId : undefined,
    excludeStudentId: !isUpgrade && existingStudentId ? existingStudentId : undefined,
    isUpgrade,
    programId,
    sessionId: (sessionId && sessionId.trim() !== '') ? sessionId : null
  });

  if (!uniquenessCheck.isUnique) {
    res.status(400).json({
      success: false,
      message: uniquenessCheck.message,
      field: uniquenessCheck.field
    });
    return;
  }

  if (!programId || programId.trim() === '') {
    res.status(400).json({ success: false, message: 'Program is required' });
    return;
  }

  let resolvedCenterId = centerId;
  if (req.user.role === 'center_admin' && req.user.studyCenterId) {
    resolvedCenterId = req.user.studyCenterId;
  }

  // Verify that the referenced center exists (if provided)
  if (resolvedCenterId && typeof resolvedCenterId === 'string' && resolvedCenterId.trim() !== '') {
    const centerExists = await prisma.studyCenter.findFirst({
      where: { id: resolvedCenterId, organizationId: req.user.organizationId }
    });
    if (!centerExists) {
      res.status(400).json({ success: false, message: 'Selected Study Center does not exist' });
      return;
    }
  }

  // Verify that the referenced branch exists (if provided)
  if (branchId && branchId.trim() !== '') {
    const branchExists = await prisma.branch.findFirst({
      where: { id: branchId, organizationId: req.user.organizationId }
    });
    if (!branchExists) {
      res.status(400).json({ success: false, message: 'Selected Branch does not exist' });
      return;
    }
  }

  // Verify that the referenced program exists
  const programExists = await prisma.program.findFirst({
    where: { id: programId, organizationId: req.user.organizationId }
  });
  if (!programExists) {
    res.status(400).json({ success: false, message: 'Selected Program does not exist' });
    return;
  }

  // Verify the university and admission session too (previously an unknown id
  // only surfaced as a generic foreign-key error from the database).
  if (universityId && typeof universityId === 'string' && universityId.trim() !== '') {
    const universityExists = await prisma.university.findFirst({
      where: { id: universityId, organizationId: req.user.organizationId }
    });
    if (!universityExists) {
      res.status(400).json({ success: false, message: 'Selected University does not exist' });
      return;
    }
  }
  if (sessionId && typeof sessionId === 'string' && sessionId.trim() !== '') {
    const sessionExists = await prisma.admissionSession.findFirst({
      where: { id: sessionId, organizationId: req.user.organizationId }
    });
    if (!sessionExists) {
      res.status(400).json({ success: false, message: 'Selected Admission Session does not exist' });
      return;
    }
  }

  // The university's own extra questions (checked before any account is created)
  const formUniversityId = (programExists as any).universityId || (typeof universityId === 'string' && universityId.trim() ? universityId : null);
  const formUniversity = formUniversityId
    ? await prisma.university.findFirst({ where: { id: formUniversityId, organizationId: req.user.organizationId }, select: { enrollmentFormConfig: true } })
    : null;
  const customCheck = validateCustomFieldAnswers(readCustomFieldDefinitions(formUniversity?.enrollmentFormConfig), req.body.customFields);
  if (customCheck.errors.length) {
    res.status(400).json({ success: false, message: customCheck.errors[0], errors: customCheck.errors, field: 'customFields' });
    return;
  }

  let studentUser = await prisma.user.findFirst({
    where: { email: { equals: cleanEmail, mode: 'insensitive' } }
  });
  const defaultPassword = `Student@${Math.floor(100000 + Math.random() * 900000)}`;
  if (!studentUser) {
    const generatedUid = await generateUserId();
    const hashedPassword = await hashPassword(defaultPassword);
    studentUser = await prisma.user.create({
      data: {
        userId: generatedUid,
        organizationId: req.user.organizationId,
        email: cleanEmail,
        password: hashedPassword,
        name,
        role: 'student', // Fallback role for student in UserRole enum
        phone: cleanPhone,
        status: 'active',
      },
    });
  } else {
    // SECURITY FIX: Do not overwrite passwords of existing admin/staff accounts!
    if (studentUser.role !== 'student') {
      res.status(400).json({ success: false, message: 'Email is already in use by an admin or staff account.' });
      return;
    }
    // We do NOT overwrite the password here, we just use the existing account.
  }

  let student: any;
  if (isUpgrade && existingStudentId) {
    const existing = await prisma.student.findFirst({
      where: { id: existingStudentId, organizationId: req.user.organizationId },
      include: { program: true }
    });
    if (!existing) {
      res.status(404).json({ success: false, message: 'Existing student record not found' });
      return;
    }
    // Update editable fields without creating a duplicate student
    student = await prisma.student.update({
      where: { id: existing.id },
      data: {
        status: 'active',
        isPrevious: false,
        programId: programId,
        admissionDate: admissionDate ? new Date(admissionDate) : (existing.admissionDate || new Date()),
        sessionId: (sessionId && sessionId.trim() !== '') ? sessionId : existing.sessionId,
        specialisation: specialisation || existing.specialisation,
        address: address !== undefined ? address : existing.address,
        pinCode: pinCode !== undefined ? pinCode : existing.pinCode,
        altPhone: altPhone !== undefined ? altPhone : existing.altPhone,
        phone: cleanPhone || existing.phone,
        fatherName: fatherName || existing.fatherName,
        fatherPhone: fatherPhone || existing.fatherPhone,
        motherName: motherName || existing.motherName,
        motherPhone: motherPhone || existing.motherPhone,
        guardianName: guardianName || existing.guardianName,
        familyPhone: familyPhone || existing.familyPhone,
        photo: photo || existing.photo,
        documents: documents || existing.documents,
        customFields: { ...((existing as any).customFields || {}), ...customCheck.answers } as any,
      }
    });
  } else {
    student = await prisma.student.create({
      data: {
        name,
        email: cleanEmail,
        phone: cleanPhone,
        address: address || '',
        enrollmentNo: req.body.enrollmentNo ? req.body.enrollmentNo : null,
        admissionNo: admissionNo || null,
        admissionDate: admissionDate ? new Date(admissionDate) : (req.body.initialPaymentDate ? new Date(req.body.initialPaymentDate) : new Date()),
        dob: dob ? new Date(dob) : null,
        fatherName: fatherName || null,
        fatherPhone: fatherPhone || null,
        motherName: motherName || null,
        motherPhone: motherPhone || null,
        religion: religion || null,
        caste: caste || null,
        altPhone: altPhone || null,
        pinCode: pinCode || null,
        photo: photo || null,
        documents: documents || [],
        customFields: customCheck.answers as any,
        isPrevious: Boolean(isPrevious),
        gender: gender || null,
        category: category || null,
        maritalStatus: maritalStatus || null,
        employmentStatus: employmentStatus || null,
        guardianName: guardianName || null,
        familyPhone: familyPhone || null,
        specialisation: specialisation || null,
        status: req.body.isPipelineApplication ? 'document_review' : (status || 'pending'),
        programId,
        sessionId: (sessionId && sessionId.trim() !== '') ? sessionId : null,
        universityId: universityId || null,
        centerId: (resolvedCenterId && typeof resolvedCenterId === 'string' && resolvedCenterId.trim() !== '') ? resolvedCenterId : null,
        branchId: enteredBy ? creditBranchId : ((branchId && branchId.trim() !== '') ? branchId : (req.user.branchId || null)),
        organizationId: req.user.organizationId,
        credentials: { email, password: studentUser.password ? '(Existing Account)' : defaultPassword },
        admissionProgress: { 
          paymentPlan: paymentPlan || 'full',
          initialPaymentAmount: req.body.initialPaymentAmount !== undefined ? Number(req.body.initialPaymentAmount) : null,
          initialPaymentDate: req.body.initialPaymentDate || null
        },
        enrolledBy: creditUserId
      }
    });
  }

  if (req.body.isPipelineApplication || isUpgrade) {
    const now = new Date();
    
    const org = await prisma.organization.findUnique({ where: { id: req.user.organizationId } });
    const targetStudyCenterId = (resolvedCenterId && typeof resolvedCenterId === 'string' && resolvedCenterId.trim() !== '') 
      ? resolvedCenterId 
      : (student.centerId || req.user.studyCenterId || null);

    const isAcademicPartner = Boolean(
      req.user.role === 'center_admin' ||
      req.user.studyCenterId ||
      targetStudyCenterId
    );

    const metadata = org?.metadata as any;
    // Academic Partner enrolled students bypass Sales Admin review completely and go directly to Operations
    const requiresSalesAdmin = !isAcademicPartner && metadata?.enrollmentApprovalFlow === 'sales_admin_approval';
    
    const baseStatus = req.body.receiptUrl ? 'receipt_submitted' : 'payment_pending';
    // If Academic Partner: directly goes to Operations (document_review)
    const initialStatus = isAcademicPartner 
      ? 'document_review' 
      : (requiresSalesAdmin 
          ? 'sales_admin_review' 
          : (isUpgrade ? 'document_review' : baseStatus));

    await prisma.enrollment.create({
      data: {
        organizationId: req.user.organizationId,
        studentId: student.id,
        studentName: student.name,
        studentEmail: student.email,
        studentPhone: student.phone,
        studentAddress: student.address,
        fatherName: student.fatherName,
        dob: student.dob,
        programId: programId,
        specialisation: specialisation || student.specialisation,
        studyCenterId: targetStudyCenterId,
        sessionId: (sessionId && sessionId.trim() !== '') ? sessionId : student.sessionId,
        paymentPlan: req.body.paymentPlan || null,
        initialPaymentAmount: req.body.initialPaymentAmount !== undefined ? Number(req.body.initialPaymentAmount) : null,
        initialPaymentDate: req.body.initialPaymentDate ? new Date(req.body.initialPaymentDate) : (admissionDate ? new Date(admissionDate) : null),
        status: initialStatus,
        isUpgrade: isUpgrade,
        previousProgramId: isUpgrade ? (existingStudentId ? (await prisma.student.findUnique({ where: { id: existingStudentId }, select: { programId: true } }))?.programId : student.programId) : null,
        receiptUrl: req.body.receiptUrl || null,
        salesUserId: req.user.role === 'center_admin' ? null : creditUserId,
        enteredBy,
        gender: student.gender,
        category: student.category,
        religion: student.religion,
        maritalStatus: student.maritalStatus,
        employmentStatus: student.employmentStatus,
        caste: student.caste,
        motherName: student.motherName,
        motherPhone: student.motherPhone,
        fatherPhone: student.fatherPhone,
        guardianName: student.guardianName,
        familyPhone: student.familyPhone,
        photo: student.photo,
        documents: documents || student.documents || undefined,
        statusHistory: [
          {
            status: 'submitted',
            actorId: req.user.id,
            actorName: req.user.name,
            actorRole: req.user.role,
            timestamp: now.toISOString(),
            note: isAcademicPartner
              ? `Academic partner enrolled student directly`
              : (isUpgrade 
                  ? `Sales rep ${req.user.name} submitted Program Upgrade for student.`
                  : (enteredBy ? `${req.user.name} (Sales Entry) enrolled the student for ${creditName}` : `Sales rep ${req.user.name} directly enrolled student via wizard`)),
          },
          {
            status: initialStatus,
            actorId: 'system',
            timestamp: now.toISOString(),
            note: isAcademicPartner
              ? 'Forwarded directly to Operations for document verification'
              : (requiresSalesAdmin 
                  ? 'Awaiting Sales Admin approval' 
                  : 'Forwarded to Operations for document verification'),
          },
        ],
      } as any,
    });

    // Notify admins
    try {
      const roleToNotify = requiresSalesAdmin ? 'sales_admin' : 'ops_admin';
      const linkToUse = requiresSalesAdmin ? 'sales_enrollment_review' : 'enrollment_review';
      const titleToUse = requiresSalesAdmin 
        ? (isUpgrade ? '🎓 Student Upgrade for Sales Approval' : 'New Student Application for Sales Approval')
        : (isUpgrade ? '🎓 Student Upgrade Application for Review' : 'New Student Application for Review');
      
      const admins = await prisma.user.findMany({
        where: { organizationId: req.user.organizationId, role: roleToNotify, status: 'active' },
        select: { id: true },
      });
      for (const admin of admins) {
        await prisma.notification.create({
          data: {
            organizationId: req.user.organizationId,
            userId: admin.id,
            title: titleToUse,
            message: `${student.name} has applied for ${isUpgrade ? 'an upgrade to ' : ''}${programExists.name} and is ready for review.`,
            type: 'general',
            priority: isUpgrade ? 'high' : 'medium',
            link: linkToUse,
          },
        });
      }
    } catch (_) { /* non-critical */ }
  }

  // Respond immediately to client (0ms delay)
  res.status(201).json({ success: true, data: student });

  // Welcome email & WhatsApp go to the background queue; login details are sent from Student Portal Management
  enqueueNotification({
    type: 'STUDENT_CREDENTIALS',
    data: {
      to: email,
      recipientName: name,
      email,
      password: defaultPassword,
      userId: student.admissionNo || undefined,
      organizationId: req.user.organizationId,
      studentPhone: phone || undefined,
      programName: programExists?.name || undefined,
      admissionNo: student.admissionNo || undefined
    }
  });
});

export const updateStudent = asyncHandler(async (req: AuthRequest, res: Response) => {
  let whereClause: any = { id: req.params.id };
  if (req.user.role === 'ops_sub_admin') {
    const opsSubAdmin = await prisma.user.findUnique({ where: { id: req.user.id }, select: { assignedSalesUsers: true } });
    const assignedIds = Array.isArray(opsSubAdmin?.assignedSalesUsers) ? opsSubAdmin.assignedSalesUsers : [];
    if (assignedIds.length > 0) {
      whereClause.OR = [{ enrolledBy: { in: assignedIds } }, { referredBy: { in: assignedIds } }];
    }
  }

  if (req.user.role !== 'superadmin') whereClause.organizationId = req.user.organizationId;

  const studentExists = await prisma.student.findFirst({ where: whereClause });
  if (!studentExists) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  // If credentials.password is updated, hash it and update corresponding User record
  if (req.body.credentials && req.body.credentials.password) {
    const hashedPassword = await hashPassword(req.body.credentials.password);
    
    // Check if user exists first, because some legacy migrations might have skipped user creation
    const existingUser = await prisma.user.findFirst({ where: { email: studentExists.email } });
    if (existingUser) {
      if (!isOwnStudentAccount(existingUser, studentExists.organizationId)) {
        res.status(403).json({ success: false, message: 'This email belongs to another account, so its password cannot be changed here' });
        return;
      }
      await prisma.user.update({
        where: { id: existingUser.id },
        data: { password: hashedPassword }
      });
    } else {
      const generatedUid = await generateUserId();
      await prisma.user.create({
        data: {
          organizationId: studentExists.organizationId,
          userId: generatedUid,
          email: studentExists.email,
          password: hashedPassword,
          name: studentExists.name,
          role: 'student',
          phone: studentExists.phone,
          status: 'active'
        }
      });
    }
  }

  const dataToUpdate: any = { ...req.body };
  delete dataToUpdate.id;
  // The video block has its own org-admin-only endpoint
  for (const key of ['videoBlocked', 'videoBlockReason', 'videoBlockedAt', 'videoBlockedBy']) delete dataToUpdate[key];
  delete dataToUpdate.email; // Do not allow updating primary email directly
  delete dataToUpdate.organizationId; // a student never moves to another organization
  // The enrollment form also sends fields that live on other models
  // (e.g. receiptUrl belongs to the enrollment) plus the payment fields handled
  // below. Prisma rejects the whole update on any unknown key, so keep only real
  // student columns (and the payment fields that are folded into admissionProgress).
  const studentColumns = new Set<string>(Object.values(Prisma.StudentScalarFieldEnum));
  const folded = new Set(['paymentPlan', 'initialPaymentAmount', 'initialPaymentDate', 'receiptUrl']);
  for (const key of Object.keys(dataToUpdate)) {
    if (!studentColumns.has(key) && !folded.has(key)) delete dataToUpdate[key];
  }

  // Custom form answers are never taken as sent: they are checked against the university's fields and merged
  delete dataToUpdate.customFields;
  if (req.body.customFields !== undefined) {
    const uniId = studentExists.universityId
      || (studentExists.programId ? (await prisma.program.findUnique({ where: { id: studentExists.programId }, select: { universityId: true } }))?.universityId : null);
    const defs = await loadUniversityCustomFields(prisma, uniId, studentExists.organizationId);
    const merged = mergeCustomFieldAnswers(defs, (studentExists as any).customFields, req.body.customFields);
    if (merged.errors.length) {
      res.status(400).json({ success: false, message: merged.errors[0], errors: merged.errors, field: 'customFields' });
      return;
    }
    dataToUpdate.customFields = merged.answers;
  }

  if (dataToUpdate.phone) {
    const rawPhone = dataToUpdate.phone.trim();
    const cleanPhone = normalizePhone(rawPhone);
    const existingPhone = normalizePhone(studentExists.phone);

    // Only run uniqueness check if the phone number was changed!
    if (cleanPhone && cleanPhone !== existingPhone) {
      const phoneCheck = await checkStudentOrEnrollmentExists({
        phone: rawPhone,
        organizationId: req.user.organizationId,
        excludeStudentId: req.params.id
      });
      if (!phoneCheck.isUnique) {
        res.status(400).json({ success: false, message: phoneCheck.message, field: 'phone' });
        return;
      }

      // Also update studentPhone on related enrollments
      await prisma.enrollment.updateMany({
        where: { studentId: req.params.id },
        data: { studentPhone: rawPhone }
      });
    }
    dataToUpdate.phone = rawPhone;
  }

  if ('dob' in dataToUpdate) {
    dataToUpdate.dob = (dataToUpdate.dob && String(dataToUpdate.dob).trim() !== '') ? new Date(dataToUpdate.dob) : null;
  }
  if ('admissionDate' in dataToUpdate) {
    dataToUpdate.admissionDate = (dataToUpdate.admissionDate && String(dataToUpdate.admissionDate).trim() !== '') ? new Date(dataToUpdate.admissionDate) : null;
  }
  if ('admissionNo' in dataToUpdate) {
    dataToUpdate.admissionNo = (dataToUpdate.admissionNo && String(dataToUpdate.admissionNo).trim() !== '') ? String(dataToUpdate.admissionNo).trim() : null;
  }
  if ('specialisation' in dataToUpdate) {
    dataToUpdate.specialisation = (dataToUpdate.specialisation && String(dataToUpdate.specialisation).trim() !== '') ? String(dataToUpdate.specialisation).trim() : null;
  }
  if ('enrollmentNo' in dataToUpdate) {
    dataToUpdate.enrollmentNo = (dataToUpdate.enrollmentNo && String(dataToUpdate.enrollmentNo).trim() !== '') ? String(dataToUpdate.enrollmentNo).trim() : null;
  }
  if ('centerId' in dataToUpdate) {
    dataToUpdate.centerId = (dataToUpdate.centerId && String(dataToUpdate.centerId).trim() !== '') ? String(dataToUpdate.centerId).trim() : null;
  }
  if ('branchId' in dataToUpdate) {
    dataToUpdate.branchId = (dataToUpdate.branchId && String(dataToUpdate.branchId).trim() !== '') ? String(dataToUpdate.branchId).trim() : null;
  }
  if ('sessionId' in dataToUpdate) {
    dataToUpdate.sessionId = (dataToUpdate.sessionId && String(dataToUpdate.sessionId).trim() !== '') ? String(dataToUpdate.sessionId).trim() : null;
  }

  if ('universityId' in dataToUpdate) {
    dataToUpdate.universityId = (dataToUpdate.universityId && String(dataToUpdate.universityId).trim() !== '') ? String(dataToUpdate.universityId).trim() : null;
  }
  
  if (dataToUpdate.paymentPlan || dataToUpdate.initialPaymentAmount !== undefined || dataToUpdate.initialPaymentDate !== undefined || dataToUpdate.receiptUrl !== undefined) {
    dataToUpdate.admissionProgress = {
      ...(typeof studentExists.admissionProgress === 'object' && studentExists.admissionProgress !== null ? studentExists.admissionProgress : {}),
    };
    if (dataToUpdate.paymentPlan) {
      dataToUpdate.admissionProgress.paymentPlan = dataToUpdate.paymentPlan;
    }
    if (dataToUpdate.initialPaymentAmount !== undefined) {
      dataToUpdate.admissionProgress.initialPaymentAmount = dataToUpdate.initialPaymentAmount ? Number(dataToUpdate.initialPaymentAmount) : null;
    }
    if (dataToUpdate.initialPaymentDate !== undefined) {
      dataToUpdate.admissionProgress.initialPaymentDate = dataToUpdate.initialPaymentDate || null;
    }
    if (dataToUpdate.receiptUrl !== undefined) {
      dataToUpdate.admissionProgress.receiptUrl = dataToUpdate.receiptUrl || null;
      if (dataToUpdate.receiptUrl && typeof dataToUpdate.receiptUrl === 'string' && dataToUpdate.receiptUrl.trim() !== '') {
        await prisma.enrollment.updateMany({
          where: { studentId: req.params.id },
          data: { receiptUrl: dataToUpdate.receiptUrl.trim() }
        });
      }
    }
    delete dataToUpdate.paymentPlan;
    delete dataToUpdate.initialPaymentAmount;
    delete dataToUpdate.initialPaymentDate;
    delete dataToUpdate.receiptUrl;
  }

  const student = await prisma.student.update({
    where: { id: req.params.id },
    data: dataToUpdate
  });

  if (dataToUpdate.documents !== undefined) {
    await prisma.enrollment.updateMany({
      where: { studentId: req.params.id },
      data: { documents: student.documents as any }
    });
  }

  // Synchronize enrollment status if marked completed or if specific enrollmentId is passed
  if (req.body.enrollmentId) {
    const enrStatus = (dataToUpdate.status === 'completed' || dataToUpdate.isPrevious === true) ? 'completed' : dataToUpdate.status;
    await prisma.enrollment.updateMany({
      where: { id: req.body.enrollmentId, studentId: req.params.id },
      data: { ...(enrStatus ? { status: enrStatus } : {}) }
    });
  } else if (dataToUpdate.status === 'completed' || dataToUpdate.isPrevious === true) {
    // Only update enrollments if not an active upgrade!
    await prisma.enrollment.updateMany({
      where: {
        studentId: req.params.id,
        isUpgrade: false
      },
      data: { status: 'completed' }
    });
  } else if (dataToUpdate.status === 'dropped') {
    await prisma.enrollment.updateMany({
      where: {
        studentId: req.params.id,
        status: { notIn: ['completed', 'rejected', 'ops_rejected', 'department_rejected'] }
      },
      data: { status: 'dropped' }
    });
  }

  res.status(200).json({ success: true, data: student });
});

export const deleteStudent = asyncHandler(async (req: AuthRequest, res: Response) => {
  let whereClause: any = { id: req.params.id };
  if (req.user.role === 'ops_sub_admin') {
    const opsSubAdmin = await prisma.user.findUnique({ where: { id: req.user.id }, select: { assignedSalesUsers: true } });
    const assignedIds = Array.isArray(opsSubAdmin?.assignedSalesUsers) ? opsSubAdmin.assignedSalesUsers : [];
    if (assignedIds.length > 0) {
      whereClause.OR = [{ enrolledBy: { in: assignedIds } }, { referredBy: { in: assignedIds } }];
    }
  }
  if (req.user.role !== 'superadmin') whereClause.organizationId = req.user.organizationId;
  const studentExists = await prisma.student.findFirst({ where: whereClause });
  if (!studentExists) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }
  await deleteStudentAndDisableLogin(req.params.id, { withEnrollments: true });
  res.status(200).json({ success: true, data: {} });
});

export const approveStudent = asyncHandler(async (req: AuthRequest, res: Response) => {
  let whereClause: any = { id: req.params.id };
  if (req.user.role === 'ops_sub_admin') {
    const opsSubAdmin = await prisma.user.findUnique({ where: { id: req.user.id }, select: { assignedSalesUsers: true } });
    const assignedIds = Array.isArray(opsSubAdmin?.assignedSalesUsers) ? opsSubAdmin.assignedSalesUsers : [];
    if (assignedIds.length > 0) {
      whereClause.OR = [{ enrolledBy: { in: assignedIds } }, { referredBy: { in: assignedIds } }];
    }
  }
  const studentExists = await prisma.student.findFirst({ where: whereClause });
  if (!studentExists) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }
  const student = await prisma.student.update({
    where: { id: req.params.id },
    data: { status: 'active' }
  });
  res.status(200).json({ success: true, data: student });
});

export const bulkImportStudents = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { students, isPrevious, branchId, salesUserId } = req.body;
  if (!Array.isArray(students)) {
    res.status(400).json({ success: false, message: 'Invalid data format. Expected an array of students.' });
    return;
  }

  const organizationId = req.user.organizationId;
  const results = {
    imported: 0,
    skipped: 0,
    errors: [] as string[],
    existed: [] as string[]
  };

  const batchEmails = new Set<string>();
  const batchPhones = new Set<string>();

  for (const s of students) {
    try {
      if (!s.email || !s.name) {
        results.skipped++;
        results.errors.push(`Skipped record missing email or name`);
        continue;
      }

      const cleanEmail = normalizeEmail(s.email);
      const rawPhone = (s.phone || '').trim();
      const cleanPhone = normalizePhone(s.phone);

      if (batchEmails.has(cleanEmail) || (cleanPhone && batchPhones.has(cleanPhone))) {
        results.skipped++;
        results.existed.push(`Duplicate within import batch: ${s.name} (${s.email} / ${s.phone || 'No phone'})`);
        continue;
      }

      const uniquenessCheck = await checkStudentOrEnrollmentExists({
        email: cleanEmail,
        phone: cleanPhone,
        organizationId
      });

      if (!uniquenessCheck.isUnique) {
        results.skipped++;
        results.existed.push(`Student ${s.name}: ${uniquenessCheck.message}`);
        continue;
      }

      batchEmails.add(cleanEmail);
      if (cleanPhone) batchPhones.add(cleanPhone);

      // Resolve program
      let program = null;
      if (s.programId) {
        program = await prisma.program.findFirst({
          where: {
            id: s.programId,
            organizationId
          }
        });
      } else {
        const programOr: any[] = [];
        if (s.programCode) programOr.push({ code: s.programCode });
        if (s.programName) programOr.push({ name: s.programName });

        if (programOr.length > 0) {
          program = await prisma.program.findFirst({
            where: {
              OR: programOr,
              organizationId
            }
          });
        }
      }
      if (!program) {
        results.skipped++;
        results.errors.push(`Program not found for student ${s.name} (${s.email})`);
        continue;
      }

      // Resolve study center (optional)
      let resolvedCenterId: string | null = null;
      if (s.centerId || s.centerCode || s.centerName) {
        const centerOr: any[] = [];
        if (s.centerId) centerOr.push({ id: s.centerId });
        if (s.centerCode) centerOr.push({ code: s.centerCode });
        if (s.centerName) centerOr.push({ name: s.centerName });

        const center = await prisma.studyCenter.findFirst({
          where: {
            OR: centerOr.length > 0 ? centerOr : undefined,
            organizationId
          }
        });
        if (!center) {
          results.skipped++;
          results.errors.push(`Study Center not found for student ${s.name} (${s.email})`);
          continue;
        }
        resolvedCenterId = center.id;
      }

      // Ensure user account exists
      let studentUser = await prisma.user.findUnique({ where: { email: s.email } });
      if (studentUser && !isOwnStudentAccount(studentUser, organizationId)) {
        results.skipped++;
        results.errors.push(`Email already belongs to another account: ${s.email}`);
        continue;
      }
      if (studentUser && (req as StudentRequest).newStudentsOnly) {
        results.skipped++;
        results.errors.push(`An account already exists for ${s.email}`);
        continue;
      }
      let generatedUid = s.enrollmentNo || s.enrollmentno || s.enrollment_no || s['enrollment no'] || s.enrollment || '';
      const defaultPassword = `Student@${Math.floor(100000 + Math.random() * 900000)}`;
      if (!studentUser) {
        if (!generatedUid) {
          generatedUid = await generateUserId();
        }
        const hashedPassword = await hashPassword(defaultPassword);
        studentUser = await prisma.user.create({
          data: {
            userId: generatedUid,
            organizationId,
            email: s.email,
            password: hashedPassword,
            name: s.name,
            role: 'student',
            phone: s.phone || '',
            status: 'active',
            branchId: branchId || undefined,
          },
        });
      } else {
        if (!generatedUid) {
          generatedUid = studentUser.userId || await generateUserId();
        }
        const hashedPassword = await hashPassword(defaultPassword);
        await prisma.user.update({
          where: { email: s.email },
          data: {
            password: hashedPassword,
            name: s.name,
            phone: s.phone || '',
            status: 'active',
            branchId: branchId || undefined,
          }
        });
      }

      // Resolve admission session (optional)
      let resolvedSessionId: string | null = null;
      if (s.sessionId) {
        resolvedSessionId = s.sessionId;
      } else if (s.session) {
        const sessionRec = await prisma.admissionSession.findFirst({
          where: {
            name: {
              equals: s.session.toString().trim(),
              mode: 'insensitive'
            },
            organizationId
          }
        });
        if (sessionRec) {
          resolvedSessionId = sessionRec.id;
        }
      }

      // Create or update student record
      const studentData = {
        name: s.name,
        email: s.email,
        phone: s.phone || '',
        address: s.address || '',
        enrollmentNo: generatedUid,
        programId: program.id,
        universityId: program.universityId,
        centerId: resolvedCenterId || undefined,
        sessionId: resolvedSessionId || undefined,
        specialisation: s.specialisation || null,
        status: s.status || 'active',
        isPrevious: isPrevious || s.isPrevious || false,
        organizationId,
        branchId: branchId || undefined,
        dob: s.dob ? new Date(s.dob) : undefined,
        admissionDate: s.admissionDate ? new Date(s.admissionDate) : undefined,
        enrolledBy: SALES_ROLES.includes(req.user.role) ? req.user.id : (salesUserId && salesUserId !== 'none' ? salesUserId : null)
      };

      await prisma.student.create({
        data: {
          ...studentData,
          credentials: { email: s.email, password: defaultPassword }
        }
      });

      results.imported++;

      // Welcome email for new students only; login details are sent from Student Portal Management
      if (!studentData.isPrevious) {
        await sendStudentWelcomeOnce({ to: s.email, recipientName: s.name, organizationId, programName: program.name });
      }
    } catch (err: any) {
      results.skipped++;
      results.errors.push(`Failed to import student ${s.name || 'Unknown'}: ${err.message}`);
    }
  }

  res.status(200).json({ success: true, data: results });
});

export const notifyStudent = asyncHandler(async (req: AuthRequest, res: Response) => {
  let whereClause: any = { id: req.params.id };
  if (req.user.role === 'ops_sub_admin') {
    const opsSubAdmin = await prisma.user.findUnique({ where: { id: req.user.id }, select: { assignedSalesUsers: true } });
    const assignedIds = Array.isArray(opsSubAdmin?.assignedSalesUsers) ? opsSubAdmin.assignedSalesUsers : [];
    if (assignedIds.length > 0) {
      whereClause.OR = [{ enrolledBy: { in: assignedIds } }, { referredBy: { in: assignedIds } }];
    }
  }
  const student = await prisma.student.findFirst({ where: whereClause });
  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }
  const studentUser = await prisma.user.findUnique({ where: { email: student.email } });
  if (!studentUser) {
    res.status(404).json({ success: false, message: 'Student user account not found' });
    return;
  }
  const notification = await prisma.notification.create({
    data: {
      organizationId: req.user.organizationId,
      userId: studentUser.id,
      title: req.body.title || 'Student Notification',
      message: req.body.message,
      type: req.body.type || 'general',
      priority: req.body.priority || 'medium'
    }
  });
  // A fee reminder sent from Collections is logged against the sender, so their follow-up work can be counted
  if (req.body.type === 'fee_reminder') {
    await recordCommunicationAudit({
      organizationId: req.user.organizationId, type: 'system', recipient: student.email, recipientName: student.name,
      subject: req.body.title || 'Fee reminder', category: 'PAYMENT_REMINDER', content: req.body.message, status: 'sent', sentBy: req.user.id,
    });
  }
  res.status(201).json({ success: true, data: notification });
});

export const getInternalMarks = asyncHandler(async (req: AuthRequest, res: Response) => {
  const marks = await prisma.internalMark.findMany({
    where: { organizationId: req.user.organizationId },
    include: { student: { select: { name: true } } },
    orderBy: { createdAt: 'desc' }
  });
  res.status(200).json({ success: true, data: marks });
});

export const getInternalMark = asyncHandler(async (req: AuthRequest, res: Response) => {
  const mark = await prisma.internalMark.findUnique({
    where: { id: req.params.id },
    include: { student: { select: { name: true } } }
  });
  if (!mark) {
    res.status(404).json({ success: false, message: 'Internal mark not found' });
    return;
  }
  res.status(200).json({ success: true, data: mark });
});

export const createInternalMark = asyncHandler(async (req: AuthRequest, res: Response) => {
  const mark = await prisma.internalMark.create({
    data: {
      ...req.body,
      organizationId: req.user.organizationId,
      enteredBy: req.user.id
    }
  });
  res.status(201).json({ success: true, data: mark });
});

export const updateInternalMark = asyncHandler(async (req: AuthRequest, res: Response) => {
  const markExists = await prisma.internalMark.findUnique({ where: { id: req.params.id } });
  if (!markExists) {
    res.status(404).json({ success: false, message: 'Internal mark not found' });
    return;
  }
  const mark = await prisma.internalMark.update({
    where: { id: req.params.id },
    data: req.body
  });
  res.status(200).json({ success: true, data: mark });
});

export const deleteInternalMark = asyncHandler(async (req: AuthRequest, res: Response) => {
  const markExists = await prisma.internalMark.findUnique({ where: { id: req.params.id } });
  if (!markExists) {
    res.status(404).json({ success: false, message: 'Internal mark not found' });
    return;
  }
  await prisma.internalMark.delete({ where: { id: req.params.id } });
  res.status(200).json({ success: true, data: {} });
});

export const uploadStudentDocument = asyncHandler(async (req: AuthRequest, res: Response) => {
  let whereClause: any = { id: req.params.id };
  if (req.user.role === 'ops_sub_admin') {
    const opsSubAdmin = await prisma.user.findUnique({ where: { id: req.user.id }, select: { assignedSalesUsers: true } });
    const assignedIds = Array.isArray(opsSubAdmin?.assignedSalesUsers) ? opsSubAdmin.assignedSalesUsers : [];
    if (assignedIds.length > 0) {
      whereClause.OR = [{ enrolledBy: { in: assignedIds } }, { referredBy: { in: assignedIds } }];
    }
  }
  const student = await prisma.student.findFirst({
    where: whereClause,
  });

  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  if (!req.file) {
    res.status(400).json({ success: false, message: 'No file uploaded' });
    return;
  }
  // @ts-ignore
  const fileUrl = `/uploads/${req.file.key || req.file.filename}`;
  const docName = req.body.name || req.file.originalname;

  const currentDocs = Array.isArray(student.documents) ? (student.documents as any[]) : [];
  const updatedDocs = [
    ...currentDocs,
    {
      name: docName,
      url: fileUrl,
      uploadedAt: new Date().toISOString(),
      uploadedBy: req.user.name || req.user.email,
    },
  ];

  const updatedStudent = await prisma.student.update({
    where: { id: req.params.id },
    data: {
      documents: updatedDocs,
    },
  });

  res.status(200).json({ success: true, data: updatedStudent });
});

export const updateDocumentStatus = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id, docIndex } = req.params;
  const { status, remarks } = req.body;
  
  let whereClause: any = { id };
  if (req.user.role === 'ops_sub_admin') {
    const opsSubAdmin = await prisma.user.findUnique({ where: { id: req.user.id }, select: { assignedSalesUsers: true } });
    const assignedIds = Array.isArray(opsSubAdmin?.assignedSalesUsers) ? opsSubAdmin.assignedSalesUsers : [];
    if (assignedIds.length > 0) {
      whereClause.OR = [{ enrolledBy: { in: assignedIds } }, { referredBy: { in: assignedIds } }];
    }
  }
  const student = await prisma.student.findFirst({
    where: whereClause,
  });

  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  const currentDocs = Array.isArray(student.documents) ? (student.documents as any[]) : [];
  const index = parseInt(docIndex, 10);
  
  if (isNaN(index) || index < 0 || index >= currentDocs.length) {
    res.status(400).json({ success: false, message: 'Invalid document index' });
    return;
  }

  currentDocs[index] = {
    ...currentDocs[index],
    status,
    remarks,
    reviewedBy: req.user.name || req.user.email,
    reviewedAt: new Date().toISOString()
  };

  const updatedStudent = await prisma.student.update({
    where: { id },
    data: { documents: currentDocs },
  });

  await prisma.enrollment.updateMany({
    where: { studentId: id },
    data: { documents: currentDocs }
  });

  res.status(200).json({ success: true, data: updatedStudent });
});

export const updatePhotoStatus = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { status, remarks } = req.body;
  
  let whereClause: any = { id };
  if (req.user.role === 'ops_sub_admin') {
    const opsSubAdmin = await prisma.user.findUnique({ where: { id: req.user.id }, select: { assignedSalesUsers: true } });
    const assignedIds = Array.isArray(opsSubAdmin?.assignedSalesUsers) ? opsSubAdmin.assignedSalesUsers : [];
    if (assignedIds.length > 0) {
      whereClause.OR = [{ enrolledBy: { in: assignedIds } }, { referredBy: { in: assignedIds } }];
    }
  }
  const student = await prisma.student.findFirst({
    where: whereClause,
  });

  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  const admissionProgress = student.admissionProgress ? (student.admissionProgress as any) : {};
  
  admissionProgress.photoStatus = status;
  admissionProgress.photoRemarks = remarks;
  admissionProgress.photoReviewedBy = req.user.name || req.user.email;
  admissionProgress.photoReviewedAt = new Date().toISOString();

  const updatedStudent = await prisma.student.update({
    where: { id },
    data: { admissionProgress },
  });

  await prisma.enrollment.updateMany({
    where: { studentId: id },
    data: { photoStatus: status }
  });

  res.status(200).json({ success: true, data: updatedStudent });
});

export const bulkEnrollmentUpdate = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { updates } = req.body;
  if (!Array.isArray(updates)) {
    res.status(400).json({ success: false, message: 'Invalid payloads' });
    return;
  }
  
  let updatedCount = 0;
  for (const update of updates) {
    if (update.id && update.enrollmentNo) {
      let whereClause: any = { id: update.id, organizationId: req.user.organizationId };
      if (req.user.role === 'ops_sub_admin') {
        const opsSubAdmin = await prisma.user.findUnique({ where: { id: req.user.id }, select: { assignedSalesUsers: true } });
        const assignedIds = Array.isArray(opsSubAdmin?.assignedSalesUsers) ? opsSubAdmin.assignedSalesUsers : [];
        if (assignedIds.length > 0) {
      whereClause.OR = [{ enrolledBy: { in: assignedIds } }, { referredBy: { in: assignedIds } }];
    }
      }
      // Someone given Enrollment Number Update stays inside their branch
      const { ownBranchOnly } = req as AuthRequest & { ownBranchOnly?: boolean };
      const student = await prisma.student.findFirst({
        where: ownBranchOnly ? { ...whereClause, AND: [studentBranchWhere(req.user.branchId)] } : whereClause
      });
      if (student) {
        // Update Student
        await prisma.student.update({
          where: { id: update.id },
          data: { enrollmentNo: update.enrollmentNo }
        });
        
        // Update Active Enrollment if exists
        const activeEnrollment = await prisma.enrollment.findFirst({
          where: { studentId: update.id },
          orderBy: { createdAt: 'desc' }
        });
        
        if (activeEnrollment) {
          await prisma.enrollment.update({
            where: { id: activeEnrollment.id },
            data: { enrollmentNumber: update.enrollmentNo }
          });
        }

        updatedCount++;
      }
    }
  }

  res.status(200).json({ success: true, count: updatedCount, message: 'Enrollment numbers updated' });
});

// Steps the progress tab may write. The certificate steps open only after the course is
// completed and are limited to the roles that handle certificates.
const ADMISSION_STEP_IDS = ['portal', 'verification', 'docs', 'uni_sub', 'enroll_no', 'batch', 'uni_portal'];
const CERTIFICATE_STEP_IDS = ['cert_result', 'cert_requested', 'cert_received', 'cert_verified', 'cert_dispatched', 'cert_handed_over'];
const CERTIFICATE_STEP_ROLES = ['org_admin', 'superadmin', 'ops_admin', 'ops_sub_admin'];

export const updateAdmissionProgress = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id, stepId } = req.params;
  const { status, enrollmentId } = req.body; // 'completed' or 'pending'
  const isCertificateStep = CERTIFICATE_STEP_IDS.includes(stepId);
  if (!isCertificateStep && !ADMISSION_STEP_IDS.includes(stepId)) {
    res.status(400).json({ success: false, message: 'Unknown progress step' });
    return;
  }
  if (isCertificateStep && !CERTIFICATE_STEP_ROLES.includes(req.user.role)) {
    res.status(403).json({ success: false, message: 'Only Organization Admins and Operations can update certificate steps.' });
    return;
  }
  const targetEnrollmentId = (enrollmentId || req.query.enrollmentId) as string | undefined;
  
  let whereClause: any = { id, organizationId: req.user.organizationId };
  if (req.user.role === 'ops_sub_admin') {
    const opsSubAdmin = await prisma.user.findUnique({ where: { id: req.user.id }, select: { assignedSalesUsers: true } });
    const assignedIds = Array.isArray(opsSubAdmin?.assignedSalesUsers) ? opsSubAdmin.assignedSalesUsers : [];
    if (assignedIds.length > 0) {
      whereClause.OR = [{ enrolledBy: { in: assignedIds } }, { referredBy: { in: assignedIds } }];
    }
  }

  const student = await prisma.student.findFirst({
    where: whereClause
  });
  
  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  // If a specific enrollment was targeted, find it
  let targetEnrollment: any = null;
  if (targetEnrollmentId) {
    targetEnrollment = await prisma.enrollment.findFirst({
      where: { id: targetEnrollmentId, studentId: id, organizationId: req.user.organizationId }
    });
  }
  
  let admissionProgress: Record<string, any> = {};
  const sourceProgress = targetEnrollment?.admissionProgress || student.admissionProgress;
  if (sourceProgress) {
    if (typeof sourceProgress === 'object') {
      admissionProgress = sourceProgress as Record<string, any>;
    } else if (typeof sourceProgress === 'string') {
      try {
        admissionProgress = JSON.parse(sourceProgress);
      } catch (e) {
        console.error('Failed to parse admissionProgress', e);
      }
    }
  }

  if (isCertificateStep) {
    const courseCompleted = targetEnrollment ? targetEnrollment.status === 'completed' : student.isPrevious === true;
    if (!courseCompleted) {
      res.status(400).json({ success: false, message: 'Certificate steps open after the course is marked completed.' });
      return;
    }
  }

  const currentStepData = admissionProgress[stepId] || {};
  const isCurrentlyCompleted = currentStepData.completed === true;
  
  // Checking authorization for reverting back to pending
  if (isCurrentlyCompleted && status === 'pending') {
    if (req.user.role !== 'org_admin' && req.user.role !== 'superadmin') {
      res.status(403).json({ success: false, message: 'Only Organization Admins can revert progress steps.' });
      return;
    }
  }

  // Handle proof upload if marking as completed
  let proofUrl = currentStepData.proofUrl;
  if (status === 'completed' && req.file) {
    // Generate URL based on uploaded file
    // @ts-ignore
    proofUrl = `/uploads/${req.file.key || req.file.filename}`;
  }

  // If we are marking as pending, clear proofUrl
  if (status === 'pending') {
    proofUrl = null;
  }

  const updatedProgress = {
    ...admissionProgress,
    [stepId]: {
      completed: status === 'completed',
      proofUrl,
      updatedBy: req.user.id,
      updatedAt: new Date().toISOString()
    }
  };

  let updatedEnrollment = null;
  if (targetEnrollment) {
    updatedEnrollment = await prisma.enrollment.update({
      where: { id: targetEnrollment.id },
      data: { admissionProgress: updatedProgress }
    });
  }

  const updatedStudent = await prisma.student.update({
    where: { id },
    data: { admissionProgress: updatedProgress }
  });

  res.status(200).json({ success: true, data: updatedStudent, enrollment: updatedEnrollment });
});

export const updateStudentAcademicProgress = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { academicProgress, enrollmentId } = req.body;

  let whereClause: any = { id, organizationId: req.user.organizationId };
  if (req.user.role === 'ops_sub_admin') {
    const opsSubAdmin = await prisma.user.findUnique({ where: { id: req.user.id }, select: { assignedSalesUsers: true } });
    const assignedIds = Array.isArray(opsSubAdmin?.assignedSalesUsers) ? opsSubAdmin.assignedSalesUsers : [];
    if (assignedIds.length > 0) {
      whereClause.OR = [{ enrolledBy: { in: assignedIds } }, { referredBy: { in: assignedIds } }];
    }
  }

  const student = await prisma.student.findFirst({ where: whereClause });
  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  let updatedEnrollment = null;
  if (enrollmentId) {
    const enr = await prisma.enrollment.findFirst({
      where: { id: enrollmentId, studentId: id, organizationId: req.user.organizationId }
    });
    if (enr) {
      updatedEnrollment = await prisma.enrollment.update({
        where: { id: enr.id },
        data: { academicProgress: Array.isArray(academicProgress) ? academicProgress : [] }
      });
    }
  } else {
    await prisma.student.update({
      where: { id },
      data: { academicProgress: Array.isArray(academicProgress) ? academicProgress : [] }
    });
  }

  const updatedStudent = await prisma.student.findUnique({ where: { id } });
  res.status(200).json({ success: true, data: updatedStudent, enrollment: updatedEnrollment });
});

// GET /students/:id/enrollments — full enrollment history for a student
export const getStudentEnrollments = asyncHandler(async (req: StudentRequest, res: Response) => {
  const { id } = req.params;

  const enrollments = await prisma.enrollment.findMany({
    where: { studentId: id, organizationId: req.user.organizationId },
    include: {
      program: { include: { university: { select: { name: true } } } },
      studyCenter: { select: { name: true, code: true } },
      session: { select: { name: true } },
      payment: true,
    },
    orderBy: { createdAt: 'desc' },
  });

  res.status(200).json({ success: true, data: req.studentLimits?.hideFees ? enrollments.map(restrictEnrollment) : enrollments });
});

/**
 * PUT /students/:id/enrollments/:enrollmentId/dropout
 * Mark an enrollment (and optionally the student) as dropped / dropout
 */
export const markEnrollmentDropout = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id: studentId, enrollmentId } = req.params;
  const { reason, remarks, dropoutDate, updateStudentStatus = true } = req.body;

  const student = await prisma.student.findFirst({
    where: { id: studentId, organizationId: req.user.organizationId }
  });
  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  const enrollment = await prisma.enrollment.findFirst({
    where: { id: enrollmentId, studentId, organizationId: req.user.organizationId },
    include: {
      program: { select: { id: true, name: true, code: true } }
    }
  });
  if (!enrollment) {
    res.status(404).json({ success: false, message: 'Enrollment not found' });
    return;
  }

  const rawHist: any = enrollment.statusHistory;
  const history: any[] = Array.isArray(rawHist) ? [...rawHist] : (rawHist && typeof rawHist === 'object' ? Object.values(rawHist) : []);

  const effectiveDropoutDate = dropoutDate ? new Date(dropoutDate).toISOString() : new Date().toISOString();
  const dropoutRemarks = [reason, remarks].filter(Boolean).join(' - ') || 'Marked as dropout';

  const newHistoryEntry = {
    status: 'dropped',
    changedAt: effectiveDropoutDate,
    changedBy: req.user.id,
    actorName: req.user.name,
    actorRole: req.user.role,
    reason: reason || 'Dropout',
    remarks: dropoutRemarks,
    note: `Marked dropout by ${req.user.name || 'Admin'} (${(req.user.role || '').replace(/_/g, ' ')})`
  };

  const updatedEnrollment = await prisma.enrollment.update({
    where: { id: enrollmentId },
    data: {
      status: 'dropped',
      departmentRemarks: remarks ? `Dropout remarks: ${remarks}` : enrollment.departmentRemarks,
      statusHistory: [...history, newHistoryEntry] as any,
    },
    include: {
      program: { include: { university: { select: { name: true } } } },
      studyCenter: { select: { name: true, code: true } },
      session: { select: { name: true } },
      payment: true,
    }
  });

  let updatedStudent = student;
  if (updateStudentStatus) {
    updatedStudent = await prisma.student.update({
      where: { id: studentId },
      data: { status: 'dropped' }
    });
  }

  res.status(200).json({
    success: true,
    message: 'Enrollment marked as dropped successfully',
    data: {
      enrollment: updatedEnrollment,
      student: updatedStudent
    }
  });
});

/**
 * POST /students/bulk-update-program
 * Org admin: update university + program on the latest enrollment for a set of students
 */
export const bulkUpdateProgram = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { studentIds, universityId, programId } = req.body as {
    studentIds: string[];
    universityId?: string;
    programId?: string;
  };

  if (!Array.isArray(studentIds) || studentIds.length === 0) {
    res.status(400).json({ success: false, message: 'studentIds must be a non-empty array' });
    return;
  }
  if (!universityId && !programId) {
    res.status(400).json({ success: false, message: 'Provide at least universityId or programId' });
    return;
  }

  let updatedStudents = 0;
  let updatedEnrollments = 0;

  for (const studentId of studentIds) {
    const student = await prisma.student.findFirst({
      where: { id: studentId, organizationId: req.user.organizationId }
    });
    if (!student) continue;

    // Build student update payload
    const studentData: any = {};
    if (universityId) studentData.universityId = universityId;
    if (programId) studentData.programId = programId;

    await prisma.student.update({ where: { id: studentId }, data: studentData });
    updatedStudents++;

    // Also update the most recent enrollment for this student
    const latestEnrollment = await prisma.enrollment.findFirst({
      where: { studentId, organizationId: req.user.organizationId },
      orderBy: { createdAt: 'desc' }
    });

    if (latestEnrollment) {
      const enrollData: any = {};
      if (programId) enrollData.programId = programId;
      await prisma.enrollment.update({ where: { id: latestEnrollment.id }, data: enrollData });
      updatedEnrollments++;
    }
  }

  res.status(200).json({
    success: true,
    message: `Updated ${updatedStudents} student(s) and ${updatedEnrollments} enrollment(s)`
  });
});

/**
 * POST /students/bulk-record-payment
 * Org admin: manually record a payment against the latest enrollment for a set of students
 */
export const bulkRecordPayment = asyncHandler(async (req: AuthRequest, res: Response) => {
  const curSym = findCurrency(await getOrgCurrencyCode(req.user.organizationId)).symbol;
  const { studentIds, amount, note } = req.body as {
    studentIds: string[];
    amount: number;
    note?: string;
  };

  if (!Array.isArray(studentIds) || studentIds.length === 0) {
    res.status(400).json({ success: false, message: 'studentIds must be a non-empty array' });
    return;
  }
  if (!amount || isNaN(Number(amount)) || Number(amount) <= 0) {
    res.status(400).json({ success: false, message: 'Valid amount is required' });
    return;
  }

  let recorded = 0;

  for (const studentId of studentIds) {
    const student = await prisma.student.findFirst({
      where: { id: studentId, organizationId: req.user.organizationId }
    });
    if (!student) continue;

    // Find the latest enrollment
    const enrollment = await prisma.enrollment.findFirst({
      where: { studentId, organizationId: req.user.organizationId },
      orderBy: { createdAt: 'desc' }
    });
    if (!enrollment) continue;

    // Create a payment record
    await prisma.enrollmentPayment.create({
      data: {
        enrollmentId: enrollment.id,
        amount: Number(amount),
        ...(enrollment.studyCenterId ? { studyCenterId: enrollment.studyCenterId } : {}),
      }
    });

    // Log to status history
    const historyEntry = {
      status: enrollment.status,
      changedAt: new Date().toISOString(),
      changedBy: req.user.id,
      remarks: note || `Manual fee entry of ${curSym}${amount} by ${req.user.name || req.user.role}`
    };
    await prisma.enrollment.update({
      where: { id: enrollment.id },
      data: {
        statusHistory: appendHistory(enrollment.statusHistory, historyEntry)
      }
    });

    recorded++;
  }

  res.status(200).json({
    success: true,
    message: `Payment of ${curSym}${amount} recorded for ${recorded} student(s)`
  });
});

export const checkStudentUniqueness = asyncHandler(async (req: AuthRequest, res: Response) => {
  const email = req.query.email as string | undefined;
  const phone = req.query.phone as string | undefined;
  const identifier = (req.query.identifier || req.query.id || req.query.admissionNo || req.query.enrollmentNo) as string | undefined;
  const excludeStudentId = req.query.excludeStudentId as string | undefined;
  const excludeEnrollmentId = req.query.excludeEnrollmentId as string | undefined;
  const isUpgrade = req.query.isUpgrade === 'true';
  const existingStudentId = (req.query.existingStudentId || req.query.studentId) as string | undefined;
  const programId = req.query.programId as string | undefined;
  const sessionId = req.query.sessionId as string | undefined;

  const result = await checkStudentOrEnrollmentExists({
    email,
    phone,
    identifier,
    organizationId: req.user.organizationId,
    excludeStudentId,
    excludeEnrollmentId,
    existingStudentId,
    isUpgrade,
    programId,
    sessionId
  });

  res.status(200).json({ success: true, ...result });
});


// PUT /students/:id/video-block  { blocked: boolean, reason?: string }  (org admin only)
export const setStudentVideoBlock = asyncHandler(async (req: AuthRequest, res: Response) => {
  const student = await prisma.student.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
    select: { id: true, videoBlocked: true }
  });
  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }
  res.json({ success: true, ...(await setVideoBlock(student, req.user, req.body, req.ip)) });
});


// Name of each video lesson, for the unlock-gap screens
function lessonTitles(classes: any[]): Map<string, string> {
  const titles = new Map<string, string>();
  for (const cls of classes) for (const mod of cls.modules || []) {
    for (const l of mod.lessons || []) titles.set(l.id, l.title);
    for (const sub of mod.subModules || []) for (const l of sub.lessons || []) titles.set(l.id, l.title);
  }
  return titles;
}

async function getStudentGapView(student: any) {
  const org = await prisma.organization.findUnique({ where: { id: student.organizationId }, select: { metadata: true } });
  const config = (org?.metadata as any)?.programAccessConfigs?.[student.programId];
  const gap = await loadGapStatuses(student, config);
  if (!gap) return { enabled: false as const };
  const titles = lessonTitles(gap.classes);
  // The next video the student is held back from: the first locked one in course order.
  const nextId = gap.ids.find((id) => gap.statuses.get(id)?.locked);
  const st: any = nextId ? gap.statuses.get(nextId) : null;
  return {
    enabled: true as const,
    gapDays: gap.gapDays,
    nextLocked: nextId && st ? {
      lessonId: nextId,
      title: titles.get(nextId) || 'Next video',
      reason: st.reason as 'previous_incomplete' | 'waiting',
      unlockAt: st.unlockAt as Date | null,
      previousTitle: titles.get(st.previousLessonId) || ''
    } : null
  };
}

// GET /students/:id/video-unlock  (org admin only): is the student waiting on the unlock gap?
export const getStudentVideoUnlock = asyncHandler(async (req: AuthRequest, res: Response) => {
  const student = await prisma.student.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
    select: { id: true, organizationId: true, programId: true, academicBatchId: true }
  });
  if (!student) { res.status(404).json({ success: false, message: 'Student not found' }); return; }
  res.json({ success: true, data: await getStudentGapView(student) });
});

// PUT /students/:id/video-unlock  { lessonId? }  (org admin only)
// Skips the unlock-gap wait for one video: the one given, or else the student's next locked one.
export const unlockStudentNextVideo = asyncHandler(async (req: AuthRequest, res: Response) => {
  const student = await prisma.student.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
    select: { id: true, name: true, organizationId: true, programId: true, academicBatchId: true }
  });
  if (!student) { res.status(404).json({ success: false, message: 'Student not found' }); return; }

  const view = await getStudentGapView(student);
  if (!view.enabled) { res.status(400).json({ success: false, message: 'The unlock gap is not turned on for this student\'s program.' }); return; }
  const target = view.nextLocked;
  const lessonId = typeof req.body?.lessonId === 'string' && req.body.lessonId ? req.body.lessonId : target?.lessonId;
  if (!lessonId || (req.body?.lessonId && target?.lessonId !== lessonId)) {
    res.status(400).json({ success: false, message: target ? 'Only the student\'s next locked video can be unlocked.' : 'No video is waiting for this student.' });
    return;
  }

  const now = new Date();
  await prisma.studentVideoLog.upsert({
    where: { studentId_moduleLessonId: { studentId: student.id, moduleLessonId: lessonId } },
    update: { unlockedAt: now, unlockedBy: req.user.id },
    create: { studentId: student.id, moduleLessonId: lessonId, organizationId: student.organizationId, watchDuration: 0, viewCount: 0, unlockedAt: now, unlockedBy: req.user.id }
  });

  prisma.auditLog.create({
    data: {
      organizationId: req.user.organizationId,
      userId: req.user.id,
      action: 'STUDENT_VIDEO_UNLOCKED',
      entityType: 'student',
      entityId: student.id,
      oldValue: { lessonId, waitingUntil: target?.unlockAt || null },
      newValue: { lessonId, unlockedAt: now.toISOString() },
      ipAddress: req.ip || '0.0.0.0',
    },
  }).catch((e) => console.error('[students] video unlock audit error', e));

  res.json({ success: true, data: await getStudentGapView(student), message: `Unlocked "${target?.title || 'the video'}" for ${student.name}` });
});


// ── Profile: communication history and staff remarks ──────────────────────────────

/** Student in the requester's organization (and branch, for branch-locked staff) */
const findStudentInScope = async (req: AuthRequest) => {
  const where: any = { id: req.params.id, organizationId: req.user.organizationId };
  const globalRoles = ['superadmin', 'org_admin', 'ceo', 'general_manager'];
  if (!globalRoles.includes(req.user.role) && req.user.branchId) where.branchId = req.user.branchId;
  return prisma.student.findFirst({ where, select: { id: true, email: true, phone: true, admissionProgress: true } });
};

// @desc    Messages (email / SMS / WhatsApp) sent to this student
// @route   GET /api/v1/students/:id/communications
export const getStudentCommunications = asyncHandler(async (req: AuthRequest, res: Response) => {
  const student = await findStudentInScope(req);
  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }
  const digits = String(student.phone || '').replace(/\D/g, '').slice(-10);
  const recipients = [student.email, student.phone, digits].filter((v) => !!v && v.length >= 7 || (v || '').includes('@'));
  const logs = await prisma.communicationLog.findMany({
    where: {
      organizationId: req.user.organizationId,
      OR: [
        { recipient: { in: recipients as string[], mode: 'insensitive' } },
        ...(digits.length === 10 ? [{ recipient: { endsWith: digits } }] : [])
      ]
    },
    select: { id: true, type: true, subject: true, category: true, content: true, status: true, errorMessage: true, createdAt: true, sender: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
    take: 200
  });
  res.json({ success: true, data: logs.map(redactLog) });
});

const readStaffRemarks = (admissionProgress: any): any[] => {
  const list = admissionProgress && typeof admissionProgress === 'object' ? admissionProgress.staffRemarks : null;
  return Array.isArray(list) ? list : [];
};

// @desc    Staff remarks on a student: the internal notes plus remarks recorded by operations and finance
// @route   GET /api/v1/students/:id/remarks
export const getStudentRemarks = asyncHandler(async (req: AuthRequest, res: Response) => {
  const student = await findStudentInScope(req);
  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }
  const enrollments = await prisma.enrollment.findMany({
    where: { studentId: student.id },
    select: { id: true, departmentRemarks: true, financeRemarks: true, universityRemarks: true, updatedAt: true, program: { select: { name: true } } },
    orderBy: { createdAt: 'desc' }
  });
  const recorded = enrollments.flatMap((e) => ([
    e.departmentRemarks && { source: 'Operations', text: e.departmentRemarks, program: e.program?.name, at: e.updatedAt },
    e.financeRemarks && { source: 'Finance', text: e.financeRemarks, program: e.program?.name, at: e.updatedAt },
    e.universityRemarks && { source: 'University', text: e.universityRemarks, program: e.program?.name, at: e.updatedAt },
  ])).filter(Boolean);
  const notes = readStaffRemarks(student.admissionProgress).slice().reverse();
  res.json({ success: true, data: { notes, recorded } });
});

// @desc    Add an internal remark to a student
// @route   POST /api/v1/students/:id/remarks
export const addStudentRemark = asyncHandler(async (req: AuthRequest, res: Response) => {
  const text = String(req.body.text || '').trim();
  if (!text) {
    res.status(400).json({ success: false, message: 'Remark text is required' });
    return;
  }
  if (text.length > 2000) {
    res.status(400).json({ success: false, message: 'Remark is too long (max 2000 characters)' });
    return;
  }
  const student = await findStudentInScope(req);
  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }
  const progress: any = student.admissionProgress && typeof student.admissionProgress === 'object' ? student.admissionProgress : {};
  const note = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    text,
    authorId: req.user.id,
    authorName: req.user.name || req.user.email || req.user.role,
    authorRole: req.user.role,
    createdAt: new Date().toISOString()
  };
  await prisma.student.update({
    where: { id: student.id },
    data: { admissionProgress: { ...progress, staffRemarks: [...readStaffRemarks(progress), note] } }
  });
  res.status(201).json({ success: true, data: note });
});

// @desc    Delete a remark (its author, or an org admin)
// @route   DELETE /api/v1/students/:id/remarks/:remarkId
// Staff's own internal note, so the organization's delete-approval flow doesn't apply
export const deleteStudentRemark = asyncHandlerWithoutDeleteApproval(async (req: AuthRequest, res: Response) => {
  const student = await findStudentInScope(req);
  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }
  const progress: any = student.admissionProgress && typeof student.admissionProgress === 'object' ? student.admissionProgress : {};
  const notes = readStaffRemarks(progress);
  const target = notes.find((n: any) => n.id === req.params.remarkId);
  if (!target) {
    res.status(404).json({ success: false, message: 'Remark not found' });
    return;
  }
  if (target.authorId !== req.user.id && !['org_admin', 'superadmin'].includes(req.user.role)) {
    res.status(403).json({ success: false, message: 'Only the author or an admin can delete this remark' });
    return;
  }
  await prisma.student.update({
    where: { id: student.id },
    data: { admissionProgress: { ...progress, staffRemarks: notes.filter((n: any) => n.id !== req.params.remarkId) } }
  });
  res.json({ success: true });
});
