import { useState, useEffect, useRef } from 'react';
import { AlertTriangle, Download, Search } from 'lucide-react';
import * as XLSX from 'xlsx';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ListPagination } from '@/components/ui/list-pagination';
import { WorkInsights, WaitingDialog } from './WorkInsights';
import api from '@/lib/api';
import { toast } from 'sonner';

type Team = 'sales' | 'operations' | 'finance' | 'others';
type Row = Record<string, any> & { id: string; name: string };
interface Column { key: string; label: string; suffix?: string; total?: boolean }
interface Overview {
  items: { team: Team; text: string }[];
  stages: { team: string; label: string; waiting: number; late: number; stale: number; amount: number; oldestDays: number; buckets: number[] }[];
  branches: { id: string; name: string }[];
}

const TEAM_LABELS: Record<Team, string> = { sales: 'Sales', operations: 'Operations', finance: 'Finance', others: 'Others' };
const COMMON: Column[] = [
  { key: 'tasksDone', label: 'Tasks done', total: true },
  { key: 'tasksOverdue', label: 'Tasks overdue', total: true },
  { key: 'daysPresent', label: 'Days present' },
];
const COLUMNS: Record<Team, Column[]> = {
  sales: [
    { key: 'enrollments', label: 'Enrollments', total: true },
    { key: 'direct', label: 'Entered by staff', total: true },
    { key: 'link', label: 'Via link', total: true },
    { key: 'enrolled', label: 'Enrolled', total: true },
    { key: 'rejected', label: 'Rejected', total: true },
    { key: 'linksSent', label: 'Links sent', total: true },
    { key: 'conversion', label: 'Links used', suffix: '%' },
    { key: 'collected', label: 'Collected', total: true },
    { key: 'enrollmentTarget', label: 'Enrollment target', suffix: '%' },
    { key: 'enrollmentForecast', label: 'Enrollment forecast', suffix: '%' },
    { key: 'amountTarget', label: 'Amount target', suffix: '%' },
    { key: 'amountForecast', label: 'Amount forecast', suffix: '%' },
    { key: 'perDay', label: 'Enrollments / day' },
    ...COMMON,
  ],
  operations: [
    { key: 'reviewed', label: 'Reviewed', total: true },
    { key: 'rejected', label: 'Rejected', total: true },
    { key: 'averageDays', label: 'Avg. days to review' },
    { key: 'documentsIn', label: 'Documents received', total: true },
    { key: 'documentsOut', label: 'Documents dispatched', total: true },
    { key: 'perDay', label: 'Reviews / day' },
    ...COMMON,
  ],
  finance: [
    { key: 'reviewed', label: 'Verified', total: true },
    { key: 'receiptsVerified', label: 'Receipts verified', total: true },
    { key: 'rejected', label: 'Rejected', total: true },
    { key: 'averageDays', label: 'Avg. days to verify' },
    { key: 'payments', label: 'Payments recorded', total: true },
    { key: 'paymentAmount', label: 'Amount recorded', total: true },
    { key: 'perDay', label: 'Verifications / day' },
    ...COMMON,
  ],
  others: COMMON,
};
const BUCKETS = ['0–1 days', '2–3 days', '4–7 days', '8–30 days', 'Over 30 days'];
const BUCKET_COLORS = ['bg-[#8ae47e]', 'bg-amber-300', 'bg-amber-400', 'bg-red-400', 'bg-slate-400'];
const CARD = 'rounded-3xl bg-white border border-slate-100';

const pad = (n: number) => String(n).padStart(2, '0');
const dateKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const presetRange = (preset: string) => {
  const today = new Date();
  const from = new Date(today);
  if (preset === 'week') from.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  if (preset === 'month') from.setDate(1);
  return { from: dateKey(from), to: dateKey(today) };
};
const show = (value: any, suffix = '') => (value === null || value === undefined ? '—' : `${Number(value).toLocaleString()}${suffix}`);
const message = (err: any) => err.response?.data?.message || 'Failed to load the report';

function PeriodPicker({ range, onChange }: { range: { preset: string; from: string; to: string }; onChange: (r: { preset: string; from: string; to: string }) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Select value={range.preset} onValueChange={(preset) => onChange(preset === 'custom' ? { ...range, preset } : { preset, ...presetRange(preset) })}>
        <SelectTrigger className="rounded-full h-10 w-40"><SelectValue /></SelectTrigger>
        <SelectContent className="rounded-xl">
          <SelectItem value="today">Today</SelectItem>
          <SelectItem value="week">This week</SelectItem>
          <SelectItem value="month">This month</SelectItem>
          <SelectItem value="custom">Custom</SelectItem>
        </SelectContent>
      </Select>
      {range.preset === 'custom' && (['from', 'to'] as const).map((key) => (
        <Input key={key} type="date" aria-label={key} className="rounded-full h-10 w-40" value={range[key]}
          onChange={(e) => { if (e.target.value) onChange({ ...range, [key]: e.target.value }); }} />
      ))}
    </div>
  );
}

/** One person's figures, six-month trend and applications. `userId` is omitted for your own. */
function PersonReport({ userId, range }: { userId?: string; range: { from: string; to: string } }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const latest = useRef(0);

  useEffect(() => { setPage(1); }, [userId, range.from, range.to]);
  useEffect(() => {
    const request = ++latest.current;
    setError('');
    api.get(userId ? `/ceo/work-report/person/${userId}` : '/ceo/work-report/me', { params: { from: range.from, to: range.to, page, limit: pageSize } })
      .then((res) => { if (request === latest.current) setData(res.data.data); })
      .catch((err) => { if (request === latest.current) setError(message(err)); });
  }, [userId, range.from, range.to, page, pageSize]);

  if (error) return <p className="text-sm text-muted-foreground py-8 text-center">{error}</p>;
  if (!data) return <div className="h-40 bg-slate-100 rounded-2xl animate-pulse" />;
  const team: Team = data.person.team;
  const peak = Math.max(1, ...data.trend.map((t: any) => t.value));
  return (
    <div className="space-y-5 min-w-0">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {COLUMNS[team].map((c) => (
          <div key={c.key} className="rounded-2xl bg-[#f4f6f3] p-3">
            <p className="text-[11px] font-semibold text-muted-foreground">{c.label}</p>
            <p className="text-lg font-semibold tabular-nums">{show(data.figures?.[c.key], c.suffix)}</p>
          </div>
        ))}
      </div>
      <div>
        <p className="text-sm font-semibold mb-2">Last six months · {COLUMNS[team][0].label.toLowerCase()}</p>
        <div className="flex items-end gap-2 h-32">
          {data.trend.map((t: any) => (
            <div key={t.month} className="flex-1 flex flex-col items-center justify-end gap-1 h-full">
              <span className="text-xs tabular-nums">{t.value}</span>
              <div className="w-full rounded-t-lg bg-[#8ae47e]" style={{ height: `${(t.value / peak) * 70}%` }} />
              <span className="text-[10px] text-muted-foreground">{new Date(`${t.month}-01T00:00:00`).toLocaleDateString('en-US', { month: 'short' })}</span>
            </div>
          ))}
        </div>
      </div>
      {team !== 'others' && (
        <div>
          <p className="text-sm font-semibold mb-2">Applications in this period</p>
          {data.records.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : (
            <ul className="divide-y divide-slate-100">
              {data.records.map((r: any) => (
                <li key={r.id} className="py-2 text-sm flex flex-wrap justify-between gap-2">
                  <span className="min-w-0 break-words"><span className="font-semibold">{r.student}</span> <span className="text-muted-foreground">{r.program}</span></span>
                  <span className="text-muted-foreground capitalize">{r.status.replace(/_/g, ' ')} · {new Date(r.date).toLocaleDateString()}</span>
                </li>
              ))}
            </ul>
          )}
          <ListPagination total={data.total} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
        </div>
      )}
    </div>
  );
}

export function MyPerformancePanel() {
  const [range, setRange] = useState({ preset: 'month', ...presetRange('month') });
  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">My Performance</h2>
          <p className="text-muted-foreground text-sm mt-1.5">The same figures management sees about your work</p>
        </div>
        <PeriodPicker range={range} onChange={setRange} />
      </div>
      <div className={`${CARD} p-4 sm:p-5`}><PersonReport range={range} /></div>
    </div>
  );
}

export function WorkReportPanel() {
  const [range, setRange] = useState({ preset: 'month', ...presetRange('month') });
  const [team, setTeam] = useState<Team>('sales');
  const [branchId, setBranchId] = useState('all');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [report, setReport] = useState<{ data: Row[]; total: number; totals: Record<string, number>; previous: Record<string, number> } | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [person, setPerson] = useState<Row | null>(null);
  const [exporting, setExporting] = useState(false);
  const [stageOpen, setStageOpen] = useState<{ team: string; label: string } | null>(null);
  const latest = useRef(0);
  const branch = branchId === 'all' ? undefined : branchId;
  const params = { team, from: range.from, to: range.to, branchId: branch, search: query || undefined };

  useEffect(() => {
    const timer = setTimeout(() => { setQuery(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let current = true;
    api.get('/ceo/work-report/overview', { params: { branchId: branch } })
      .then((res) => { if (current) setOverview(res.data.data); })
      .catch((err) => { if (current) toast.error(message(err)); });
    return () => { current = false; };
  }, [branch]);

  useEffect(() => {
    const request = ++latest.current;
    setReport(null);
    api.get('/ceo/work-report', { params: { ...params, page, limit: pageSize } })
      .then((res) => { if (request === latest.current) setReport(res.data); })
      .catch((err) => { if (request === latest.current) toast.error(message(err)); });
  }, [team, range.from, range.to, branch, query, page, pageSize]);

  const exportExcel = async () => {
    setExporting(true);
    try {
      const res = await api.get('/ceo/work-report', { params: { ...params, export: '1' } });
      const sheet = XLSX.utils.json_to_sheet(res.data.data.map((row: Row) => ({
        Name: row.name, Designation: row.designation, Branch: row.branch,
        ...Object.fromEntries(COLUMNS[team].map((c) => [c.suffix ? `${c.label} (${c.suffix})` : c.label, row[c.key] ?? ''])),
      })));
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, TEAM_LABELS[team]);
      XLSX.writeFile(book, `work-report-${team}-${range.from}-to-${range.to}.xlsx`);
    } catch (err) {
      toast.error(message(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">Work Report</h2>
          <p className="text-muted-foreground text-sm mt-1.5">Who is doing what, where work is stuck, and who needs help</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <PeriodPicker range={range} onChange={(r) => { setRange(r); setPage(1); }} />
          {overview && overview.branches.length > 0 && (
            <Select value={branchId} onValueChange={(v) => { setBranchId(v); setPage(1); }}>
              <SelectTrigger className="rounded-full h-10 w-44"><SelectValue /></SelectTrigger>
              <SelectContent className="rounded-xl">
                <SelectItem value="all">All branches</SelectItem>
                {overview.branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <Button variant="outline" className="rounded-full h-10" onClick={exportExcel} disabled={exporting}>
            <Download className="w-4 h-4 mr-2" /> Export
          </Button>
        </div>
      </div>

      {overview && overview.items.length > 0 && (
        <div className="rounded-3xl bg-amber-50 border border-amber-100 p-5">
          <p className="font-semibold flex items-center gap-2"><AlertTriangle className="w-4 h-4 text-amber-600" /> Needs attention now</p>
          <ul className="mt-2 space-y-1">
            {overview.items.map((item) => (
              <li key={item.text}>
                <button type="button" className="text-sm text-left hover:underline" onClick={() => { setTeam(item.team); setPage(1); }}>{item.text}</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {overview && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {overview.stages.map((stage) => (
            <button key={stage.team} type="button" onClick={() => setStageOpen(stage)} className={`${CARD} p-4 text-left hover:border-[#8ae47e]`}>
              <p className="text-sm font-semibold">{stage.label}</p>
              <p className="text-2xl font-semibold tabular-nums mt-1">{stage.waiting} <span className="text-sm font-medium text-muted-foreground">waiting · {stage.late} late · {stage.stale} stale</span></p>
              <p className="text-xs text-muted-foreground">{stage.amount.toLocaleString()} paid and waiting</p>
              <div className="mt-3 space-y-1">
                {BUCKETS.map((label, i) => (
                  <div key={label} className="flex items-center gap-2 text-xs">
                    <span className="w-20 text-muted-foreground">{label}</span>
                    <div className="flex-1 h-2 rounded-full bg-slate-100">
                      <div className={`h-2 rounded-full ${BUCKET_COLORS[i]}`} style={{ width: `${stage.waiting ? (stage.buckets[i] / stage.waiting) * 100 : 0}%` }} />
                    </div>
                    <span className="w-8 text-right tabular-nums">{stage.buckets[i]}</span>
                  </div>
                ))}
              </div>
              <p className="text-xs font-semibold text-[#256c1d] mt-3">View applications</p>
            </button>
          ))}
        </div>
      )}

      <div className={`${CARD} overflow-hidden`}>
        <div className="px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100">
          <div className="flex flex-wrap gap-1">
            {(Object.keys(TEAM_LABELS) as Team[]).map((t) => (
              <button key={t} type="button" onClick={() => { setTeam(t); setPage(1); }}
                className={`h-10 px-4 rounded-full text-sm font-semibold ${team === t ? 'bg-[#0b1d14] text-white' : 'text-slate-600 hover:bg-[#f4f6f3]'}`}>
                {TEAM_LABELS[t]}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input className="rounded-full h-10 pl-10 sm:w-60" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name" />
          </div>
        </div>

        <div className="p-4 sm:p-5">
          {!report ? <div className="h-40 bg-slate-100 rounded-2xl animate-pulse" /> : report.total === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-12">No staff in this team.</p>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
                {COLUMNS[team].filter((c) => c.total).slice(0, 4).map((c) => (
                  <div key={c.key} className="rounded-2xl bg-[#f4f6f3] p-3">
                    <p className="text-[11px] font-semibold text-muted-foreground">{c.label}</p>
                    <p className="text-xl font-semibold tabular-nums">{show(report.totals[c.key] || 0)}</p>
                    <p className="text-[11px] text-muted-foreground">{show(report.previous[c.key] || 0)} the period before</p>
                  </div>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] text-muted-foreground border-b border-slate-100">
                      <th className="py-2 pr-4 font-semibold">Employee</th>
                      {COLUMNS[team].map((c) => <th key={c.key} className="py-2 px-3 font-semibold text-right whitespace-nowrap">{c.label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {report.data.map((row) => (
                      <tr key={row.id} className="border-b border-slate-50 hover:bg-[#f4f6f3]">
                        <td className="py-2.5 pr-4 whitespace-nowrap">
                          <button type="button" className="font-semibold text-left hover:underline" onClick={() => setPerson(row)}>{row.name}</button>
                          <p className="text-xs text-muted-foreground">{[row.designation, row.branch].filter(Boolean).join(' · ')}</p>
                        </td>
                        {COLUMNS[team].map((c) => <td key={c.key} className="py-2.5 px-3 text-right tabular-nums">{show(row[c.key], c.suffix)}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ListPagination total={report.total} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
            </>
          )}
        </div>
      </div>

      <WorkInsights from={range.from} to={range.to} branchId={branch} />

      <WaitingDialog stage={stageOpen} branchId={branch} onClose={() => setStageOpen(null)} />

      <Dialog open={Boolean(person)} onOpenChange={(open) => { if (!open) setPerson(null); }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto border-0 rounded-[2rem] bg-white">
          <DialogTitle className="text-xl font-semibold tracking-tight">{person?.name}</DialogTitle>
          {person && <PersonReport userId={person.id} range={range} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
