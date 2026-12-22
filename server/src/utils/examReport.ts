import prisma from '../lib/prisma.js';
import { GRACE_MS, paperEndsAt } from './examAttempts.js';
import { submitExpired } from './examSubmit.js';
import { type PaperRecords, studentResult } from './examResults.js';

export const papersOfExam = (examId: string) =>
  prisma.examPaper.findMany({
    where: { examId },
    select: { id: true, startsAt: true, durationMinutes: true, maxMarks: true, passMarks: true, internalMaxMarks: true, subject: { select: { name: true, code: true } } },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
  });

export const paperClosed = (paper: { startsAt: Date; durationMinutes: number }): boolean =>
  Date.now() > paperEndsAt(paper).getTime() + GRACE_MS;

type Paper = Awaited<ReturnType<typeof papersOfExam>>[number];

/** Results of the given students, keyed by student id. */
export const loadResults = async (organizationId: string, papers: Paper[], studentIds: string[]) => {
  // Mark attempts left open when the time ran out, so they do not look absent
  for (const paper of papers) await submitExpired({ paperId: paper.id });
  const where = { paperId: { in: papers.map((p) => p.id) }, studentId: { in: studentIds } };
  const [attempts, changes, internal] = await Promise.all([
    prisma.examAttempt.findMany({ where: { ...where, submittedAt: { not: null } }, select: { paperId: true, studentId: true, score: true, warnings: true, submitReason: true } }),
    prisma.examMarkChange.findMany({ where, select: { paperId: true, studentId: true, examMarks: true, internalMarks: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    papers.some((p) => p.internalMaxMarks > 0)
      ? prisma.internalMark.findMany({ where: { organizationId, studentId: { in: studentIds } }, select: { studentId: true, subject: true, marks: true, maxMarks: true, updatedAt: true } })
      : [],
  ]);
  const key = (studentId: string, paperId: string) => `${studentId}:${paperId}`;
  const attemptOf = new Map(attempts.map((a) => [key(a.studentId, a.paperId), a]));
  // Oldest first, so the latest change is the one kept
  const changeOf = new Map(changes.map((c) => [key(c.studentId, c.paperId), c]));
  const internalOf = new Map<string, NonNullable<PaperRecords['internal']>>();
  for (const mark of internal) internalOf.set(mark.studentId, [...(internalOf.get(mark.studentId) || []), mark]);
  return new Map(studentIds.map((id) => [id, studentResult(papers, (paperId) => ({
    attempt: attemptOf.get(key(id, paperId)), change: changeOf.get(key(id, paperId)), internal: internalOf.get(id),
  }))]));
};

export const marksheetData = async (organizationId: string, examId: string, studentId: string) => {
  const [exam, student, papers] = await Promise.all([
    prisma.exam.findUniqueOrThrow({
      where: { id: examId },
      select: { title: true, semester: true, publishedAt: true, organization: { select: { name: true } }, university: { select: { name: true } }, program: { select: { name: true } } },
    }),
    prisma.student.findUniqueOrThrow({ where: { id: studentId }, select: { name: true, enrollmentNo: true } }),
    papersOfExam(examId),
  ]);
  const result = (await loadResults(organizationId, papers, [studentId])).get(studentId)!;
  return { exam, student, result };
};
