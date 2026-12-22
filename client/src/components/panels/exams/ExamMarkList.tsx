import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ListPagination } from '@/components/ui/list-pagination';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { mayOn } from '@/lib/access';
import { confirmDialog } from '@/lib/confirm';
import { downloadFile } from './download';
import {
  Field, FormDialog, ListBody, card, inputClass, outlineButton, primaryButton, showError, useDebounced, usePagedList,
} from './shared';

interface Subject {
  paperId: string; name: string; code: string; exam: number | null; internal: number | null; examMax: number; internalMax: number;
  total: number; max: number; absent: boolean; internalMissing: boolean; passed: boolean; changed: boolean;
  warnings: number; submitReason: string | null;
}
interface Result {
  candidateId: string; student: { id: string; name: string; enrollmentNo: string | null; center: { name: string } | null };
  subjects: Subject[]; total: number; max: number; percentage: number; result: 'pass' | 'fail' | 'absent';
}
interface Change {
  id: string; examMarks: number | null; internalMarks: number | null; reason: string; changedByName: string; createdAt: string;
  paper: { subject: { code: string } };
}

const PILL = { pass: 'bg-[#dff3da] text-[#256c1d]', fail: 'bg-red-100 text-red-700', absent: 'bg-slate-200 text-slate-600' };

const exportExcel = async (examId: string) => {
  try {
    const res = await api.get(`/examinations/${examId}/marks/export`);
    const XLSX = await import('xlsx');
    const subjects: { paperId: string; code: string }[] = res.data.subjects;
    const rows = (res.data.data as Result[]).map((r) => {
      const cells: Record<string, string | number> = { 'Enrollment no': r.student.enrollmentNo || '', Name: r.student.name, 'Academic partner': r.student.center?.name || '' };
      for (const { paperId, code } of subjects) {
        const s = r.subjects.find((x) => x.paperId === paperId)!;
        cells[`${code} exam`] = s.absent ? 'AB' : s.exam!;
        if (s.internalMax) cells[`${code} internal`] = s.internal ?? '';
        cells[`${code} total`] = s.total;
      }
      return { ...cells, Total: r.total, 'Out of': r.max, Percentage: r.percentage, Result: r.result.toUpperCase() };
    });
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), 'Mark list');
    XLSX.writeFile(book, `${String(res.data.title).replace(/[^\w\- ]+/g, '').trim() || 'mark-list'}.xlsx`);
  } catch (err) {
    showError(err, 'Could not export the mark list');
  }
};

function History({ examId, studentId }: { examId: string; studentId: string }) {
  const list = usePagedList<Change>(`/examinations/${examId}/marks/history`, { studentId });
  if (!list.total) return null;
  return (
    <div className="space-y-1 text-xs text-slate-600">
      <div className="font-semibold">Changes</div>
      {list.rows.map((c) => (
        <div key={c.id}>
          {new Date(c.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · {c.changedByName} · {c.paper.subject.code}:
          {' '}exam {c.examMarks ?? 'automatic'}, internal {c.internalMarks ?? 'from records'} · {c.reason}
        </div>
      ))}
      <ListPagination total={list.total} page={list.page} pageSize={list.pageSize} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
    </div>
  );
}

export function ExamMarkList({ examId, title, onBack }: { examId: string; title: string; onBack: () => void }) {
  const { user } = useAuth();
  const mayEdit = mayOn(user, 'examinations', 'edit', true);
  const url = `/examinations/${examId}`;
  const [searchInput, setSearchInput] = useState('');
  const [warned, setWarned] = useState(false);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [form, setForm] = useState<{ studentId: string; name: string; subject: Subject; examMarks: string; internalMarks: string; reason: string } | null>(null);
  const list = usePagedList<Result>(`${url}/marks`, { search: useDebounced(searchInput) || undefined, warned: warned ? 'true' : undefined });
  const publishedAt: string | null = list.extra.publishedAt || null;
  const closed = Boolean(list.extra.closed);
  // Counts come with the first page only, so keep the last ones received
  const [summary, setSummary] = useState<Record<string, number> | null>(null);
  if (list.extra.summary && list.extra.summary !== summary) setSummary(list.extra.summary);

  const publish = async (published: boolean) => {
    const ok = await confirmDialog({
      title: published ? 'Publish results?' : 'Unpublish results?',
      message: published ? 'Every student on this exam will see their marks in the portal.' : 'Students will no longer see these results.',
      confirmText: published ? 'Publish' : 'Unpublish',
    });
    if (!ok) return;
    try {
      await api.patch(`${url}/publish`, { published });
      toast.success(published ? 'Results published' : 'Results hidden from students');
      list.reload();
    } catch (err) {
      showError(err, 'Could not change publishing');
    }
  };

  const save = async () => {
    if (!form) return;
    await api.put(`${url}/marks`, { ...form, paperId: form.subject.paperId });
    toast.success('Marks saved');
    setForm(null);
    setOpenRow(null);
    list.reload();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="outline" className={outlineButton} onClick={onBack}><ArrowLeft className="w-4 h-4 mr-2" />Back to exam</Button>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className={outlineButton} onClick={() => exportExcel(examId)}>Export Excel</Button>
          {mayEdit && (publishedAt
            ? <Button variant="outline" className={outlineButton} onClick={() => publish(false)}>Unpublish</Button>
            : <Button className={primaryButton} disabled={!closed} onClick={() => publish(true)}>Publish results</Button>)}
        </div>
      </div>

      <div className={card}>
        <div className="px-6 py-5 border-b border-slate-100 space-y-3">
          <div>
            <h3 className="text-lg font-semibold tracking-tight">{title}: mark list</h3>
            <p className="text-sm text-muted-foreground mt-0.5">
              {publishedAt ? 'Published. Unpublish to change marks.' : closed ? 'Not published yet.' : 'Some papers are not over yet. Publishing opens when all are over.'}
              {summary && ` · ${summary.students} students · ${summary.passed} passed · ${summary.failed} failed · ${summary.absent} absent`}
            </p>
            {!!summary?.missingInternal && <p className="text-sm text-amber-700 mt-0.5">{summary.missingInternal} internal mark(s) are missing. Enter them before publishing.</p>}
          </div>
          <div className="flex flex-wrap gap-3 items-center">
            <input className={`${inputClass} lg:w-80`} placeholder="Search by name or enrollment no." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={warned} onChange={(e) => setWarned(e.target.checked)} />Only students with warnings{summary ? ` (${summary.warned})` : ''}</label>
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <ListBody loading={list.loading} count={list.rows.length} empty="No students found.">
            {list.rows.map((r) => (
              <div key={r.candidateId} className="p-4 rounded-2xl bg-[#f4f6f3] space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900">{r.student.name}</div>
                    <div className="text-xs text-muted-foreground mt-0.5">{r.student.enrollmentNo || 'No enrollment no.'}{r.student.center && ` · ${r.student.center.name}`}</div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {r.subjects.some((s) => s.warnings > 0) && <span className="rounded-full bg-amber-100 text-amber-700 px-3 py-1 text-[11px] font-semibold">Warnings</span>}
                    <span className="text-sm tabular-nums">{r.total} / {r.max} · {r.percentage}%</span>
                    <span className={`rounded-full px-3 py-1 text-[11px] font-semibold capitalize ${PILL[r.result]}`}>{r.result}</span>
                    <Button variant="outline" className={outlineButton} onClick={() => setOpenRow(openRow === r.candidateId ? null : r.candidateId)}>{openRow === r.candidateId ? 'Hide' : 'Subjects'}</Button>
                    <Button variant="outline" className={outlineButton} onClick={() => downloadFile(`${url}/candidates/${r.candidateId}/marksheet`, `marksheet-${r.student.enrollmentNo || r.student.name}.pdf`)}>Mark sheet</Button>
                  </div>
                </div>
                {openRow === r.candidateId && (
                  <div className="space-y-2">
                    {r.subjects.map((s) => (
                      <div key={s.paperId} className="rounded-xl bg-white p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                        <div>
                          <span className="font-semibold">{s.name}</span> <span className="font-mono text-xs text-muted-foreground">{s.code}</span>
                          <div className="text-xs text-slate-600 mt-0.5">
                            Exam {s.absent ? 'absent' : `${s.exam} / ${s.examMax}`}
                            {s.internalMax > 0 && ` · Internal ${s.internal ?? 'missing'} / ${s.internalMax}`}
                            {' '}· Total {s.total} / {s.max} · {s.passed ? 'Pass' : 'Not passed'}
                            {s.changed && ' · changed by staff'}
                            {s.warnings > 0 && ` · ${s.warnings} warning(s)`}
                            {s.submitReason === 'warnings' && ' · submitted after leaving the window'}
                          </div>
                        </div>
                        {mayEdit && !publishedAt && (
                          <Button variant="outline" className={outlineButton} onClick={() => setForm({
                            studentId: r.student.id, name: r.student.name, subject: s, reason: '',
                            // Blank keeps the automatic mark; only a mark staff already set is filled in
                            examMarks: s.changed && s.exam !== null ? String(s.exam) : '',
                            internalMarks: s.changed && s.internal !== null ? String(s.internal) : '',
                          })}>Change marks</Button>
                        )}
                      </div>
                    ))}
                    <History examId={examId} studentId={r.student.id} />
                  </div>
                )}
              </div>
            ))}
          </ListBody>
          <ListPagination total={list.total} page={list.page} pageSize={list.pageSize} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
        </div>
      </div>

      <FormDialog open={!!form} title="Change marks" submitLabel="Save" onClose={() => setForm(null)} onSubmit={save}>
        {form && (
          <>
            <p className="text-sm text-muted-foreground">{form.name} · {form.subject.name}</p>
            <Field label={`Exam marks (out of ${form.subject.examMax})`}>
              <input className={inputClass} type="number" min="0" max={form.subject.examMax} step="0.25" placeholder={form.subject.absent ? 'Absent' : `Now ${form.subject.exam}`} value={form.examMarks} onChange={(e) => setForm({ ...form, examMarks: e.target.value })} />
            </Field>
            {form.subject.internalMax > 0 && (
              <Field label={`Internal marks (out of ${form.subject.internalMax})`}>
                <input className={inputClass} type="number" min="0" max={form.subject.internalMax} step="0.01" placeholder={form.subject.internal === null ? 'Missing' : `Now ${form.subject.internal}`} value={form.internalMarks} onChange={(e) => setForm({ ...form, internalMarks: e.target.value })} />
              </Field>
            )}
            <p className="text-xs text-muted-foreground">Leave a box empty to use the automatic mark.</p>
            <Field label="Reason"><input className={inputClass} required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
          </>
        )}
      </FormDialog>
    </div>
  );
}
