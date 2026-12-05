import { useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, Landmark, Search, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import api from '@/lib/api';
import { toast } from 'sonner';
import { CS, moneyFull, amountInWords } from '@/lib/currency';
import { ListPagination } from '@/components/ui/list-pagination';
import { useAuth } from '@/hooks/useAuth';
import { useServerList } from '@/hooks/useServerList';
import { mayOn } from '@/lib/access';
import { Allowed } from '@/components/ui/allowed';
import { AccountSelect } from '@/components/finance/AccountSelect';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

interface PaymentRecord {
  id: string;
  amountPaid: number;
  datePaid: string;
  status: string;
  paymentMode: string | null;
  referenceNo: string | null;
  notes: string | null;
  periodIndex: number | null;
}

interface PeriodRow {
  index: number;
  name: string;
  fee: number;
  paid: number;
  balance: number;
  dueDate: string | null;
  overdue: boolean;
  status: 'full' | 'partial' | 'unpaid' | 'none';
  locked: boolean;
}

interface StudentRow {
  id: string;
  name: string;
  email: string;
  enrollmentNo: string | null;
  program: string | null;
  university: { id: string; name: string; isAcademicPartnerOnly?: boolean } | null;
  universityFee: number;
  paid: number;
  balance: number;
  standing: 'full' | 'partial' | 'unpaid';
  payments: PaymentRecord[];
  periods: PeriodRow[];
  billingCycle: string | null;
  matched: boolean;
}

interface Stats { expected: number; received: number; pending: number }

const PAYMENT_MODES = [
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'upi', label: 'UPI' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'cash', label: 'Cash' },
  { value: 'card', label: 'Card' },
  { value: 'demand_draft', label: 'Demand Draft' },
  { value: 'other', label: 'Other' },
];
const modeLabel = (m: string | null) => PAYMENT_MODES.find((x) => x.value === m)?.label || '—';

const STANDING = {
  full: { label: 'Fully Paid', color: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20' },
  partial: { label: 'Partially Paid', color: 'bg-amber-500/10 text-amber-600 border-amber-500/20' },
  unpaid: { label: 'Unpaid', color: 'bg-rose-500/10 text-rose-500 border-rose-500/20' },
} as const;

const today = () => new Date().toISOString().slice(0, 10);
const blankForm = () => ({ amountPaid: '', paymentMode: 'bank_transfer', referenceNo: '', datePaid: today(), bankAccountId: '', notes: '', status: 'paid', periodIndex: '' });

export function UniversityPaymentsPanel() {
  const { user } = useAuth();
  // The role decides unless an Org Admin has set something for this user (the server enforces it)
  const mayCreate = mayOn(user, 'university_fee', 'create', true);
  const [universityId, setUniversityId] = useState('all');
  const [sessionId, setSessionId] = useState('all');
  const [universities, setUniversities] = useState<{ id: string; name: string }[]>([]);
  const [sessions, setSessions] = useState<{ id: string; name: string; universityId: string | null }[]>([]);
  useEffect(() => {
    api.get('/operations/universities?all=true').then((r) => setUniversities(r.data.data || [])).catch(() => {});
    api.get('/operations/sessions').then((r) => setSessions(r.data.data || [])).catch(() => {});
  }, []);
  const sessionOptions = universityId === 'all' ? sessions : sessions.filter((s) => s.universityId === universityId);
  const list = useServerList<StudentRow, Stats>('/finance/university-payments', 'Failed to load payments', {
    universityId: universityId === 'all' ? undefined : universityId,
    sessionId: sessionId === 'all' ? undefined : sessionId,
  });
  const stats = list.stats || { expected: 0, received: 0, pending: 0 };
  const [open, setOpen] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selected, setSelected] = useState<StudentRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(blankForm());

  const openDialog = (student: StudentRow) => {
    setSelected(student);
    // Start on the earliest year or semester that still has a balance
    const next = student.periods.find((p) => !p.locked && p.balance > 0);
    setForm({ ...blankForm(), periodIndex: next ? String(next.index) : '' });
    setDialogOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    try {
      await api.post('/finance/university-payments', {
        studentId: selected.id, amountPaid: Number(form.amountPaid), paymentMode: form.paymentMode, referenceNo: form.referenceNo,
        datePaid: form.datePaid, periodIndex: form.periodIndex === '' ? undefined : Number(form.periodIndex), bankAccountId: form.bankAccountId || undefined, notes: form.notes, status: form.status,
      });
      toast.success('University payment recorded');
      setDialogOpen(false);
      list.refresh();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to record payment');
    } finally {
      setSaving(false);
    }
  };

  const amount = Number(form.amountPaid);

  return (
    <div className="space-y-6 wizard-form">
      <div>
        <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">University Payments Management</h2>
        <p className="text-muted-foreground text-sm mt-1.5">Track and log payments made to universities against student admissions</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          { label: 'Total Expected Payment', value: stats.expected, color: 'text-slate-900', box: 'bg-[#f4f6f3] text-slate-600', Icon: Landmark },
          { label: 'Total Amount Paid', value: stats.received, color: 'text-[#256c1d]', box: 'bg-[#eaf6e6] text-[#256c1d]', Icon: CheckCircle2 },
          { label: 'Total Outstanding Balance', value: stats.pending, color: 'text-amber-600', box: 'bg-amber-50 text-amber-600', Icon: AlertCircle },
        ].map(({ label, value, color, box, Icon }) => (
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
          <div>
            <h3 className="text-lg font-semibold tracking-tight">University Fee Ledger</h3>
            <p className="text-sm text-muted-foreground">Expected and recorded university fee payments for each student</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
          <Select value={universityId} onValueChange={(v) => { setUniversityId(v); setSessionId('all'); }}>
            <SelectTrigger className="h-11 rounded-full w-full sm:w-52"><SelectValue placeholder="University" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All universities</SelectItem>
              {universities.map((u) => <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={sessionId} onValueChange={setSessionId}>
            <SelectTrigger className="h-11 rounded-full w-full sm:w-44"><SelectValue placeholder="Session" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All sessions</SelectItem>
              {sessionOptions.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input className="pl-10 h-11 rounded-full" placeholder="Search student, university, reference…" value={list.searchInput} onChange={(e) => list.setSearchInput(e.target.value)} />
          </div>
          </div>
        </div>
        <div className="p-4 sm:p-5">
          {list.loading && list.rows.length === 0 ? (
            <div className="space-y-3">{[1, 2, 3].map(i => <div key={i} className="h-20 bg-slate-100 rounded-2xl animate-pulse" />)}</div>
          ) : list.rows.length === 0 ? (
            <div className="text-center py-14 text-muted-foreground">
              <div className="w-14 h-14 rounded-2xl bg-[#eaf6e6] text-[#256c1d] flex items-center justify-center mx-auto mb-3"><Landmark className="w-6 h-6" /></div>
              <p className="text-sm">{list.searchInput || universityId !== 'all' || sessionId !== 'all' ? 'No students match your filters' : 'No student admissions found'}</p>
            </div>
          ) : (
            <div className={cn('space-y-3 transition-opacity', list.loading && 'opacity-60')}>
              {list.rows.map((student) => {
                const standing = STANDING[student.standing];
                const expanded = open === student.id;
                return (
                  <div key={student.id} className="rounded-2xl bg-[#f4f6f3] hover:bg-[#eef5ec] transition-colors">
                    <div className="p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                      <div className="min-w-0 xl:w-1/3">
                        <p className="font-semibold text-slate-900 truncate">{student.name}</p>
                        <p className="text-xs text-muted-foreground truncate">{student.enrollmentNo || student.email}</p>
                        <div className="flex items-center flex-wrap gap-2 mt-2">
                          <span className="text-sm font-medium text-slate-700">{student.program || 'N/A'}</span>
                          <span className="text-xs text-muted-foreground">{student.university?.name || 'N/A'}</span>
                          {student.university?.isAcademicPartnerOnly && <Badge variant="outline" className="text-[10px] px-2 rounded-full bg-white text-slate-600 border-slate-200">Academic Partner</Badge>}
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-4 text-right xl:flex-1 xl:max-w-lg">
                        <div><p className="text-[11px] text-slate-500">University Fee</p><p className="font-semibold text-slate-900">{moneyFull(student.universityFee)}</p></div>
                        <div><p className="text-[11px] text-slate-500">Paid</p><p className="font-semibold text-[#256c1d]">{moneyFull(student.paid)}</p></div>
                        <div><p className="text-[11px] text-slate-500">Balance</p><p className="font-semibold text-amber-600">{moneyFull(student.balance)}</p></div>
                      </div>
                      <div className="flex items-center gap-3 justify-between xl:justify-end">
                        <Badge variant="outline" className={`rounded-full px-3 ${standing.color}`}>{standing.label}</Badge>
                        <Allowed when={mayCreate}>
                          <Button variant="outline" className="h-10 rounded-full px-5 bg-white border-[#cfe9c9] text-[#256c1d] hover:bg-[#eaf6e6] font-semibold"
                            onClick={() => openDialog(student)} disabled={student.universityFee <= 0 || student.balance <= 0}>
                            Log Payout
                          </Button>
                        </Allowed>
                        <button type="button" aria-label="Show payments" className="w-9 h-9 rounded-full hover:bg-white flex items-center justify-center" onClick={() => setOpen(expanded ? null : student.id)}>
                          <ChevronDown className={cn('w-4 h-4 transition-transform', expanded && 'rotate-180')} />
                        </button>
                      </div>
                    </div>
                    {expanded && (
                      <div className="border-t border-slate-200/70 px-4 py-3">
                        {!student.matched && <p className="text-xs text-amber-600 pb-2">No fee structure matches this student's session; showing the first one found.</p>}
                        {student.periods.length > 0 && (
                          <div className="overflow-x-auto pb-3 mb-3 border-b border-slate-200/70">
                            <table className="w-full text-sm">
                              <thead><tr className="text-left text-[11px] uppercase tracking-wider text-slate-500"><th className="py-1.5 pr-3">{student.billingCycle === 'per_semester' ? 'Semester' : student.billingCycle === 'per_year' ? 'Year' : 'Period'}</th><th className="pr-3">Due</th><th className="pr-3 text-right">Fee</th><th className="pr-3 text-right">Paid</th><th className="pr-3 text-right">Balance</th><th className="text-right">Status</th></tr></thead>
                              <tbody>
                                {student.periods.map((p) => (
                                  <tr key={p.index} className={cn('border-t border-slate-200/60', p.locked && 'opacity-50')}>
                                    <td className="py-1.5 pr-3 font-medium">{p.name}</td>
                                    <td className={cn('pr-3', p.overdue && !p.locked && 'text-rose-500 font-medium')}>{p.dueDate ? new Date(p.dueDate).toLocaleDateString('en-GB') : '—'}{p.overdue && !p.locked && ' (overdue)'}</td>
                                    <td className="pr-3 text-right">{moneyFull(p.fee)}</td>
                                    <td className="pr-3 text-right text-[#256c1d]">{moneyFull(p.paid)}</td>
                                    <td className="pr-3 text-right text-amber-600">{moneyFull(p.balance)}</td>
                                    <td className="text-right text-xs">{p.locked ? 'Opens after re-registration' : p.status === 'none' ? 'No fee' : STANDING[p.status].label}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                        {student.payments.length === 0 ? <p className="text-sm text-muted-foreground py-2">No payments recorded yet</p> : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                              <thead><tr className="text-left text-[11px] uppercase tracking-wider text-slate-500"><th className="py-1.5 pr-3">Date</th><th className="pr-3">Mode</th><th className="pr-3">Reference</th><th className="pr-3">For</th><th className="pr-3">Status</th><th className="text-right">Amount</th></tr></thead>
                              <tbody>
                                {student.payments.map((p) => (
                                  <tr key={p.id} className="border-t border-slate-200/60">
                                    <td className="py-1.5 pr-3">{new Date(p.datePaid).toLocaleDateString('en-GB')}</td>
                                    <td className="pr-3">{modeLabel(p.paymentMode)}</td>
                                    <td className="pr-3 font-mono text-xs">{p.referenceNo || '—'}</td>
                                    <td className="pr-3">{p.periodIndex !== null ? student.periods[p.periodIndex]?.name || '—' : '—'}</td>
                                    <td className="pr-3 capitalize">{p.status === 'pending' ? 'Pending' : 'Paid'}</td>
                                    <td className="text-right font-semibold text-[#256c1d]">{moneyFull(p.amountPaid)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              <ListPagination total={list.total} page={list.page} pageSize={list.pageSize} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
            </div>
          )}
        </div>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="wizard-form max-w-md rounded-[2rem] border-0 bg-white p-6 sm:p-8 max-h-[92vh] overflow-y-auto" style={{ fontFamily: 'Urbanist, ui-sans-serif, system-ui, sans-serif' }}>
          <DialogHeader><DialogTitle className="text-xl font-semibold tracking-tight">Log Payment Made</DialogTitle></DialogHeader>
          {selected && (
            <form onSubmit={handleSubmit} className="space-y-4 pt-2">
              <div className="p-4 rounded-2xl bg-[#f4f6f3] space-y-1">
                <p className="text-sm font-semibold">{selected.name}</p>
                <p className="text-xs text-muted-foreground">Expected: <span className="font-bold text-foreground">{moneyFull(selected.universityFee)}</span></p>
                <p className="text-xs text-muted-foreground">Already paid: <span className="font-semibold text-[#256c1d]">{moneyFull(selected.paid)}</span></p>
                <p className="text-xs text-muted-foreground">Remaining balance: <span className="font-semibold text-amber-600">{moneyFull(selected.balance)}</span></p>
              </div>
              {selected.periods.length > 1 && (
                <div className="space-y-1">
                  <Label>Paying for</Label>
                  <select className="w-full h-11 rounded-xl border border-transparent bg-[#f4f6f3] px-3 text-sm outline-none focus:bg-white focus:border-[#54b947]" value={form.periodIndex} onChange={(e) => setForm({ ...form, periodIndex: e.target.value })}>
                    {selected.periods.map((p) => <option key={p.index} value={p.index} disabled={p.locked || p.balance <= 0}>{p.name} — {p.locked ? 'opens after re-registration' : `balance ${moneyFull(p.balance)}`}</option>)}
                  </select>
                </div>
              )}
              <div className="space-y-1">
                <Label>Amount Paid ({CS()})</Label>
                <Input type="number" min="0.01" step="0.01" max={form.periodIndex === '' ? selected.balance : selected.periods[Number(form.periodIndex)]?.balance ?? selected.balance} required value={form.amountPaid} onChange={(e) => setForm({ ...form, amountPaid: e.target.value })} />
                {amount > 0 && <p className="text-[11px] text-muted-foreground">({amountInWords(amount)})</p>}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Payment Mode</Label>
                  <select className="w-full h-11 rounded-xl border border-transparent bg-[#f4f6f3] px-3 text-sm outline-none focus:bg-white focus:border-[#54b947]" value={form.paymentMode} onChange={(e) => setForm({ ...form, paymentMode: e.target.value, bankAccountId: '' })}>
                    {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>Payment Date</Label>
                  <Input type="date" required max={today()} value={form.datePaid} onChange={(e) => setForm({ ...form, datePaid: e.target.value })} />
                </div>
              </div>
              {form.paymentMode !== 'cash' && (
                <div className="space-y-1">
                  <Label>Reference No.</Label>
                  <Input required maxLength={80} placeholder="UTR, cheque number…" value={form.referenceNo} onChange={(e) => setForm({ ...form, referenceNo: e.target.value })} />
                </div>
              )}
              {form.status === 'paid' && (
                <AccountSelect text="Paid from" value={form.bankAccountId} method={form.paymentMode} onChange={(bankAccountId) => setForm((f) => ({ ...f, bankAccountId }))} />
              )}
              <div className="space-y-1">
                <Label>Notes</Label>
                <Input maxLength={300} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label>Status</Label>
                <select className="w-full h-11 rounded-xl border border-transparent bg-[#f4f6f3] px-3 text-sm outline-none focus:bg-white focus:border-[#54b947]" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  <option value="paid">Paid / Cleared</option>
                  <option value="pending">Pending Clearing (not taken from the account yet)</option>
                </select>
              </div>
              <div className="flex gap-2 border-t border-slate-100 pt-4">
                <Button type="submit" disabled={saving} className="flex-1 h-11 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold">{saving ? 'Saving…' : 'Submit Payment'}</Button>
                <Button type="button" variant="outline" className="h-11 px-6 rounded-full" onClick={() => setDialogOpen(false)}>Cancel</Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
