import { useState, useEffect, useRef } from 'react';
import { Bell, Download } from 'lucide-react';
import * as XLSX from 'xlsx';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { ListPagination } from '@/components/ui/list-pagination';
import api from '@/lib/api';
import { toast } from 'sonner';

const CARD = 'rounded-3xl bg-white border border-slate-100 p-4 sm:p-5 min-w-0';
const message = (err: any, fallback: string) => err.response?.data?.message || fallback;
const GROUPS = [{ id: 'late', label: 'Late (3–30 days)' }, { id: 'stale', label: 'Stale (over 30 days)' }, { id: 'all', label: 'All waiting' }];

/** The applications behind one stage, with a reminder to whoever holds the late ones */
export function WaitingDialog({ stage, branchId, onClose }: { stage: { team: string; label: string } | null; branchId?: string; onClose: () => void }) {
  const [group, setGroup] = useState('late');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [list, setList] = useState<{ data: any[]; total: number } | null>(null);
  const [sending, setSending] = useState(false);
  const latest = useRef(0);

  useEffect(() => { setGroup('late'); setPage(1); }, [stage?.team]);
  useEffect(() => {
    if (!stage) return;
    const request = ++latest.current;
    setList(null);
    api.get('/ceo/work-report/waiting', { params: { stage: stage.team, group, branchId, page, limit: pageSize } })
      .then((res) => { if (request === latest.current) setList(res.data); })
      .catch((err) => { if (request === latest.current) toast.error(message(err, 'Failed to load applications')); });
  }, [stage?.team, group, branchId, page, pageSize]);

  const remind = async () => {
    setSending(true);
    try {
      const res = await api.post('/ceo/work-report/nudge', { stage: stage!.team, branchId });
      toast.success(`Reminder sent to ${res.data.sent} ${res.data.sent === 1 ? 'person' : 'people'}`);
    } catch (err) {
      toast.error(message(err, 'Failed to send the reminder'));
    } finally {
      setSending(false);
    }
  };

  const exportExcel = async () => {
    try {
      const res = await api.get('/ceo/work-report/waiting', { params: { stage: stage!.team, group, branchId, export: '1' } });
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(res.data.data.map((r: any) => ({
        Student: r.student, Program: r.program, 'Sales person': r.salesPerson, Status: r.status.replace(/_/g, ' '), 'Days waiting': r.days, Amount: r.amount,
      }))), 'Waiting');
      XLSX.writeFile(book, `waiting-${stage!.team}-${group}.xlsx`);
    } catch (err) {
      toast.error(message(err, 'Failed to export'));
    }
  };

  return (
    <Dialog open={Boolean(stage)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto border-0 rounded-[2rem] bg-white">
        <DialogTitle className="text-xl font-semibold tracking-tight">{stage?.label}</DialogTitle>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {GROUPS.map((g) => (
              <button key={g.id} type="button" onClick={() => { setGroup(g.id); setPage(1); }}
                className={`h-9 px-3 rounded-full text-sm font-semibold ${group === g.id ? 'bg-[#0b1d14] text-white' : 'text-slate-600 hover:bg-[#f4f6f3]'}`}>{g.label}</button>
            ))}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" className="rounded-full h-9" onClick={exportExcel}><Download className="w-4 h-4 mr-2" /> Export</Button>
            <Button className="rounded-full h-9 bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold" onClick={remind} disabled={sending}>
              <Bell className="w-4 h-4 mr-2" /> Remind about late
            </Button>
          </div>
        </div>
        {!list ? <div className="h-32 bg-slate-100 rounded-2xl animate-pulse" /> : list.total === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-10">Nothing here.</p>
        ) : (
          <div className="min-w-0">
            <ul className="divide-y divide-slate-100">
              {list.data.map((r) => (
                <li key={r.id} className="py-2.5 flex flex-wrap justify-between gap-2 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold break-words">{r.student}</p>
                    <p className="text-xs text-muted-foreground">{[r.program, r.salesPerson].filter(Boolean).join(' · ')}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold tabular-nums">{r.days} days</p>
                    <p className="text-xs text-muted-foreground capitalize">{r.status.replace(/_/g, ' ')}{r.amount ? ` · ${r.amount.toLocaleString()}` : ''}</p>
                  </div>
                </li>
              ))}
            </ul>
            <ListPagination total={list.total} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const Ranked = ({ title, rows }: { title: string; rows: { label: string; count: number }[] }) => (
  <div>
    <p className="text-xs font-semibold text-muted-foreground mb-1">{title}</p>
    {rows.length === 0 ? <p className="text-sm text-muted-foreground">No rejections.</p> : rows.map((r) => (
      <div key={r.label} className="flex justify-between gap-3 text-sm py-1">
        <span className="min-w-0 break-words">{r.label}</span><span className="tabular-nums font-semibold">{r.count}</span>
      </div>
    ))}
  </div>
);

/** Money overdue, weekly flow, link drop-off, rejections and branches */
export function WorkInsights({ from, to, branchId }: { from: string; to: string; branchId?: string }) {
  const [data, setData] = useState<any>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const latest = useRef(0);

  useEffect(() => { setPage(1); }, [branchId]);
  useEffect(() => {
    const request = ++latest.current;
    api.get('/ceo/work-report/insights', { params: { from, to, branchId, page, limit: pageSize } })
      .then((res) => { if (request === latest.current) setData(res.data.data); })
      .catch((err) => { if (request === latest.current) toast.error(message(err, 'Failed to load the report')); });
  }, [from, to, branchId, page, pageSize]);

  if (!data) return <div className="h-40 bg-slate-100 rounded-3xl animate-pulse" />;
  const widest = Math.max(1, ...data.funnel.map((f: any) => f.count));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
      {data.flow.map((f: any) => {
        const peak = Math.max(1, ...f.weeks.flatMap((w: any) => [w.arrived, w.cleared]));
        return (
          <div key={f.stage} className={CARD}>
            <p className="text-sm font-semibold capitalize">{f.stage} · last eight weeks</p>
            <p className="text-xs text-muted-foreground"><span className="text-amber-600 font-semibold">Arrived</span> against <span className="text-[#256c1d] font-semibold">cleared</span></p>
            <div className="flex items-end gap-2 h-32 mt-3">
              {f.weeks.map((w: any) => (
                <div key={w.start} className="flex-1 h-full flex flex-col justify-end items-center gap-1" title={`Week of ${w.start}: ${w.arrived} arrived, ${w.cleared} cleared`}>
                  <div className="flex items-end gap-0.5 w-full flex-1">
                    <div className="flex-1 rounded-t bg-amber-300" style={{ height: `${(w.arrived / peak) * 100}%` }} />
                    <div className="flex-1 rounded-t bg-[#8ae47e]" style={{ height: `${(w.cleared / peak) * 100}%` }} />
                  </div>
                  <span className="text-[10px] text-muted-foreground tabular-nums">{w.start.slice(8)}/{w.start.slice(5, 7)}</span>
                </div>
              ))}
            </div>
          </div>
        );
      })}

      <div className={CARD}>
        <p className="text-sm font-semibold mb-2">Link funnel</p>
        {data.funnel.map((f: any) => (
          <div key={f.label} className="mb-2">
            <div className="flex justify-between text-sm"><span>{f.label}</span><span className="tabular-nums font-semibold">{f.count}</span></div>
            <div className="h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-[#8ae47e]" style={{ width: `${(f.count / widest) * 100}%` }} /></div>
          </div>
        ))}
      </div>

      <div className={`${CARD} space-y-4`}>
        <p className="text-sm font-semibold">Rejections</p>
        <Ranked title="Reasons" rows={data.rejectionReasons} />
        {data.rejectionPeople.length > 0 && <Ranked title="By sales person" rows={data.rejectionPeople} />}
      </div>

      <div className={`${CARD} lg:col-span-2`}>
        <p className="text-sm font-semibold">Overdue fees · {data.overdue.amount.toLocaleString()}</p>
        <p className="text-xs text-muted-foreground mb-2">Unpaid past the due date, as of today</p>
        {data.overdue.total === 0 ? <p className="text-sm text-muted-foreground">Nothing overdue.</p> : (
          <>
            <ul className="divide-y divide-slate-100">
              {data.overdue.rows.map((r: any) => (
                <li key={r.id} className="py-2 flex justify-between gap-3 text-sm">
                  <span className="min-w-0 break-words">{r.name} <span className="text-muted-foreground">· {r.students} student{r.students === 1 ? '' : 's'}</span></span>
                  <span className="tabular-nums font-semibold">{r.amount.toLocaleString()}</span>
                </li>
              ))}
            </ul>
            <ListPagination total={data.overdue.total} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
          </>
        )}
      </div>

      {data.branches.length > 0 && (
        <div className={`${CARD} lg:col-span-2 overflow-x-auto`}>
          <p className="text-sm font-semibold mb-2">Branches</p>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] text-muted-foreground border-b border-slate-100">
                <th className="py-2">Branch</th><th className="py-2 text-right">Enrollments</th><th className="py-2 text-right">Collected</th><th className="py-2 text-right">Late now</th>
              </tr>
            </thead>
            <tbody>
              {data.branches.map((b: any) => (
                <tr key={b.id} className="border-b border-slate-50">
                  <td className="py-2">{b.name}</td>
                  <td className="py-2 text-right tabular-nums">{b.enrollments}</td>
                  <td className="py-2 text-right tabular-nums">{b.collected.toLocaleString()}</td>
                  <td className="py-2 text-right tabular-nums">{b.late}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
