// How a student's result is worked out from the attempt, staff changes and internal marks.
// No database here, so it can be tested.

export interface ResultPaper {
  id: string; maxMarks: number; passMarks: number; internalMaxMarks: number;
  subject: { name: string; code: string };
}
export interface PaperRecords {
  attempt?: { score: number | null; warnings: number; submitReason: string | null };
  change?: { examMarks: number | null; internalMarks: number | null };
  internal?: { subject: string; marks: number; maxMarks: number; updatedAt: Date }[];
}

const round = (n: number) => Math.round(n * 100) / 100;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The newest internal mark entered for the subject (by name or code), scaled to the paper's internal maximum. */
export const internalFromRecords = (paper: ResultPaper, records: PaperRecords['internal'] = []): number | null => {
  const latest = records
    .filter((r) => r.maxMarks > 0 && (same(r.subject, paper.subject.name) || same(r.subject, paper.subject.code)))
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
  return latest ? round(Math.min(1, Math.max(0, latest.marks / latest.maxMarks)) * paper.internalMaxMarks) : null;
};

export const subjectResult = (paper: ResultPaper, records: PaperRecords) => {
  const exam = records.change?.examMarks ?? records.attempt?.score ?? null;
  const absent = exam === null;
  const hasInternal = paper.internalMaxMarks > 0;
  const internal = hasInternal ? records.change?.internalMarks ?? internalFromRecords(paper, records.internal) : null;
  return {
    paperId: paper.id,
    name: paper.subject.name,
    code: paper.subject.code,
    exam, internal,
    examMax: paper.maxMarks,
    internalMax: paper.internalMaxMarks,
    total: round((exam || 0) + (internal || 0)),
    max: round(paper.maxMarks + paper.internalMaxMarks),
    absent,
    internalMissing: hasInternal && internal === null,
    // The pass mark is for the exam itself
    passed: !absent && exam >= paper.passMarks,
    changed: Boolean(records.change && (records.change.examMarks !== null || records.change.internalMarks !== null)),
    warnings: records.attempt?.warnings || 0,
    submitReason: records.attempt?.submitReason || null,
  };
};

export const studentResult = (papers: ResultPaper[], recordsOf: (paperId: string) => PaperRecords) => {
  const subjects = papers.map((paper) => subjectResult(paper, recordsOf(paper.id)));
  const total = round(subjects.reduce((sum, s) => sum + s.total, 0));
  const max = round(subjects.reduce((sum, s) => sum + s.max, 0));
  const result: 'pass' | 'fail' | 'absent' = subjects.every((s) => s.absent) ? 'absent' : subjects.every((s) => s.passed) ? 'pass' : 'fail';
  return { subjects, total, max, percentage: max ? round((total / max) * 100) : 0, result };
};
