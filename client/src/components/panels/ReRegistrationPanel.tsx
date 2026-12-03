import { useState, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { RefreshCw, Search } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { ListPagination } from '@/components/ui/list-pagination';
import { useAuth } from '@/hooks/useAuth';
import { mayOn } from '@/lib/access';

export function ReRegistrationPanel() {
  const { user } = useAuth();
  const mayEdit = mayOn(user, 're_registration', 'edit', true);
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState({ pending: 0, completed: 0 });
  const [options, setOptions] = useState<{ centers: any[]; programs: any[] }>({ centers: [], programs: [] });
  const [loading, setLoading] = useState(true);
  const [selectedStudent, setSelectedStudent] = useState<any>(null);
  const [semester, setSemester] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState('pending');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [centerFilter, setCenterFilter] = useState('all');
  const [programFilter, setProgramFilter] = useState('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const latest = useRef(0);

  // Search waits for a pause in typing
  useEffect(() => {
    const t = setTimeout(() => setSearchQuery(searchInput.trim()), 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  // A new tab, search or filter starts again from page 1
  useEffect(() => { setCurrentPage(1); }, [activeTab, searchQuery, centerFilter, programFilter, itemsPerPage]);

  const fetchRows = async () => {
    const id = ++latest.current;
    setLoading(true);
    try {
      const res = await api.get('/operations/reregistrations', {
        params: {
          tab: activeTab, page: currentPage, limit: itemsPerPage, search: searchQuery || undefined,
          centerId: centerFilter === 'all' ? undefined : centerFilter,
          programId: programFilter === 'all' ? undefined : programFilter,
        },
      });
      if (id !== latest.current) return; // a newer request is on its way
      setRows(res.data.data || []);
      setTotal(res.data.total || 0);
      setCounts(res.data.counts || { pending: 0, completed: 0 });
      setOptions(res.data.filters || { centers: [], programs: [] });
    } catch (e) {
      if (id !== latest.current) return;
      console.error(e);
      toast.error('Failed to fetch re-registrations');
    } finally {
      if (id === latest.current) setLoading(false);
    }
  };

  useEffect(() => { fetchRows(); }, [activeTab, currentPage, itemsPerPage, searchQuery, centerFilter, programFilter]);

  const openStudent = (row: any) => { setSelectedStudent(row); setSemester(row.nextSemester ?? null); };
  const dueSemesters: number[] = selectedStudent && activeTab === 'pending'
    ? Array.from({ length: Math.max(0, selectedStudent.totalSemesters - 1) }, (_, i) => i + 2).filter(n => !selectedStudent.registered.includes(n))
    : [];

  const complete = async () => {
    if (!selectedStudent || !semester || saving) return;
    setSaving(true);
    try {
      await api.post('/operations/reregistrations', { studentId: selectedStudent.id, semester });
      toast.success(`Re-registered into Semester ${semester}`);
      setSelectedStudent(null);
      fetchRows();
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Failed to save re-registration');
    } finally {
      setSaving(false);
    }
  };

  const sel = 'h-11 rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 outline-none focus:border-[#54b947]';

  return (
    <div className="space-y-6 wizard-form">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">Re-registration</h2>
          <p className="text-muted-foreground text-sm mt-1.5">Manage upcoming semester re-registrations</p>
        </div>
        <Button variant="outline" onClick={fetchRows} disabled={loading} className="h-11 px-5 rounded-full bg-white border-slate-200 hover:bg-[#eaf6e6]">
          <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      <div className="rounded-3xl bg-white border border-slate-100 p-4 space-y-4">
        <Tabs value={activeTab} onValueChange={(v) => { setActiveTab(v); setRows([]); }}>
          <TabsList className="h-auto bg-[#f4f6f3] p-1.5 rounded-full gap-1 w-fit max-w-full">
            <TabsTrigger value="pending" className="rounded-full px-5 py-2 text-sm font-semibold text-slate-600 data-[state=active]:bg-[#8ae47e] data-[state=active]:text-[#0b1d14] data-[state=active]:shadow-none">Pending ({counts.pending})</TabsTrigger>
            <TabsTrigger value="completed" className="rounded-full px-5 py-2 text-sm font-semibold text-slate-600 data-[state=active]:bg-[#8ae47e] data-[state=active]:text-[#0b1d14] data-[state=active]:shadow-none">Completed ({counts.completed})</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <Input
              type="search"
              placeholder="Search students..."
              className="pl-11 h-11 rounded-full bg-[#f4f6f3] border-transparent"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <select className={sel + (centerFilter !== 'all' ? ' !bg-[#8ae47e] !border-[#8ae47e] !text-[#0b1d14]' : '')} value={centerFilter} onChange={e => setCenterFilter(e.target.value)}>
            <option value="all">All Centers</option>
            {options.centers.map((c: any) => (<option key={c.id} value={c.id}>{c.name}</option>))}
          </select>
          <select className={sel + (programFilter !== 'all' ? ' !bg-[#8ae47e] !border-[#8ae47e] !text-[#0b1d14]' : '')} value={programFilter} onChange={e => setProgramFilter(e.target.value)}>
            <option value="all">All Programs</option>
            {options.programs.map((p: any) => (<option key={p.id} value={p.id}>{p.name}</option>))}
          </select>
        </div>
      </div>

      {loading && rows.length === 0 ? (
        <div className="space-y-3">{[1, 2, 3].map(i => <div key={i} className="h-24 bg-slate-100 rounded-3xl animate-pulse" />)}</div>
      ) : total === 0 ? (
        <div className="rounded-3xl bg-white border border-slate-100 py-16 text-center text-sm text-muted-foreground">
          {activeTab === 'pending'
            ? (searchQuery ? 'No pending re-registrations found matching your search.' : 'No pending re-registrations!')
            : (searchQuery ? 'No completed re-registrations found matching your search.' : 'No completed re-registrations yet.')}
        </div>
      ) : (
        <div className={`rounded-3xl bg-white border border-slate-100 overflow-hidden ${loading ? 'opacity-60' : ''}`}>
          <div className="p-4 sm:p-5 space-y-3">
            {rows.map((row) => (
              <div key={row.id} className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-4 rounded-2xl bg-[#f4f6f3] hover:bg-[#eef5ec] transition-colors">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900">{row.name}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{row.enrollmentNo || 'N/A'} · {row.program || 'Unknown Program'}{row.university ? ` · ${row.university}` : ''}</div>
                </div>
                <div className="flex flex-wrap items-center gap-3 md:justify-end">
                  {activeTab === 'pending' ? (
                    <>
                      <span className="text-sm text-slate-600">Semester {row.currentSemester} → <span className="font-semibold text-slate-900">Semester {row.nextSemester}</span></span>
                      <span className="rounded-full bg-amber-100 text-amber-700 text-[11px] font-semibold px-3 py-1">Pending</span>
                    </>
                  ) : (
                    <>
                      <span className="text-sm text-slate-600">Registered for <span className="font-semibold text-slate-900">Semester {row.semester}</span> on {new Date(row.completedAt).toLocaleDateString()}</span>
                      <span className="rounded-full bg-[#dff3da] text-[#256c1d] text-[11px] font-semibold px-3 py-1">Completed</span>
                    </>
                  )}
                  {activeTab === 'pending' && (
                    <Button variant="outline" className="h-10 rounded-full px-5 bg-white border-[#cfe9c9] text-[#256c1d] hover:bg-[#eaf6e6] font-semibold" onClick={() => openStudent(row)}>View Details</Button>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="px-5 pb-5">
            <ListPagination
              total={total}
              page={currentPage}
              pageSize={itemsPerPage}
              onPageChange={setCurrentPage}
              onPageSizeChange={setItemsPerPage}
            />
          </div>
        </div>
      )}

      {selectedStudent && (
        <Dialog open={!!selectedStudent} onOpenChange={(open) => !open && setSelectedStudent(null)}>
          <DialogContent className="wizard-form sm:max-w-[460px] rounded-[2rem] border-0 bg-white p-6 sm:p-8" style={{ fontFamily: "Urbanist, ui-sans-serif, system-ui, sans-serif" }}>
            <DialogHeader>
              <DialogTitle className="text-xl font-semibold tracking-tight">Re-registration Details</DialogTitle>
              <DialogDescription>
                Review and process re-registration for {selectedStudent.name}
              </DialogDescription>
            </DialogHeader>
            <div className="rounded-2xl bg-[#f4f6f3] p-4 space-y-3">
              {[
                ['Student Name', selectedStudent.name],
                ['Enrollment No', selectedStudent.enrollmentNo || 'N/A'],
                ['Program', selectedStudent.program || 'N/A'],
                ['Semesters in program', String(selectedStudent.totalSemesters)],
                ['Already registered', selectedStudent.registered.length ? selectedStudent.registered.map((n: number) => `Sem ${n}`).join(', ') : 'None yet'],
              ].map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-4 text-sm">
                  <span className="text-slate-500">{k}</span>
                  <span className="font-semibold text-slate-900 text-right">{v}</span>
                </div>
              ))}
              <div className="flex items-center justify-between gap-4 text-sm">
                <span className="text-slate-500">Register for</span>
                <select className="h-9 rounded-full border border-slate-200 bg-white px-3 text-sm font-semibold" value={semester ?? ''} onChange={e => setSemester(Number(e.target.value))}>
                  {dueSemesters.map(n => (<option key={n} value={n}>Semester {n}</option>))}
                </select>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" className="h-11 px-6 rounded-full" onClick={() => setSelectedStudent(null)}>Cancel</Button>
              {mayEdit && (
                <Button disabled={saving || !semester} className="h-11 px-6 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold" onClick={complete}>
                  {saving ? 'Saving...' : 'Mark Completed'}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
