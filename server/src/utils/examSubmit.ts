import prisma from '../lib/prisma.js';
import { type Answers, GRACE_MS, gradeAnswers } from './examAttempts.js';

export type SubmitReason = 'student' | 'time' | 'warnings';

/** Marks the saved answers and closes the attempt. Safe to call twice: only the first one counts. */
export const submitAttempt = async (attemptId: string, reason: SubmitReason): Promise<void> => {
  const attempt = await prisma.examAttempt.findUnique({
    where: { id: attemptId },
    select: { answers: true, submittedAt: true, endsAt: true, paper: { select: { questions: { select: { id: true, correctIndex: true, marks: true } } } } },
  });
  if (!attempt || attempt.submittedAt) return;
  const now = new Date();
  await prisma.examAttempt.updateMany({
    where: { id: attemptId, submittedAt: null },
    data: {
      submittedAt: now < attempt.endsAt ? now : attempt.endsAt,
      submitReason: reason,
      score: gradeAnswers(attempt.paper.questions, attempt.answers as Answers),
    },
  });
};

/** Closes attempts whose time ran out while the student's window was shut. */
export const submitExpired = async (where: { studentId?: string; paperId?: string }): Promise<void> => {
  const expired = await prisma.examAttempt.findMany({
    where: { ...where, submittedAt: null, endsAt: { lt: new Date(Date.now() - GRACE_MS) } },
    select: { id: true },
  });
  for (const { id } of expired) await submitAttempt(id, 'time');
};
