import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { mayOn } from '@/lib/access';
import { confirmDialog } from '@/lib/confirm';
import { ExamCandidates } from './ExamCandidates';
import { ExamMarkList } from './ExamMarkList';
import { ExamQuestions } from './ExamQuestions';
import { ExamProgress } from './ExamSteps';
import {
  Field, FormDialog, card, dangerButton, deleteRecord, inputClass, outlineButton, primaryButton, row,
  semesterLabel, showError,
} from './shared';

interface Paper {
  id: string; subjectId: string; startsAt: string; durationMinutes: number; maxMarks: number; passMarks: number; internalMaxMarks: number;
  questionMarks: number; subject: { name: string; code: string }; _count: { questions: number };
}
interface Exam {
  id: string; title: string; semester: number; status: string; candidates: number; publishedAt: string | null;
  university: { name: string }; program: { name: string };
  subjects: { id: string; name: string; code: string }[]; papers: Paper[];
}

const blank = { id: '', subjectId: '', startsAt: '', durationMinutes: '60', maxMarks: '100', passMarks: '40', internalMaxMarks: '0' };

/** A stored time as the value of a date-and-time input, in the browser's own time zone. */
const toInput = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export function ExamDetail({ examId, onBack, onAddSubjects }: { examId: string; onBack: () => void; onAddSubjects: () => void }) {
  const { user } = useAuth();
  const [exam, setExam] = useState<Exam | null>(null);
  const [form, setForm] = useState<typeof blank | null>(null);
  const [questionsOf, setQuestionsOf] = useState<string | null>(null);
  const [showMarks, setShowMarks] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get(`/examinations/${examId}`);
      setExam(res.data.data);
    } catch (err) {
      showError(err, 'Could not load the exam');
    }
  }, [examId]);

  useEffect(() => { load(); }, [load]);

  if (!exam) return <div className="h-40 rounded-3xl bg-slate-100 animate-pulse" />;

  const mayEdit = mayOn(user, 'examinations', 'edit', true);
  const mayDelete = mayOn(user, 'examinations', 'delete', true);
  const draft = exam.status === 'draft';
  const editable = draft && mayEdit;

  const paperInView = exam.papers.find((p) => p.id === questionsOf);
  if (paperInView) {
    return <ExamQuestions examId={exam.id} paper={paperInView} editable={editable} onBack={() => { setQuestionsOf(null); load(); }} />;
  }

  if (showMarks) return <ExamMarkList examId={exam.id} title={exam.title} onBack={() => { setShowMarks(false); load(); }} />;

  const savePaper = async () => {
    if (!form) return;
    const body = { ...form, startsAt: new Date(form.startsAt).toISOString() };
    if (form.id) await api.put(`/examinations/${exam.id}/papers/${form.id}`, body);
    else await api.post(`/examinations/${exam.id}/papers`, body);
    toast.success('Timetable saved');
    setForm(null);
    load();
  };

  const setStatus = async (status: 'draft' | 'scheduled') => {
    const scheduling = status === 'scheduled';
    const ok = await confirmDialog({
      title: scheduling ? 'Schedule this exam?' : 'Move back to draft?',
      message: scheduling ? 'The timetable and questions will be locked.' : 'You can change the timetable and questions again.',
      confirmText: scheduling ? 'Schedule' : 'Move to draft',
    });
    if (!ok) return;
    try {
      await api.patch(`/examinations/${exam.id}/status`, { status });
      toast.success(scheduling ? 'Exam scheduled' : 'Exam moved to draft');
      load();
    } catch (err) {
      showError(err, 'Could not change the status');
    }
  };

  const unfinished = exam.papers.find((p) => p.questionMarks !== p.maxMarks);
  const over = exam.papers.every((p) => new Date(p.startsAt).getTime() + p.durationMinutes * 60_000 < Date.now());
  const when = (label: string, onClick: () => void) => (mayEdit ? { label, onClick } : undefined);
  const next = (() => {
    if (exam.publishedAt) return { current: 6, title: 'Finished: results are published', text: 'Students can see their marks and download mark sheets.', action: { label: 'View mark list', onClick: () => setShowMarks(true) } };
    if (!draft && over) return { current: 5, title: 'Check the marks, then publish', text: 'All papers are over. Open the mark list, check it and publish the results.', action: { label: 'Open mark list', onClick: () => setShowMarks(true) } };
    if (!draft) return { current: 4, title: 'Nothing to do until the exam is over', text: 'Students see the timetable in their portal and write each paper at its time.', action: { label: 'View mark list', onClick: () => setShowMarks(true) } };
    if (!exam.subjects.length) return { current: 0, title: 'First, add the subjects', text: 'This program and semester has no subjects yet.', action: { label: 'Go to Subjects', onClick: onAddSubjects } };
    if (!exam.papers.length) return { current: 0, title: 'Set the date and time of each subject', text: 'Add one subject at a time to the timetable.', action: when('Add subject', () => setForm(blank)) };
    if (unfinished) return { current: 1, title: `Add questions for ${unfinished.subject.name}`, text: `${unfinished.questionMarks} of ${unfinished.maxMarks} marks are added. The question marks must add up to the maximum marks.`, action: { label: 'Open questions', onClick: () => setQuestionsOf(unfinished.id) } };
    if (!exam.candidates) return { current: 2, title: 'Add the students', text: 'No students are listed. Use the Students box below to add them.' };
    return { current: 3, title: 'Ready to schedule', text: `Check the timetable and the ${exam.candidates} students below. Add any other subjects now, because scheduling locks the exam.`, action: when('Schedule exam', () => setStatus('scheduled')) };
  })();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="outline" className={outlineButton} onClick={onBack}><ArrowLeft className="w-4 h-4 mr-2" />All exams</Button>
        <div className="flex flex-wrap gap-2">
          {draft && mayDelete && <Button variant="outline" className={dangerButton} onClick={() => deleteRecord(`/examinations/${exam.id}`, onBack)}>Delete exam</Button>}
          {mayEdit && !draft && !exam.publishedAt && <Button variant="outline" className={outlineButton} onClick={() => setStatus('draft')}>Move to draft</Button>}
        </div>
      </div>

      <ExamProgress {...next} />

      <div className={card}>
        <div className="px-6 py-5 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold tracking-tight">{exam.title}</h3>
            <p className="text-sm text-muted-foreground mt-0.5">{exam.university.name} · {exam.program.name} · {semesterLabel(exam.semester)} · {draft ? 'Draft' : exam.publishedAt ? 'Results published' : 'Scheduled'} · {exam.candidates} students</p>
          </div>
          {editable && <Button className={primaryButton} onClick={() => setForm(blank)}>Add subject to timetable</Button>}
        </div>
        <div className="p-4 sm:p-5 space-y-3">
          {!exam.papers.length && <p className="text-center py-10 text-sm text-muted-foreground">The timetable is empty.</p>}
          {exam.papers.map((p) => (
            <div key={p.id} className={row}>
              <div>
                <div className="font-semibold text-slate-900">{p.subject.name} <span className="font-mono text-xs text-muted-foreground">{p.subject.code}</span></div>
                <div className="text-xs text-slate-600 mt-1">{new Date(p.startsAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · {p.durationMinutes} min · {p.maxMarks} marks, pass {p.passMarks}{p.internalMaxMarks > 0 && ` · internal ${p.internalMaxMarks}`}</div>
                <div className={`text-xs mt-1 ${p.questionMarks === p.maxMarks ? 'text-[#256c1d]' : 'text-amber-700'}`}>{p._count.questions} questions · {p.questionMarks} of {p.maxMarks} marks</div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" className={outlineButton} onClick={() => setQuestionsOf(p.id)}>Questions</Button>
                {editable && <Button variant="outline" className={outlineButton} onClick={() => setForm({ id: p.id, subjectId: p.subjectId, startsAt: toInput(p.startsAt), durationMinutes: String(p.durationMinutes), maxMarks: String(p.maxMarks), passMarks: String(p.passMarks), internalMaxMarks: String(p.internalMaxMarks) })}>Edit</Button>}
                {draft && mayDelete && <Button variant="outline" className={dangerButton} onClick={() => deleteRecord(`/examinations/${exam.id}/papers/${p.id}`, load)}>Delete</Button>}
              </div>
            </div>
          ))}
        </div>
      </div>

      <ExamCandidates examId={exam.id} editable={mayEdit && !exam.publishedAt} onChanged={load} />

      <FormDialog open={!!form} title={form?.id ? 'Edit paper' : 'Add subject to timetable'} submitLabel="Save" onClose={() => setForm(null)} onSubmit={savePaper}>
        {form && (
          <>
            <Field label="Subject">
              <select className={inputClass} required value={form.subjectId} onChange={(e) => setForm({ ...form, subjectId: e.target.value })}>
                <option value="">Choose subject</option>
                {exam.subjects.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.code})</option>)}
              </select>
            </Field>
            <Field label="Date and start time"><input className={inputClass} type="datetime-local" required value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} /></Field>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Minutes"><input className={inputClass} type="number" min="5" max="600" required value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: e.target.value })} /></Field>
              <Field label="Max marks"><input className={inputClass} type="number" min="1" step="0.25" required value={form.maxMarks} onChange={(e) => setForm({ ...form, maxMarks: e.target.value })} /></Field>
              <Field label="Pass mark"><input className={inputClass} type="number" min="0" step="0.25" required value={form.passMarks} onChange={(e) => setForm({ ...form, passMarks: e.target.value })} /></Field>
            </div>
            <Field label="Internal maximum marks (0 if none)"><input className={inputClass} type="number" min="0" step="0.25" required value={form.internalMaxMarks} onChange={(e) => setForm({ ...form, internalMaxMarks: e.target.value })} /></Field>
          </>
        )}
      </FormDialog>
    </div>
  );
}
