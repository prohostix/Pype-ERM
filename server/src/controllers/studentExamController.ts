// Exams as a student sees them. Correct answers and scores never leave the server here.
import { randomUUID } from 'node:crypto';
import { Response } from 'express';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AuthRequest } from '../middleware/auth.js';
import { type Answers, GRACE_MS, MAX_WARNINGS, paperEndsAt, paperWindow } from '../utils/examAttempts.js';
import { submitAttempt, submitExpired } from '../utils/examSubmit.js';
import { loadResults, marksheetData, papersOfExam } from '../utils/examReport.js';
import { sendMarksheet } from '../utils/examMarksheet.js';

const fail = (res: Response, status: number, message: string, code?: string) => { res.status(status).json({ success: false, message, code }); };

const linkedStudent = (req: AuthRequest) =>
  prisma.student.findFirst({
    where: { OR: [{ id: req.user.id }, { email: req.user.email }], organizationId: req.user.organizationId },
    select: { id: true },
  });

/** Papers of scheduled exams this student is listed for. */
const myPapers = (studentId: string) => ({
  exam: { status: 'scheduled', candidates: { some: { studentId, removed: false } } },
});

const paperSelect = (studentId: string) => ({
  id: true, startsAt: true, durationMinutes: true, maxMarks: true,
  subject: { select: { name: true, code: true } },
  exam: { select: { title: true } },
  attempts: { where: { studentId }, select: { submittedAt: true } },
});

const forStudent = ({ attempts, exam, ...paper }: any) => ({
  ...paper,
  examTitle: exam.title,
  state: attempts[0]?.submittedAt ? 'submitted' : paperWindow(paper),
  started: attempts.length > 0,
});

export const getMyExams = asyncHandler(async (req: AuthRequest, res: Response) => {
  const student = await linkedStudent(req);
  if (!student) return fail(res, 404, 'Student record not found');
  await submitExpired({ studentId: student.id });
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10));
  const where = myPapers(student.id);
  const now = new Date();
  const [papers, total, recent] = await Promise.all([
    prisma.examPaper.findMany({ where, select: paperSelect(student.id), orderBy: [{ startsAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit }),
    prisma.examPaper.count({ where }),
    // A paper lasts at most 600 minutes, so anything open now started within that time
    prisma.examPaper.findMany({
      where: { ...where, startsAt: { lte: now, gte: new Date(now.getTime() - 600 * 60_000) } },
      select: paperSelect(student.id),
      orderBy: { startsAt: 'asc' },
    }),
  ]);
  res.json({ success: true, data: papers.map(forStudent), total, page, limit, open: recent.map(forStudent).filter((p) => p.state === 'open') });
});

/** POST /exams/:paperId/start begins the attempt, or takes it over after a reload or a change of device. */
export const startExam = asyncHandler(async (req: AuthRequest, res: Response) => {
  const student = await linkedStudent(req);
  if (!student) return fail(res, 404, 'Student record not found');
  const paper = await prisma.examPaper.findFirst({
    where: { id: req.params.paperId, ...myPapers(student.id) },
    select: {
      id: true, startsAt: true, durationMinutes: true, maxMarks: true,
      subject: { select: { name: true } },
      questions: { select: { id: true, questionText: true, options: true, marks: true }, orderBy: [{ order: 'asc' }, { id: 'asc' }] },
    },
  });
  if (!paper) return fail(res, 404, 'Exam not found');
  const window = paperWindow(paper);
  if (window !== 'open') return fail(res, 409, window === 'upcoming' ? 'This exam has not started yet' : 'The time for this exam is over');

  const sessionKey = randomUUID();
  const attempt = await prisma.examAttempt.upsert({
    where: { paperId_studentId: { paperId: paper.id, studentId: student.id } },
    create: { paperId: paper.id, studentId: student.id, sessionKey, endsAt: paperEndsAt(paper) },
    update: {},
    select: { id: true, submittedAt: true, answers: true, warnings: true, endsAt: true },
  });
  if (attempt.submittedAt) return fail(res, 409, 'You have already submitted this exam', 'SUBMITTED');
  await prisma.examAttempt.update({ where: { id: attempt.id }, data: { sessionKey } });

  res.json({
    success: true,
    data: {
      sessionKey, endsAt: attempt.endsAt, serverNow: new Date(), answers: attempt.answers, warnings: attempt.warnings,
      maxWarnings: MAX_WARNINGS, subject: paper.subject.name, maxMarks: paper.maxMarks, questions: paper.questions,
    },
  });
});

/** The attempt this window may still write to. Answers the request when there is none. */
const liveAttempt = async (req: AuthRequest, res: Response) => {
  const student = await linkedStudent(req);
  if (!student) { fail(res, 404, 'Student record not found'); return null; }
  const attempt = await prisma.examAttempt.findFirst({
    where: { paperId: req.params.paperId, studentId: student.id, paper: myPapers(student.id) },
    select: { id: true, sessionKey: true, submittedAt: true, endsAt: true, answers: true, events: true },
  });
  if (!attempt) { fail(res, 404, 'Exam not found'); return null; }
  if (attempt.submittedAt) { fail(res, 409, 'This exam has been submitted', 'SUBMITTED'); return null; }
  if (attempt.sessionKey !== req.body.sessionKey) { fail(res, 409, 'This exam was opened in another window or device', 'OTHER_WINDOW'); return null; }
  if (Date.now() > attempt.endsAt.getTime() + GRACE_MS) {
    await submitAttempt(attempt.id, 'time');
    fail(res, 409, 'The time for this exam is over', 'SUBMITTED');
    return null;
  }
  return attempt;
};

/** PUT /exams/:paperId/answers { sessionKey, questionId, selected } */
export const saveAnswer = asyncHandler(async (req: AuthRequest, res: Response) => {
  const attempt = await liveAttempt(req, res);
  if (!attempt) return;
  const { questionId, selected } = req.body;
  const question = await prisma.examQuestion.findFirst({ where: { id: String(questionId), paperId: req.params.paperId }, select: { id: true, options: true } });
  if (!question || !Number.isInteger(selected) || selected < 0 || selected >= (question.options as string[]).length) {
    return fail(res, 400, 'That answer is not valid');
  }
  const changed = await prisma.examAttempt.updateMany({
    where: { id: attempt.id, submittedAt: null },
    data: { answers: { ...(attempt.answers as Answers), [question.id]: selected } },
  });
  if (!changed.count) return fail(res, 409, 'This exam has been submitted', 'SUBMITTED');
  res.json({ success: true });
});

/** POST /exams/:paperId/events { sessionKey, type } records that the student left the exam window. */
export const recordExamEvent = asyncHandler(async (req: AuthRequest, res: Response) => {
  const attempt = await liveAttempt(req, res);
  if (!attempt) return;
  const type = req.body.type === 'left_fullscreen' ? 'left_fullscreen' : 'left_window';
  const { warnings } = await prisma.examAttempt.update({
    where: { id: attempt.id },
    data: { warnings: { increment: 1 }, events: [...(attempt.events as any[]).slice(-49), { type, at: new Date().toISOString() }] },
    select: { warnings: true },
  });
  const submitted = warnings > MAX_WARNINGS;
  if (submitted) await submitAttempt(attempt.id, 'warnings');
  res.json({ success: true, warnings, submitted });
});

export const submitExam = asyncHandler(async (req: AuthRequest, res: Response) => {
  const attempt = await liveAttempt(req, res);
  if (!attempt) return;
  await submitAttempt(attempt.id, Date.now() >= attempt.endsAt.getTime() ? 'time' : 'student');
  res.json({ success: true });
});

const myPublished = (studentId: string) => ({ publishedAt: { not: null }, candidates: { some: { studentId, removed: false } } });

export const getMyResults = asyncHandler(async (req: AuthRequest, res: Response) => {
  const student = await linkedStudent(req);
  if (!student) return fail(res, 404, 'Student record not found');
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10));
  const where = myPublished(student.id);
  const [exams, total] = await Promise.all([
    prisma.exam.findMany({ where, select: { id: true, title: true }, orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit }),
    prisma.exam.count({ where }),
  ]);
  const data = await Promise.all(exams.map(async (exam) => {
    const results = await loadResults(req.user.organizationId, await papersOfExam(exam.id), [student.id]);
    const { subjects, ...result } = results.get(student.id)!;
    // Students are not shown the proctoring notes
    return { ...exam, ...result, subjects: subjects.map(({ warnings, submitReason, changed, ...subject }) => subject) };
  }));
  res.json({ success: true, data, total, page, limit });
});

export const getMyMarksheet = asyncHandler(async (req: AuthRequest, res: Response) => {
  const student = await linkedStudent(req);
  if (!student) return fail(res, 404, 'Student record not found');
  const exam = await prisma.exam.findFirst({ where: { id: req.params.examId, ...myPublished(student.id) }, select: { id: true } });
  if (!exam) return fail(res, 404, 'Result not found');
  sendMarksheet(res, await marksheetData(req.user.organizationId, exam.id, student.id), false);
});
