import { useState } from 'react';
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
import { cn } from '@/lib/utils';

interface CommissionRecord {
  id: string;
  amountReceived: number;
  dateReceived: string;
  status: string;
  notes: string | null;
}

interface StudentRow {
  id: string;
  name: string;
  email: string;
  enrollmentNo: string | null;
  program: string | null;
  university: { id: string; name: string; isAcademicPartnerOnly?: boolean } | null;
  universityFee: number;
  commissionRate: number;
  expectedCommission: number;
  received: number;
  balance: number;
  standing: 'full' | 'partial' | 'unpaid';
  commissions: CommissionRecord[];
}

interface Stats { expected: number; received: number; pending: number }

const STANDING = {
  full: { label: 'Fully Received', color: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20' },
  partial: { label: 'Partially Received', color: 'bg-amber-500/10 text-amber-600 border-amber-500/20' },
  unpaid: { label: 'Not Received', color: 'bg-rose-500/10 text-rose-500 border-rose-500/20' },
} as const;

const today = () => new Date().toISOString().slice(0, 10);
const blankForm = () => ({ amountReceived: '', dateReceived: today(), notes: '', status: 'received' });

export function UniversityCommissionsPanel() {
  const { user } = useAuth();
  // The role decides unless an Org Admin has set something for this user (the server enforces it)
  const mayCreate = mayOn(user, 'university_commissions', 'create', true);
  const list = useServerList<StudentRow, Stats>('/finance/commissions', 'Failed to load commissions');
  const stats = list.stats || { expected: 0, received: 0, pending: 0 };
  const [open, setOpen] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selected, setSelected] = useState<StudentRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(blankForm());

  const openDialog = (student: StudentRow) => {
    setSelected(student);
    setForm(blankForm());
    setDialogOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    try {
      await api.post('/finance/commissions', {
        studentId: selected.id, amountReceived: Number(form.amountReceived), dateReceived: form.dateReceived, notes: form.notes, status: form.status,
      });
      toast.success('University commission recorded');
      setDialogOpen(false);
      list.refresh();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to record commission');
    } finally {
      setSaving(false);
    }
  };

  const amount = Number(form.amountReceived);

  return (
    <div className="space-y-6 wizard-form">
      <div>
        <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">University Commission Management</h2>
        <p className="text-muted-foreground text-sm mt-1.5">Record commission received from universities against student admissions</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          { label: 'Total Expected Commission', value: stats.expected, color: 'text-slate-900', box: 'bg-[#f4f6f3] text-slate-600', Icon: Landmark },
          { label: 'Total Received Commission', value: stats.received, color: 'text-[#256c1d]', box: 'bg-[#eaf6e6] text-[#256c1d]', Icon: CheckCircle2 },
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
            <h3 className="text-lg font-semibold tracking-tight">Admissions &amp; Commissions Ledger</h3>
            <p className="text-sm text-muted-foreground">Expected commission and amounts received for each student</p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input className="pl-10 h-11 rounded-full" placeholder="Search student, university…" value={list.searchInput} onChange={(e) => list.setSearchInput(e.target.value)} />
          </div>
        </div>
        <div className="p-4 sm:p-5">
          {list.loading && list.rows.length === 0 ? (
            <div className="space-y-3">{[1, 2, 3].map(i => <div key={i} className="h-20 bg-slate-100 rounded-2xl animate-pulse" />)}</div>
          ) : list.rows.length === 0 ? (
            <div className="text-center py-14 text-muted-foreground">
              <div className="w-14 h-14 rounded-2xl bg-[#eaf6e6] text-[#256c1d] flex items-center justify-center mx-auto mb-3"><Landmark className="w-6 h-6" /></div>
              <p className="text-sm">{list.searchInput ? 'No students match your search' : 'No student admissions found'}</p>
            </div>
          ) : (
            <div className={cn('space-y-3 transition-opacity', list.loading && 'opacity-60')}>
              {list.rows.map((student) => {
                const standing = STANDING[student.standing];
                const expanded = open === student.id;
                const rateKnown = student.expectedCommission > 0;
                return (
                  <div key={student.id} className="rounded-2xl bg-[#f4f6f3] hover:bg-[#eef5ec] transition-colors">
                    <div className="p-4 flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-4">
                      <div className="min-w-0 2xl:w-1/4">
                        <p className="font-semibold text-slate-900 truncate">{student.name}</p>
                        <p className="text-xs text-muted-foreground truncate">{student.enrollmentNo || student.email}</p>
                        <div className="flex items-center flex-wrap gap-2 mt-2">
                          <span className="text-sm font-medium text-slate-700">{student.program || 'N/A'}</span>
                          <span className="text-xs text-muted-foreground">{student.university?.name || 'N/A'}</span>
                          {student.university?.isAcademicPartnerOnly && <Badge variant="outline" className="text-[10px] px-2 rounded-full bg-white text-slate-600 border-slate-200">Academic Partner</Badge>}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-right 2xl:flex-1">
                        <div><p className="text-[11px] text-slate-500">University Fee</p><p className="font-semibold text-slate-900">{moneyFull(student.universityFee)}</p></div>
                        <div><p className="text-[11px] text-slate-500">Comm. Rate</p><p className="font-semibold text-slate-900">{student.commissionRate}%</p></div>
                        <div><p className="text-[11px] text-slate-500">Expected</p><p className="font-semibold text-slate-900">{rateKnown ? moneyFull(student.expectedCommission) : 'Not set'}</p></div>
                        <div><p className="text-[11px] text-slate-500">Received</p><p className="font-semibold text-[#256c1d]">{moneyFull(student.received)}</p></div>
                        <div><p className="text-[11px] text-slate-500">Balance</p><p className="font-semibold text-amber-600">{rateKnown ? moneyFull(student.balance) : '—'}</p></div>
                      </div>
                      <div className="flex items-center gap-3 justify-between 2xl:justify-end">
                        {rateKnown && <Badge variant="outline" className={`rounded-full px-3 ${standing.color}`}>{standing.label}</Badge>}
                        <Allowed when={mayCreate}>
                          {/* Commission can be logged even when no rate is set; only a fully received one is closed */}
                          <Button variant="outline" className="h-10 rounded-full px-5 bg-white border-[#cfe9c9] text-[#256c1d] hover:bg-[#eaf6e6] font-semibold"
                            onClick={() => openDialog(student)} disabled={rateKnown && student.balance <= 0}>
                            Log Commission
                          </Button>
                        </Allowed>
                        <button type="button" aria-label="Show commissions" className="w-9 h-9 rounded-full hover:bg-white flex items-center justify-center" onClick={() => setOpen(expanded ? null : student.id)}>
                          <ChevronDown className={cn('w-4 h-4 transition-transform', expanded && 'rotate-180')} />
                        </button>
                      </div>
                    </div>
                    {expanded && (
                      <div className="border-t border-slate-200/70 px-4 py-3">
                        {student.commissions.length === 0 ? <p className="text-sm text-muted-foreground py-2">No commission recorded yet</p> : (
                          <table className="w-full text-sm">
                            <thead><tr className="text-left text-[11px] uppercase tracking-wider text-slate-500"><th className="py-1.5 pr-3">Date</th><th className="pr-3">Notes</th><th className="text-right">Amount</th></tr></thead>
                            <tbody>
                              {student.commissions.map((c) => (
                                <tr key={c.id} className="border-t border-slate-200/60">
                                  <td className="py-1.5 pr-3">{new Date(c.dateReceived).toLocaleDateString('en-GB')}</td>
                                  <td className="pr-3 text-muted-foreground">{c.notes || '—'}</td>
                                  <td className="text-right font-semibold text-[#256c1d]">{moneyFull(c.amountReceived)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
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
        <DialogContent className="wizard-form max-w-md rounded-[2rem] border-0 bg-white p-6 sm:p-8" style={{ fontFamily: 'Urbanist, ui-sans-serif, system-ui, sans-serif' }}>
          <DialogHeader><DialogTitle className="text-xl font-semibold tracking-tight">Log Received Commission</DialogTitle></DialogHeader>
          {selected && (
            <form onSubmit={handleSubmit} className="space-y-4 pt-2">
              <div className="p-4 rounded-2xl bg-[#f4f6f3] space-y-1">
                <p className="text-sm font-semibold">{selected.name} <span className="font-normal text-muted-foreground">· {selected.university?.name}</span></p>
                <p className="text-xs text-muted-foreground">Expected commission: <span className="font-bold text-foreground">{selected.expectedCommission > 0 ? moneyFull(selected.expectedCommission) : 'Not set'}</span></p>
                <p className="text-xs text-muted-foreground">Already received: <span className="font-semibold text-[#256c1d]">{moneyFull(selected.received)}</span></p>
              </div>
              <div className="space-y-1">
                <Label>Commission Amount ({CS()})</Label>
                <Input type="number" min="0.01" step="0.01" required value={form.amountReceived} onChange={(e) => setForm({ ...form, amountReceived: e.target.value })} />
                {amount > 0 && <p className="text-[11px] text-muted-foreground">({amountInWords(amount)})</p>}
              </div>
              <div className="space-y-1">
                <Label>Date Received</Label>
                <Input type="date" required max={today()} value={form.dateReceived} onChange={(e) => setForm({ ...form, dateReceived: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label>Notes</Label>
                <Input maxLength={300} placeholder="e.g. Received via bank transfer, Ref# 12345" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label>Status</Label>
                <select className="w-full h-11 rounded-xl border border-transparent bg-[#f4f6f3] px-3 text-sm outline-none focus:bg-white focus:border-[#54b947]" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  <option value="received">Received / Cleared</option>
                  <option value="pending">Pending Clearing</option>
                </select>
              </div>
              <div className="flex gap-2 border-t border-slate-100 pt-4">
                <Button type="submit" disabled={saving} className="flex-1 h-11 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold">{saving ? 'Saving…' : 'Submit'}</Button>
                <Button type="button" variant="outline" className="h-11 px-6 rounded-full" onClick={() => setDialogOpen(false)}>Cancel</Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
