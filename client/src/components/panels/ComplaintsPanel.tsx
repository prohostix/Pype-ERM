import { useState, useEffect, useRef } from 'react';
import { Plus, AlertCircle, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { ListPagination } from '@/components/ui/list-pagination';
import api from '@/lib/api';
import { toast } from 'sonner';

type View = 'mine' | 'queue' | 'assigned';
type Action = 'start' | 'priority' | 'comment' | 'escalate' | 'send_back' | 'resolve' | 'close';

interface Target { id: string; name: string; title: string; branch: string | null }
interface Row {
  id: string; subject: string; category: string; priority: string; status: string; submittedAt: string;
  confidential: boolean; escalated: boolean; escalatedTo: string | null; user: { name: string };
}
interface Detail extends Omit<Row, 'user'> {
  description: string; resolution: string | null; filedBy: string; actions: Action[];
  events: { id: string; type: string; note: string | null; internal: boolean; createdAt: string; actor: string; to: string | null }[];
}

const CATEGORIES = ['general', 'harassment', 'discrimination', 'workplace', 'management', 'other'];
const PRIORITIES = ['low', 'medium', 'high'];
const BADGE = 'rounded-full border-0 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider';
const STATUS_COLORS: Record<string, string> = {
  open: 'bg-red-100 text-red-700',
  in_progress: 'bg-amber-100 text-amber-700',
  resolved: 'bg-[#dff3da] text-[#256c1d]',
  closed: 'bg-slate-200/70 text-slate-600',
};
const PRIORITY_COLORS: Record<string, string> = { low: 'bg-sky-100 text-sky-700', medium: 'bg-amber-100 text-amber-700', high: 'bg-red-100 text-red-700' };
const EVENT_LABELS: Record<string, string> = {
  raised: 'raised the complaint', started: 'started work', priority: 'changed the priority', comment: 'added a note',
  escalated: 'escalated', sent_back: 'sent it back to HR', resolved: 'resolved it', closed: 'closed it',
};
const ACTION_LABELS: Record<Exclude<Action, 'priority'>, string> = {
  start: 'Start work', comment: 'Add note', escalate: 'Escalate', send_back: 'Send back to HR', resolve: 'Resolve', close: 'Close',
};
const PRIMARY = 'rounded-full h-11 px-6 bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold';
const EMPTY_FORM = { subject: '', description: '', category: 'general', priority: 'medium', sendToId: '' };
const HR = 'hr';

const when = (date: string) => new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const targetLabel = (t: Target) => `${t.name} · ${t.title}${t.branch ? ` (${t.branch})` : ''}`;
const message = (err: any, fallback: string) => err.response?.data?.message || fallback;

export function ComplaintsPanel() {
  const [options, setOptions] = useState<{ handler: boolean; assigned: boolean; targets: Target[] } | null>(null);
  const [view, setView] = useState<View>('mine');
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [pending, setPending] = useState<Action | null>(null);
  const [note, setNote] = useState('');
  const [toUserId, setToUserId] = useState('');
  const [showFiler, setShowFiler] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
    api.get('/hr/complaints/options')
      .then((res) => {
        setOptions(res.data.data);
        if (res.data.data.handler) setView('queue');
        else if (res.data.data.assigned) setView('assigned');
      })
      .catch((err) => toast.error(message(err, 'Failed to load complaints')));
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { setQuery(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    // Wait to know which list to open
    if (!options) return;
    const request = ++latest.current;
    setLoading(true);
    api.get('/hr/complaints', { params: { view, page, limit: pageSize, search: query || undefined, status: status === 'all' ? undefined : status } })
      .then((res) => {
        if (request !== latest.current) return;
        setRows(res.data.data);
        setTotal(res.data.total);
      })
      .catch((err) => { if (request === latest.current) toast.error(message(err, 'Failed to load complaints')); })
      .finally(() => { if (request === latest.current) setLoading(false); });
  }, [options, view, status, query, page, pageSize, version]);

  const openDetail = async (id: string) => {
    try {
      const res = await api.get(`/hr/complaints/${id}`);
      setDetail(res.data.data);
      setPending(null);
    } catch (err) {
      toast.error(message(err, 'Failed to open complaint'));
    }
  };

  const raise = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post('/hr/complaints', form);
      toast.success('Complaint submitted');
      setFormOpen(false);
      setForm(EMPTY_FORM);
      setView('mine');
      setPage(1);
      setVersion((v) => v + 1);
    } catch (err) {
      toast.error(message(err, 'Failed to submit complaint'));
    } finally {
      setSaving(false);
    }
  };

  const choose = (action: Action) => {
    setPending(action);
    setNote('');
    setToUserId('');
    setShowFiler(false);
  };

  const act = async (action: Action, extra: Record<string, unknown> = {}) => {
    if (!detail) return;
    setSaving(true);
    try {
      await api.post(`/hr/complaints/${detail.id}/actions`, { action, ...extra });
      setVersion((v) => v + 1);
      await openDetail(detail.id);
    } catch (err) {
      toast.error(message(err, 'Failed to update complaint'));
    } finally {
      setSaving(false);
    }
  };

  const tabs: { id: View; label: string }[] = [
    ...(options?.handler ? [{ id: 'queue' as const, label: 'HR queue' }] : []),
    ...(options?.assigned ? [{ id: 'assigned' as const, label: 'Escalated to me' }] : []),
    { id: 'mine', label: 'My complaints' },
  ];

  return (
    <div className="space-y-6 wizard-form">
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">Complaints</h2>
          <p className="text-muted-foreground text-sm mt-1.5">Raise a concern and follow it until it is resolved</p>
        </div>
        <Button className={PRIMARY} onClick={() => setFormOpen(true)}>
          <Plus className="w-4 h-4 mr-2" /> File Complaint
        </Button>
      </div>

      <div className="rounded-3xl bg-white border border-slate-100 overflow-hidden">
        <div className="px-4 sm:px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100">
          <div className="flex flex-wrap gap-1">
            {tabs.map((t) => (
              <button key={t.id} type="button" onClick={() => { setView(t.id); setPage(1); }}
                className={`h-10 px-4 rounded-full text-sm font-semibold ${view === t.id ? 'bg-[#0b1d14] text-white' : 'text-slate-600 hover:bg-[#f4f6f3]'}`}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input className="rounded-full h-10 pl-10 sm:w-64" value={search} onChange={(e) => setSearch(e.target.value)}
                placeholder={view === 'mine' ? 'Search subject' : 'Search subject or name'} />
            </div>
            <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
              <SelectTrigger className="rounded-full h-10 sm:w-40"><SelectValue /></SelectTrigger>
              <SelectContent className="rounded-xl">
                <SelectItem value="all">All statuses</SelectItem>
                {Object.keys(STATUS_COLORS).map((s) => <SelectItem key={s} value={s} className="capitalize">{s.replace('_', ' ')}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="p-4 sm:p-5">
          {loading ? (
            <div className="space-y-3">
              {[1, 2].map((i) => <div key={i} className="h-20 bg-slate-100 rounded-2xl animate-pulse" />)}
            </div>
          ) : rows.length === 0 ? (
            <div className="text-center py-14 px-4">
              <div className="bg-[#eaf6e6] text-[#256c1d] w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-3">
                <AlertCircle className="w-6 h-6" />
              </div>
              <h3 className="text-lg font-semibold text-slate-900">No complaints here</h3>
            </div>
          ) : (
            <div className="space-y-3">
              {rows.map((c) => (
                <button key={c.id} type="button" onClick={() => openDetail(c.id)}
                  className="w-full text-left p-4 rounded-2xl bg-[#f4f6f3] hover:bg-[#eef5ec] transition-colors">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900 break-words min-w-0">{c.subject}</span>
                    <Badge className={`${BADGE} ${STATUS_COLORS[c.status]}`}>{c.status.replace('_', ' ')}</Badge>
                    <Badge className={`${BADGE} ${PRIORITY_COLORS[c.priority]}`}>{c.priority}</Badge>
                    {c.escalated && <Badge className={`${BADGE} bg-violet-100 text-violet-700`}>Escalated{c.escalatedTo ? ` to ${c.escalatedTo}` : ''}</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1.5 capitalize">
                    {c.category} · {when(c.submittedAt)}{view !== 'mine' && ` · ${c.user.name}`}
                  </p>
                </button>
              ))}
              <ListPagination total={total} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
            </div>
          )}
        </div>
      </div>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="wizard-form max-w-lg max-h-[90vh] overflow-y-auto border-0 rounded-[2rem] bg-white">
          <DialogTitle className="text-xl font-semibold tracking-tight">File a complaint</DialogTitle>
          <form onSubmit={raise} className="space-y-4">
            <div className="space-y-2">
              <Label className="text-xs font-semibold text-slate-600">Subject</Label>
              <Input className="rounded-xl h-11" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} required maxLength={200} />
            </div>
            <div className="space-y-2">
              <Label className="text-xs font-semibold text-slate-600">Description</Label>
              <Textarea className="rounded-xl resize-none" rows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} required maxLength={5000} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {([['category', 'Category', CATEGORIES], ['priority', 'Priority', PRIORITIES]] as const).map(([key, label, values]) => (
                <div key={key} className="space-y-2">
                  <Label className="text-xs font-semibold text-slate-600">{label}</Label>
                  <Select value={form[key]} onValueChange={(v) => setForm({ ...form, [key]: v })}>
                    <SelectTrigger className="rounded-xl h-11 capitalize"><SelectValue /></SelectTrigger>
                    <SelectContent className="rounded-xl">
                      {values.map((v) => <SelectItem key={v} value={v} className="capitalize">{v}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
            <div className="space-y-2">
              <Label className="text-xs font-semibold text-slate-600">Send to</Label>
              <Select value={form.sendToId || HR} onValueChange={(v) => setForm({ ...form, sendToId: v === HR ? '' : v })}>
                <SelectTrigger className="rounded-xl h-11"><SelectValue /></SelectTrigger>
                <SelectContent className="rounded-xl">
                  <SelectItem value={HR}>HR</SelectItem>
                  {options?.targets.map((t) => <SelectItem key={t.id} value={t.id}>{targetLabel(t)}</SelectItem>)}
                </SelectContent>
              </Select>
              {form.sendToId && <p className="text-xs text-muted-foreground">HR will not see this complaint.</p>}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" className="rounded-full h-11 px-6" onClick={() => setFormOpen(false)}>Cancel</Button>
              <Button type="submit" className={PRIMARY} disabled={saving}>Submit Complaint</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(detail)} onOpenChange={(open) => { if (!open) setDetail(null); }}>
        <DialogContent className="wizard-form max-w-2xl max-h-[90vh] overflow-y-auto border-0 rounded-[2rem] bg-white">
          {detail && (
            <div className="space-y-4 min-w-0">
              <DialogTitle className="text-xl font-semibold tracking-tight break-words pr-6">{detail.subject}</DialogTitle>
              <div className="flex flex-wrap items-center gap-2">
                <Badge className={`${BADGE} ${STATUS_COLORS[detail.status]}`}>{detail.status.replace('_', ' ')}</Badge>
                <Badge className={`${BADGE} ${PRIORITY_COLORS[detail.priority]}`}>{detail.priority}</Badge>
                {detail.escalated && <Badge className={`${BADGE} bg-violet-100 text-violet-700`}>Escalated{detail.escalatedTo ? ` to ${detail.escalatedTo}` : ''}</Badge>}
                <span className="text-xs text-muted-foreground capitalize">{detail.category} · {detail.filedBy} · {when(detail.submittedAt)}</span>
              </div>
              <p className="text-sm text-slate-700 whitespace-pre-wrap break-words bg-[#f4f6f3] p-4 rounded-2xl">{detail.description}</p>
              {detail.resolution && (
                <div className="bg-[#eaf6e6] p-4 rounded-2xl">
                  <p className="text-xs font-semibold text-[#256c1d]">Resolution</p>
                  <p className="text-sm whitespace-pre-wrap break-words mt-1">{detail.resolution}</p>
                </div>
              )}

              {detail.events.length > 0 && (
                <ul className="space-y-3 border-l border-slate-200 pl-4">
                  {detail.events.map((e) => (
                    <li key={e.id} className="text-sm">
                      <p>
                        <span className="font-semibold">{e.actor}</span> {EVENT_LABELS[e.type] || e.type}
                        {e.to && ` to ${e.to}`}
                        <span className="text-xs text-muted-foreground"> · {when(e.createdAt)}{e.internal && ' · hidden from filer'}</span>
                      </p>
                      {e.note && <p className="text-slate-600 whitespace-pre-wrap break-words">{e.note}</p>}
                    </li>
                  ))}
                </ul>
              )}

              {detail.actions.includes('priority') && (
                <div className="flex items-center gap-3">
                  <Label className="text-xs font-semibold text-slate-600">Priority</Label>
                  <Select value={detail.priority} onValueChange={(priority) => act('priority', { priority })} disabled={saving}>
                    <SelectTrigger className="rounded-full h-10 w-36 capitalize"><SelectValue /></SelectTrigger>
                    <SelectContent className="rounded-xl">
                      {PRIORITIES.map((p) => <SelectItem key={p} value={p} className="capitalize">{p}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {pending && pending !== 'start' && pending !== 'priority' ? (
                <form className="space-y-3 border-t border-slate-100 pt-4"
                  onSubmit={(e) => { e.preventDefault(); act(pending, { note, toUserId, showFiler }); }}>
                  {pending === 'escalate' && (
                    <Select value={toUserId} onValueChange={setToUserId}>
                      <SelectTrigger className="rounded-xl h-11"><SelectValue placeholder="Escalate to…" /></SelectTrigger>
                      <SelectContent className="rounded-xl">
                        {options?.targets.map((t) => <SelectItem key={t.id} value={t.id}>{targetLabel(t)}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                  <Textarea className="rounded-xl resize-none" rows={3} value={note} onChange={(e) => setNote(e.target.value)} required maxLength={5000}
                    placeholder={pending === 'resolve' || pending === 'close' ? 'Resolution (the filer will see this)' : 'Note'} />
                  {pending === 'comment' && (
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={showFiler} onChange={(e) => setShowFiler(e.target.checked)} /> Also show to the filer
                    </label>
                  )}
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="ghost" className="rounded-full h-11 px-6" onClick={() => setPending(null)}>Cancel</Button>
                    <Button type="submit" className={PRIMARY} disabled={saving || (pending === 'escalate' && !toUserId)}>{ACTION_LABELS[pending]}</Button>
                  </div>
                </form>
              ) : detail.actions.length > 0 && (
                <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
                  {detail.actions.filter((a): a is Exclude<Action, 'priority'> => a !== 'priority').map((a) => (
                    <Button key={a} variant="outline" className="rounded-full h-10 px-4 font-semibold" disabled={saving}
                      onClick={() => (a === 'start' ? act('start') : choose(a))}>
                      {ACTION_LABELS[a]}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
