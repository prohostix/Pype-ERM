import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import api from '@/lib/api';

export interface ProgramOption { id: string; name: string; universityId: string; totalSemesters: number }
export interface ExamOptions { universities: { id: string; name: string }[]; programs: ProgramOption[] }

export const inputClass = 'w-full h-11 rounded-xl bg-[#f4f6f3] border border-transparent px-4 text-sm outline-none focus:bg-white focus:border-[#54b947] focus:ring-4 focus:ring-[#54b947]/20 disabled:opacity-50';
export const primaryButton = 'h-10 rounded-full px-5 bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold';
export const outlineButton = 'h-10 rounded-full px-5 bg-white border-slate-200 hover:bg-[#eaf6e6]';
export const dangerButton = 'h-10 rounded-full px-5 bg-white text-red-600 border-red-200 hover:bg-red-50';
export const card = 'rounded-3xl bg-white border border-slate-100 overflow-hidden';
export const row = 'flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-4 sm:p-5 rounded-2xl bg-[#f4f6f3]';

export const semesterLabel = (n: number) => (n ? `Semester ${n}` : 'Whole program');

export const showError = (err: any, fallback: string) => toast.error(err?.response?.data?.message || fallback);

/** Deleting goes through the approval flow, which shows its own messages. */
export const deleteRecord = async (url: string, done: () => void) => {
  try {
    await api.delete(url);
    toast.success('Deleted');
    done();
  } catch (err: any) {
    if (!err?.isDeleteRequest && err?.message !== 'Delete request cancelled.') showError(err, 'Could not delete');
  }
};

/** One page of a server list. A change of filters goes back to page 1, and late replies are ignored. */
export function usePagedList<T>(url: string, filters: Record<string, string | undefined> = {}) {
  const key = JSON.stringify(filters);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [applied, setApplied] = useState(key);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ rows: T[]; total: number; extra: any }>({ rows: [], total: 0, extra: {} });
  const [loading, setLoading] = useState(true);

  if (applied !== key) {
    setApplied(key);
    setPage(1);
  }

  useEffect(() => {
    let outdated = false;
    setLoading(true);
    api.get(url, { params: { ...JSON.parse(applied), page, limit: pageSize } })
      .then((res) => {
        if (outdated) return;
        const total = res.data.total ?? 0;
        // The last row of the last page was removed
        if (page > 1 && !res.data.data.length) setPage(Math.max(1, Math.ceil(total / pageSize)));
        setResult({ rows: res.data.data || [], total, extra: res.data });
      })
      .catch((err) => { if (!outdated) showError(err, 'Could not load the list'); })
      .finally(() => { if (!outdated) setLoading(false); });
    return () => { outdated = true; };
  }, [url, applied, page, pageSize, refresh]);

  const reload = useCallback(() => setRefresh((n) => n + 1), []);
  return {
    ...result, loading, page, pageSize, setPage, reload,
    setPageSize: (size: number) => { setPageSize(size); setPage(1); },
  };
}

/** The value once typing has paused. */
export function useDebounced(value: string, delay = 400) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled.trim();
}

export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block space-y-1.5">
    <span className="text-sm font-medium text-slate-700">{label}</span>
    {children}
  </label>
);

export function ListBody({ loading, empty, count, children }: { loading: boolean; empty: string; count: number; children: ReactNode }) {
  if (loading && !count) return <div className="space-y-3">{[1, 2, 3].map((i) => <div key={i} className="h-20 bg-slate-100 rounded-2xl animate-pulse" />)}</div>;
  if (!count) return <div className="text-center py-12 text-sm text-muted-foreground">{empty}</div>;
  return <div className={`space-y-3 ${loading ? 'opacity-60' : ''}`}>{children}</div>;
}

export function FormDialog({ open, title, submitLabel, onClose, onSubmit, children }: {
  open: boolean; title: string; submitLabel: string; onClose: () => void; onSubmit: () => Promise<void>; children: ReactNode;
}) {
  const [saving, setSaving] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await onSubmit();
    } catch (err) {
      showError(err, 'Could not save');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="w-[96vw] sm:max-w-xl max-h-[92vh] overflow-y-auto rounded-[2rem] border-0 bg-white p-6 sm:p-8">
        <DialogHeader className="text-left">
          <DialogTitle className="text-2xl font-semibold tracking-tight">{title}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {children}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" className={outlineButton} onClick={onClose}>Cancel</Button>
            <Button type="submit" className={primaryButton} disabled={saving}>{saving ? 'Saving…' : submitLabel}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** University, program and semester pickers. The university only narrows the program list. */
export function ProgramPicker({ options, value, onChange }: {
  options: ExamOptions;
  value: { universityId: string; programId: string; semester: string };
  onChange: (value: { universityId: string; programId: string; semester: string }) => void;
}) {
  const programs = options.programs.filter((p) => p.universityId === value.universityId);
  const total = options.programs.find((p) => p.id === value.programId)?.totalSemesters || 0;
  return (
    <>
      <Field label="University">
        <select className={inputClass} required value={value.universityId} onChange={(e) => onChange({ universityId: e.target.value, programId: '', semester: '' })}>
          <option value="">Choose university</option>
          {options.universities.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </Field>
      <Field label="Program">
        <select className={inputClass} required disabled={!value.universityId} value={value.programId} onChange={(e) => onChange({ ...value, programId: e.target.value, semester: '' })}>
          <option value="">Choose program</option>
          {programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>
      {total > 0 && (
        <Field label="Semester">
          <select className={inputClass} required value={value.semester} onChange={(e) => onChange({ ...value, semester: e.target.value })}>
            <option value="">Choose semester</option>
            {Array.from({ length: total }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Semester {n}</option>)}
          </select>
        </Field>
      )}
    </>
  );
}
