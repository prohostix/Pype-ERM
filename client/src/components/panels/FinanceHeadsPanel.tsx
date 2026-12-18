import { useEffect, useState } from 'react';
import { Plus, Search, Edit } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ListPagination } from '@/components/ui/list-pagination';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/useAuth';
import { useServerList } from '@/hooks/useServerList';
import { mayOn } from '@/lib/access';

interface HeadRow {
  id: string;
  name: string;
  type: 'income' | 'expense';
  parentId: string | null;
  isActive: boolean;
  parent: { name: string } | null;
  _count: { incomes: number; children: number };
}

const empty = { name: '', type: 'income', parentId: '', isActive: true };
const selectClass = 'h-11 px-4 rounded-full border border-slate-200 bg-white text-sm font-semibold text-slate-700 outline-none focus:border-[#54b947]';

export function FinanceHeadsPanel() {
  const { user } = useAuth();
  const mayCreate = mayOn(user, 'finance_heads', 'create', true);
  const mayEdit = mayOn(user, 'finance_heads', 'edit', true);
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const list = useServerList<HeadRow, unknown, Record<string, number>>('/finance/heads', 'Failed to load heads', { type: type || undefined, status: status || undefined });
  const counts = list.extra || {};

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<HeadRow | null>(null);
  const [form, setForm] = useState(empty);
  const [parents, setParents] = useState<{ id: string; name: string }[]>([]);
  const [saving, setSaving] = useState(false);

  // Only top-level heads of the same type can be a parent
  useEffect(() => {
    if (!open) return;
    let outdated = false;
    api.get('/finance/heads/options', { params: { type: form.type } })
      .then((res) => { if (!outdated) setParents((res.data.data || []).filter((h: any) => !h.parentId && h.id !== editing?.id)); })
      .catch(() => {});
    return () => { outdated = true; };
  }, [open, form.type, editing?.id]);

  const openNew = () => { setEditing(null); setForm({ ...empty, type: type || 'income' }); setOpen(true); };
  const openEdit = (h: HeadRow) => {
    setEditing(h);
    setForm({ name: h.name, type: h.type, parentId: h.parentId || '', isActive: h.isActive });
    setOpen(true);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = { name: form.name, type: form.type, parentId: form.parentId || null, isActive: form.isActive };
      if (editing) await api.put(`/finance/heads/${editing.id}`, body);
      else await api.post('/finance/heads', body);
      toast.success(editing ? 'Head updated' : 'Head added');
      setOpen(false);
      list.refresh();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to save the head');
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (h: HeadRow) => {
    try {
      await api.put(`/finance/heads/${h.id}`, { name: h.name, parentId: h.parentId, isActive: !h.isActive });
      list.refresh();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to update the head');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">Finance Heads</h2>
          <p className="text-muted-foreground text-sm mt-1.5">The income and expense heads that money is filed under</p>
        </div>
        {mayCreate && (
          <Button onClick={openNew} className="h-11 px-5 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold"><Plus className="w-4 h-4 mr-2" />Add Head</Button>
        )}
      </div>

      <div className="rounded-3xl bg-white border border-slate-100 overflow-hidden">
        <div className="px-6 py-5 flex items-center justify-between gap-3 flex-wrap border-b border-slate-100">
          <div className="flex items-center gap-3 flex-wrap">
            <h3 className="text-lg font-semibold tracking-tight">Heads</h3>
            {!list.loading && <span className="rounded-full bg-[#eaf6e6] text-[#256c1d] text-xs font-semibold px-3 py-1">{list.total} shown</span>}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <select value={type} onChange={(e) => setType(e.target.value)} className={selectClass}>
              <option value="">All types</option>
              <option value="income">Income{counts.income ? ` (${counts.income})` : ''}</option>
              <option value="expense">Expense{counts.expense ? ` (${counts.expense})` : ''}</option>
            </select>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className={selectClass}>
              <option value="">Active and off</option>
              <option value="active">Active</option>
              <option value="inactive">Switched off</option>
            </select>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input className="pl-10 h-11 rounded-full" placeholder="Search heads…" value={list.searchInput} onChange={(e) => list.setSearchInput(e.target.value)} />
            </div>
          </div>
        </div>
        <div className="p-4 sm:p-5">
          {list.loading && list.rows.length === 0 ? (
            <div className="space-y-3">{[1, 2, 3].map((i) => <div key={i} className="h-14 bg-slate-100 rounded-2xl animate-pulse" />)}</div>
          ) : list.rows.length === 0 ? (
            <p className="text-center py-14 text-sm text-muted-foreground">No heads found</p>
          ) : (
            <div className={cn('space-y-2 transition-opacity', list.loading && 'opacity-60')}>
              {list.rows.map((h) => (
                <div key={h.id} className="flex items-center justify-between gap-3 p-4 rounded-2xl bg-[#f4f6f3]">
                  <div className="min-w-0">
                    <div className={cn('font-semibold text-slate-900', !h.isActive && 'text-slate-400 line-through')}>
                      {h.parent && <span className="font-normal text-slate-500">{h.parent.name} › </span>}{h.name}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      <span className={cn('rounded-full px-2.5 py-0.5 font-semibold capitalize', h.type === 'income' ? 'bg-[#dff3da] text-[#256c1d]' : 'bg-amber-50 text-amber-700')}>{h.type}</span>
                      {h._count.children > 0 && <span className="ml-2">{h._count.children} sub-head{h._count.children > 1 ? 's' : ''}</span>}
                      {h._count.incomes > 0 && <span className="ml-2">used on {h._count.incomes} income record{h._count.incomes > 1 ? 's' : ''}</span>}
                    </div>
                  </div>
                  {mayEdit && (
                    <div className="flex items-center gap-3 shrink-0">
                      <Switch checked={h.isActive} onCheckedChange={() => toggle(h)} aria-label={h.isActive ? 'Switch off' : 'Switch on'} />
                      <Button variant="ghost" size="sm" className="rounded-full hover:bg-white" onClick={() => openEdit(h)} aria-label="Edit"><Edit className="w-4 h-4" /></Button>
                    </div>
                  )}
                </div>
              ))}
              <ListPagination total={list.total} page={list.page} pageSize={list.pageSize} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
            </div>
          )}
        </div>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md rounded-[2rem] border-0 bg-white p-6 sm:p-8">
          <DialogHeader><DialogTitle className="text-xl font-semibold tracking-tight">{editing ? 'Edit Head' : 'Add Head'}</DialogTitle></DialogHeader>
          <form onSubmit={save} className="space-y-4">
            <div>
              <Label>Name</Label>
              <Input value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </div>
            <div>
              <Label>Type</Label>
              <Select value={form.type} disabled={!!editing} onValueChange={(v) => setForm({ ...form, type: v, parentId: '' })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="income">Income</SelectItem>
                  <SelectItem value="expense">Expense</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Under (optional)</Label>
              <Select value={form.parentId || 'none'} disabled={!!editing && editing._count.children > 0} onValueChange={(v) => setForm({ ...form, parentId: v === 'none' ? '' : v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No parent (top-level head)</SelectItem>
                  {parents.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between rounded-2xl bg-[#f4f6f3] px-4 py-3">
              <div>
                <p className="text-sm font-semibold">Active</p>
                <p className="text-xs text-slate-500">Switched-off heads cannot be chosen on new records</p>
              </div>
              <Switch checked={form.isActive} onCheckedChange={(v) => setForm({ ...form, isActive: v })} />
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={saving} className="flex-1 h-11 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold">{saving ? 'Saving…' : 'Save'}</Button>
              <Button type="button" variant="outline" className="h-11 px-6 rounded-full" onClick={() => setOpen(false)}>Cancel</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
