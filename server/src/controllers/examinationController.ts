// Online examinations set up by Operations: subjects, exams, timetable papers, questions and candidates.
import { Response } from 'express';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import type { PageRequest } from '../access/pageGuard.js';
import { studentBranchWhere } from '../access/studentRules.js';
import { totalSemesters } from './reregistrationController.js';
import { loadResults, marksheetData, papersOfExam, paperClosed } from '../utils/examReport.js';
import { sendMarksheet } from '../utils/examMarksheet.js';

const MAX_OPTIONS = 6;
const MAX_IMPORT = 200;

const orgId = (req: PageRequest): string => req.user.organizationId!;
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const fail = (res: Response, status: number, message: string) => { res.status(status).json({ success: false, message }); };

const paging = (req: PageRequest) => {
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10));
  return { page, limit, skip: (page - 1) * limit, take: limit };
};

/** Someone given this page works with the students of their own branch */
const branchStudents = (req: PageRequest) =>
  (req.ownBranchOnly && req.user.branchId ? studentBranchWhere(req.user.branchId) : {});

/** The program and semester a subject or exam is for, or why the pair is not valid. */
const programAndSemester = async (req: PageRequest, programId: unknown, semester: unknown) => {
  const program = await prisma.program.findFirst({
    where: { id: text(programId), organizationId: orgId(req) },
    select: { id: true, universityId: true, hasSemesters: true, semesters: true },
  });
  if (!program) return { error: 'Choose a program' } as const;
  const total = totalSemesters(program);
  const number = total ? Number(semester) : 0;
  if (total && (!Number.isInteger(number) || number < 1 || number > total)) return { error: `Semester must be between 1 and ${total}` } as const;
  return { program, semester: number } as const;
};

/** Programs and universities for the filters and forms. */
export const getExamOptions = asyncHandler(async (req: PageRequest, res: Response) => {
  const [universities, programs] = await Promise.all([
    prisma.university.findMany({ where: { organizationId: orgId(req), status: 'active' }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.program.findMany({
      where: { organizationId: orgId(req), status: 'active' },
      select: { id: true, name: true, universityId: true, hasSemesters: true, semesters: true },
      orderBy: { name: 'asc' },
    }),
  ]);
  res.json({
    success: true,
    universities,
    programs: programs.map((p) => ({ id: p.id, name: p.name, universityId: p.universityId, totalSemesters: totalSemesters(p) })),
  });
});

// ---------------------------------------------------------------- Subjects

export const getSubjects = asyncHandler(async (req: PageRequest, res: Response) => {
  const { page, limit, skip, take } = paging(req);
  const search = text(req.query.search);
  const contains = { contains: search, mode: 'insensitive' as const };
  const where: any = {
    organizationId: orgId(req),
    ...(text(req.query.programId) && { programId: text(req.query.programId) }),
    ...(text(req.query.universityId) && { program: { universityId: text(req.query.universityId) } }),
    ...(req.query.semester && { semester: Number(req.query.semester) }),
    ...(search && { OR: [{ name: contains }, { code: contains }] }),
  };
  const [data, total] = await Promise.all([
    prisma.subject.findMany({
      where,
      select: { id: true, name: true, code: true, semester: true, programId: true, program: { select: { name: true, university: { select: { name: true } } } } },
      orderBy: [{ programId: 'asc' }, { semester: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      skip,
      take,
    }),
    prisma.subject.count({ where }),
  ]);
  res.json({ success: true, data, total, page, limit });
});

/** Another subject of the program already uses the code. */
const codeTaken = async (programId: string, code: string, exceptId?: string) =>
  Boolean(await prisma.subject.findFirst({
    where: { programId, code: { equals: code, mode: 'insensitive' }, ...(exceptId && { id: { not: exceptId } }) },
    select: { id: true },
  }));

export const createSubject = asyncHandler(async (req: PageRequest, res: Response) => {
  const name = text(req.body.name);
  const code = text(req.body.code).toUpperCase();
  if (!name || !code) return fail(res, 400, 'Subject name and code are required');
  const target = await programAndSemester(req, req.body.programId, req.body.semester);
  if ('error' in target) return fail(res, 400, target.error!);
  if (await codeTaken(target.program.id, code)) return fail(res, 409, `Subject code ${code} is already used in this program`);
  const data = await prisma.subject.create({
    data: { organizationId: orgId(req), programId: target.program.id, semester: target.semester, name, code },
    select: { id: true },
  });
  res.status(201).json({ success: true, data });
});

export const updateSubject = asyncHandler(async (req: PageRequest, res: Response) => {
  const subject = await prisma.subject.findFirst({ where: { id: req.params.id, organizationId: orgId(req) }, select: { id: true, programId: true } });
  if (!subject) return fail(res, 404, 'Subject not found');
  const name = text(req.body.name);
  const code = text(req.body.code).toUpperCase();
  if (!name || !code) return fail(res, 400, 'Subject name and code are required');
  if (await codeTaken(subject.programId, code, subject.id)) return fail(res, 409, `Subject code ${code} is already used in this program`);
  // Program and semester stay as they are: exams already refer to the subject
  await prisma.subject.update({ where: { id: subject.id }, data: { name, code } });
  res.json({ success: true });
});

export const deleteSubject = asyncHandler(async (req: PageRequest, res: Response) => {
  const subject = await prisma.subject.findFirst({
    where: { id: req.params.id, organizationId: orgId(req) },
    select: { id: true, _count: { select: { papers: true } } },
  });
  if (!subject) return fail(res, 404, 'Subject not found');
  if (subject._count.papers) return fail(res, 409, 'This subject is used in an exam, so it cannot be deleted');
  await prisma.subject.delete({ where: { id: subject.id } });
  res.json({ success: true });
});

// ---------------------------------------------------------------- Exams

export const getExams = asyncHandler(async (req: PageRequest, res: Response) => {
  const { page, limit, skip, take } = paging(req);
  const search = text(req.query.search);
  const where: any = {
    organizationId: orgId(req),
    ...(text(req.query.universityId) && { universityId: text(req.query.universityId) }),
    ...(text(req.query.programId) && { programId: text(req.query.programId) }),
    ...(req.query.status === 'draft' && { status: 'draft' }),
    ...(req.query.status === 'scheduled' && { status: 'scheduled', publishedAt: null }),
    ...(req.query.status === 'published' && { publishedAt: { not: null } }),
    ...(search && { title: { contains: search, mode: 'insensitive' } }),
  };
  const [data, total] = await Promise.all([
    prisma.exam.findMany({
      where,
      select: {
        id: true, title: true, semester: true, status: true, publishedAt: true,
        university: { select: { name: true } },
        program: { select: { name: true } },
        _count: { select: { papers: true, candidates: { where: { removed: false } } } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take,
    }),
    prisma.exam.count({ where }),
  ]);
  res.json({ success: true, data, total, page, limit });
});

/** One exam with its timetable and how many marks each paper has questions for. */
export const getExam = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await prisma.exam.findFirst({
    where: { id: req.params.id, organizationId: orgId(req) },
    select: {
      id: true, title: true, semester: true, status: true, programId: true, publishedAt: true,
      university: { select: { name: true } },
      program: { select: { name: true } },
      papers: {
        select: {
          id: true, subjectId: true, startsAt: true, durationMinutes: true, maxMarks: true, passMarks: true, internalMaxMarks: true,
          subject: { select: { name: true, code: true } },
          _count: { select: { questions: true } },
        },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      },
    },
  });
  if (!exam) return fail(res, 404, 'Exam not found');
  const [marks, candidates, subjects] = await Promise.all([
    prisma.examQuestion.groupBy({ by: ['paperId'], where: { paperId: { in: exam.papers.map((p) => p.id) } }, _sum: { marks: true } }),
    prisma.examCandidate.count({ where: { examId: exam.id, removed: false, student: branchStudents(req) } }),
    prisma.subject.findMany({
      where: { organizationId: orgId(req), programId: exam.programId, semester: exam.semester },
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' },
    }),
  ]);
  const marksOf = new Map(marks.map((m) => [m.paperId, m._sum.marks || 0]));
  res.json({
    success: true,
    data: { ...exam, candidates, subjects, papers: exam.papers.map((p) => ({ ...p, questionMarks: marksOf.get(p.id) || 0 })) },
  });
});

export const createExam = asyncHandler(async (req: PageRequest, res: Response) => {
  const title = text(req.body.title);
  if (!title) return fail(res, 400, 'Enter the exam title');
  const target = await programAndSemester(req, req.body.programId, req.body.semester);
  if ('error' in target) return fail(res, 400, target.error!);
  const exam = await prisma.exam.create({
    data: {
      organizationId: orgId(req), universityId: target.program.universityId, programId: target.program.id,
      semester: target.semester, title, createdBy: req.user.id,
    },
    select: { id: true, programId: true, semester: true },
  });
  const added = await addEligible(exam, orgId(req));
  res.status(201).json({ success: true, data: { id: exam.id }, added });
});

/** The exam, only while it can still be changed. Answers the request when it cannot. */
const draftExam = async (req: PageRequest, res: Response) => {
  const exam = await prisma.exam.findFirst({
    where: { id: req.params.id, organizationId: orgId(req) },
    select: { id: true, status: true, programId: true, semester: true },
  });
  if (!exam) { fail(res, 404, 'Exam not found'); return null; }
  if (exam.status !== 'draft') { fail(res, 409, 'This exam is scheduled. Move it back to draft to change it.'); return null; }
  return exam;
};

export const updateExam = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await draftExam(req, res);
  if (!exam) return;
  const title = text(req.body.title);
  if (!title) return fail(res, 400, 'Enter the exam title');
  await prisma.exam.update({ where: { id: exam.id }, data: { title } });
  res.json({ success: true });
});

export const deleteExam = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await draftExam(req, res);
  if (!exam) return;
  await prisma.exam.delete({ where: { id: exam.id } });
  res.json({ success: true });
});

/** Why the timetable is not ready for students; null when it is. */
const notReady = async (examId: string): Promise<string | null> => {
  const papers = await prisma.examPaper.findMany({
    where: { examId },
    select: { id: true, startsAt: true, durationMinutes: true, maxMarks: true, subject: { select: { name: true } } },
    orderBy: { startsAt: 'asc' },
  });
  if (!papers.length) return 'Add at least one subject to the timetable';
  const marks = await prisma.examQuestion.groupBy({ by: ['paperId'], where: { paperId: { in: papers.map((p) => p.id) } }, _sum: { marks: true } });
  const marksOf = new Map(marks.map((m) => [m.paperId, m._sum.marks || 0]));
  let previousEnd = Date.now();
  for (const [index, paper] of papers.entries()) {
    const has = marksOf.get(paper.id) || 0;
    if (Math.abs(has - paper.maxMarks) > 0.001) return `${paper.subject.name}: questions add up to ${has} marks, but the paper is out of ${paper.maxMarks}`;
    if (paper.startsAt.getTime() < previousEnd) {
      return index === 0 ? `${paper.subject.name}: the start time has passed` : `${paper.subject.name}: its time overlaps the previous paper`;
    }
    previousEnd = paper.startsAt.getTime() + paper.durationMinutes * 60_000;
  }
  return null;
};

/** PATCH /:id/status { status: 'draft' | 'scheduled' } */
export const setExamStatus = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await prisma.exam.findFirst({ where: { id: req.params.id, organizationId: orgId(req) }, select: { id: true, status: true } });
  if (!exam) return fail(res, 404, 'Exam not found');
  const status = req.body.status;
  if (status === 'scheduled') {
    const problem = await notReady(exam.id);
    if (problem) return fail(res, 400, problem);
    if (!(await prisma.examCandidate.count({ where: { examId: exam.id, removed: false } }))) return fail(res, 400, 'No students are listed for this exam');
  } else if (status === 'draft') {
    const started = await prisma.examPaper.findFirst({ where: { examId: exam.id, startsAt: { lte: new Date() } }, select: { id: true } });
    if (exam.status === 'scheduled' && started) return fail(res, 409, 'A paper has already started, so the exam cannot go back to draft');
  } else {
    return fail(res, 400, 'Unknown status');
  }
  await prisma.exam.update({ where: { id: exam.id }, data: { status } });
  res.json({ success: true });
});

// ---------------------------------------------------------------- Timetable

const paperValues = async (req: PageRequest, exam: { programId: string; semester: number }) => {
  const startsAt = new Date(text(req.body.startsAt));
  const durationMinutes = Number(req.body.durationMinutes);
  const maxMarks = Number(req.body.maxMarks);
  const passMarks = Number(req.body.passMarks);
  const internalMaxMarks = Number(req.body.internalMaxMarks || 0);
  if (Number.isNaN(startsAt.getTime())) return { error: 'Choose the date and start time' } as const;
  if (!Number.isInteger(durationMinutes) || durationMinutes < 5 || durationMinutes > 600) return { error: 'Duration must be 5 to 600 minutes' } as const;
  if (!(maxMarks > 0)) return { error: 'Maximum marks must be more than 0' } as const;
  if (!(passMarks >= 0 && passMarks <= maxMarks)) return { error: 'Pass mark must be between 0 and the maximum marks' } as const;
  if (!(internalMaxMarks >= 0)) return { error: 'Internal maximum marks cannot be negative' } as const;
  const subject = await prisma.subject.findFirst({
    where: { id: text(req.body.subjectId), organizationId: orgId(req), programId: exam.programId, semester: exam.semester },
    select: { id: true },
  });
  if (!subject) return { error: 'Choose a subject of this program and semester' } as const;
  return { data: { subjectId: subject.id, startsAt, durationMinutes, maxMarks, passMarks, internalMaxMarks } } as const;
};

const subjectUsed = async (examId: string, subjectId: string, exceptPaperId?: string) =>
  Boolean(await prisma.examPaper.findFirst({
    where: { examId, subjectId, ...(exceptPaperId && { id: { not: exceptPaperId } }) },
    select: { id: true },
  }));

export const createPaper = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await draftExam(req, res);
  if (!exam) return;
  const values = await paperValues(req, exam);
  if ('error' in values) return fail(res, 400, values.error!);
  if (await subjectUsed(exam.id, values.data.subjectId)) return fail(res, 409, 'This subject is already in the timetable');
  const data = await prisma.examPaper.create({ data: { examId: exam.id, ...values.data }, select: { id: true } });
  res.status(201).json({ success: true, data });
});

export const updatePaper = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await draftExam(req, res);
  if (!exam) return;
  const paper = await prisma.examPaper.findFirst({ where: { id: req.params.paperId, examId: exam.id }, select: { id: true } });
  if (!paper) return fail(res, 404, 'Paper not found');
  const values = await paperValues(req, exam);
  if ('error' in values) return fail(res, 400, values.error!);
  if (await subjectUsed(exam.id, values.data.subjectId, paper.id)) return fail(res, 409, 'This subject is already in the timetable');
  await prisma.examPaper.update({ where: { id: paper.id }, data: values.data });
  res.json({ success: true });
});

export const deletePaper = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await draftExam(req, res);
  if (!exam) return;
  const removed = await prisma.examPaper.deleteMany({ where: { id: req.params.paperId, examId: exam.id } });
  if (!removed.count) return fail(res, 404, 'Paper not found');
  res.json({ success: true });
});

// ---------------------------------------------------------------- Questions

const questionValues = (body: any) => {
  const questionText = text(body?.questionText);
  const options = (Array.isArray(body?.options) ? body.options : []).map((o: unknown) => String(o ?? '').trim());
  const correctIndex = Number(body?.correctIndex);
  const marks = Number(body?.marks ?? 1);
  if (!questionText) return { error: 'Enter the question' } as const;
  if (options.length < 2 || options.length > MAX_OPTIONS || options.some((o: string) => !o)) return { error: `Give 2 to ${MAX_OPTIONS} options, with none empty` } as const;
  if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) return { error: 'Mark which option is correct' } as const;
  if (!(marks > 0)) return { error: 'Marks must be more than 0' } as const;
  return { data: { questionText, options, correctIndex, marks } } as const;
};

const paperOfExam = (req: PageRequest) =>
  prisma.examPaper.findFirst({
    where: { id: req.params.paperId, examId: req.params.id, exam: { organizationId: orgId(req) } },
    select: { id: true },
  });

export const getQuestions = asyncHandler(async (req: PageRequest, res: Response) => {
  const paper = await paperOfExam(req);
  if (!paper) return fail(res, 404, 'Paper not found');
  const { page, limit, skip, take } = paging(req);
  const [data, sum] = await Promise.all([
    prisma.examQuestion.findMany({
      where: { paperId: paper.id },
      select: { id: true, questionText: true, options: true, correctIndex: true, marks: true },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      skip,
      take,
    }),
    prisma.examQuestion.aggregate({ where: { paperId: paper.id }, _sum: { marks: true }, _count: true }),
  ]);
  res.json({ success: true, data, total: sum._count, totalMarks: sum._sum.marks || 0, page, limit });
});

const nextOrder = async (paperId: string) =>
  ((await prisma.examQuestion.aggregate({ where: { paperId }, _max: { order: true } }))._max.order || 0) + 1;

/** POST .../questions takes one question, or { questions: [...] } from an Excel upload. */
export const createQuestions = asyncHandler(async (req: PageRequest, res: Response) => {
  if (!(await draftExam(req, res))) return;
  const paper = await paperOfExam(req);
  if (!paper) return fail(res, 404, 'Paper not found');
  const rows: unknown[] = Array.isArray(req.body.questions) ? req.body.questions : [req.body];
  if (!rows.length || rows.length > MAX_IMPORT) return fail(res, 400, `Upload 1 to ${MAX_IMPORT} questions at a time`);
  const checked = rows.map(questionValues);
  // All or nothing, so a corrected file can be uploaded again without duplicates
  const bad = checked.findIndex((c) => 'error' in c);
  if (bad >= 0) return fail(res, 400, `${rows.length > 1 ? `Question ${bad + 1}: ` : ''}${checked[bad].error}`);
  const start = await nextOrder(paper.id);
  await prisma.examQuestion.createMany({ data: checked.map((c, i) => ({ paperId: paper.id, order: start + i, ...c.data! })) });
  res.status(201).json({ success: true, added: checked.length });
});

export const updateQuestion = asyncHandler(async (req: PageRequest, res: Response) => {
  if (!(await draftExam(req, res))) return;
  const paper = await paperOfExam(req);
  if (!paper) return fail(res, 404, 'Paper not found');
  const values = questionValues(req.body);
  if ('error' in values) return fail(res, 400, values.error!);
  const changed = await prisma.examQuestion.updateMany({ where: { id: req.params.questionId, paperId: paper.id }, data: values.data });
  if (!changed.count) return fail(res, 404, 'Question not found');
  res.json({ success: true });
});

export const deleteQuestion = asyncHandler(async (req: PageRequest, res: Response) => {
  if (!(await draftExam(req, res))) return;
  const paper = await paperOfExam(req);
  if (!paper) return fail(res, 404, 'Paper not found');
  const removed = await prisma.examQuestion.deleteMany({ where: { id: req.params.questionId, paperId: paper.id } });
  if (!removed.count) return fail(res, 404, 'Question not found');
  res.json({ success: true });
});

// ---------------------------------------------------------------- Candidates

/**
 * Active students of the program who are in this semester: re-registered into it and into none later.
 * A student with no re-registration counts as being in semester 1.
 */
const eligibleWhere = (exam: { programId: string; semester: number }, organizationId: string) => ({
  organizationId,
  programId: exam.programId,
  status: 'active',
  AND: [
    ...(exam.semester >= 2 ? [{ reregistrations: { some: { semester: exam.semester } } }] : []),
    ...(exam.semester >= 1 ? [{ reregistrations: { none: { semester: { gt: exam.semester } } } }] : []),
  ],
});

/** Adds eligible students who are not listed yet; those removed earlier stay removed. */
const addEligible = async (exam: { id: string; programId: string; semester: number }, organizationId: string): Promise<number> => {
  const students = await prisma.student.findMany({ where: eligibleWhere(exam, organizationId), select: { id: true } });
  if (!students.length) return 0;
  const { count } = await prisma.examCandidate.createMany({
    data: students.map((s) => ({ examId: exam.id, studentId: s.id })),
    skipDuplicates: true,
  });
  return count;
};

const examOfOrg = (req: PageRequest) =>
  prisma.exam.findFirst({ where: { id: req.params.id, organizationId: orgId(req) }, select: { id: true, programId: true, semester: true, publishedAt: true } });

const PUBLISHED = 'The results are published. Unpublish them to make changes.';

const studentSearch = (search: string) => {
  const contains = { contains: search, mode: 'insensitive' as const };
  return search ? { OR: [{ name: contains }, { enrollmentNo: contains }] } : {};
};

export const getCandidates = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await examOfOrg(req);
  if (!exam) return fail(res, 404, 'Exam not found');
  const { page, limit, skip, take } = paging(req);
  const scope = { examId: exam.id, student: branchStudents(req) };
  const where: any = {
    examId: exam.id,
    removed: req.query.removed === 'true',
    student: { AND: [branchStudents(req), studentSearch(text(req.query.search))] },
  };
  const [data, total, listed, removed] = await Promise.all([
    prisma.examCandidate.findMany({
      where,
      select: { id: true, removed: true, student: { select: { name: true, enrollmentNo: true, center: { select: { name: true } } } } },
      orderBy: [{ student: { name: 'asc' } }, { id: 'asc' }],
      skip,
      take,
    }),
    prisma.examCandidate.count({ where }),
    prisma.examCandidate.count({ where: { ...scope, removed: false } }),
    prisma.examCandidate.count({ where: { ...scope, removed: true } }),
  ]);
  res.json({ success: true, data, total, page, limit, counts: { listed, removed } });
});

/** Students of the program who are not on the list, to add one by hand. */
export const findStudentsToAdd = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await examOfOrg(req);
  if (!exam) return fail(res, 404, 'Exam not found');
  const search = text(req.query.search);
  if (search.length < 2) return void res.json({ success: true, data: [] });
  const data = await prisma.student.findMany({
    where: {
      organizationId: orgId(req), programId: exam.programId, status: 'active',
      examCandidacies: { none: { examId: exam.id } },
      AND: [branchStudents(req), studentSearch(search)],
    },
    select: { id: true, name: true, enrollmentNo: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    take: 8,
  });
  res.json({ success: true, data });
});

/** POST /:id/candidates { studentId } adds one; with no studentId, adds everyone newly eligible. */
export const addCandidates = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await examOfOrg(req);
  if (!exam) return fail(res, 404, 'Exam not found');
  if (exam.publishedAt) return fail(res, 409, PUBLISHED);
  const studentId = text(req.body.studentId);
  if (!studentId) return void res.json({ success: true, added: await addEligible(exam, orgId(req)) });
  const student = await prisma.student.findFirst({
    where: { id: studentId, organizationId: orgId(req), programId: exam.programId, status: 'active', ...branchStudents(req) },
    select: { id: true },
  });
  if (!student) return fail(res, 404, 'Student not found in this program');
  await prisma.examCandidate.upsert({
    where: { examId_studentId: { examId: exam.id, studentId } },
    create: { examId: exam.id, studentId },
    update: { removed: false },
  });
  res.json({ success: true, added: 1 });
});

/** PATCH /:id/candidates/:candidateId { removed } */
export const setCandidateRemoved = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await examOfOrg(req);
  if (!exam) return fail(res, 404, 'Exam not found');
  if (exam.publishedAt) return fail(res, 409, PUBLISHED);
  const changed = await prisma.examCandidate.updateMany({
    where: { id: req.params.candidateId, examId: exam.id, student: branchStudents(req) },
    data: { removed: req.body.removed === true },
  });
  if (!changed.count) return fail(res, 404, 'Student not found on this exam');
  res.json({ success: true });
});

// ---------------------------------------------------------------- Mark list and publishing

const resultExam = (req: PageRequest) =>
  prisma.exam.findFirst({
    where: { id: req.params.id, organizationId: orgId(req) },
    select: { id: true, status: true, publishedAt: true, title: true },
  });

const candidateStudent = { select: { id: true, name: true, enrollmentNo: true, center: { select: { name: true } } } };

const listedCandidates = (req: PageRequest, examId: string) =>
  ({ examId, removed: false, student: branchStudents(req) });

/** Results of everyone on the exam, for the counts, the export and the publishing check. */
const allResults = async (req: PageRequest, examId: string) => {
  const [papers, candidates] = await Promise.all([
    papersOfExam(examId),
    prisma.examCandidate.findMany({ where: listedCandidates(req, examId), select: { student: candidateStudent }, orderBy: [{ student: { name: 'asc' } }, { id: 'asc' }] }),
  ]);
  const students = candidates.map((c) => c.student);
  const results = await loadResults(orgId(req), papers, students.map((s) => s.id));
  return { papers, rows: students.map((student) => ({ student, ...results.get(student.id)! })) };
};

const summarise = (rows: Awaited<ReturnType<typeof allResults>>['rows']) => ({
  students: rows.length,
  passed: rows.filter((r) => r.result === 'pass').length,
  failed: rows.filter((r) => r.result === 'fail').length,
  absent: rows.filter((r) => r.result === 'absent').length,
  warned: rows.filter((r) => r.subjects.some((s) => s.warnings > 0)).length,
  missingInternal: rows.reduce((n, r) => n + r.subjects.filter((s) => s.internalMissing && !s.absent).length, 0),
});

export const getMarkList = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await resultExam(req);
  if (!exam) return fail(res, 404, 'Exam not found');
  const { page, limit, skip, take } = paging(req);
  const where: any = {
    examId: exam.id,
    removed: false,
    student: {
      AND: [
        branchStudents(req),
        studentSearch(text(req.query.search)),
        ...(req.query.warned === 'true' ? [{ examAttempts: { some: { warnings: { gt: 0 }, paper: { examId: exam.id } } } }] : []),
      ],
    },
  };
  const papers = await papersOfExam(exam.id);
  const [candidates, total] = await Promise.all([
    prisma.examCandidate.findMany({ where, select: { id: true, student: candidateStudent }, orderBy: [{ student: { name: 'asc' } }, { id: 'asc' }], skip, take }),
    prisma.examCandidate.count({ where }),
  ]);
  const results = await loadResults(orgId(req), papers, candidates.map((c) => c.student.id));
  res.json({
    success: true,
    data: candidates.map((c) => ({ candidateId: c.id, student: c.student, ...results.get(c.student.id)! })),
    total, page, limit,
    publishedAt: exam.publishedAt,
    closed: papers.length > 0 && papers.every(paperClosed),
    // Counting reads every result, so it is only done with the first page
    ...(page === 1 && { summary: summarise((await allResults(req, exam.id)).rows) }),
  });
});

/** The whole mark list for a spreadsheet. */
export const exportMarkList = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await resultExam(req);
  if (!exam) return fail(res, 404, 'Exam not found');
  const { papers, rows } = await allResults(req, exam.id);
  res.json({ success: true, title: exam.title, subjects: papers.map((p) => ({ paperId: p.id, code: p.subject.code })), data: rows });
});

/** PUT /:id/marks { studentId, paperId, examMarks, internalMarks, reason } — a blank mark means automatic. */
export const correctMarks = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await resultExam(req);
  if (!exam) return fail(res, 404, 'Exam not found');
  if (exam.publishedAt) return fail(res, 409, PUBLISHED);
  const studentId = text(req.body.studentId);
  const paper = await prisma.examPaper.findFirst({
    where: { id: text(req.body.paperId), examId: exam.id },
    select: { id: true, startsAt: true, durationMinutes: true, maxMarks: true, internalMaxMarks: true },
  });
  if (!paper) return fail(res, 404, 'Paper not found');
  if (!paperClosed(paper)) return fail(res, 409, 'Marks can be changed once the paper is over');
  const listed = await prisma.examCandidate.findFirst({ where: { ...listedCandidates(req, exam.id), studentId }, select: { id: true } });
  if (!listed) return fail(res, 404, 'Student not found on this exam');
  const reason = text(req.body.reason);
  if (!reason) return fail(res, 400, 'Give the reason for the change');
  const mark = (value: unknown) => (value === null || value === undefined || value === '' ? null : Number(value));
  const examMarks = mark(req.body.examMarks);
  const internalMarks = mark(req.body.internalMarks);
  if (examMarks !== null && !(examMarks >= 0 && examMarks <= paper.maxMarks)) return fail(res, 400, `Exam marks must be between 0 and ${paper.maxMarks}`);
  if (internalMarks !== null && !(internalMarks >= 0 && internalMarks <= paper.internalMaxMarks)) return fail(res, 400, `Internal marks must be between 0 and ${paper.internalMaxMarks}`);
  await prisma.examMarkChange.create({
    data: { paperId: paper.id, studentId, examMarks, internalMarks, reason, changedBy: req.user.id, changedByName: req.user.name || req.user.email },
  });
  res.json({ success: true });
});

/** GET /:id/marks/history?studentId= : who changed this student's marks, and why. */
export const markHistory = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await resultExam(req);
  if (!exam) return fail(res, 404, 'Exam not found');
  const { page, limit, skip, take } = paging(req);
  const where = { studentId: text(req.query.studentId), paper: { examId: exam.id }, student: branchStudents(req) };
  const [data, total] = await Promise.all([
    prisma.examMarkChange.findMany({
      where,
      select: { id: true, examMarks: true, internalMarks: true, reason: true, changedByName: true, createdAt: true, paper: { select: { subject: { select: { code: true } } } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip, take,
    }),
    prisma.examMarkChange.count({ where }),
  ]);
  res.json({ success: true, data, total, page, limit });
});

/** PATCH /:id/publish { published } shows the results to students, or hides them again. */
export const setPublished = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await resultExam(req);
  if (!exam) return fail(res, 404, 'Exam not found');
  // Publishing shows every student their result, so it needs the whole exam, not one branch
  if (req.ownBranchOnly) return fail(res, 403, 'Only someone with access to all students can publish or unpublish results');
  if (req.body.published !== true) {
    await prisma.exam.update({ where: { id: exam.id }, data: { publishedAt: null } });
    return void res.json({ success: true });
  }
  if (exam.status !== 'scheduled') return fail(res, 409, 'Schedule the exam first');
  const papers = await papersOfExam(exam.id);
  if (!papers.length || !papers.every(paperClosed)) return fail(res, 409, 'Results can be published once every paper is over');
  const { missingInternal } = summarise((await allResults(req, exam.id)).rows);
  if (missingInternal) return fail(res, 409, `${missingInternal} internal mark(s) are missing. Enter them in the mark list first.`);
  await prisma.exam.update({ where: { id: exam.id }, data: { publishedAt: new Date() } });
  res.json({ success: true });
});

export const getMarksheet = asyncHandler(async (req: PageRequest, res: Response) => {
  const exam = await resultExam(req);
  if (!exam) return fail(res, 404, 'Exam not found');
  const listed = await prisma.examCandidate.findFirst({ where: { ...listedCandidates(req, exam.id), id: req.params.candidateId }, select: { studentId: true } });
  if (!listed) return fail(res, 404, 'Student not found on this exam');
  sendMarksheet(res, await marksheetData(orgId(req), exam.id, listed.studentId), !exam.publishedAt);
});
