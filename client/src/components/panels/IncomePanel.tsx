import { useEffect, useRef, useState } from 'react';
import { Plus, Search, Edit, Trash2, Paperclip, HandCoins, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ListPagination } from '@/components/ui/list-pagination';
import { AccountSelect } from '@/components/finance/AccountSelect';
import { IncomeHeadPicker, type HeadOption } from '@/components/finance/IncomeHeadPicker';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { moneyFull, amountInWords } from '@/lib/currency';
import { confirmDialog } from '@/lib/confirm';
import { uploadFormFile } from '@/lib/uploadFile';
import { useAuth } from '@/hooks/useAuth';
import { useServerList } from '@/hooks/useServerList';
import { mayOn } from '@/lib/access';

interface IncomeRow {
  id: string;
  amount: number;
  receivedOn: string;
  payerName: string | null;
  reference: string | null;
  notes: string | null;
  attachment: string | null;
  paymentId: string | null;
  accountId: string;
  headId: string;
  head: { id: string; name: string; parent: { name: string } | null };
  account: { accountName: string; bankName: string; accountNumber: string; kind: string } | null;
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const blank = () => ({ headId: '', amount: '', receivedOn: today(), payerName: '', reference: '', notes: '', bankAccountId: '' });
const headLabel = (h: { name: string; parent: { name: string } | null }) => (h.parent ? `${h.parent.name} › ${h.name}` : h.name);
const accountLabel = (a: IncomeRow['account']) => (!a ? '' : a.kind === 'cash' ? 'Cash in hand' : `${a.bankName} ••${a.accountNumber.slice(-4)}`);
const selectClass = 'h-11 px-4 rounded-full border border-slate-200 bg-white text-sm font-semibold text-slate-700 outline-none focus:border-[#54b947]';

export function IncomePanel() {
  const { user } = useAuth();
  const mayCreate = mayOn(user, 'income', 'create', true);
  const mayEdit = mayOn(user, 'income', 'edit', true);
  const mayDelete = mayOn(user, 'income', 'delete', true);
  const mayAddHead = mayOn(user, 'finance_heads', 'create', true);

  const [headId, setHeadId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const list = useServerList<IncomeRow, { totalAmount: number }>('/finance/income', 'Failed to load income', {
    headId: headId || undefined, from: from || undefined, to: to || undefined,
  });

  const [heads, setHeads] = useState<HeadOption[]>([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<IncomeRow | null>(null);
  const [form, setForm] = useState(blank());
  const [attachment, setAttachment] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // Heads for the filter and the form (a saved record keeps its head even if it was switched off later)
  const [headsKey, setHeadsKey] = useState(0);
  useEffect(() => {
    let outdated = false;
    api.get('/finance/heads/options', { params: { type: 'income', include: editing?.headId } })
      .then((res) => { if (!outdated) setHeads(res.data.data || []); })
      .catch(() => {});
    return () => { outdated = true; };
  }, [editing?.headId, open, headsKey]);

  // A new head or category, made from this screen
  const [headOpen, setHeadOpen] = useState(false);
  const [headKind, setHeadKind] = useState<'head' | 'category'>('head');
  const [headName, setHeadName] = useState('');
  const [headParent, setHeadParent] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [headSaving, setHeadSaving] = useState(false);
  const closeHead = () => { setHeadOpen(false); setHeadKind('head'); setHeadName(''); setHeadParent(''); setNewCategory(''); };
  const saveHead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (headKind === 'head' && !headParent) { toast.error('Choose a category for the head'); return; }
    if (headKind === 'head' && headParent === 'new' && !newCategory.trim()) { toast.error('Enter the new category name'); return; }
    setHeadSaving(true);
    let madeCategory = false;
    try {
      let parentId: string | null = null;
      if (headKind === 'head') {
        parentId = headParent;
        if (headParent === 'new') {
          parentId = (await api.post('/finance/heads', { name: newCategory, type: 'income' })).data.data.id;
          madeCategory = true;
        }
      }
      await api.post('/finance/heads', { name: headName, type: 'income', parentId });
      toast.success(headKind === 'category' ? 'Category added' : madeCategory ? 'Category and head added' : 'Head added');
      closeHead();
    } catch (err: any) {
      toast.error(`${err.response?.data?.message || 'Failed to save'}${madeCategory ? ` (the category "${newCategory}" was created)` : ''}`);
    } finally {
      setHeadSaving(false);
      setHeadsKey((k) => k + 1);
    }
  };

  const openNew = () => { setEditing(null); setForm(blank()); setAttachment(''); setOpen(true); };
  const openEdit = (r: IncomeRow) => {
    setEditing(r);
    setForm({
      headId: r.headId, amount: String(r.amount), receivedOn: r.receivedOn.slice(0, 10), payerName: r.payerName || '',
      reference: r.reference || '', notes: r.notes || '', bankAccountId: r.accountId,
    });
    setAttachment(r.attachment || '');
    setOpen(true);
  };

  const pickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      setAttachment(await uploadFormFile(file));
    } catch (err: any) {
      toast.error(err.message || 'Failed to upload the file');
    } finally {
      setUploading(false);
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.headId) { toast.error('Choose a category and a head'); return; }
    setSaving(true);
    try {
      const body: Record<string, unknown> = { ...form, attachment };
      // Leave the account alone on an edit unless it was changed
      if (editing && form.bankAccountId === editing.accountId) delete body.bankAccountId;
      if (editing) await api.put(`/finance/income/${editing.id}`, body);
      else await api.post('/finance/income', body);
      toast.success(editing ? 'Income updated' : 'Income added');
      setOpen(false);
      list.refresh();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to save the income');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (r: IncomeRow) => {
    if (!(await confirmDialog({ title: 'Delete income?', message: `Delete ${moneyFull(r.amount)} from ${headLabel(r.head)}? The money-in line in the account is reversed.`, confirmText: 'Delete', tone: 'danger' }))) return;
    try {
      await api.delete(`/finance/income/${r.id}`);
      toast.success('Income deleted');
      list.refresh();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to delete the income');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">Income</h2>
          <p className="text-muted-foreground text-sm mt-1.5">Money received besides student and university payments</p>
        </div>
        <div className="flex items-center gap-2">
        {mayAddHead && (
          <Button variant="outline" className="h-11 px-5 rounded-full bg-white" onClick={() => setHeadOpen(true)}><Plus className="w-4 h-4 mr-2" />Add Head</Button>
        )}
        {mayCreate && (
          <Button onClick={openNew} className="h-11 px-5 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold"><Plus className="w-4 h-4 mr-2" />Add Income</Button>
        )}
        </div>
      </div>

      <Dialog open={headOpen} onOpenChange={(o) => { if (!o) closeHead(); else setHeadOpen(true); }}>
        <DialogContent className="sm:max-w-md rounded-[2rem] border-0 bg-white p-6 sm:p-8">
          <DialogHeader><DialogTitle className="text-xl font-semibold tracking-tight">Add Head or Category</DialogTitle></DialogHeader>
          <form onSubmit={saveHead} className="space-y-4">
            <div className="grid grid-cols-2 gap-1 rounded-full bg-[#f4f6f3] p-1">
              {(['head', 'category'] as const).map((k) => (
                <button key={k} type="button" onClick={() => setHeadKind(k)}
                  className={cn('h-9 rounded-full text-sm font-semibold', headKind === k ? 'bg-white shadow-sm text-[#256c1d]' : 'text-slate-500')}>{k === 'head' ? 'Head' : 'Category'}</button>
              ))}
            </div>
            <div>
              <Label>{headKind === 'head' ? 'Head name' : 'Category name'}</Label>
              <Input value={headName} maxLength={60} onChange={(e) => setHeadName(e.target.value)} required />
            </div>
            {headKind === 'head' && (
              <div className="space-y-3">
                <div>
                  <Label>Category</Label>
                  <Select value={headParent || undefined} onValueChange={setHeadParent}>
                    <SelectTrigger><SelectValue placeholder="Choose a category" /></SelectTrigger>
                    <SelectContent>
                      {heads.filter((h) => !h.parentId && h.isActive).map((h) => <SelectItem key={h.id} value={h.id}>{h.name}</SelectItem>)}
                      <SelectItem value="new">+ Create new category…</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {headParent === 'new' && (
                  <div>
                    <Label>New category name</Label>
                    <Input value={newCategory} maxLength={60} onChange={(e) => setNewCategory(e.target.value)} />
                  </div>
                )}
              </div>
            )}
            <div className="flex gap-2">
              <Button type="submit" disabled={headSaving || !headName.trim()} className="flex-1 h-11 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold">{headSaving ? 'Saving…' : 'Save'}</Button>
              <Button type="button" variant="outline" className="h-11 px-6 rounded-full" onClick={closeHead}>Cancel</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <div className="rounded-3xl bg-white border border-slate-100 overflow-hidden">
        <div className="px-6 py-5 flex items-center justify-between gap-3 flex-wrap border-b border-slate-100">
          <div className="flex items-center gap-3 flex-wrap">
            <h3 className="text-lg font-semibold tracking-tight">Income Records</h3>
            {!list.loading && <span className="rounded-full bg-[#eaf6e6] text-[#256c1d] text-xs font-semibold px-3 py-1">{list.total} shown · {moneyFull(list.stats?.totalAmount || 0)}</span>}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <select value={headId} onChange={(e) => setHeadId(e.target.value)} className={selectClass}>
              <option value="">All heads</option>
              {heads.filter((h) => !h.parentId).map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
            <Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="h-11 rounded-full w-40" aria-label="From date" />
            <Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="h-11 rounded-full w-40" aria-label="To date" />
            <div className="relative w-full sm:w-60">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input className="pl-10 h-11 rounded-full" placeholder="Search payer, reference…" value={list.searchInput} onChange={(e) => list.setSearchInput(e.target.value)} />
            </div>
          </div>
        </div>
        <div className="p-4 sm:p-5">
          {list.loading && list.rows.length === 0 ? (
            <div className="space-y-3">{[1, 2, 3].map((i) => <div key={i} className="h-16 bg-slate-100 rounded-2xl animate-pulse" />)}</div>
          ) : list.rows.length === 0 ? (
            <div className="text-center py-14 text-muted-foreground">
              <div className="w-14 h-14 rounded-2xl bg-[#eaf6e6] text-[#256c1d] flex items-center justify-center mx-auto mb-3"><HandCoins className="w-6 h-6" /></div>
              <p className="text-sm">No income found</p>
            </div>
          ) : (
            <div className={cn('space-y-3 transition-opacity', list.loading && 'opacity-60')}>
              {list.rows.map((r) => (
                <div key={r.id} className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-4 rounded-2xl bg-[#f4f6f3]">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">{moneyFull(r.amount)} <span className="font-normal text-slate-500">·</span> {headLabel(r.head)}</div>
                    <div className="text-sm text-slate-600 truncate">{[r.payerName, r.reference, r.notes].filter(Boolean).join(' · ') || 'No details'}</div>
                    <div className="text-xs text-muted-foreground mt-1">
                      {new Date(r.receivedOn).toLocaleDateString()} · {accountLabel(r.account)}
                      {r.attachment && <a href={api.getFileUrl(r.attachment)} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center gap-1 text-[#256c1d] font-semibold"><Paperclip className="w-3 h-3" />Attachment</a>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {r.paymentId && <span className="rounded-full bg-white text-slate-500 text-xs font-semibold px-3 py-1">From student payment</span>}
                    {mayEdit && !r.paymentId && <Button variant="ghost" size="sm" className="rounded-full hover:bg-white" onClick={() => openEdit(r)} aria-label="Edit"><Edit className="w-4 h-4" /></Button>}
                    {mayDelete && !r.paymentId && <Button variant="ghost" size="sm" className="rounded-full text-red-500 hover:text-red-600 hover:bg-red-50" onClick={() => remove(r)} aria-label="Delete"><Trash2 className="w-4 h-4" /></Button>}
                  </div>
                </div>
              ))}
              <ListPagination total={list.total} page={list.page} pageSize={list.pageSize} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
            </div>
          )}
        </div>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto rounded-[2rem] border-0 bg-white p-6 sm:p-8">
          <DialogHeader><DialogTitle className="text-xl font-semibold tracking-tight">{editing ? 'Edit Income' : 'Add Income'}</DialogTitle></DialogHeader>
          <form onSubmit={save} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <IncomeHeadPicker heads={heads} value={form.headId} onChange={(id) => setForm({ ...form, headId: id })} />
              <div>
                <Label>Date received</Label>
                <Input type="date" value={form.receivedOn} max={today()} onChange={(e) => setForm({ ...form, receivedOn: e.target.value })} required />
              </div>
              <div>
                <Label>Amount</Label>
                <Input type="number" min="0.01" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required />
                {Number(form.amount) > 0 && <p className="text-[11px] text-muted-foreground mt-1">({amountInWords(Number(form.amount))})</p>}
              </div>
              <AccountSelect text="Deposited to" value={form.bankAccountId} onChange={(id) => setForm({ ...form, bankAccountId: id })} keepValue={!!editing} />
              <div>
                <Label>Received from (optional)</Label>
                <Input value={form.payerName} maxLength={120} onChange={(e) => setForm({ ...form, payerName: e.target.value })} />
              </div>
              <div>
                <Label>Reference (optional)</Label>
                <Input value={form.reference} maxLength={120} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder="Cheque, UPI or transaction no." />
              </div>
            </div>
            <div>
              <Label>Notes (optional)</Label>
              <Textarea value={form.notes} maxLength={500} rows={3} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
            <div>
              <Label>Attachment (optional)</Label>
              <div className="flex flex-wrap items-center gap-2 mt-1">
                {attachment && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eaf6e6] text-[#256c1d] text-xs font-semibold pl-3 pr-1.5 py-1.5">
                    <Paperclip className="w-3.5 h-3.5" />Attached
                    <button type="button" aria-label="Remove attachment" className="w-5 h-5 rounded-full hover:bg-white flex items-center justify-center" onClick={() => setAttachment('')}><X className="w-3 h-3" /></button>
                  </span>
                )}
                <Button type="button" variant="outline" disabled={uploading} className="h-9 rounded-full px-4" onClick={() => fileInput.current?.click()}>
                  <Paperclip className="w-4 h-4 mr-1.5" />{uploading ? 'Uploading…' : attachment ? 'Replace' : 'Attach file'}
                </Button>
                <input ref={fileInput} type="file" className="hidden" accept="image/*,application/pdf" onChange={pickFile} />
              </div>
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={saving || uploading} className="flex-1 h-11 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold">{saving ? 'Saving…' : 'Save'}</Button>
              <Button type="button" variant="outline" className="h-11 px-6 rounded-full" onClick={() => setOpen(false)}>Cancel</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
