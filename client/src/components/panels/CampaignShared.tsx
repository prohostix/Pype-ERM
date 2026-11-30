/** Pieces shared by the bulk email and WhatsApp campaign pages: recipient picker, progress and setup status. */
import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, GraduationCap, Loader2, Search, TriangleAlert, Users, X } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { ListPagination } from '@/components/ui/list-pagination';
import { toast } from 'sonner';
import api from '@/lib/api';

type Channel = 'email' | 'whatsapp';
type Audience = 'students' | 'staff';
interface Recipient { id: string; name: string; email?: string; phone?: string | null }
interface Option { id: string; name: string }
interface Options {
  universities: Option[];
  programs: (Option & { universityId: string | null })[];
  branches: Option[];
  statuses: string[];
  roles: string[];
  maxRecipients: number;
  configured?: Record<Channel, boolean>;
}
interface Campaign { id: string; total: number; sent: number; failed: number; done: boolean }

const NO_FILTERS = { universityId: '', programId: '', branchId: '', status: '', role: '' };
export const fieldClass = 'h-11 rounded-xl bg-white border border-[#cbd5c8] focus:border-[#54b947]';
export const cardClass = 'rounded-3xl bg-white border border-slate-100 overflow-hidden';
export const sendButtonClass = 'h-11 px-6 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold';
const segmentClass = (active: boolean) =>
  `flex-1 flex items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors ${active ? 'bg-white text-[#0b1d14] shadow-sm' : 'text-slate-500 hover:text-slate-800'}`;
const label = (value: string) => value.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';

export function CardHeading({ icon: Icon, title, hint }: { icon: typeof Users; title: string; hint: string }) {
  return (
    <div className="flex items-center gap-3 px-5 sm:px-6 py-4 border-b border-slate-100">
      <span className="w-9 h-9 rounded-xl bg-[#eaf6e6] text-[#256c1d] flex items-center justify-center shrink-0"><Icon className="w-4 h-4" /></span>
      <div className="min-w-0">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
    </div>
  );
}

export function NotConfiguredBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">
      <TriangleAlert className="w-3.5 h-3.5" /> Not configured
    </span>
  );
}

export function NotConfiguredNotice({ service }: { service: string }) {
  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-800">
      {service} is not set up yet, so nothing can be sent. An admin can configure and enable it under <span className="font-semibold">SMTP &amp; WhatsApp</span>.
    </div>
  );
}

export function useCampaign(base: string) {
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const runningId = campaign && !campaign.done ? campaign.id : null;

  useEffect(() => {
    if (!runningId) return;
    const timer = setInterval(() => {
      api.get(`${base}/campaigns/${runningId}`)
        .then(res => setCampaign(res.data.data))
        .catch(e => {
          // A server restart forgets the campaign
          if (e.response?.status === 404) {
            setCampaign(null);
            toast.error('Sending progress was lost. Check the send history.');
          }
        });
    }, 3000);
    return () => clearInterval(timer);
  }, [base, runningId]);

  return { campaign, setCampaign, running: Boolean(runningId) };
}

export function CampaignProgress({ campaign, onDismiss }: { campaign: Campaign; onDismiss: () => void }) {
  const progress = campaign.total ? Math.round(((campaign.sent + campaign.failed) / campaign.total) * 100) : 0;
  return (
    <div role="status" className={`${cardClass} px-5 sm:px-6 py-4 space-y-3`}>
      <div className="flex items-center gap-3 flex-wrap text-sm">
        {campaign.done ? <CheckCircle2 className="w-5 h-5 text-[#256c1d]" /> : <Loader2 className="w-5 h-5 animate-spin text-[#256c1d]" />}
        <span className="font-semibold">{campaign.done ? 'Campaign finished' : 'Sending campaign'}</span>
        <span className="text-muted-foreground tabular-nums">
          {campaign.sent} sent{campaign.failed > 0 && <span className="text-rose-600">, {campaign.failed} failed</span>} of {campaign.total}
        </span>
        {campaign.done && <button type="button" aria-label="Dismiss" className="ml-auto text-slate-400 hover:text-slate-700" onClick={onDismiss}><X className="w-4 h-4" /></button>}
      </div>
      <div className="h-2 rounded-full bg-[#f4f6f3] overflow-hidden">
        <div className="h-full rounded-full bg-[#54b947] transition-all duration-500" style={{ width: `${progress}%` }} />
      </div>
      {campaign.done && campaign.failed > 0 && <p className="text-xs text-muted-foreground">Failed messages are listed in the send history below.</p>}
    </div>
  );
}

/** Recipient list state. The list, search, filters and counts all run on the server. */
export function useRecipients(channel: Channel, enabled: boolean) {
  const base = `/communications/${channel}`;
  const [audience, setAudience] = useState<Audience>('students');
  const [filters, setFilters] = useState(NO_FILTERS);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [rows, setRows] = useState<Recipient[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<Options>({ universities: [], programs: [], branches: [], statuses: [], roles: [], maxRecipients: 500 });
  const [mode, setMode] = useState<'all' | 'picked'>('picked');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const latestRequest = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    api.get(`${base}/options`)
      .then(res => setOptions(res.data.data))
      .catch(() => toast.error('Failed to load recipient filters'));
  }, [base, enabled]);

  useEffect(() => {
    const timer = setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!enabled) return;
    const requestId = ++latestRequest.current;
    setLoading(true);
    api.get(`${base}/recipients`, { params: { audience, ...filters, search, page, limit } })
      .then(res => {
        if (requestId !== latestRequest.current) return;
        setRows(res.data.data);
        setTotal(res.data.total);
      })
      .catch(e => {
        if (requestId !== latestRequest.current) return;
        setRows([]);
        setTotal(0);
        toast.error(e.response?.data?.message || 'Failed to load recipients');
      })
      .finally(() => { if (requestId === latestRequest.current) setLoading(false); });
  }, [base, enabled, audience, filters, search, page, limit]);

  const selected = mode === 'all' ? total : picked.size;
  return {
    channel, audience, setAudience, filters, setFilters, searchInput, setSearchInput, setSearch, search,
    page, setPage, limit, setLimit, rows, total, loading, options, mode, setMode, picked, setPicked,
    selected,
    tooMany: selected > options.maxRecipients,
    // "All matching" must not be sent while the list is still catching up with the filters or search box
    stale: mode === 'all' && (loading || searchInput.trim() !== search),
    /** Undefined until the server has answered, so the badge never flashes */
    configured: options.configured?.[channel],
    people: `${selected} ${audience === 'students' ? 'student' : 'staff member'}${selected === 1 ? '' : 's'}`,
    payload: (): { audience: Audience; filters?: Record<string, string>; recipientIds?: string[] } =>
      (mode === 'all' ? { audience, filters: { ...filters, search } } : { audience, recipientIds: [...picked] }),
    clearPicked: () => setPicked(new Set()),
  };
}

function FilterSelect({ value, onChange, all, options }: { value: string; onChange: (v: string) => void; all: string; options: Option[] }) {
  return (
    <select aria-label={all} value={value} onChange={e => onChange(e.target.value)} className={`${fieldClass} w-full px-3 text-sm`}>
      <option value="">{all}</option>
      {options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  );
}

export function RecipientCard({ state, className = '' }: { state: ReturnType<typeof useRecipients>; className?: string }) {
  const { channel, audience, filters, rows, total, loading, options, mode, picked, selected, tooMany } = state;
  const contactName = channel === 'email' ? 'email' : 'phone';

  const setFilter = (key: keyof typeof NO_FILTERS, value: string) => {
    // A program belongs to one university, so changing the university clears the program
    state.setFilters(f => ({ ...f, [key]: value, ...(key === 'universityId' ? { programId: '' } : {}) }));
    state.setPage(1);
  };
  const switchAudience = (next: Audience) => {
    if (next === audience) return;
    state.setAudience(next);
    state.setFilters(NO_FILTERS);
    state.setSearchInput('');
    state.setSearch('');
    state.setPage(1);
    state.clearPicked();
  };
  const toggle = (ids: string[], on: boolean) => state.setPicked(current => {
    const next = new Set(current);
    ids.forEach(id => (on ? next.add(id) : next.delete(id)));
    return next;
  });
  const pageAllPicked = rows.length > 0 && rows.every(r => picked.has(r.id));

  return (
    <div className={`${cardClass} ${className}`}>
      <CardHeading icon={Users} title="Recipients" hint="Choose who receives this message" />
      <div className="p-5 sm:p-6 space-y-4">
        <div className="flex gap-1 rounded-full bg-[#f4f6f3] p-1">
          {(['students', 'staff'] as const).map(a => (
            <button key={a} type="button" aria-pressed={audience === a} className={segmentClass(audience === a)} onClick={() => switchAudience(a)}>
              {a === 'students' ? <GraduationCap className="w-4 h-4" /> : <Users className="w-4 h-4" />}
              {label(a)}
            </button>
          ))}
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <div className="relative sm:col-span-2">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label="Search recipients" placeholder={`Search by name or ${contactName}`} className={`${fieldClass} pl-9`} value={state.searchInput} onChange={e => state.setSearchInput(e.target.value)} />
          </div>
          {audience === 'students' ? (
            <>
              <FilterSelect all="All universities" value={filters.universityId} onChange={v => setFilter('universityId', v)} options={options.universities} />
              <FilterSelect all="All programs" value={filters.programId} onChange={v => setFilter('programId', v)} options={filters.universityId ? options.programs.filter(p => p.universityId === filters.universityId) : options.programs} />
              <FilterSelect all="All statuses" value={filters.status} onChange={v => setFilter('status', v)} options={options.statuses.map(s => ({ id: s, name: label(s) }))} />
            </>
          ) : (
            <FilterSelect all="All roles" value={filters.role} onChange={v => setFilter('role', v)} options={options.roles.map(r => ({ id: r, name: label(r) }))} />
          )}
          <FilterSelect all="All branches" value={filters.branchId} onChange={v => setFilter('branchId', v)} options={options.branches} />
        </div>

        <div className="flex gap-1 rounded-full bg-[#f4f6f3] p-1">
          <button type="button" aria-pressed={mode === 'picked'} className={segmentClass(mode === 'picked')} onClick={() => state.setMode('picked')}>Pick people</button>
          <button type="button" aria-pressed={mode === 'all'} className={segmentClass(mode === 'all')} onClick={() => state.setMode('all')}>All matching ({total.toLocaleString()})</button>
        </div>

        <div className={`rounded-2xl px-4 py-3 text-sm flex items-center justify-between gap-3 ${tooMany ? 'bg-rose-50 text-rose-700' : 'bg-[#eaf6e6] text-[#256c1d]'}`}>
          <span>
            {tooMany
              ? `At most ${options.maxRecipients} people per campaign. Narrow the filters.`
              : <><span className="font-semibold tabular-nums">{state.people}</span> will receive this {selected === 1 ? 'message' : 'campaign'}</>}
          </span>
          {mode === 'picked' && picked.size > 0 && <button type="button" className="font-semibold hover:underline shrink-0" onClick={state.clearPicked}>Clear</button>}
        </div>

        <div className={`rounded-2xl border border-slate-100 overflow-hidden ${loading ? 'opacity-50' : ''}`}>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-10">{loading ? 'Loading...' : 'No one matches these filters.'}</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {mode === 'picked' && (
                <li className="bg-slate-50/70">
                  <label className="flex items-center gap-3 px-4 py-2.5 text-xs font-semibold text-slate-600 cursor-pointer">
                    <Checkbox checked={pageAllPicked} onCheckedChange={v => toggle(rows.map(r => r.id), v === true)} />
                    Select this page
                  </label>
                </li>
              )}
              {rows.map(r => {
                const on = picked.has(r.id);
                return (
                  <li key={r.id} className={mode === 'picked' && on ? 'bg-[#eaf6e6]/60' : ''}>
                    <label className={`flex items-center gap-3 px-4 py-2.5 ${mode === 'picked' ? 'cursor-pointer hover:bg-[#f4f6f3]' : ''}`}>
                      {mode === 'picked' && <Checkbox checked={on} onCheckedChange={v => toggle([r.id], v === true)} />}
                      <span className="w-8 h-8 rounded-full bg-[#eaf6e6] text-[#256c1d] text-xs font-semibold flex items-center justify-center shrink-0">{initials(r.name)}</span>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium truncate">{r.name}</span>
                        <span className="block text-xs text-muted-foreground truncate">{(channel === 'email' ? r.email : r.phone) || `No ${contactName}`}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {/* Stacked, because this column is too narrow for the pager's side-by-side layout */}
        <ListPagination className="xl:!flex-col [&_nav]:flex-wrap [&_nav]:justify-center" total={total} page={state.page} pageSize={state.limit} onPageChange={state.setPage} onPageSizeChange={size => { state.setLimit(size); state.setPage(1); }} />
      </div>
    </div>
  );
}
