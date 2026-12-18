import { useEffect, useState } from 'react';
import { Search, Download, Plus, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ListPagination } from '@/components/ui/list-pagination';
import { promptDialog } from '@/lib/confirm';
import { CS } from '@/lib/currency';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import api from '@/lib/api';

interface Entry {
  id: string;
  direction: 'in' | 'out';
  amount: number;
  entryDate: string;
  description: string;
  reference: string | null;
  sourceType: string;
  transferId: string | null;
  reversedAt: string | null;
  reverseReason: string | null;
}

const today = () => new Date().toISOString().slice(0, 10);
const inr = (n: number) => `${CS()}${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface Props {
  account: { id: string; bankName: string; accountName: string; kind: string; accountNumber: string; isActive: boolean };
  onClose: () => void;
  onChanged: () => void;
}

export function BankStatementDialog({ account, onClose, onChanged }: Props) {
  const [rows, setRows] = useState<Entry[]>([]);
  const [total, setTotal] = useState(0);
  const [balance, setBalance] = useState(0);
  const [totals, setTotals] = useState({ in: 0, out: 0 });
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [direction, setDirection] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [showReversed, setShowReversed] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ direction: 'out', amount: '', date: today(), description: '', reference: '' });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput.trim() === search) return;
      setSearch(searchInput.trim());
      setPage(1);
    }, 400);
    return () => clearTimeout(timer);
  }, [searchInput, search]);

  const filters = () => ({
    search: search || undefined,
    direction: direction === 'all' ? undefined : direction,
    from: from || undefined,
    to: to || undefined,
    includeReversed: showReversed ? 'true' : undefined,
  });

  useEffect(() => {
    let outdated = false;
    (async () => {
      try {
        setLoading(true);
        const res = await api.get(`/organizations/bank-accounts/${account.id}/statement`, { params: { page, limit: pageSize, ...filters() } });
        if (outdated) return;
        setRows(res.data.data);
        setTotal(res.data.total);
        setBalance(res.data.account.balance);
        setTotals(res.data.totals);
      } catch (err: any) {
        if (!outdated) toast.error(err.response?.data?.message || 'Failed to load statement');
      } finally {
        if (!outdated) setLoading(false);
      }
    })();
    return () => { outdated = true; };
  }, [account.id, page, pageSize, search, direction, from, to, showReversed, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const changed = () => { setRefreshKey((k) => k + 1); onChanged(); };
  const resetTo1 = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };

  const exportCsv = async () => {
    try {
      const res = await api.get(`/organizations/bank-accounts/${account.id}/statement/export`, { params: filters(), responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `statement-${account.accountNumber}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Failed to export statement');
    }
  };

  const addEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post(`/organizations/bank-accounts/${account.id}/entries`, form);
      toast.success('Entry added');
      setAdding(false);
      setForm({ direction: 'out', amount: '', date: today(), description: '', reference: '' });
      setPage(1);
      changed();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to add entry');
    } finally {
      setSaving(false);
    }
  };

  const reverse = async (entry: Entry) => {
    const reason = await promptDialog({
      title: entry.transferId ? 'Reverse transfer?' : 'Reverse entry?',
      message: entry.transferId ? 'Both sides of the transfer are reversed.' : 'The entry stays in the history but no longer counts in the balance.',
      inputLabel: 'Reason', placeholder: 'Why is this being reversed?', confirmText: 'Reverse', tone: 'danger',
    });
    if (reason === null) return;
    try {
      await api.post(`/organizations/bank-accounts/${account.id}/entries/${entry.id}/reverse`, { reason });
      changed();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to reverse entry');
    }
  };

  const sourceLabel: Record<string, string> = { payment: 'Student payment', expense: 'Expense', manual: 'Manual', transfer: 'Transfer', adjustment: 'Balance update', university: 'University payment', income: 'Income' };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-5xl max-h-[92vh] overflow-y-auto rounded-[2rem] border-0 bg-white">
        <DialogHeader>
          <DialogTitle>{account.kind === 'cash' ? 'Cash in hand' : `${account.bankName} ${account.accountNumber}`} statement</DialogTitle>
          <DialogDescription>Current balance <span className={cn('font-semibold', balance < 0 ? 'text-red-600' : 'text-slate-900')}>{inr(balance)}</span></DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-end gap-3">
          <div className="relative w-full sm:w-56">
            <Search className="absolute left-4 top-3 h-4 w-4 text-muted-foreground" />
            <Input placeholder="Search description or reference" className="pl-10 h-10 rounded-full bg-[#f4f6f3] border-0" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          </div>
          <Select value={direction} onValueChange={resetTo1(setDirection)}>
            <SelectTrigger className="w-36 h-10"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="in">Money in</SelectItem>
              <SelectItem value="out">Money out</SelectItem>
            </SelectContent>
          </Select>
          <div><Label className="text-xs">From</Label><Input type="date" className="h-10" value={from} max={to || undefined} onChange={(e) => resetTo1(setFrom)(e.target.value)} /></div>
          <div><Label className="text-xs">To</Label><Input type="date" className="h-10" value={to} min={from || undefined} onChange={(e) => resetTo1(setTo)(e.target.value)} /></div>
          <label className="flex items-center gap-2 text-sm pb-2"><input type="checkbox" checked={showReversed} onChange={(e) => resetTo1(setShowReversed)(e.target.checked)} />Show reversed</label>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" onClick={exportCsv} className="h-10 rounded-full bg-white"><Download className="w-4 h-4 mr-1.5" />Export</Button>
            {account.isActive && <Button onClick={() => setAdding(true)} className="h-10 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold"><Plus className="w-4 h-4 mr-1.5" />Add entry</Button>}
          </div>
        </div>

        <p className="text-sm text-muted-foreground">In this view: money in <b className="text-[#256c1d]">{inr(totals.in)}</b> · money out <b className="text-red-600">{inr(totals.out)}</b></p>

        {loading ? (
          <div className="space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-12 rounded-2xl bg-slate-100 animate-pulse" />)}</div>
        ) : rows.length === 0 ? (
          <p className="text-center py-10 text-sm text-muted-foreground">No transactions found.</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-500">
                    <th className="pb-3 pr-3 font-medium">Date</th><th className="pb-3 pr-3 font-medium">Description</th>
                    <th className="pb-3 pr-3 font-medium">Source</th><th className="pb-3 pr-3 font-medium text-right">In</th>
                    <th className="pb-3 pr-3 font-medium text-right">Out</th><th className="pb-3 font-medium text-right" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.id} className={cn(r.reversedAt && 'text-slate-400 line-through')}>
                      <td className="py-3 pr-3 whitespace-nowrap">{new Date(r.entryDate).toLocaleDateString('en-GB')}</td>
                      <td className="py-3 pr-3"><p>{r.description}</p>{r.reference && <p className="text-xs text-muted-foreground">{r.reference}</p>}
                        {r.reversedAt && <p className="text-xs no-underline">Reversed{r.reverseReason ? `: ${r.reverseReason}` : ''}</p>}</td>
                      <td className="py-3 pr-3">{sourceLabel[r.sourceType] || r.sourceType}</td>
                      <td className="py-3 pr-3 text-right tabular-nums text-[#256c1d]">{r.direction === 'in' ? inr(r.amount) : ''}</td>
                      <td className="py-3 pr-3 text-right tabular-nums text-red-600">{r.direction === 'out' ? inr(r.amount) : ''}</td>
                      <td className="py-3 text-right">
                        {!r.reversedAt && (r.sourceType === 'manual' || r.sourceType === 'transfer') &&
                          <Button variant="ghost" size="icon" title="Reverse" onClick={() => reverse(r)}><Undo2 className="w-4 h-4" /></Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ListPagination total={total} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />
          </>
        )}

        <Dialog open={adding} onOpenChange={setAdding}>
          <DialogContent className="sm:max-w-md rounded-[2rem] border-0 bg-white">
            <DialogHeader><DialogTitle>Add entry</DialogTitle><DialogDescription>For rent, bank charges, interest and other money that is not a student payment or expense claim.</DialogDescription></DialogHeader>
            <form onSubmit={addEntry} className="space-y-4">
              <Select value={form.direction} onValueChange={(direction) => setForm({ ...form, direction })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="out">Money out</SelectItem><SelectItem value="in">Money in</SelectItem></SelectContent>
              </Select>
              <div><Label>Amount *</Label><Input type="number" step="0.01" min="0.01" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
              <div><Label>Date *</Label><Input type="date" required max={today()} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
              <div><Label>Description *</Label><Input required maxLength={120} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
              <div><Label>Reference</Label><Input maxLength={120} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setAdding(false)} className="rounded-full bg-white">Cancel</Button>
                <Button type="submit" disabled={saving} className="rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold">{saving ? 'Saving...' : 'Save'}</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}

export function TransferDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [accounts, setAccounts] = useState<{ id: string; bankName: string; accountNumber: string; kind: string }[]>([]);
  const [form, setForm] = useState({ fromAccountId: '', toAccountId: '', amount: '', date: today(), description: '' });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get('/finance/posting-accounts').then((res) => setAccounts(res.data.data || [])).catch(() => {});
  }, []);

  const name = (a: { bankName: string; accountNumber: string; kind: string }) => a.kind === 'cash' ? 'Cash in hand' : `${a.bankName} ••${a.accountNumber.slice(-4)}`;
  const choose = (key: 'fromAccountId' | 'toAccountId', text: string) => (
    <div>
      <Label>{text} *</Label>
      <Select value={form[key] || undefined} onValueChange={(id) => setForm({ ...form, [key]: id })}>
        <SelectTrigger><SelectValue placeholder="Select account" /></SelectTrigger>
        <SelectContent>{accounts.map((a) => <SelectItem key={a.id} value={a.id}>{name(a)}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post('/organizations/bank-accounts/transfer', form);
      toast.success('Transfer recorded');
      onDone();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to record transfer');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md rounded-[2rem] border-0 bg-white">
        <DialogHeader><DialogTitle>Transfer between accounts</DialogTitle><DialogDescription>For example cash deposited into the bank. It is not counted as income or expense.</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {choose('fromAccountId', 'From')}
          {choose('toAccountId', 'To')}
          <div><Label>Amount *</Label><Input type="number" step="0.01" min="0.01" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
          <div><Label>Date *</Label><Input type="date" required max={today()} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
          <div><Label>Note</Label><Input maxLength={120} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} className="rounded-full bg-white">Cancel</Button>
            <Button type="submit" disabled={saving} className="rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold">{saving ? 'Saving...' : 'Transfer'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
