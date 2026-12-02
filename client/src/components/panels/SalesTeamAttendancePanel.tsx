import { useState, useEffect, useRef } from 'react';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { Input } from '@/components/ui/input';
import { ListPagination } from '@/components/ui/list-pagination';
import { ReportHeader, KpiTile, SectionCard, Avatar, EmptyState, LoadingRows } from './SalesReportKit';

const STATUS_LABEL: Record<string, string> = {
  present: 'Present', late: 'Late', absent: 'Absent', leave: 'On leave', half_day: 'Half day', wfh: 'Work from home',
};
const STATUS_STYLE: Record<string, string> = {
  present: 'bg-[#dff3da] text-[#256c1d]',
  wfh: 'bg-sky-50 text-sky-700',
  late: 'bg-amber-50 text-amber-700',
  half_day: 'bg-amber-50 text-amber-700',
  leave: 'bg-violet-50 text-violet-700',
  absent: 'bg-red-50 text-red-700',
};

const today = () => new Date().toISOString().split('T')[0];
const time = (v?: string | null) => (v ? new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—');

export function SalesTeamAttendancePanel() {
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);
  const [date, setDate] = useState(today());
  const [status, setStatus] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const latest = useRef(0);

  // Wait for typing to pause before searching
  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  const fetchData = async () => {
    const id = ++latest.current;
    setLoading(true);
    try {
      const res = await api.get('/sales/team-attendance', { params: { date, status: status || undefined, search: search || undefined, page, limit: pageSize } });
      if (id !== latest.current) return; // a newer request replaced this one
      setRows(res.data.data || []);
      setTotal(res.data.total || 0);
      setSummary(res.data.summary || {});
    } catch (err: any) {
      if (id === latest.current) toast.error(err.response?.data?.message || 'Failed to load team attendance');
    } finally {
      if (id === latest.current) setLoading(false);
    }
  };

  useEffect(() => { fetchData(); }, [date, status, search, page, pageSize]);

  const present = (summary.present || 0) + (summary.late || 0) + (summary.wfh || 0);
  const firstLoad = loading && !rows.length;

  return (
    <div className="space-y-6">
      <ReportHeader
        title="Team Attendance"
        subtitle="Who in your team is in, late, on leave or absent on a given day."
        filters={
          <>
            <input
              type="date" value={date} max={today()}
              onChange={(e) => { if (e.target.value) { setDate(e.target.value); setPage(1); } }}
              className="h-10 rounded-full border border-slate-200 bg-white px-4 text-sm"
            />
            <select
              value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}
              className="h-10 rounded-full border border-slate-200 bg-white px-4 text-sm"
            >
              <option value="">All statuses</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <div className="relative">
              <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Search member..." className="pl-9 h-10 rounded-full w-56" />
            </div>
          </>
        }
        onRefresh={fetchData}
        loading={loading}
        chips={[new Date(date).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })]}
      />

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiTile label="Team size" value={summary.total ?? 0} hint="people expected" tone="primary" loading={firstLoad} />
        <KpiTile label="Present" value={present} hint="incl. late and WFH" tone="success" loading={firstLoad} />
        <KpiTile label="On leave" value={summary.leave ?? 0} hint="approved leave" tone="info" loading={firstLoad} />
        <KpiTile label="Absent" value={summary.absent ?? 0} hint="no record, no leave" tone="danger" loading={firstLoad} />
      </div>

      <SectionCard title="Attendance roster">
        {firstLoad ? (
          <LoadingRows />
        ) : rows.length === 0 ? (
          <EmptyState text="No team members found for this selection." />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[#f4f6f3] text-xs uppercase tracking-wide text-slate-500">
                    <th className="px-5 py-3 text-left font-semibold">Member</th>
                    <th className="px-4 py-3 text-left font-semibold">Status</th>
                    <th className="px-4 py-3 text-center font-semibold">Check in</th>
                    <th className="px-4 py-3 text-center font-semibold">Check out</th>
                    <th className="px-5 py-3 text-right font-semibold">Hours</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.id} className="hover:bg-[#f7faf6] transition-colors">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3">
                          <Avatar name={r.name} />
                          <div className="min-w-0">
                            <p className="font-semibold truncate text-slate-900">{r.name}</p>
                            <p className="text-xs text-muted-foreground truncate">{r.designation}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${STATUS_STYLE[r.status] || 'bg-slate-100 text-slate-700'}`}>
                          {STATUS_LABEL[r.status] || r.status}
                        </span>
                        {r.lateMinutes > 0 && <span className="ml-2 text-xs text-muted-foreground">{r.lateMinutes} min late</span>}
                      </td>
                      <td className="px-4 py-3 text-center tabular-nums">{time(r.checkIn)}</td>
                      <td className="px-4 py-3 text-center tabular-nums">{time(r.checkOut)}</td>
                      <td className="px-5 py-3 text-right tabular-nums">{r.workingHours ? r.workingHours.toFixed(1) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-5 pb-4">
              <ListPagination total={total} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
            </div>
          </>
        )}
      </SectionCard>
    </div>
  );
}
