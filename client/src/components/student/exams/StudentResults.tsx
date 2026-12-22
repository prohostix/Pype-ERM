import { Button } from '@/components/ui/button';
import { ListPagination } from '@/components/ui/list-pagination';
import { downloadFile } from '@/components/panels/exams/download';
import { ListBody, card, outlineButton, usePagedList } from '@/components/panels/exams/shared';

interface Result {
  id: string; title: string; total: number; max: number; percentage: number; result: 'pass' | 'fail' | 'absent';
  subjects: { paperId: string; name: string; code: string; exam: number | null; internal: number | null; internalMax: number; total: number; max: number; absent: boolean; passed: boolean }[];
}

export function StudentResults() {
  const list = usePagedList<Result>('/student-portal/results');
  return (
    <div className={card}>
      <div className="px-6 py-4 border-b border-slate-100">
        <h3 className="text-lg font-semibold tracking-tight text-slate-900">Results</h3>
      </div>
      <div className="p-4 sm:p-5">
        <ListBody loading={list.loading} count={list.rows.length} empty="No results have been published yet.">
          {list.rows.map((r) => (
            <div key={r.id} className="p-4 rounded-2xl bg-[#f4f6f3] space-y-3 text-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold">{r.title}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{r.total} / {r.max} · {r.percentage}% · <span className="font-semibold capitalize">{r.result}</span></div>
                </div>
                <Button variant="outline" className={outlineButton} onClick={() => downloadFile(`/student-portal/results/${r.id}/marksheet`, 'marksheet.pdf')}>Download mark sheet</Button>
              </div>
              <div className="space-y-1">
                {r.subjects.map((s) => (
                  <div key={s.paperId} className="flex flex-wrap justify-between gap-2 rounded-xl bg-white px-3 py-2 text-sm">
                    <span>{s.name}</span>
                    <span className="tabular-nums text-slate-600">
                      {s.absent ? 'Absent' : `Exam ${s.exam}`}{s.internalMax > 0 && ` + Internal ${s.internal ?? 0}`} = {s.total} / {s.max} · {s.passed ? 'Pass' : 'Fail'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </ListBody>
        <ListPagination total={list.total} page={list.page} pageSize={list.pageSize} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
      </div>
    </div>
  );
}
