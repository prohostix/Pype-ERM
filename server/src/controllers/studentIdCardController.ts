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
      program: {
        select: {
          name: true, duration: true, university: { select: universitySelect },
        },
      },
      session: { select: { name: true } },
      enrollments: { select: { status: true, enrolledAt: true, programId: true } },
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
        validUntil: student.program?.duration ? validUntil : null,
        university: { name: university!.name, logo: university!.logo, address: university!.address, contact: university!.contact },
        student: { name: student.name, photo: student.photo, dob: student.dob, phone: student.phone, enrollmentNo: student.enrollmentNo },
        program: { name: student.program?.name, specialisation: student.specialisation, session: student.session?.name, duration: student.program?.duration },
      },
    },
  });
});
