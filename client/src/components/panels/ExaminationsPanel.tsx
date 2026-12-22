import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ListPagination } from '@/components/ui/list-pagination';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { mayOn } from '@/lib/access';
import { ExamDetail } from './exams/ExamDetail';
import { HowItWorks } from './exams/ExamSteps';
import { SubjectsList } from './exams/SubjectsList';
import {
  type ExamOptions, Field, FormDialog, ListBody, ProgramPicker, card, inputClass, outlineButton, primaryButton, row,
  semesterLabel, showError, useDebounced, usePagedList,
} from './exams/shared';

interface Exam {
  id: string; title: string; semester: number; status: string; publishedAt: string | null;
  university: { name: string }; program: { name: string }; _count: { papers: number; candidates: number };
}

const blank = { universityId: '', programId: '', semester: '', title: '' };

function ExamsList({ options, onOpen }: { options: ExamOptions; onOpen: (id: string) => void }) {
  const { user } = useAuth();
  const [searchInput, setSearchInput] = useState('');
  const [programId, setProgramId] = useState('');
  const [status, setStatus] = useState('');
  const [form, setForm] = useState<typeof blank | null>(null);
  const list = usePagedList<Exam>('/examinations', {
    search: useDebounced(searchInput) || undefined, programId: programId || undefined, status: status || undefined,
  });

  const create = async () => {
    const res = await api.post('/examinations', form);
    toast.success(`Exam created with ${res.data.added} eligible students`);
    onOpen(res.data.data.id);
  };

  return (
    <div className={card}>
      <div className="px-6 py-5 border-b border-slate-100 flex flex-col lg:flex-row gap-3 lg:items-center">
        <input className={`${inputClass} lg:w-64`} placeholder="Search exam title" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        <select className={`${inputClass} lg:w-64`} value={programId} onChange={(e) => setProgramId(e.target.value)}>
          <option value="">All programs</option>
          {options.programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className={`${inputClass} lg:w-44`} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          <option value="draft">Draft</option>
          <option value="scheduled">Scheduled</option>
          <option value="published">Results published</option>
        </select>
        {mayOn(user, 'examinations', 'create', true) && <Button className={`${primaryButton} lg:ml-auto`} onClick={() => setForm(blank)}>Create exam</Button>}
      </div>
      <div className="p-4 sm:p-5">
        <ListBody loading={list.loading} count={list.rows.length} empty="No exams found.">
          {list.rows.map((e) => (
            <div key={e.id} className={row}>
              <div>
                <div className="font-semibold text-slate-900">{e.title}</div>
                <div className="text-xs text-muted-foreground mt-1">{e.university.name} · {e.program.name} · {semesterLabel(e.semester)} · {e._count.papers} subjects · {e._count.candidates} students</div>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full px-3 py-1 text-[11px] font-semibold capitalize ${e.status === 'scheduled' ? 'bg-[#dff3da] text-[#256c1d]' : 'bg-amber-100 text-amber-700'}`}>{e.publishedAt ? 'published' : e.status}</span>
                <Button variant="outline" className={outlineButton} onClick={() => onOpen(e.id)}>Open</Button>
              </div>
            </div>
          ))}
        </ListBody>
        <ListPagination total={list.total} page={list.page} pageSize={list.pageSize} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
      </div>

      <FormDialog open={!!form} title="Create exam" submitLabel="Create" onClose={() => setForm(null)} onSubmit={create}>
        {form && (
          <>
            <ProgramPicker options={options} value={form} onChange={(picked) => setForm({ ...form, ...picked })} />
            <Field label="Exam title"><input className={inputClass} required placeholder="Semester 1 Examination, May 2027" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          </>
        )}
      </FormDialog>
    </div>
  );
}

export function ExaminationsPanel() {
  const [tab, setTab] = useState<'subjects' | 'exams'>('exams');
  const [openExam, setOpenExam] = useState<string | null>(null);
  const [options, setOptions] = useState<ExamOptions>({ universities: [], programs: [] });

  useEffect(() => {
    api.get('/examinations/options')
      .then((res) => setOptions({ universities: res.data.universities, programs: res.data.programs }))
      .catch((err) => showError(err, 'Could not load universities and programs'));
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">Examinations</h2>
          <p className="text-muted-foreground text-sm mt-1.5">Set up subjects, timetables, questions and students for online exams</p>
        </div>
        {!openExam && (
          <div className="flex gap-2">
            {(['subjects', 'exams'] as const).map((value) => (
              <button key={value} type="button" onClick={() => setTab(value)}
                className={`rounded-full px-5 h-11 text-sm font-semibold ${tab === value ? 'bg-[#0b1d14] text-white' : 'bg-white border border-slate-200 text-slate-700'}`}>{value === 'subjects' ? '1. Subjects' : '2. Exams'}</button>
            ))}
          </div>
        )}
      </div>
      {!openExam && <HowItWorks />}
      {openExam
        ? <ExamDetail examId={openExam} onBack={() => setOpenExam(null)} onAddSubjects={() => { setTab('subjects'); setOpenExam(null); }} />
        : tab === 'exams' ? <ExamsList options={options} onOpen={setOpenExam} /> : <SubjectsList options={options} />}
    </div>
  );
}
