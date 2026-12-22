import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ListPagination } from '@/components/ui/list-pagination';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { mayOn } from '@/lib/access';
import {
  type ExamOptions, Field, FormDialog, ListBody, ProgramPicker, card, dangerButton, deleteRecord, inputClass,
  outlineButton, primaryButton, row, semesterLabel, useDebounced, usePagedList,
} from './shared';

interface Subject { id: string; name: string; code: string; semester: number; program: { name: string; university: { name: string } } }

const blank = { id: '', universityId: '', programId: '', semester: '', name: '', code: '' };

export function SubjectsList({ options }: { options: ExamOptions }) {
  const { user } = useAuth();
  const may = (action: 'create' | 'edit' | 'delete') => mayOn(user, 'examinations', action, true);
  const [searchInput, setSearchInput] = useState('');
  const [programId, setProgramId] = useState('');
  const [form, setForm] = useState<typeof blank | null>(null);
  const list = usePagedList<Subject>('/examinations/subjects', { search: useDebounced(searchInput) || undefined, programId: programId || undefined });

  const save = async () => {
    if (!form) return;
    if (form.id) await api.put(`/examinations/subjects/${form.id}`, form);
    else await api.post('/examinations/subjects', form);
    toast.success('Subject saved');
    setForm(null);
    list.reload();
  };

  return (
    <div className={card}>
      <div className="px-6 py-5 border-b border-slate-100 flex flex-col lg:flex-row gap-3 lg:items-center">
        <input className={`${inputClass} lg:w-72`} placeholder="Search subject or code" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        <select className={`${inputClass} lg:w-72`} value={programId} onChange={(e) => setProgramId(e.target.value)}>
          <option value="">All programs</option>
          {options.programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {may('create') && <Button className={`${primaryButton} lg:ml-auto`} onClick={() => setForm(blank)}>Add subject</Button>}
      </div>
      <div className="p-4 sm:p-5">
        <ListBody loading={list.loading} count={list.rows.length} empty="No subjects yet. Add the subjects of a program before creating an exam.">
          {list.rows.map((s) => (
            <div key={s.id} className={row}>
              <div className="min-w-0">
                <div className="font-semibold text-slate-900">{s.name} <span className="font-mono text-xs text-muted-foreground">{s.code}</span></div>
                <div className="text-xs text-muted-foreground mt-1">{s.program.university.name} · {s.program.name} · {semesterLabel(s.semester)}</div>
              </div>
              <div className="flex gap-2">
                {may('edit') && <Button variant="outline" className={outlineButton} onClick={() => setForm({ ...blank, id: s.id, name: s.name, code: s.code })}>Edit</Button>}
                {may('delete') && <Button variant="outline" className={dangerButton} onClick={() => deleteRecord(`/examinations/subjects/${s.id}`, list.reload)}>Delete</Button>}
              </div>
            </div>
          ))}
        </ListBody>
        <ListPagination total={list.total} page={list.page} pageSize={list.pageSize} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
      </div>

      <FormDialog open={!!form} title={form?.id ? 'Edit subject' : 'Add subject'} submitLabel="Save" onClose={() => setForm(null)} onSubmit={save}>
        {form && (
          <>
            {!form.id && <ProgramPicker options={options} value={form} onChange={(picked) => setForm({ ...form, ...picked })} />}
            <Field label="Subject name"><input className={inputClass} required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Subject code"><input className={inputClass} required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></Field>
          </>
        )}
      </FormDialog>
    </div>
  );
}
