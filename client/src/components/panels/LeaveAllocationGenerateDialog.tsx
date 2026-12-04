import { useEffect, useRef, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { ListPagination } from '@/components/ui/list-pagination';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useBranchFilter, BranchSelect } from '@/hooks/useBranchFilter';

const FIELDS = [
  ['sickLeave', 'Sick'], ['casualLeave', 'Casual'], ['earnedLeave', 'Earned'], ['complementaryLeave', 'Comp.'], ['wfh', 'WFH'],
] as const;
type Field = (typeof FIELDS)[number][0];

interface Row { userId: string; name: string; designation: string | null; source: 'earlier' | 'default' | 'none'; sickLeave: number; casualLeave: number; earnedLeave: number; complementaryLeave: number; wfh: number }
export interface AllocationTarget { year: number; month: number }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SOURCE: Record<Row['source'], { label: string; cls: string }> = {
  earlier: { label: 'Copied from earlier month', cls: 'bg-slate-100 text-slate-600' },
  default: { label: 'Organisation default', cls: 'bg-slate-100 text-slate-600' },
  none: { label: 'No earlier allocation: set values', cls: 'bg-amber-100 text-amber-700' },
};

/** Review and create the leave allocation for a month: edit, leave people out, then generate. */
export function LeaveAllocationGenerateDialog({ open, target, onClose, onDone }: {
  open: boolean; target: AllocationTarget | null; onClose: () => void; onDone: () => void;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [period, setPeriod] = useState<{ from: string; to: string } | null>(null);
  const [overrides, setOverrides] = useState<Record<string, Partial<Record<Field, number>>>>({});
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const latest = useRef(0);
  const branch = useBranchFilter();

  useEffect(() => { // a new dialog starts clean
    if (open) { setOverrides({}); setExcluded(new Set()); setSearch(''); setDebounced(''); setPage(1); }
  }, [open, target?.year, target?.month]);

  useEffect(() => { const t = setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 350); return () => clearTimeout(t); }, [search]);

  useEffect(() => {
    if (!open || !target) return;
    const id = ++latest.current;
    setLoading(true);
    api.get('/hr/leave-allocations/preview', { params: { year: target.year, month: target.month, page, limit: pageSize, search: debounced || undefined, branchId: branch.branchId || undefined } })
      .then(res => {
        if (id !== latest.current) return; // an older request
        setRows(res.data.data || []); setTotal(res.data.total || 0); setPeriod(res.data.period);
      })
      .catch(err => { if (id === latest.current) toast.error(err.response?.data?.message || 'Failed to load'); })
      .finally(() => { if (id === latest.current) setLoading(false); });
  }, [open, target?.year, target?.month, page, pageSize, debounced, branch.branchId]);

  const value = (r: Row, f: Field) => overrides[r.userId]?.[f] ?? r[f];
  const setValue = (r: Row, f: Field, v: string) =>
    setOverrides(o => ({ ...o, [r.userId]: { ...o[r.userId], [f]: Math.max(0, Number(v) || 0) } }));
  const toggle = (id: string) => setExcluded(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const count = Math.max(0, total - excluded.size);

  const generate = async () => {
    if (!target) return;
    setSaving(true);
    try {
      const res = await api.post('/hr/leave-allocations/generate', { ...target, overrides, excluded: [...excluded], branchId: branch.branchId || undefined });
      toast.success(res.data.message);
      onDone();
      onClose();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to generate');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={o => !o && onClose()}>
      <DialogContent className="wizard-form max-w-4xl rounded-[2rem] border-0 bg-white p-6 sm:p-8" style={{ fontFamily: 'Urbanist, ui-sans-serif, system-ui, sans-serif' }}>
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold tracking-tight">
            Generate leave allocation{target ? ` — ${MONTHS[target.month - 1]} ${target.year}` : ''}
          </DialogTitle>
          {period && <p className="text-sm text-muted-foreground">Covers {period.from} to {period.to}. Review the numbers, change any that need it, then generate.</p>}
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <BranchSelect filter={{ ...branch, setBranchId: (v: string) => { branch.setBranchId(v); setPage(1); setOverrides({}); setExcluded(new Set()); } }} />
          {branch.show && <span className="text-xs text-muted-foreground">{branch.branchId ? 'Only this branch will be generated.' : 'All branches will be generated.'}</span>}
        </div>
        <div className="relative max-w-xs">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search employee" value={search} onChange={e => setSearch(e.target.value)} />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="py-2 pr-2 w-8"></th>
                <th className="py-2 pr-3">Employee</th>
                {FIELDS.map(([k, l]) => <th key={k} className="py-2 px-1 w-20 text-center">{l}</th>)}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="py-10 text-center"><Loader2 className="w-5 h-5 animate-spin inline text-muted-foreground" /></td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={7} className="py-10 text-center text-muted-foreground">Everyone already has an allocation for this month.</td></tr>
              ) : rows.map(r => {
                const off = excluded.has(r.userId);
                return (
                  <tr key={r.userId} className={`border-t border-slate-100 ${off ? 'opacity-40' : ''}`}>
                    <td className="py-2 pr-2"><input type="checkbox" checked={!off} onChange={() => toggle(r.userId)} aria-label={`Include ${r.name}`} /></td>
                    <td className="py-2 pr-3">
                      <div className="font-medium">{r.name}</div>
                      <Badge className={`mt-0.5 text-[10px] font-normal border-0 ${SOURCE[r.source].cls}`}>{SOURCE[r.source].label}</Badge>
                    </td>
                    {FIELDS.map(([k]) => (
                      <td key={k} className="py-2 px-1">
                        <Input type="number" min="0" step="0.5" className="h-8 text-center px-1" disabled={off} value={value(r, k)} onChange={e => setValue(r, k, e.target.value)} />
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <ListPagination total={total} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={s => { setPageSize(s); setPage(1); }} />

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={generate} disabled={saving || loading || count === 0}>
            {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Generate for {count} employee{count === 1 ? '' : 's'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
