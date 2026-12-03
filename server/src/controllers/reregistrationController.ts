import { Response } from 'express';
import prisma from '../lib/prisma.js';
import { Prisma } from '../generated/client/index.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { applyStudentScope } from './studentController.js';
import { studentBranchWhere } from '../access/studentRules.js';
import type { PageRequest } from '../access/pageGuard.js';

/**
 * Semester 1 is the admission itself. A student re-registers into semesters 2..N, one record each,
 * where N is the number of semesters on the program. A program without semesters has none to do.
 */
export const totalSemesters = (program: { hasSemesters?: boolean | null; semesters?: unknown } | null | undefined): number =>
  program?.hasSemesters && Array.isArray(program.semesters) ? program.semesters.length : 0;

/** The lowest semester (2..total) not yet registered, or null when every one is done. */
export const nextDueSemester = (total: number, done: number[]): number | null => {
  for (let n = 2; n <= total; n++) if (!done.includes(n)) return n;
  return null;
};

/**
 * Ids of active, ongoing students who still have a semester to re-register into.
 * One light query, shared by the list, the dashboard count and the report.
 */
export const reregEligibleIds = async (organizationId: string): Promise<string[]> => {
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT s."id" FROM "Student" s
    JOIN "Program" p ON p."id" = s."programId"
    WHERE s."organizationId" = ${organizationId}
      AND s."status" = 'active' AND s."isPrevious" = false
      AND p."hasSemesters" = true
      AND jsonb_array_length(p."semesters") > 1 + (
        SELECT COUNT(*) FROM "StudentReregistration" r WHERE r."studentId" = s."id" AND r."semester" >= 2
      )`);
  return rows.map((r) => r.id);
};

const scopedWhere = async (req: PageRequest): Promise<any> => {
  const where: any = { organizationId: req.user.organizationId };
  await applyStudentScope({ user: req.user, query: {} }, where);
  if (req.ownBranchOnly) {
    if (!where.AND) where.AND = [];
    where.AND.push(studentBranchWhere(req.user.branchId));
  }
  return where;
};

const searchWhere = (q: string) => ({
  OR: [
    { name: { contains: q, mode: 'insensitive' } },
    { email: { contains: q, mode: 'insensitive' } },
    { enrollmentNo: { contains: q, mode: 'insensitive' } },
    { program: { name: { contains: q, mode: 'insensitive' } } },
  ],
});

const studentSelect = {
  id: true,
  name: true,
  enrollmentNo: true,
  center: { select: { name: true } },
  program: { select: { id: true, name: true, hasSemesters: true, semesters: true, university: { select: { name: true } } } },
};

/** GET /operations/reregistrations?tab=pending|completed&page&limit&search&centerId&programId */
export const listReregistrations = asyncHandler(async (req: PageRequest, res: Response) => {
  const tab = req.query.tab === 'completed' ? 'completed' : 'pending';
  const page = Math.max(1, parseInt(String(req.query.page), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit), 10) || 10));
  const search = String(req.query.search || '').trim();
  const organizationId = req.user.organizationId;

  const base = await scopedWhere(req);
  const filters: any[] = [];
  if (search) filters.push(searchWhere(search));
  if (req.query.centerId) filters.push({ centerId: String(req.query.centerId) });
  if (req.query.programId) filters.push({ programId: String(req.query.programId) });
  const studentWhere = { ...base, AND: [...(base.AND || []), ...filters] };

  const eligible = await reregEligibleIds(organizationId);
  const pendingWhere = { ...studentWhere, id: { in: eligible } };
  const completedWhere = { student: studentWhere, semester: { gte: 2 } };

  // Tab totals follow the same filters as the list, so they stay in step with it
  const [pendingTotal, completedTotal] = await Promise.all([
    prisma.student.count({ where: pendingWhere }),
    prisma.studentReregistration.count({ where: completedWhere }),
  ]);

  let rows: any[];
  if (tab === 'pending') {
    const students = await prisma.student.findMany({
      where: pendingWhere,
      select: { ...studentSelect, reregistrations: { select: { semester: true } } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    });
    rows = students.map((s) => {
      const total = totalSemesters(s.program);
      const done = s.reregistrations.map((r) => r.semester);
      const next = nextDueSemester(total, done);
      return {
        id: s.id, name: s.name, enrollmentNo: s.enrollmentNo,
        center: s.center?.name || null, program: s.program?.name || null, university: s.program?.university?.name || null,
        totalSemesters: total, registered: done.filter((n) => n >= 2).sort((a, b) => a - b),
        nextSemester: next, currentSemester: next ? next - 1 : total,
      };
    });
  } else {
    const records = await prisma.studentReregistration.findMany({
      where: completedWhere,
      select: { id: true, semester: true, completedAt: true, student: { select: studentSelect } },
      orderBy: [{ completedAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    });
    rows = records.map((r) => ({
      id: r.id, studentId: r.student.id, name: r.student.name, enrollmentNo: r.student.enrollmentNo,
      center: r.student.center?.name || null, program: r.student.program?.name || null, university: r.student.program?.university?.name || null,
      totalSemesters: totalSemesters(r.student.program), semester: r.semester, completedAt: r.completedAt,
    }));
  }

  const [centers, programs] = await Promise.all([
    prisma.studyCenter.findMany({ where: { organizationId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.program.findMany({ where: { organizationId, hasSemesters: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);

  res.json({
    success: true, data: rows, total: tab === 'pending' ? pendingTotal : completedTotal, page, limit,
    counts: { pending: pendingTotal, completed: completedTotal }, filters: { centers, programs },
  });
});

/** POST /operations/reregistrations { studentId, semester? } records one semester for a student. */
export const completeReregistration = asyncHandler(async (req: PageRequest, res: Response) => {
  const { studentId } = req.body || {};
  if (!studentId || typeof studentId !== 'string') {
    res.status(400).json({ success: false, message: 'studentId is required' });
    return;
  }
  const base = await scopedWhere(req);
  const student = await prisma.student.findFirst({
    where: { ...base, id: studentId },
    select: {
      status: true, isPrevious: true,
      program: { select: { hasSemesters: true, semesters: true } },
      reregistrations: { select: { semester: true } },
    },
  });
  if (!student) {
    res.status(404).json({ success: false, message: 'Student not found' });
    return;
  }
  if (student.status !== 'active' || student.isPrevious) {
    res.status(400).json({ success: false, message: 'Only active, ongoing students can re-register' });
    return;
  }
  const total = totalSemesters(student.program);
  const done = student.reregistrations.map((r) => r.semester);
  const semester = req.body.semester === undefined ? nextDueSemester(total, done) : Number(req.body.semester);
  if (!semester || !Number.isInteger(semester) || semester < 2 || semester > total) {
    res.status(400).json({ success: false, message: total ? `Semester must be between 2 and ${total}` : 'This program has no semesters to re-register into' });
    return;
  }
  if (done.includes(semester)) {
    res.status(409).json({ success: false, message: `Semester ${semester} is already registered` });
    return;
  }
  try {
    const record = await prisma.studentReregistration.create({
      data: { organizationId: req.user.organizationId, studentId, semester, completedBy: req.user.id },
    });
    res.status(201).json({ success: true, data: record });
  } catch (e: any) {
    // A second click, or another person, got there first
    if (e?.code === 'P2002') {
      res.status(409).json({ success: false, message: `Semester ${semester} is already registered` });
      return;
    }
    throw e;
  }
});
