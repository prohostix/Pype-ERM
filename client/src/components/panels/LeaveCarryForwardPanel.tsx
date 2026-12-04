import { useEffect, useRef, useState } from 'react';
import { Loader2, Plus, Search, Pencil, Ban } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { ListPagination } from '@/components/ui/list-pagination';
import { toast } from 'sonner';
import api from '@/lib/api';
import { confirmDialog } from '@/lib/confirm';
import { useBranchFilter, BranchSelect } from '@/hooks/useBranchFilter';

interface Grant { id: string; userId: string; employee: string; branch?: string | null; leaveType: string; days: number; used: number; remaining: number; startDate: string; expiresOn: string; reason: string; state: string }
interface Person { id: string; name: string; designation?: string | null; branch?: string | null }

const TYPES = [['sick', 'Sick'], ['casual', 'Casual'], ['earned', 'Earned'], ['wfh', 'WFH']] as const;
const STATE: Record<string, { label: string; cls: string }> = {
  active: { label: 'Active', cls: 'bg-[#dff3da] text-[#256c1d]' },
  upcoming: { label: 'Upcoming', cls: 'bg-sky-100 text-sky-700' },
  expired: { label: 'Expired', cls: 'bg-slate-100 text-slate-500' },
  used_up: { label: 'Used up', cls: 'bg-slate-100 text-slate-500' },
  cancelled: { label: 'Cancelled', cls: 'bg-rose-100 text-rose-600' },
};
const day = (iso: string) => iso.slice(0, 10);
const fmt = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const EMPTY = { userId: '', leaveType: 'earned', days: '', startDate: '', expiresOn: '', reason: '' };

/** HR adds leave carried forward for an employee, with the dates it can be used between. */
export function LeaveCarryForwardPanel({ canCreate, canEdit, canDelete, presetUser, onPresetUsed }: {
  canCreate: boolean; canEdit: boolean; canDelete: boolean; presetUser?: { id: string; name: string }; onPresetUsed?: () => void;
}) {
  const [rows, setRows] = useState<Grant[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [status, setStatus] = useState('all');
  const [type, setType] = useState('');
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState<null | { id?: string }>(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const latest = useRef(0);
  // Employee picker: searched on the server, so it only offers people HR may give leave to
  const [pickName, setPickName] = useState('');
  const [pickSearch, setPickSearch] = useState('');
  const [pickOptions, setPickOptions] = useState<Person[]>([]);
  const [pickOpen, setPickOpen] = useState(false);
  const pickLatest = useRef(0);
  const branch = useBranchFilter();

  useEffect(() => { const t = setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 350); return () => clearTimeout(t); }, [search]);

  const load = () => {
    const id = ++latest.current;
    setLoading(true);
    api.get('/hr/leave-carry-forwards', { params: { page, limit: pageSize, search: debounced || undefined, status, leaveType: type || undefined, branchId: branch.branchId || undefined } })
      .then(res => { if (id === latest.current) { setRows(res.data.data || []); setTotal(res.data.total || 0); } })
      .catch(err => { if (id === latest.current) toast.error(err.response?.data?.message || 'Failed to load carry-forward leave'); })
      .finally(() => { if (id === latest.current) setLoading(false); });
  };
  useEffect(load, [page, pageSize, debounced, status, type, branch.branchId]);

  const openNew = (person?: { id: string; name: string }) => {
    setForm({ ...EMPTY, userId: person?.id || '' }); setPickName(person?.name || ''); setPickSearch(''); setPickOpen(false); setDialog({});
  };
  useEffect(() => { if (presetUser) { openNew(presetUser); onPresetUsed?.(); } }, [presetUser?.id]);

  useEffect(() => {
    if (!dialog || dialog.id || !pickOpen) return;
    const id = ++pickLatest.current;
    const t = setTimeout(() => {
      api.get('/hr/leave-carry-forwards/employees', { params: { search: pickSearch.trim() || undefined, branchId: branch.branchId || undefined } })
        .then(res => { if (id === pickLatest.current) setPickOptions(res.data.data || []); })
        .catch(() => { if (id === pickLatest.current) setPickOptions([]); });
    }, 300);
    return () => clearTimeout(t);
  }, [dialog, pickOpen, pickSearch, branch.branchId]);

  const openEdit = (g: Grant) => {
    setPickName(g.employee);
    setForm({ userId: g.userId, leaveType: g.leaveType, days: String(g.days), startDate: day(g.startDate), expiresOn: day(g.expiresOn), reason: g.reason });
    setDialog({ id: g.id });
  };

  const save = async () => {
    setSaving(true);
    try {
      const body = { ...form, days: Number(form.days) };
      if (dialog?.id) await api.put(`/hr/leave-carry-forwards/${dialog.id}`, body);
      else await api.post('/hr/leave-carry-forwards', body);
      toast.success(dialog?.id ? 'Carry-forward updated' : 'Carry-forward added');
      setDialog(null);
      load();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const cancel = async (g: Grant) => {
    if (!(await confirmDialog({ title: 'Cancel carry-forward?', message: `Cancel ${g.days} ${g.leaveType} day(s) carried forward for ${g.employee}?`, confirmText: 'Cancel it', tone: 'danger' }))) return;
    try {
      await api.delete(`/hr/leave-carry-forwards/${g.id}`);
      toast.success('Carry-forward cancelled');
      load();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to cancel');
    }
  };

  const editing = !!dialog?.id;
  const set = (k: keyof typeof EMPTY, v: string) => setForm(f => ({ ...f, [k]: v }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <div className="flex flex-wrap gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input className="pl-9 h-11 rounded-full w-56" placeholder="Search employee" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <BranchSelect filter={{ ...branch, setBranchId: (v: string) => { branch.setBranchId(v); setPage(1); } }} />
          <select className="h-11 rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}>
            <option value="all">All statuses</option><option value="active">Active now</option><option value="upcoming">Upcoming</option><option value="expired">Expired</option><option value="cancelled">Cancelled</option>
          </select>
          <select className="h-11 rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700" value={type} onChange={e => { setType(e.target.value); setPage(1); }}>
            <option value="">All types</option>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        {canCreate && <Button className="h-11 px-5 rounded-full" onClick={() => openNew()}><Plus className="w-4 h-4 mr-2" />Add carry forward</Button>}
      </div>

      <div className="rounded-3xl bg-white border border-slate-100 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground border-b border-slate-100">
              <th className="p-4">Employee</th>{branch.show && <th className="p-4">Branch</th>}<th className="p-4">Type</th><th className="p-4 text-center">Days</th><th className="p-4 text-center">Used</th>
              <th className="p-4 text-center">Left</th><th className="p-4">Valid</th><th className="p-4">Status</th><th className="p-4"></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={branch.show ? 9 : 8} className="py-12 text-center"><Loader2 className="w-5 h-5 animate-spin inline text-muted-foreground" /></td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={branch.show ? 9 : 8} className="py-12 text-center text-muted-foreground">No carried-forward leave yet.</td></tr>
            ) : rows.map(g => {
              const live = g.state === 'active' || g.state === 'upcoming';
              const editable = live || g.state === 'used_up'; // a used-up grant can still be given more days, but not cancelled
              return (
                <tr key={g.id} className="border-b border-slate-50 last:border-0">
                  <td className="p-4"><div className="font-medium">{g.employee}</div><div className="text-xs text-muted-foreground max-w-[220px] truncate" title={g.reason}>{g.reason}</div></td>
                  {branch.show && <td className="p-4 whitespace-nowrap">{g.branch || '—'}</td>}
                  <td className="p-4 capitalize">{g.leaveType}</td>
                  <td className="p-4 text-center tabular-nums">{g.days}</td>
                  <td className="p-4 text-center tabular-nums">{g.used}</td>
                  <td className="p-4 text-center tabular-nums font-semibold">{g.remaining}</td>
                  <td className="p-4 whitespace-nowrap">{fmt(g.startDate)} to {fmt(g.expiresOn)}</td>
                  <td className="p-4"><Badge className={`border-0 ${STATE[g.state]?.cls || ''}`}>{STATE[g.state]?.label || g.state}</Badge></td>
                  <td className="p-4 whitespace-nowrap text-right">
                    {canEdit && editable && <Button variant="ghost" size="icon" title="Edit" onClick={() => openEdit(g)}><Pencil className="w-4 h-4" /></Button>}
                    {canDelete && live && <Button variant="ghost" size="icon" title="Cancel" onClick={() => cancel(g)}><Ban className="w-4 h-4 text-rose-500" /></Button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ListPagination total={total} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={s => { setPageSize(s); setPage(1); }} />

      <Dialog open={!!dialog} onOpenChange={o => !o && setDialog(null)}>
        <DialogContent className="wizard-form max-w-md rounded-[2rem] border-0 bg-white p-6 sm:p-8" style={{ fontFamily: 'Urbanist, ui-sans-serif, system-ui, sans-serif' }}>
          <DialogHeader><DialogTitle className="text-xl font-semibold tracking-tight">{editing ? 'Edit carry forward' : 'Add carry forward'}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Employee</Label>
              {editing ? (
                <div className="h-10 rounded-md border border-input px-3 text-sm flex items-center bg-slate-50">{pickName}</div>
              ) : (
                <div className="relative">
                  <Input
                    placeholder="Search employee by name or ID"
                    value={pickOpen ? pickSearch : pickName}
                    onFocus={() => { setPickOpen(true); setPickSearch(''); }}
                    // Closing waits a moment so a click on an option still lands
                    onBlur={() => setTimeout(() => setPickOpen(false), 150)}
                    // Typing means a new search: the earlier choice no longer applies until one is picked
                    onChange={e => { setPickSearch(e.target.value); setPickOpen(true); if (form.userId) { set('userId', ''); setPickName(''); } }}
                  />
                  {pickOpen && (
                    <div className="absolute z-50 mt-1 w-full max-h-56 overflow-auto rounded-xl border border-slate-200 bg-white shadow-lg">
                      {pickOptions.length === 0 ? (
                        <div className="px-3 py-2 text-sm text-muted-foreground">No employees found</div>
                      ) : pickOptions.map(p => (
                        <button key={p.id} type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-[#eaf6e6]"
                          onClick={() => { set('userId', p.id); setPickName(p.name); setPickOpen(false); }}>
                          <span className="font-medium">{p.name}</span>
                          <span className="text-xs text-muted-foreground"> {[p.designation, p.branch].filter(Boolean).join(' · ')}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>Leave type</Label>
                <select className="w-full h-10 rounded-md border border-input bg-transparent px-3 text-sm" disabled={editing} value={form.leaveType} onChange={e => set('leaveType', e.target.value)}>
                  {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              <div><Label>Days (max 60)</Label><Input type="number" min="0.5" max="60" step="0.5" value={form.days} onChange={e => set('days', e.target.value)} /></div>
              <div><Label>Valid from</Label><Input type="date" value={form.startDate} onChange={e => set('startDate', e.target.value)} /></div>
              <div><Label>Expires on</Label><Input type="date" value={form.expiresOn} min={form.startDate} onChange={e => set('expiresOn', e.target.value)} /></div>
            </div>
            <div><Label>Reason</Label><Input placeholder="e.g. Unused 2026 earned leave" value={form.reason} onChange={e => set('reason', e.target.value)} /></div>
            <p className="text-xs text-muted-foreground">These days are used before the monthly quota, only for leave taken between the two dates, and are gone after the expiry date.</p>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setDialog(null)} disabled={saving}>Cancel</Button>
            <Button onClick={save} disabled={saving || !form.userId || !form.days || !form.startDate || !form.expiresOn || !form.reason.trim()}>
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}{editing ? 'Save' : 'Add'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
