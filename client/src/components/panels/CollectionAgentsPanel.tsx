import { useEffect, useState } from 'react';
import { Search, Users, Wallet, CalendarDays, Hourglass, GraduationCap } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import api from '@/lib/api';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { moneyFull, amountInWords } from '@/lib/currency';
import { ListPagination } from '@/components/ui/list-pagination';
import { useServerList } from '@/hooks/useServerList';

interface AgentRow {
  id: string;
  name: string;
  email: string;
  role: string;
  totalCollected: number;
  todayCollected: number;
  pending: number;
  students: number;
  transactions: number;
  reminders: number;
  markedPaid: number;
}

interface Totals { seesAll: boolean; collected: number; today: number; pending: number; students: number; transactions: number; reminders: number; markedPaid: number }

const RANGES = [
  { value: 'today', label: 'Today' },
  { value: 'this_week', label: 'This Week' },
  { value: 'this_month', label: 'This Month' },
  { value: 'custom', label: 'Custom' },
];
const MAX_COMPARE = 4;
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Collection performance of each agent: what they collected, how many students, and the dues still open on those students. */
export function CollectionAgentsPanel() {
  const today = day(new Date());
  const [range, setRange] = useState('this_month');
  const [draft, setDraft] = useState({ from: day(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), to: today });
  const [applied, setApplied] = useState(draft);
  const filters: Record<string, string> = range === 'custom' ? { range, from: applied.from, to: applied.to } : { range };
  const list = useServerList<AgentRow, Totals>('/collections/agents', 'Failed to load agent figures', filters);
  const totals = list.stats;

  // Agents ticked for comparison stay ticked while paging and searching
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [comparing, setComparing] = useState(false);
  const [compared, setCompared] = useState<AgentRow[]>([]);
  const filterKey = JSON.stringify(filters);

  useEffect(() => {
    if (!comparing || picked.size < 2) return;
    let outdated = false;
    api.get('/collections/agents', { params: { ...JSON.parse(filterKey), ids: [...picked].join(',') } })
      .then((res) => { if (!outdated) setCompared(Array.isArray(res.data.data) ? res.data.data : []); })
      .catch(() => { if (!outdated) toast.error('Failed to load the comparison'); });
    return () => { outdated = true; };
  }, [comparing, picked, filterKey]);

  const toggle = (id: string) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else if (next.size >= MAX_COMPARE) toast.error(`Compare up to ${MAX_COMPARE} agents at a time`);
    else next.add(id);
    return next;
  });

  const applyCustom = () => {
    if (!draft.from || !draft.to || draft.from > draft.to) { toast.error('Choose a valid date range'); return; }
    setApplied(draft);
  };

  const cards = [
    { label: 'Total Collected', value: totals?.collected ?? 0, Icon: Wallet, color: 'text-[#256c1d]', box: 'bg-[#eaf6e6] text-[#256c1d]' },
    { label: "Today's Collection", value: totals?.today ?? 0, Icon: CalendarDays, color: 'text-slate-900', box: 'bg-[#f4f6f3] text-slate-600' },
    { label: 'Pending Collection', value: totals?.pending ?? 0, Icon: Hourglass, color: 'text-amber-600', box: 'bg-amber-50 text-amber-600' },
  ];

  return (
    <div className="space-y-6 wizard-form">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xl font-semibold tracking-tight">Agent-wise Collection</h3>
          <p className="text-sm text-muted-foreground mt-1">Each agent's collection for the chosen period. A receipt counts for the agent it is credited to, or for whoever recorded it. Pending is the unpaid dues of those students.</p>
        </div>
        <div className="flex flex-wrap gap-1 rounded-full bg-white border border-slate-100 p-1.5">
          {RANGES.map((r) => (
            <button key={r.value} type="button" onClick={() => setRange(r.value)}
              className={cn('px-4 py-2 text-sm font-semibold rounded-full transition-colors', range === r.value ? 'bg-[#8ae47e] text-[#0b1d14]' : 'text-slate-600 hover:bg-[#eaf6e6]')}>{r.label}</button>
          ))}
        </div>
      </div>

      {range === 'custom' && (
        <div className="flex flex-wrap items-end gap-3 rounded-2xl bg-white border border-slate-100 p-4">
          <div><Label>From</Label><Input type="date" max={today} value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></div>
          <div><Label>To</Label><Input type="date" max={today} value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></div>
          <Button className="h-11 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold" onClick={applyCustom}>Apply</Button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {cards.map(({ label, value, Icon, color, box }) => (
          <div key={label} className="rounded-3xl bg-white border border-slate-100 p-6 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500">{label}</p>
              <p className={`text-2xl xl:text-3xl font-semibold tracking-tight mt-1 break-words ${color}`}>{moneyFull(value)}</p>
              <p className="text-[11px] text-muted-foreground mt-1">({amountInWords(value)})</p>
            </div>
            <div className={`w-11 h-11 rounded-2xl shrink-0 flex items-center justify-center ${box}`}><Icon className="w-5 h-5" /></div>
          </div>
        ))}
      </div>

      <div className="rounded-3xl bg-white border border-slate-100 overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-100 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 flex-wrap">
            <h4 className="text-lg font-semibold tracking-tight">Collection Agents</h4>
            {!list.loading && <span className="rounded-full bg-[#eaf6e6] text-[#256c1d] text-xs font-semibold px-3 py-1">{list.total} agents</span>}
            {totals && !totals.seesAll && <span className="text-xs text-muted-foreground">Showing your own figures</span>}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Button variant={comparing ? 'default' : 'outline'} disabled={picked.size < 2} onClick={() => setComparing((c) => !c)}
              className={cn('h-11 rounded-full px-5', comparing ? 'bg-[#256c1d] text-white' : 'bg-white')}>
              {comparing ? 'Hide comparison' : `Compare${picked.size ? ` (${picked.size})` : ''}`}
            </Button>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input className="pl-10 h-11 rounded-full" placeholder="Search agent…" value={list.searchInput} onChange={(e) => list.setSearchInput(e.target.value)} />
            </div>
          </div>
        </div>

        {comparing && picked.size >= 2 && compared.length >= 2 && (
          <div className="px-4 sm:px-6 py-5 border-b border-slate-100 space-y-4">
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={compared.map((a) => ({ name: a.name, Collected: a.totalCollected, Today: a.todayCollected, Pending: a.pending }))}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e8ece6" />
                  <XAxis dataKey="name" axisLine={false} tickLine={false} />
                  <YAxis axisLine={false} tickLine={false} width={80} tickFormatter={(v) => moneyFull(v)} />
                  <Tooltip formatter={(v) => moneyFull(Number(v))} />
                  <Legend />
                  <Bar dataKey="Collected" fill="#54b947" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="Today" fill="#256c1d" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="Pending" fill="#f59e0b" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        <div className="p-4 sm:p-5">
          {list.loading && list.rows.length === 0 ? (
            <div className="space-y-3">{[1, 2, 3].map((i) => <div key={i} className="h-16 bg-slate-100 rounded-2xl animate-pulse" />)}</div>
          ) : list.rows.length === 0 ? (
            <div className="text-center py-14 text-muted-foreground">
              <div className="w-14 h-14 rounded-2xl bg-[#eaf6e6] text-[#256c1d] flex items-center justify-center mx-auto mb-3"><Users className="w-6 h-6" /></div>
              <p className="text-sm">{list.searchInput ? 'No agents match your search' : 'No collection agents or collections in this period'}</p>
            </div>
          ) : (
            <div className={cn('space-y-3 transition-opacity', list.loading && 'opacity-60')}>
              {list.rows.map((a) => (
                <div key={a.id} className="rounded-2xl bg-[#f4f6f3] hover:bg-[#eef5ec] transition-colors p-4 flex flex-col xl:flex-row xl:items-center gap-4">
                  <label className="flex items-center gap-3 min-w-0 xl:w-1/4 cursor-pointer">
                    {totals?.seesAll !== false && <input type="checkbox" className="w-4 h-4 accent-[#256c1d]" checked={picked.has(a.id)} onChange={() => toggle(a.id)} aria-label={`Compare ${a.name}`} />}
                    <span className="min-w-0">
                      <span className="block font-semibold text-slate-900 truncate">{a.name}</span>
                      <span className="block text-xs text-muted-foreground truncate">{a.email} · {a.role}</span>
                    </span>
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-4 xl:flex-1 text-right">
                    <div><p className="text-[11px] text-slate-500">Total Collection</p><p className="font-semibold text-[#256c1d]">{moneyFull(a.totalCollected)}</p></div>
                    <div><p className="text-[11px] text-slate-500">Today</p><p className="font-semibold text-slate-900">{moneyFull(a.todayCollected)}</p></div>
                    <div><p className="text-[11px] text-slate-500">Pending</p><p className="font-semibold text-amber-600">{moneyFull(a.pending)}</p></div>
                    <div><p className="text-[11px] text-slate-500 flex items-center justify-end gap-1"><GraduationCap className="w-3 h-3" />Students</p><p className="font-semibold text-slate-900">{a.students} <span className="text-[11px] font-normal text-muted-foreground">({a.transactions} receipts)</span></p></div>
                    <div><p className="text-[11px] text-slate-500">Reminders sent</p><p className="font-semibold text-slate-900">{a.reminders}</p></div>
                    <div><p className="text-[11px] text-slate-500">Marked paid</p><p className="font-semibold text-slate-900">{a.markedPaid}</p></div>
                  </div>
                </div>
              ))}
              <ListPagination total={list.total} page={list.page} pageSize={list.pageSize} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
