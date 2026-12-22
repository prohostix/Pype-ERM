import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ListPagination } from '@/components/ui/list-pagination';
import { toast } from 'sonner';
import api from '@/lib/api';
import { ListBody, card, dangerButton, inputClass, outlineButton, row, showError, useDebounced, usePagedList } from './shared';

interface Candidate { id: string; student: { name: string; enrollmentNo: string | null; center: { name: string } | null } }
interface Found { id: string; name: string; enrollmentNo: string | null }

export function ExamCandidates({ examId, editable, onChanged }: { examId: string; editable: boolean; onChanged: () => void }) {
  const url = `/examinations/${examId}/candidates`;
  const [removed, setRemoved] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [addInput, setAddInput] = useState('');
  const [found, setFound] = useState<Found[]>([]);
  const addSearch = useDebounced(addInput);
  const list = usePagedList<Candidate>(url, { removed: removed ? 'true' : undefined, search: useDebounced(searchInput) || undefined });
  const counts = list.extra.counts || { listed: 0, removed: 0 };

  useEffect(() => {
    let outdated = false;
    if (addSearch.length < 2) { setFound([]); return; }
    api.get(`${url}/search`, { params: { search: addSearch } })
      .then((res) => { if (!outdated) setFound(res.data.data); })
      .catch((err) => { if (!outdated) showError(err, 'Could not search students'); });
    return () => { outdated = true; };
  }, [url, addSearch]);

  const run = async (request: () => Promise<unknown>) => {
    try {
      await request();
      list.reload();
      onChanged();
    } catch (err) {
      showError(err, 'Could not update the student list');
    }
  };

  const refresh = () => run(async () => {
    const res = await api.post(url, {});
    toast.success(res.data.added ? `${res.data.added} students added` : 'No new eligible students');
  });

  const add = (student: Found) => run(async () => {
    await api.post(url, { studentId: student.id });
    toast.success(`${student.name} added`);
    setAddInput('');
    setFound([]);
  });

  return (
    <div className={card}>
      <div className="px-6 py-5 border-b border-slate-100 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-semibold tracking-tight">Students</h3>
          <div className="flex flex-wrap gap-2">
            {[false, true].map((value) => (
              <button key={String(value)} type="button" onClick={() => setRemoved(value)}
                className={`rounded-full px-3.5 h-9 text-xs font-semibold ${removed === value ? 'bg-[#0b1d14] text-white' : 'bg-[#f4f6f3] text-slate-700'}`}>
                {value ? `Removed (${counts.removed})` : `Writing the exam (${counts.listed})`}
              </button>
            ))}
            {editable && <Button variant="outline" className={outlineButton} onClick={refresh}>Add newly eligible</Button>}
          </div>
        </div>
        <div className="grid lg:grid-cols-2 gap-3">
          <input className={inputClass} placeholder="Search this list by name or enrollment no." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          {editable && (
            <div className="relative">
              <input className={inputClass} placeholder="Add a student by name or enrollment no." value={addInput} onChange={(e) => setAddInput(e.target.value)} />
              {found.length > 0 && (
                <div className="absolute z-10 mt-1 w-full rounded-2xl bg-white border border-slate-200 shadow-lg p-1">
                  {found.map((s) => (
                    <button key={s.id} type="button" className="block w-full text-left rounded-xl px-3 py-2 text-sm hover:bg-[#f4f6f3]" onClick={() => add(s)}>
                      {s.name} <span className="text-xs text-muted-foreground">{s.enrollmentNo || 'No enrollment no.'}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="p-4 sm:p-5">
        <ListBody loading={list.loading} count={list.rows.length} empty={removed ? 'No removed students.' : 'No students on this list.'}>
          {list.rows.map((c) => (
            <div key={c.id} className={row}>
              <div>
                <div className="font-semibold text-slate-900">{c.student.name}</div>
                <div className="text-xs text-muted-foreground mt-0.5">{c.student.enrollmentNo || 'No enrollment no.'}{c.student.center && ` · ${c.student.center.name}`}</div>
              </div>
              {editable && (
                <Button variant="outline" className={removed ? outlineButton : dangerButton}
                  onClick={() => run(() => api.patch(`${url}/${c.id}`, { removed: !removed }))}>
                  {removed ? 'Put back' : 'Remove'}
                </Button>
              )}
            </div>
          ))}
        </ListBody>
        <ListPagination total={list.total} page={list.page} pageSize={list.pageSize} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
      </div>
    </div>
  );
}
