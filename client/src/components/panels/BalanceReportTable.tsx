import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ListPagination } from '@/components/ui/list-pagination';
import { cn } from '@/lib/utils';
import api from '@/lib/api';
import { toast } from 'sonner';
import { moneyFull } from '@/lib/currency';

interface Row { period: string; opening: number; income: number; expenditure: number; closing: number }
interface Summary { openingBalance: number; income: number; expenditure: number; closingBalance: number }

const prettyPeriod = (p: string, view: 'day' | 'month') => {
  const [y, m, d] = p.split('-').map(Number);
  return view === 'month'
    ? new Date(y, m - 1).toLocaleString('default', { month: 'long', year: 'numeric' })
    : new Date(y, m - 1, d).toLocaleDateString('default', { day: '2-digit', month: 'short', year: 'numeric', weekday: 'short' });
};

/** Income, expenditure and the balance left, day by day or month by month. One page is fetched at a time. */
export function BalanceReportTable({ from, to }: { from: string; to: string }) {
  const [view, setView] = useState<'day' | 'month'>('day');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(31);
  const [rows, setRows] = useState<Row[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  // A new range or view starts again at page 1
  const key = `${from}|${to}|${view}`;
  const [seen, setSeen] = useState(key);
  if (seen !== key) { setSeen(key); setPage(1); }

  useEffect(() => {
    let outdated = false;
    setLoading(true);
    api.get('/finance/reports/balance', { params: { from, to, view, page, limit: pageSize } })
      .then((res) => {
        if (outdated) return;
        setRows(res.data.data || []);
        setSummary(res.data.summary || null);
        setTotal(res.data.total || 0);
      })
      .catch((e: any) => { if (!outdated) toast.error(e.response?.data?.message || 'Failed to load the balance report'); })
      .finally(() => { if (!outdated) setLoading(false); });
    return () => { outdated = true; };
  }, [from, to, view, page, pageSize]);

  const th = 'px-5 py-3.5 text-xs font-semibold uppercase tracking-wide text-slate-500';
  return (
    <Card className="rounded-3xl bg-white border border-slate-100 shadow-none py-7 gap-5">
      <CardHeader className="px-7 flex flex-row items-center justify-between flex-wrap gap-3">
        <CardTitle className="text-lg font-semibold tracking-tight">Balance {view === 'day' ? 'Day by Day' : 'Month by Month'}</CardTitle>
        <div className="grid grid-cols-2 gap-1 rounded-full bg-[#f4f6f3] p-1">
          {(['day', 'month'] as const).map((v) => (
            <button key={v} type="button" onClick={() => setView(v)}
              className={cn('h-9 px-5 rounded-full text-sm font-semibold', view === v ? 'bg-white shadow-sm text-[#256c1d]' : 'text-slate-500')}>{v === 'day' ? 'Day' : 'Month'}</button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="px-0">
        {summary && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 px-7 pb-5">
            {[
              ['Opening balance', summary.openingBalance, 'text-slate-900'],
              ['Income', summary.income, 'text-[#256c1d]'],
              ['Expenditure', summary.expenditure, 'text-red-500'],
              ['Balance left', summary.closingBalance, summary.closingBalance >= 0 ? 'text-[#256c1d]' : 'text-red-600'],
            ].map(([label, value, color]) => (
              <div key={label as string} className="rounded-2xl bg-[#f4f6f3] p-4">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
                <div className={cn('text-xl font-semibold mt-1', color as string)}>{moneyFull(value as number)}</div>
              </div>
            ))}
          </div>
        )}
        <div className={cn('overflow-x-auto transition-opacity', loading && 'opacity-60')}>
          <table className="w-full text-sm">
            <thead className="bg-[#f4f6f3]">
              <tr>
                <th className={cn(th, 'text-left')}>{view === 'day' ? 'Date' : 'Month'}</th>
                <th className={cn(th, 'text-right')}>Opening</th>
                <th className={cn(th, 'text-right')}>Income</th>
                <th className={cn(th, 'text-right')}>Expenditure</th>
                <th className={cn(th, 'text-right')}>Balance left</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.period} className="hover:bg-[#f7faf6] transition-colors">
                  <td className="px-5 py-3 font-medium">{prettyPeriod(r.period, view)}</td>
                  <td className="px-5 py-3 text-right text-muted-foreground">{moneyFull(r.opening)}</td>
                  <td className="px-5 py-3 text-right font-semibold text-[#256c1d]">{r.income ? moneyFull(r.income) : '–'}</td>
                  <td className="px-5 py-3 text-right font-semibold text-red-500">{r.expenditure ? moneyFull(r.expenditure) : '–'}</td>
                  <td className={cn('px-5 py-3 text-right font-bold', r.closing >= 0 ? 'text-slate-900' : 'text-red-600')}>{moneyFull(r.closing)}</td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={5} className="px-5 py-10 text-center text-muted-foreground">No data for this period</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="px-7">
          <ListPagination total={total} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </div>
        <p className="px-7 pt-3 text-xs text-muted-foreground">Balance left = all income received minus all expenditure since records began. It is not the bank balance.</p>
      </CardContent>
    </Card>
  );
}
