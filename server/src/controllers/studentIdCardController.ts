import type { Response } from 'express';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import type { StudentRequest } from '../access/studentGuard.js';
import { studentBranchWhere } from '../access/studentRules.js';
import { applyStudentScope } from './studentController.js';

const BLOCKED_STATUSES = ['dropout', 'dropped', 'inactive', 'rejected', 'suspended'];

/** Why this student cannot have a card, or null when they can. Enrollment need not be complete. */
const cardProblem = (student: any, university: any): string | null => {
  if (!university) return 'No university is set for this student';
  if (!university.idCardEnabled) return `ID cards are turned off for ${university.name}`;
  if (BLOCKED_STATUSES.includes(student.status)) return `The student is marked as ${student.status}`;
  if (!student.photo) return 'Photo not uploaded';
  if (student.admissionProgress?.photoStatus === 'rejected') return 'The photo was rejected. Upload a new one';
  return null;
};

/** Whether a balance is left, worked out the same way as the profile's Fees tab */
const hasFeeBalance = (student: any): boolean => {
  const payments: number[] = student.invoices.flatMap((i: any) => i.payments.map((p: any) => p.amount || 0));
  // Admission payments recorded only on the enrollment of the current program
  for (const e of student.enrollments) {
    if (!(e.initialPaymentAmount > 0) || ['dropped', 'rejected', 'cancelled'].includes(e.status)) continue;
    if (e.programId && e.programId !== student.programId) continue;
    if (payments.some((paid) => Math.abs(paid - e.initialPaymentAmount) < 0.01)) continue;
    payments.push(e.initialPaymentAmount);
  }

  const score = (f: any) =>
    (f.specialisation && f.specialisation === student.specialisation ? 2 : f.specialisation ? -2 : 0) +
    (f.sessionId && f.sessionId === student.sessionId ? 2 : f.sessionId ? -2 : 0) +
    (f.universityId && f.universityId === student.universityId ? 1 : 0);
  const fee = [...(student.program?.feeStructures || [])].sort((a, b) => score(b) - score(a))[0];
  const additional = Array.isArray(fee?.additionalFees) ? fee.additionalFees.reduce((sum: number, f: any) => sum + (Number(f?.amount) || 0), 0) : 0;
  const structureTotal = fee ? (fee.registrationFee || 0) + (fee.tuitionFee || 0) + (fee.examFee || 0) + additional : 0;
  const gross = structureTotal || student.paymentSchedules.reduce((sum: number, s: any) => sum + (s.amount || 0), 0);
  const total = Math.max(gross - (Number(student.discountAmount) || 0), 0);
  return total - payments.reduce((sum, paid) => sum + paid, 0) >= 0.01;
};

/** Gives the student the next number for their university and year, once */
const issueNumber = async (studentId: string, organizationId: string, universityCode: string) => {
  const prefix = `${universityCode}-${new Date().getFullYear()}-`;
  for (let attempt = 0; attempt < 5; attempt++) {
    const used = await prisma.student.findMany({
      where: { organizationId, idCardNo: { startsWith: prefix } },
      select: { idCardNo: true },
    });
    const last = used.reduce((max, s) => Math.max(max, Number(s.idCardNo!.slice(prefix.length)) || 0), 0);
    try {
      await prisma.student.updateMany({
        where: { id: studentId, idCardNo: null },
        data: { idCardNo: prefix + String(last + 1).padStart(4, '0'), idCardIssuedAt: new Date() },
      });
      break;
    } catch (error: any) {
      // Someone else took the number at the same moment
      if (error.code !== 'P2002' || attempt === 4) throw error;
    }
  }
  return prisma.student.findUniqueOrThrow({ where: { id: studentId }, select: { idCardNo: true, idCardIssuedAt: true } });
};

const universitySelect = { name: true, code: true, logo: true, address: true, contact: true, idCardEnabled: true };

export const getStudentIdCard = asyncHandler(async (req: StudentRequest, res: Response) => {
  const where: any = { id: req.params.id, organizationId: req.user.organizationId };
  await applyStudentScope(req, where);
  if (req.studentLimits) where.AND = [...(where.AND || []), studentBranchWhere(req.studentLimits.branchId)];

  const student = await prisma.student.findFirst({
    where,
    select: {
      id: true, name: true, status: true, photo: true, dob: true, phone: true, enrollmentNo: true,
      specialisation: true, admissionProgress: true, enrolledAt: true, admissionDate: true,
      idCardNo: true, idCardIssuedAt: true,
      university: { select: universitySelect },
      programId: true, sessionId: true, universityId: true, discountAmount: true,
      program: {
        select: {
          name: true, duration: true, university: { select: universitySelect },
          feeStructures: { select: { specialisation: true, sessionId: true, universityId: true, registrationFee: true, tuitionFee: true, examFee: true, additionalFees: true } },
        },
      },
      invoices: { select: { payments: { select: { amount: true } } } },
      paymentSchedules: { select: { amount: true } },
      session: { select: { name: true } },
      enrollments: { select: { status: true, enrolledAt: true, programId: true, initialPaymentAmount: true } },
    },
  });
  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }

  const university = student.university || student.program?.university;
  const reason = cardProblem(student, university);
  if (reason) {
    res.json({ success: true, data: { available: false, reason } });
    return;
  }

  const issued = student.idCardNo ? student : await issueNumber(student.id, req.user.organizationId, university!.code);
  const start = student.enrolledAt
    || student.enrollments.find((e) => e.enrolledAt)?.enrolledAt
    || student.admissionDate
    || issued.idCardIssuedAt!;
  // Program duration is in months
  const validUntil = new Date(start);
  if (student.program?.duration) validUntil.setMonth(validUntil.getMonth() + student.program.duration);

  res.json({
    success: true,
    data: {
      available: true,
      card: {
        cardNo: issued.idCardNo,
        feePending: hasFeeBalance(student),
        validUntil: student.program?.duration ? validUntil : null,
        university: { name: university!.name, logo: university!.logo, address: university!.address, contact: university!.contact },
        student: { name: student.name, photo: student.photo, dob: student.dob, phone: student.phone, enrollmentNo: student.enrollmentNo },
        program: { name: student.program?.name, specialisation: student.specialisation, session: student.session?.name, duration: student.program?.duration },
      },
    },
  });
});
