import { useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ListPagination } from '@/components/ui/list-pagination';
import { toast } from 'sonner';
import api from '@/lib/api';
import {
  Field, FormDialog, ListBody, card, dangerButton, deleteRecord, inputClass, outlineButton, primaryButton,
  showError, usePagedList,
} from './shared';

interface Question { id: string; questionText: string; options: string[]; correctIndex: number; marks: number }

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const blank = { id: '', questionText: '', options: ['', '', '', ''], correctIndex: 0, marks: '1' };
const HEADINGS = ['Question', ...LETTERS.map((l) => `Option ${l}`), 'Correct', 'Marks'];

const downloadTemplate = async () => {
  const XLSX = await import('xlsx');
  const sheet = XLSX.utils.aoa_to_sheet([HEADINGS, ['What is 2 + 2?', '3', '4', '5', '6', '', '', 'B', 1]]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Questions');
  XLSX.writeFile(book, 'question-template.xlsx');
};

const readQuestions = async (file: File) => {
  const XLSX = await import('xlsx');
  const book = XLSX.read(await file.arrayBuffer());
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(book.Sheets[book.SheetNames[0]], { defval: '' });
  return rows.map((r) => {
    const options = LETTERS.map((l) => String(r[`Option ${l}`] ?? '').trim());
    // Blank columns at the end are unused; a blank one in between is reported by the server
    while (options.length && !options[options.length - 1]) options.pop();
    return {
      questionText: String(r.Question ?? '').trim(),
      options,
      correctIndex: LETTERS.indexOf(String(r.Correct ?? '').trim().toUpperCase()),
      marks: r.Marks === '' ? 1 : Number(r.Marks),
    };
  });
};

export function ExamQuestions({ examId, paper, editable, onBack }: {
  examId: string; paper: { id: string; maxMarks: number; subject: { name: string } }; editable: boolean; onBack: () => void;
}) {
  const url = `/examinations/${examId}/papers/${paper.id}/questions`;
  const list = usePagedList<Question>(url);
  const [form, setForm] = useState<typeof blank | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const totalMarks: number = list.extra.totalMarks ?? 0;

  const save = async () => {
    if (!form) return;
    const body = { ...form, marks: Number(form.marks) };
    if (form.id) await api.put(`${url}/${form.id}`, body);
    else await api.post(url, body);
    toast.success('Question saved');
    setForm(null);
    list.reload();
  };

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const questions = await readQuestions(file);
      const res = await api.post(url, { questions });
      toast.success(`${res.data.added} questions added`);
      list.reload();
    } catch (err) {
      showError(err, 'Could not read the file');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-4">
      <Button variant="outline" className={outlineButton} onClick={onBack}><ArrowLeft className="w-4 h-4 mr-2" />Back to exam</Button>
      <div className={card}>
        <div className="px-6 py-5 border-b border-slate-100 flex flex-col lg:flex-row gap-3 lg:items-center justify-between">
          <div>
            <h3 className="text-lg font-semibold tracking-tight">{paper.subject.name}: questions</h3>
            <p className={`text-sm mt-0.5 ${totalMarks === paper.maxMarks ? 'text-[#256c1d]' : 'text-amber-700'}`}>
              {list.total} questions · {totalMarks} of {paper.maxMarks} marks
            </p>
          </div>
          {editable && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" className={outlineButton} onClick={downloadTemplate}>Excel template</Button>
              <Button variant="outline" className={outlineButton} disabled={uploading} onClick={() => fileInput.current?.click()}>{uploading ? 'Uploading…' : 'Upload Excel'}</Button>
              <Button className={primaryButton} onClick={() => setForm(blank)}>Add question</Button>
              <input ref={fileInput} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) upload(file); }} />
            </div>
          )}
        </div>
        <div className="p-4 sm:p-5">
          <ListBody loading={list.loading} count={list.rows.length} empty="No questions yet.">
            {list.rows.map((q, i) => (
              <div key={q.id} className="p-4 sm:p-5 rounded-2xl bg-[#f4f6f3] space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <p className="font-semibold text-slate-900 whitespace-pre-wrap">{(list.page - 1) * list.pageSize + i + 1}. {q.questionText}</p>
                  <span className="shrink-0 rounded-full bg-white px-3 py-0.5 text-xs font-semibold">{q.marks} marks</span>
                </div>
                <ul className="grid sm:grid-cols-2 gap-1 text-sm">
                  {q.options.map((o, n) => <li key={n} className={n === q.correctIndex ? 'font-semibold text-[#256c1d]' : 'text-slate-600'}>{LETTERS[n]}. {o}{n === q.correctIndex && ' ✓'}</li>)}
                </ul>
                {editable && (
                  <div className="flex gap-2">
                    <Button variant="outline" className={outlineButton} onClick={() => setForm({ ...q, marks: String(q.marks), options: [...q.options] })}>Edit</Button>
                    <Button variant="outline" className={dangerButton} onClick={() => deleteRecord(`${url}/${q.id}`, list.reload)}>Delete</Button>
                  </div>
                )}
              </div>
            ))}
          </ListBody>
          <ListPagination total={list.total} page={list.page} pageSize={list.pageSize} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
        </div>
      </div>

      <FormDialog open={!!form} title={form?.id ? 'Edit question' : 'Add question'} submitLabel="Save" onClose={() => setForm(null)} onSubmit={save}>
        {form && (
          <>
            <Field label="Question"><textarea className={`${inputClass} h-24 py-3`} required value={form.questionText} onChange={(e) => setForm({ ...form, questionText: e.target.value })} /></Field>
            <div className="space-y-2">
              <span className="text-sm font-medium text-slate-700">Options (select the correct one)</span>
              {form.options.map((option, n) => (
                <div key={n} className="flex items-center gap-2">
                  <input type="radio" name="correct" aria-label={`Option ${LETTERS[n]} is correct`} checked={form.correctIndex === n} onChange={() => setForm({ ...form, correctIndex: n })} />
                  <input className={inputClass} required placeholder={`Option ${LETTERS[n]}`} value={option} onChange={(e) => setForm({ ...form, options: form.options.map((o, i) => (i === n ? e.target.value : o)) })} />
                  {form.options.length > 2 && (
                    <button type="button" className="text-xs text-red-600" onClick={() => setForm({
                      ...form,
                      options: form.options.filter((_, i) => i !== n),
                      correctIndex: form.correctIndex > n ? form.correctIndex - 1 : form.correctIndex === n ? 0 : form.correctIndex,
                    })}>Remove</button>
                  )}
                </div>
              ))}
              {form.options.length < LETTERS.length && <button type="button" className="text-sm font-semibold text-[#256c1d]" onClick={() => setForm({ ...form, options: [...form.options, ''] })}>+ Add option</button>}
            </div>
            <Field label="Marks"><input className={inputClass} type="number" min="0.25" step="0.25" required value={form.marks} onChange={(e) => setForm({ ...form, marks: e.target.value })} /></Field>
          </>
        )}
      </FormDialog>
    </div>
  );
}
