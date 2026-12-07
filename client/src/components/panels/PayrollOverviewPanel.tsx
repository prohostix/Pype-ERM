import { useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ListPagination } from '@/components/ui/list-pagination';
import api from '@/lib/api';
import { moneyFull as money } from '@/lib/currency';

interface Row {
  id: string;
  month: string;
  status: string;
  basicSalary: number;
  allowances: Record<string, number> | null;
  deductions: Record<string, number> | null;
  bonus: number | null;
  overtime: number | null;
  grossSalary: number;
  netSalary: number;
  remarks: string | null;
  user: { name: string; designation: string | null; branch: { name: string } | null };
}

interface Result {
  data: Row[];
  total: number;
  totalGross: number;
  totalNet: number;
  month: string;
  months: string[];
  branches: { id: string; name: string }[];
}

const STATUS: Record<string, { label: string; color: string; dot: string }> = {
  draft: { label: 'Draft', color: 'bg-slate-100 text-slate-600', dot: 'bg-slate-400' },
  processed: { label: 'Processed', color: 'bg-sky-50 text-sky-700', dot: 'bg-sky-500' },
  confirmed: { label: 'Confirmed', color: 'bg-amber-50 text-amber-700', dot: 'bg-amber-500' },
  transferred_to_finance: { label: 'With Finance', color: 'bg-violet-50 text-violet-700', dot: 'bg-violet-500' },
  paid: { label: 'Paid', color: 'bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500' },
};

const monthName = (m: string) =>
  /^\d{4}-\d{2}$/.test(m) ? new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : m;
const select = 'h-11 rounded-full border border-slate-200 bg-white px-4 text-sm text-slate-700';
const columns = 'lg:grid lg:grid-cols-[minmax(0,2.4fr)_minmax(0,1.4fr)_repeat(3,minmax(0,1fr))_8.5rem] lg:items-center lg:gap-4';

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
/** "lateArrival" or "late_arrival" reads as "Late arrival"; short keys such as HRA and PF stay capitals */
const itemName = (key: string) => {
  if (/^(hra|pf|esi|tds|lop)$/i.test(key)) return key.toUpperCase();
  const words = key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const deducted = (row: Row) => Math.max(0, row.grossSalary - row.netSalary);

function StatusPill({ status }: { status: string }) {
  const s = STATUS[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ${s?.color || 'bg-slate-100'}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${s?.dot || 'bg-slate-400'}`} />
      {s?.label || status}
    </span>
  );
}

function Breakdown({ title, lines, totalLabel, total }: { title: string; lines: [string, number][]; totalLabel: string; total: number }) {
  return (
    <div className="rounded-2xl bg-[#f4f6f3] p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</p>
      <dl className="mt-3 space-y-2 text-sm">
        {lines.length === 0 && <p className="text-muted-foreground">None</p>}
        {lines.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className="text-slate-600">{label}</dt>
            <dd className="tabular-nums">{money(value)}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-4 border-t border-slate-200 pt-2 font-semibold">
          <dt>{totalLabel}</dt>
          <dd className="tabular-nums">{money(total)}</dd>
        </div>
      </dl>
    </div>
  );
}

export function PayrollOverviewPanel() {
  const [filters, setFilters] = useState({ branchId: 'all', month: '', status: 'all', search: '' });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Row | null>(null);
  const [reload, setReload] = useState(0);

  const change = (patch: Partial<typeof filters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };

  useEffect(() => {
    if (search === filters.search) return;
    const timer = setTimeout(() => change({ search }), 350);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let current = true;
    setLoading(true);
    api.get('/payroll/overview', { params: { ...filters, month: filters.month || undefined, page, limit } })
      .then((res) => { if (current) { setResult(res.data); setError(''); } })
      .catch((err) => { if (current) { setResult(null); setError(err.response?.data?.message || 'Failed to load payroll'); } })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [filters, page, limit, reload]);

  const rows = result?.data || [];
  const filtered = filters.branchId !== 'all' || filters.status !== 'all' || !!search || !!filters.month;
  const clearFilters = () => {
    setSearch('');
    change({ branchId: 'all', month: '', status: 'all', search: '' });
  };

  const month = filters.month || result?.month || 'all';
  const branchName = result?.branches.find((b) => b.id === filters.branchId)?.name || 'All branches';
  const stats = [
    { label: 'Net payable', value: money(result?.totalNet), hint: `${branchName} · ${month === 'all' ? 'All months' : monthName(month)}`, primary: true },
    { label: 'Gross salary', value: money(result?.totalGross), hint: 'Before deductions' },
    { label: 'Deductions', value: money(Math.max(0, (result?.totalGross || 0) - (result?.totalNet || 0))), hint: 'Gross minus net' },
    { label: 'Payroll records', value: (result?.total || 0).toLocaleString(), hint: 'Matching these filters' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">Payroll</h2>
          <p className="text-muted-foreground text-sm mt-1.5">Salaries generated by HR, by branch and month.</p>
        </div>
        <Button variant="outline" className="h-11 px-5 rounded-full border-slate-200 bg-white" disabled={loading} onClick={() => setReload((n) => n + 1)}>
          <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className={`rounded-3xl border p-5 ${s.primary ? 'border-[#0b1d14] bg-[#0b1d14] text-white' : 'border-slate-100 bg-white'}`}>
            <p className={`text-sm ${s.primary ? 'text-white/70' : 'text-muted-foreground'}`}>{s.label}</p>
            <p className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums ${s.primary ? 'text-[#8ae47e]' : ''}`}>{s.value}</p>
            <p className={`mt-1 truncate text-xs ${s.primary ? 'text-white/60' : 'text-muted-foreground'}`}>{s.hint}</p>
          </div>
        ))}
      </div>

      <div className="rounded-3xl border border-slate-100 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full lg:w-72 lg:mr-auto">
            <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input aria-label="Search employee" className="h-11 rounded-full border-slate-200 bg-white pl-11" placeholder="Search employee" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select aria-label="Branch" className={select} value={filters.branchId} onChange={(e) => change({ branchId: e.target.value })}>
            <option value="all">All branches</option>
            {result?.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <select aria-label="Month" className={select} value={month} onChange={(e) => change({ month: e.target.value })}>
            <option value="all">All months</option>
            {result?.months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
            {/* Keeps the chosen month visible when the chosen branch has no payroll for it */}
            {filters.month && filters.month !== 'all' && !result?.months.includes(filters.month) && (
              <option value={filters.month}>{monthName(filters.month)}</option>
            )}
          </select>
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Status">
          {[['all', 'All'], ...Object.entries(STATUS).map(([value, s]) => [value, s.label])].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={filters.status === value} onClick={() => change({ status: value })}
              className={`h-9 rounded-full px-4 text-sm font-medium transition-colors ${filters.status === value ? 'bg-[#0b1d14] text-white' : 'bg-[#f4f6f3] text-slate-600 hover:bg-slate-200'}`}>
              {label}
            </button>
          ))}
          {filtered && (
            <button type="button" onClick={clearFilters} className="h-9 px-3 text-sm font-medium text-slate-500 underline-offset-4 hover:underline">
              Clear filters
            </button>
          )}
        </div>

        {error ? (
          <p className="py-14 text-center text-sm text-red-600">{error}</p>
        ) : rows.length === 0 ? (
          loading ? (
            <div className="space-y-2">{[1, 2, 3, 4, 5].map((n) => <div key={n} className="h-16 animate-pulse rounded-2xl bg-[#f4f6f3]" />)}</div>
          ) : (
            <p className="py-14 text-center text-sm text-muted-foreground">No payroll found for these filters.</p>
          )
        ) : (
          <div className={loading ? 'opacity-60' : ''}>
            <div className={`hidden ${columns} rounded-2xl bg-[#f4f6f3] px-4 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500`}>
              <span>Employee</span>
              <span>Branch</span>
              <span className="text-right">Gross</span>
              <span className="text-right">Deductions</span>
              <span className="text-right">Net salary</span>
              <span>Status</span>
            </div>
            <div className="divide-y divide-slate-100">
              {rows.map((row) => (
                <button key={row.id} type="button" onClick={() => setSelected(row)}
                  className={`block w-full text-left px-2 lg:px-4 py-3 transition-colors hover:bg-[#f4f6f3]/60 ${columns}`}>
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#e3f8df] text-sm font-semibold text-[#0b1d14]">{initials(row.user.name)}</span>
                    <div className="min-w-0">
                      <p className="truncate font-medium">{row.user.name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {[row.user.designation, month === 'all' && monthName(row.month)].filter(Boolean).join(' · ') || 'No designation'}
                      </p>
                    </div>
                  </div>
                  <p className="mt-2 lg:mt-0 truncate text-sm text-slate-600">{row.user.branch?.name || 'No branch'}</p>
                  <p className="hidden lg:block text-right text-sm tabular-nums">{money(row.grossSalary)}</p>
                  <p className={`hidden lg:block text-right text-sm tabular-nums ${deducted(row) ? 'text-rose-600' : 'text-slate-400'}`}>
                    {deducted(row) ? `−${money(deducted(row))}` : '—'}
                  </p>
                  <div className="mt-2 lg:mt-0 flex items-center justify-between lg:block lg:text-right">
                    <p className="font-semibold tabular-nums">{money(row.netSalary)}</p>
                    <span className="lg:hidden"><StatusPill status={row.status} /></span>
                  </div>
                  <span className="hidden lg:block"><StatusPill status={row.status} /></span>
                </button>
              ))}
            </div>
          </div>
        )}
        <ListPagination total={result?.total || 0} page={page} pageSize={limit} onPageChange={setPage}
          onPageSizeChange={(size) => { setLimit(size); setPage(1); }} />
      </div>

      <Dialog open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="rounded-[2rem] border-0 bg-white max-h-[85vh] overflow-y-auto">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle className="text-xl">{selected.user.name}</DialogTitle>
                <DialogDescription>
                  {[selected.user.designation, selected.user.branch?.name, monthName(selected.month)].filter(Boolean).join(' · ')}
                </DialogDescription>
              </DialogHeader>
              <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#0b1d14] p-5 text-white">
                <div>
                  <p className="text-sm text-white/70">Net salary</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-[#8ae47e]">{money(selected.netSalary)}</p>
                </div>
                <StatusPill status={selected.status} />
              </div>
              <Breakdown title="Earnings" totalLabel="Gross salary" total={selected.grossSalary}
                lines={([
                  ['Basic salary', selected.basicSalary],
                  ...Object.entries(selected.allowances || {}).map(([k, v]) => [itemName(k), v]),
                  ['Bonus', selected.bonus || 0],
                  ['Overtime', selected.overtime || 0],
                ] as [string, number][]).filter(([, v]) => v)} />
              <Breakdown title="Deductions" totalLabel="Total deductions" total={deducted(selected)}
                lines={Object.entries(selected.deductions || {}).filter(([, v]) => v).map(([k, v]) => [itemName(k), v])} />
              {selected.remarks && <p className="text-sm text-muted-foreground">{selected.remarks}</p>}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
