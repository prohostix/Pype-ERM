// Timing and marking of exam attempts. The first functions use no database, so they can be tested.

/** Allowance for a save or submit that was on its way when the time ran out. */
export const GRACE_MS = 15_000;
/** The student is warned this many times; leaving once more submits the exam. */
export const MAX_WARNINGS = 3;

export type Answers = Record<string, number>;

export const paperEndsAt = (paper: { startsAt: Date; durationMinutes: number }): Date =>
  new Date(paper.startsAt.getTime() + paper.durationMinutes * 60_000);

export const paperWindow = (paper: { startsAt: Date; durationMinutes: number }, now = new Date()): 'upcoming' | 'open' | 'closed' => {
  if (now < paper.startsAt) return 'upcoming';
  return now < paperEndsAt(paper) ? 'open' : 'closed';
};

export const gradeAnswers = (questions: { id: string; correctIndex: number; marks: number }[], answers: Answers): number =>
  questions.reduce((total, q) => total + (answers[q.id] === q.correctIndex ? q.marks : 0), 0);
