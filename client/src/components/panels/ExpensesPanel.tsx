import { useState, useEffect, useRef } from 'react';
import { Plus, Edit, Trash2, Receipt, CheckCircle, XCircle, Paperclip, Search, X, Download, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import api from '@/lib/api';
import { toast } from 'sonner';

import { moneyFull, amountInWords } from '@/lib/currency';
import { uploadFormFile } from '@/lib/uploadFile';
import { useServerList } from '@/hooks/useServerList';
import { cn } from '@/lib/utils';
import { ListPagination } from '@/components/ui/list-pagination';
import { confirmDialog, promptDialog } from '@/lib/confirm';
import { useAuth } from '@/hooks/useAuth';
import { mayOn } from '@/lib/access';
import { AccountSelect } from '@/components/finance/AccountSelect';
export function ExpensesPanel() {
  const { user } = useAuth();
  // The role decides unless an Org Admin has set something for this user (the server enforces it)
  const mayCreate = mayOn(user, 'expenses', 'create', true);
  const mayEdit = mayOn(user, 'expenses', 'edit', true);
  const mayDelete = mayOn(user, 'expenses', 'delete', true);
  const mayApprove = mayOn(user, 'expenses', 'approve', true);
  const [statusFilter, setStatusFilter] = useState('');
  const list = useServerList<any, unknown, Record<string, number>>('/finance/expenses', 'Failed to load expenses', { status: statusFilter || undefined });
  const counts = list.extra || {};
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [options, setOptions] = useState<{ types: string[]; categories: string[]; defaultTypes: Record<string, string> }>({ types: [], categories: [], defaultTypes: {} });
  const [manageOpen, setManageOpen] = useState(false);
  const mayManageCategories = ['finance_admin', 'finance_sub_admin', 'org_admin', 'superadmin'].includes(user?.role || '');
  const [bills, setBills] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<{ url: string; isPdf: boolean; label: string; download: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [payTarget, setPayTarget] = useState<any>(null);
  const [payForm, setPayForm] = useState({ bankAccountId: '', date: '', reference: '' });
  const [paying, setPaying] = useState(false);
  // Local date as YYYY-MM-DD, the format the date picker uses
  const toDateInput = (d: Date = new Date()) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const [formData, setFormData] = useState({
    amount: '',
    expenseType: '',
    category: '',
    description: '',
    status: 'pending',
    date: toDateInput()
  });
  const fetchExpenses = list.refresh;

  const loadOptions = () => { api.get('/finance/expense-categories').then((r) => setOptions(r.data.data)).catch(() => {}); };
  useEffect(loadOptions, []);

  // The bill is opened through the server, which checks the person may see this claim
  const openBill = async (expense: any, index: number, download = false) => {
    try {
      const res = await api.get(`/finance/expenses/${expense.id}/bills/${index}`, { responseType: 'blob' });
      const blob: Blob = res.data;
      if (download) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `bill-${index + 1}`;
        a.click();
        return;
      }
      setPreview({ url: URL.createObjectURL(blob), isPdf: blob.type === 'application/pdf', label: `${expense.category} · bill ${index + 1}`, download: `bill-${index + 1}` });
    } catch {
      toast.error('Could not open the bill');
    }
  };

  const closePreview = () => {
    if (preview) URL.revokeObjectURL(preview.url);
    setPreview(null);
  };

  const pickBill = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (bills.length >= 5) { toast.error('You can attach up to 5 bills'); return; }
    if (!/\.(jpe?g|png|webp|pdf)$/i.test(file.name)) { toast.error('A bill must be a JPG, PNG, WebP or PDF file'); return; }
    setUploading(true);
    try {
      const key = await uploadFormFile(file, { endpoint: '/finance/expenses/bill' });
      setBills((b) => [...b, key]);
    } catch (err: any) {
      toast.error(err.message || 'Failed to upload the bill');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (!formData.expenseType || !formData.category) { toast.error('Choose the expense type and category'); return; }
      const payload = {
        ...formData,
        amount: parseFloat(formData.amount) || 0,
        receipts: bills,
      };
      if (editingId) {
        await api.put(`/finance/expenses/${editingId}`, payload);
      } else {
        await api.post('/finance/expenses', payload);
      }
      setDialogOpen(false);
      resetForm();
      fetchExpenses();
    } catch (error: any) {
      console.error('Failed to save expense:', error);
      toast.error(error.response?.data?.message || 'Failed to save expense');
    }
  };

  const handleEdit = (expense: any) => {
    const expenseId = expense.id || expense.id;
    setEditingId(expenseId);
    setFormData({
      amount: expense.amount?.toString() || '',
      expenseType: expense.expenseType || '',
      category: expense.category || '',
      description: expense.description || '',
      status: expense.status || 'pending',
      date: expense.submittedAt ? toDateInput(new Date(expense.submittedAt)) : toDateInput()
    });
    setBills(Array.isArray(expense.receipts) ? expense.receipts : []);
    setDialogOpen(true);
  };

  const handleDelete = async (id: string) => {
    if (!(await confirmDialog({ title: 'Delete expense?', message: 'Are you sure you want to delete this expense?', confirmText: 'Delete', tone: 'danger' }))) return;
    try {
      await api.delete(`/finance/expenses/${id}`);
      fetchExpenses();
    } catch (error) {
      console.error('Failed to delete expense:', error);
    }
  };

  const handleApprove = async (id: string, action: 'approve' | 'reject') => {
    const approving = action === 'approve';
    const remarks = await promptDialog({
      title: approving ? 'Approve expense?' : 'Reject expense?',
      message: approving ? 'The expense will be marked as approved.' : 'The expense will be marked as rejected.',
      inputLabel: 'Remarks',
      placeholder: 'Add a note',
      confirmText: approving ? 'Approve' : 'Reject',
      tone: approving ? 'default' : 'danger',
    });
    if (remarks === null) return; // cancelled
    try {
      await api.put(`/finance/expenses/${id}/approve`, { action, remarks });
      fetchExpenses();
    } catch (error) {
      console.error(`Failed to ${action} expense:`, error);
      toast.error((error as any).response?.data?.message || `Failed to ${action} expense`);
    }
  };

  const openPay = (expense: any) => {
    setPayForm({ bankAccountId: '', date: toDateInput(), reference: '' });
    setPayTarget(expense);
  };

  const submitPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payForm.bankAccountId) { toast.error('Choose the account the money was paid from'); return; }
    setPaying(true);
    try {
      await api.put(`/finance/expenses/${payTarget.id || payTarget._id}/pay`, payForm);
      toast.success('Expense marked as paid');
      setPayTarget(null);
      fetchExpenses();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to mark expense as paid');
    } finally {
      setPaying(false);
    }
  };

  const handleUnpay = async (id: string) => {
    const reason = await promptDialog({
      title: 'Reverse payment?',
      message: 'The money goes back to the account and the expense becomes approved again.',
      inputLabel: 'Reason', placeholder: 'Why is this being reversed?', confirmText: 'Reverse', tone: 'danger',
    });
    if (reason === null) return;
    try {
      await api.put(`/finance/expenses/${id}/unpay`, { reason });
      fetchExpenses();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to reverse payment');
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setBills([]);
    setFormData({
      amount: '',
      expenseType: '',
      category: '',
      description: '',
      status: 'pending',
      date: toDateInput()
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">Expense Management</h2>
          <p className="text-muted-foreground text-sm mt-1.5">Track and approve expense claims</p>
        </div>
        <div className="flex items-center gap-2">
        {mayManageCategories && (
          <Button variant="outline" className="h-11 px-5 rounded-full bg-white" onClick={() => setManageOpen(true)}><Settings2 className="w-4 h-4 mr-2" />Categories</Button>
        )}
        <Dialog open={dialogOpen} onOpenChange={(open) => { setDialogOpen(open); if (!open) resetForm(); }}>
          {mayCreate && (
            <DialogTrigger asChild>
              <Button className="h-11 px-5 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold"><Plus className="w-4 h-4 mr-2" />Add Expense</Button>
            </DialogTrigger>
          )}
          <DialogContent className="wizard-form max-w-2xl max-h-[90vh] overflow-y-auto rounded-[2rem] border-0 bg-white p-6 sm:p-8" style={{ fontFamily: "Urbanist, ui-sans-serif, system-ui, sans-serif" }}>
            <DialogHeader>
              <DialogTitle className="text-xl font-semibold tracking-tight">{editingId ? 'Edit Expense' : 'Add New Expense'}</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label>Amount</Label>
                  <Input type="number" min="0.01" step="0.01" value={formData.amount} onChange={(e) => setFormData({...formData, amount: e.target.value})} required />
                  {Number(formData.amount) > 0 && <p className="text-[11px] text-muted-foreground mt-1">({amountInWords(Number(formData.amount))})</p>}
                </div>
                <div>
                  <Label>Expense date</Label>
                  <Input type="date" value={formData.date} max={toDateInput()} onChange={(e) => setFormData({...formData, date: e.target.value})} required />
                </div>
                <div>
                  <Label>Expense type</Label>
                  <Select value={formData.expenseType} onValueChange={(value) => setFormData({...formData, expenseType: value})}>
                    <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
                    <SelectContent>
                      {options.types.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="sm:col-span-2">
                  <Label>Category</Label>
                  <Select value={formData.category} onValueChange={(value) => setFormData({...formData, category: value, expenseType: formData.expenseType || options.defaultTypes[value] || ''})}>
                    <SelectTrigger><SelectValue placeholder="Select category" /></SelectTrigger>
                    <SelectContent className="max-h-72">
                      {/* An older claim may carry a category that is no longer on the list */}
                      {formData.category && !options.categories.includes(formData.category) && <SelectItem value={formData.category} className="capitalize">{formData.category}</SelectItem>}
                      {options.categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div>
                <Label>Description</Label>
                <Textarea value={formData.description} onChange={(e) => setFormData({...formData, description: e.target.value})} rows={3} required />
              </div>
              <div>
                <Label>Bill / Invoice</Label>
                <p className="text-xs text-muted-foreground mb-2">Photo, screenshot or PDF. Only the approvers and you can open it.</p>
                <div className="flex flex-wrap items-center gap-2">
                  {bills.map((b, i) => (
                    <span key={b + i} className="inline-flex items-center gap-1.5 rounded-full bg-[#eaf6e6] text-[#256c1d] text-xs font-semibold pl-3 pr-1.5 py-1.5">
                      <Paperclip className="w-3.5 h-3.5" />Bill {i + 1}
                      {editingId && (
                        <button type="button" className="underline font-medium ml-1" onClick={() => openBill({ id: editingId, category: formData.category }, i)}>view</button>
                      )}
                      <button type="button" aria-label="Remove bill" className="w-5 h-5 rounded-full hover:bg-white flex items-center justify-center" onClick={() => setBills(bills.filter((_, j) => j !== i))}><X className="w-3 h-3" /></button>
                    </span>
                  ))}
                  <Button type="button" variant="outline" disabled={uploading || bills.length >= 5} className="h-9 rounded-full px-4" onClick={() => fileInput.current?.click()}>
                    <Paperclip className="w-4 h-4 mr-1.5" />{uploading ? 'Uploading…' : bills.length ? 'Add another' : 'Attach bill'}
                  </Button>
                  <input ref={fileInput} type="file" className="hidden" accept="image/*,application/pdf" onChange={pickBill} />
                </div>
              </div>
              <div className="flex gap-2">
                <Button type="submit" disabled={uploading} className="flex-1 h-11 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold">Save</Button>
                <Button type="button" variant="outline" className="h-11 px-6 rounded-full" onClick={() => setDialogOpen(false)}>Cancel</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
        </div>
      </div>

      {mayManageCategories && <CategoryManager open={manageOpen} onClose={() => setManageOpen(false)} onChanged={() => { loadOptions(); fetchExpenses(); }} />}

      <div className="rounded-3xl bg-white border border-slate-100 overflow-hidden">
        <div className="px-6 py-5 flex items-center justify-between gap-3 flex-wrap border-b border-slate-100">
          <div className="flex items-center gap-3 flex-wrap">
            <h3 className="text-lg font-semibold tracking-tight">Expense Claims</h3>
            {!list.loading && <span className="rounded-full bg-[#eaf6e6] text-[#256c1d] text-xs font-semibold px-3 py-1">{list.total} {statusFilter ? 'shown' : 'total'}</span>}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-11 px-4 rounded-full border border-slate-200 bg-white text-sm font-semibold text-slate-700 outline-none focus:border-[#54b947]">
              <option value="">All statuses</option>
              <option value="pending">Pending{counts.pending ? ` (${counts.pending})` : ''}</option>
              <option value="approved">Approved{counts.approved ? ` (${counts.approved})` : ''}</option>
              <option value="reimbursed">Paid{counts.reimbursed ? ` (${counts.reimbursed})` : ''}</option>
              <option value="rejected">Rejected{counts.rejected ? ` (${counts.rejected})` : ''}</option>
            </select>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input className="pl-10 h-11 rounded-full" placeholder="Search description, category, person…" value={list.searchInput} onChange={(e) => list.setSearchInput(e.target.value)} />
            </div>
          </div>
        </div>
        <div className="p-4 sm:p-5">
          {list.loading && list.rows.length === 0 ? (
            <div className="space-y-3">{[1, 2, 3].map(i => <div key={i} className="h-16 bg-slate-100 rounded-2xl animate-pulse" />)}</div>
          ) : list.rows.length === 0 ? (
            <div className="text-center py-14 text-muted-foreground">
              <div className="w-14 h-14 rounded-2xl bg-[#eaf6e6] text-[#256c1d] flex items-center justify-center mx-auto mb-3"><Receipt className="w-6 h-6" /></div>
              <p className="text-sm">No expenses found</p>
            </div>
          ) : (
            <div className={cn('space-y-3 transition-opacity', list.loading && 'opacity-60')}>
              {list.rows.map((expense) => {
                const expenseId = expense.id;
                return (
                  <div key={expenseId} className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-4 rounded-2xl bg-[#f4f6f3] hover:bg-[#eef5ec] transition-colors">
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-11 h-11 rounded-2xl bg-white text-[#256c1d] flex items-center justify-center shrink-0">
                        <Receipt className="w-5 h-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-slate-900">{moneyFull(expense.amount)} <span className="font-normal text-slate-500">·</span> <span className="capitalize">{expense.category}</span></div>
                        <div className="text-sm text-slate-600 truncate">{expense.description}</div>
                        {expense.expenseType && <div className="text-[11px] text-slate-500">{expense.expenseType}</div>}
                        <div className="flex flex-wrap gap-1.5 mt-1.5">
                          {Array.isArray(expense.receipts) && expense.receipts.length > 0 ? expense.receipts.map((_: string, i: number) => (
                            <button key={i} type="button" className="inline-flex items-center gap-1 rounded-full bg-white border border-[#cfe9c9] text-[#256c1d] text-[11px] font-semibold px-2.5 py-1 hover:bg-[#eaf6e6]" onClick={() => openBill(expense, i)}>
                              <Paperclip className="w-3 h-3" />Bill {i + 1}
                            </button>
                          )) : <span className="text-[11px] text-amber-700 bg-amber-50 rounded-full px-2.5 py-1">No bill attached</span>}
                        </div>
                        <div className="text-xs text-muted-foreground mt-1">
                          By: {expense.user?.name || expense.employeeId?.name || expense.employee?.name || 'Unknown'} • {expense.submittedAt ? new Date(expense.submittedAt).toLocaleDateString() : 'N/A'}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={cn('rounded-full px-3 py-1 text-[11px] font-semibold capitalize', expense.status === 'approved' || expense.status === 'reimbursed' ? 'bg-[#dff3da] text-[#256c1d]' : expense.status === 'rejected' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700')}>{expense.status === 'reimbursed' ? 'paid' : expense.status}</span>
      {expense.status === 'approved' && mayApprove && (
        <Button variant="outline" size="sm" className="rounded-full h-8 bg-white" onClick={() => openPay(expense)}>Mark as paid</Button>
      )}
      {expense.status === 'reimbursed' && mayApprove && (
        <Button variant="ghost" size="sm" className="rounded-full h-8 text-red-600" onClick={() => handleUnpay(expenseId)}>Reverse</Button>
      )}
                      {expense.status === 'pending' && (
                        <>
                          {mayApprove && (
                            <Button variant="ghost" size="sm" title="Approve" className="rounded-full hover:bg-white" onClick={() => handleApprove(expenseId, 'approve')}>
                              <CheckCircle className="w-4 h-4 text-[#256c1d]" />
                            </Button>
                          )}
                          {mayApprove && (
                            <Button variant="ghost" size="sm" title="Reject" className="rounded-full hover:bg-red-50" onClick={() => handleApprove(expenseId, 'reject')}>
                              <XCircle className="w-4 h-4 text-red-500" />
                            </Button>
                          )}
                        </>
                      )}
                      {mayEdit && (
                        <Button variant="ghost" size="sm" className="rounded-full hover:bg-white" onClick={() => handleEdit(expense)}>
                          <Edit className="w-4 h-4" />
                        </Button>
                      )}
                      {mayDelete && (
                        <Button variant="ghost" size="sm" className="rounded-full text-red-500 hover:text-red-600 hover:bg-red-50" onClick={() => handleDelete(expenseId)}>
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
              <ListPagination total={list.total} page={list.page} pageSize={list.pageSize} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
            </div>
          )}
        </div>
      </div>

      <Dialog open={!!preview} onOpenChange={(open) => { if (!open) closePreview(); }}>
        <DialogContent className="max-w-3xl max-h-[92vh] overflow-hidden rounded-[2rem] border-0 bg-white p-4 sm:p-6">
          <DialogHeader><DialogTitle className="capitalize">{preview?.label}</DialogTitle></DialogHeader>
          {preview && (
            <div className="space-y-3">
              <div className="rounded-2xl bg-[#f4f6f3] overflow-auto max-h-[70vh] flex items-center justify-center">
                {preview.isPdf
                  ? <iframe src={preview.url} title="Bill" className="w-full h-[70vh]" />
                  : <img src={preview.url} alt="Bill" className="max-w-full max-h-[70vh] object-contain" />}
              </div>
              <div className="flex justify-end">
                <a href={preview.url} download={preview.download} className="inline-flex items-center gap-2 h-10 px-5 rounded-full border border-slate-200 text-sm font-semibold hover:bg-[#f4f6f3]"><Download className="w-4 h-4" />Download</a>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!payTarget} onOpenChange={(open) => { if (!open) setPayTarget(null); }}>
        <DialogContent className="sm:max-w-md rounded-[2rem] border-0 bg-white">
          <DialogHeader><DialogTitle>Mark expense as paid</DialogTitle></DialogHeader>
          <form onSubmit={submitPay} className="space-y-4">
            <p className="text-sm text-slate-600">{moneyFull(payTarget?.amount)} · {payTarget?.description}</p>
            <AccountSelect text="Paid from" value={payForm.bankAccountId} onChange={(bankAccountId) => setPayForm({ ...payForm, bankAccountId })} />
            <div>
              <Label>Payment date</Label>
              <Input type="date" required max={toDateInput()} value={payForm.date} onChange={(e) => setPayForm({ ...payForm, date: e.target.value })} />
            </div>
            <div>
              <Label>Reference (optional)</Label>
              <Input maxLength={120} value={payForm.reference} onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })} />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setPayTarget(null)} className="rounded-full bg-white">Cancel</Button>
              <Button type="submit" disabled={paying} className="rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold">{paying ? 'Saving...' : 'Mark as paid'}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

interface ManagedEntry { name: string; active: boolean; expenseType: string | null; claims: number }

/** The organization's own expense categories. University categories come from its universities and are shown read-only. */
function CategoryManager({ open, onClose, onChanged }: { open: boolean; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = useState<{ types: string[]; entries: ManagedEntry[]; universityCategories: string[] } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => { api.get('/finance/expense-categories/manage').then((r) => setData(r.data.data)).catch(() => toast.error('Failed to load categories')); };
  useEffect(() => { if (open) load(); }, [open]);

  const change = async (request: () => Promise<any>, done?: (res: any) => void) => {
    setBusy(true);
    try {
      const res = await request();
      done?.(res);
      load();
      onChanged();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Could not save the change');
    } finally {
      setBusy(false);
    }
  };

  const rename = async (entry: ManagedEntry) => {
    const next = draft.trim();
    if (!next || next === entry.name) { setEditing(null); return; }
    if (entry.claims > 0 && !(await confirmDialog({
      title: 'Rename category?',
      message: `${entry.claims} existing expense${entry.claims === 1 ? '' : 's'} filed under "${entry.name}" will be changed to "${next}".`,
      confirmText: 'Rename',
    }))) return;
    await change(() => api.put('/finance/expense-categories', { name: entry.name, newName: next }), (res) => {
      toast.success(res.data.data?.renamed ? `Renamed. ${res.data.data.renamed} expense(s) updated.` : 'Renamed');
      setEditing(null);
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="wizard-form max-w-2xl max-h-[90vh] overflow-y-auto rounded-[2rem] border-0 bg-white p-6 sm:p-8" style={{ fontFamily: 'Urbanist, ui-sans-serif, system-ui, sans-serif' }}>
        <DialogHeader><DialogTitle className="text-xl font-semibold tracking-tight">Expense categories</DialogTitle></DialogHeader>
        {!data ? <div className="h-24 bg-slate-100 rounded-2xl animate-pulse" /> : (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row gap-2">
              <Input placeholder="New category name" maxLength={60} value={newName} onChange={(e) => setNewName(e.target.value)} />
              <select className="h-11 rounded-xl bg-[#f4f6f3] px-3 text-sm sm:w-52" value={newType} onChange={(e) => setNewType(e.target.value)}>
                <option value="">Type (optional)</option>
                {data.types.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <Button disabled={busy || !newName.trim()} className="h-11 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold" onClick={() => change(() => api.post('/finance/expense-categories', { name: newName, expenseType: newType || null }), () => { setNewName(''); setNewType(''); })}>Add</Button>
            </div>

            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-100">
              {data.entries.map((e) => (
                <div key={e.name} className={cn('flex flex-wrap items-center gap-2 px-4 py-2.5', !e.active && 'bg-slate-50 text-slate-400')}>
                  {editing === e.name ? (
                    <Input autoFocus className="h-9 flex-1 min-w-40" maxLength={60} value={draft} onChange={(ev) => setDraft(ev.target.value)} onKeyDown={(ev) => { if (ev.key === 'Enter') rename(e); if (ev.key === 'Escape') setEditing(null); }} />
                  ) : (
                    <span className="flex-1 min-w-40 text-sm font-medium">{e.name} <span className="text-[11px] font-normal text-muted-foreground">{e.claims ? `· ${e.claims} expense${e.claims === 1 ? '' : 's'}` : ''}</span></span>
                  )}
                  <select className="h-9 rounded-lg bg-[#f4f6f3] px-2 text-xs" value={e.expenseType || ''} disabled={busy}
                    onChange={(ev) => change(() => api.put('/finance/expense-categories', { name: e.name, expenseType: ev.target.value || null }))}>
                    <option value="">No default type</option>
                    {data.types.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                  {editing === e.name ? (
                    <>
                      <Button size="sm" disabled={busy} className="rounded-full h-8" onClick={() => rename(e)}>Save</Button>
                      <Button size="sm" variant="ghost" className="rounded-full h-8" onClick={() => setEditing(null)}>Cancel</Button>
                    </>
                  ) : (
                    <>
                      <Button size="sm" variant="ghost" className="rounded-full h-8" onClick={() => { setEditing(e.name); setDraft(e.name); }}>Rename</Button>
                      <Button size="sm" variant="outline" disabled={busy} className="rounded-full h-8 bg-white" onClick={() => change(() => api.put('/finance/expense-categories', { name: e.name, active: !e.active }))}>{e.active ? 'Hide' : 'Show'}</Button>
                    </>
                  )}
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Hidden categories no longer appear for new expenses; expenses already filed keep them.</p>

            {data.universityCategories.length > 0 && (
              <div>
                <p className="text-sm font-semibold mb-1.5">From your universities</p>
                <p className="text-xs text-muted-foreground mb-2">Added automatically for each university in your organization.</p>
                <div className="flex flex-wrap gap-1.5">{data.universityCategories.map((c) => <span key={c} className="rounded-full bg-[#f4f6f3] text-slate-600 text-[11px] px-2.5 py-1">{c}</span>)}</div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
