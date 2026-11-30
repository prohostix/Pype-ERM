import { useState, useEffect, useRef } from 'react';
import { RefreshCw, GraduationCap, Search, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, User, CheckCircle, Clock, XCircle, Plus, Phone, Mail, MessageCircle, Upload, UploadCloud, Trash2 } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import api from '@/lib/api';
import { StudentsPanel } from './StudentsPanel';
import { useAuth } from '@/hooks/useAuth';
import { uploadFormFile } from '@/lib/uploadFile';
import { toast } from 'sonner';
import { visibleDocTypes } from '@/lib/enrollmentDocs';

import { CS } from '@/lib/currency';
import { mayOn } from '@/lib/access';
import { PageGuide } from './PageGuide';
import { CardHint } from './CardHint';
import { PIPELINE_GUIDE } from '@/lib/pageGuides';
interface StatusHistoryEntry {
  status: string;
  actorId: string;
  actorName?: string;
  actorRole?: string;
  /** older entries use timestamp, newer ones changedAt */
  timestamp?: string;
  changedAt?: string;
  note?: string;
  remarks?: string;
}

interface Enrollment {
  id: string;
  enrollmentNumber?: string;
  studentName: string;
  studentEmail: string;
  studentPhone: string;
  status: string;
  createdAt: string;
  enrolledAt?: string;
  departmentRemarks?: string;
  financeRemarks?: string;
  salesUserId?: string;
  enteredBy?: string;
  rejectedBySalesAdmin?: boolean;
  receiptUrl?: string;
  statusHistory: StatusHistoryEntry[];
  program: { name: string; code: string; courseType: string; feeStructures?: any[] };
  studyCenter: { name: string; code: string };
  session: { name: string };
  departmentReviewer?: { name: string; email: string };
  financeReviewer?: { name: string; email: string };
  isUpgrade?: boolean;
  previousProgramId?: string;
  isProvisional?: boolean;
  initialPaymentAmount?: number;
  student?: any;
  documents?: any[];
  photo?: string;
}

interface Summary {
  total: number;
  ops_upgrade_verification: number;
  sales_admin_review: number;
  sales_verification_pending: number;
  document_review: number;
  finance_review: number;
  enrolled: number;
  ops_rejected: number;
  rejected: number;
}

const STATUS_CONFIG: Record<string, { label: string; color: string; icon: React.ReactNode }> = {
  ops_upgrade_verification: { label: 'Awaiting Ops Upgrade Check', color: 'bg-[#eaf6e6] text-[#256c1d] border-transparent', icon: <Clock className="w-3 h-3" /> },
  sales_admin_review: { label: 'Admin Review', color: 'bg-[#eaf6e6] text-[#256c1d] border-transparent', icon: <Clock className="w-3 h-3" /> },
  sales_verification_pending: { label: 'Pending Verification', color: 'bg-amber-50 text-amber-700 border-transparent', icon: <Clock className="w-3 h-3" /> },
  receipt_submitted: { label: 'Receipt Submitted & Ops Pending', color: 'bg-slate-100 text-slate-600 border-transparent', icon: <Clock className="w-3 h-3" /> },
  provisional_finance_pending: { label: 'Prov. Fin. Pending', color: 'bg-amber-50 text-amber-700 border-transparent', icon: <Clock className="w-3 h-3" /> },
  provisional_finance_verified: { label: 'Prov. Fin. Verified', color: 'bg-[#e3f7dd] text-[#1f6a17] border-transparent', icon: <CheckCircle className="w-3 h-3" /> },
  provisional_finance_rejected: { label: 'Prov. Receipt Rejected', color: 'bg-rose-50 text-rose-700 border-transparent', icon: <XCircle className="w-3 h-3" /> },
  document_review: { label: 'Ops Review', color: 'bg-amber-50 text-amber-700 border-transparent', icon: <Clock className="w-3 h-3" /> },
  finance_review: { label: 'Finance Review', color: 'bg-[#eaf6e6] text-[#256c1d] border-transparent', icon: <Clock className="w-3 h-3" /> },
  enrolled: { label: 'Enrolled', color: 'bg-[#e3f7dd] text-[#1f6a17] border-transparent', icon: <CheckCircle className="w-3 h-3" /> },
  ops_rejected: { label: 'Rejected by Ops', color: 'bg-rose-50 text-rose-700 border-transparent', icon: <XCircle className="w-3 h-3" /> },
  rejected: { label: 'Rejected (Finance / Sales Admin)', color: 'bg-rose-50 text-rose-700 border-transparent', icon: <XCircle className="w-3 h-3" /> },
  submitted: { label: 'Submitted', color: 'bg-slate-100 text-slate-600 border-transparent', icon: <Clock className="w-3 h-3" /> },
};

const STAGE_FILTERS: { key: string; label: string }[] = [
  { key: 'ops_upgrade_verification', label: 'Upgrade Check' },
  { key: 'sales_admin_review', label: 'Admin Review' },
  { key: 'sales_verification_pending', label: 'To Verify' },
  { key: 'provisional_finance_pending', label: 'Prov. Pending' },
  { key: 'provisional_finance_verified', label: 'Prov. Verified' },
  { key: 'provisional_finance_rejected', label: 'Prov. Rejected' },
  { key: 'document_review', label: 'Ops Review' },
  { key: 'finance_review', label: 'Finance' },
  { key: 'enrolled', label: 'Enrolled' },
  { key: 'ops_rejected', label: 'Rejected' },
];

// What each status means, shown on hover over an application card
const STATUS_HINT: Record<string, string> = {
  ops_upgrade_verification: 'Operations is checking the previous course and the upgrade documents.',
  sales_admin_review: 'Waiting for the Sales Admin to approve it.',
  sales_verification_pending: 'Waiting for Sales to check it and send it to Operations.',
  receipt_submitted: 'The receipt is submitted and Operations has not reviewed it yet.',
  provisional_finance_pending: 'Provisional enrollment: Finance is verifying the payment receipt.',
  provisional_finance_verified: 'Finance has verified the receipt. Complete the remaining details.',
  provisional_finance_rejected: 'Finance rejected the receipt. A new one needs to be uploaded.',
  document_review: 'Operations is checking the documents.',
  finance_review: 'Finance is verifying the payment.',
  enrolled: 'The admission is complete.',
  ops_rejected: 'Operations sent it back. Fix what is listed and submit it again.',
  rejected: 'It was rejected. Open the timeline to see why.',
};

const ROLE_LABELS: Record<string, string> = {
  ops_admin: 'Operations',
  finance_admin: 'Finance',
  finance_sub_admin: 'Finance',
  sales_admin: 'Sales',
  sales_sub_admin: 'Sales',
  student: 'Student',
  system: 'System',
};

export function SalesStudentPipelinePanel({ forEmployee }: { forEmployee?: { id: string; name: string } } = {}) {
  const PAGE_SIZE = 10;
  const [page, setPage] = useState(1);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [salesSubFilter, setSalesSubFilter] = useState('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { user } = useAuth();

  // Direct Enrollment Trigger State
  const [enrollDialogOpen, setEnrollDialogOpen] = useState(false);

  // Verification Modal State
  const [verifyDialogOpen, setVerifyDialogOpen] = useState(false);
  const [verifyingStudent, setVerifyingStudent] = useState<Enrollment | null>(null);
  const [verifyForm, setVerifyForm] = useState<any>({});
  const [isVerifying, setIsVerifying] = useState(false);

  // Receipt-only re-upload after a Finance rejection (nothing else is editable)
  const [receiptTarget, setReceiptTarget] = useState<Enrollment | null>(null);
  const [newReceiptUrl, setNewReceiptUrl] = useState('');
  const [newReceiptAmount, setNewReceiptAmount] = useState('');
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [submittingReceipt, setSubmittingReceipt] = useState(false);

  // The role decides unless an Org Admin has set something for this user (the server enforces it)
  const mayEdit = mayOn(user, 'admission_pipeline', 'edit', true);
  const granted = user?.access?.admission_pipeline?.view?.byDefault === false;

  const canReuploadReceipt = (e: Enrollment) =>
    mayEdit &&
    (e.status === 'provisional_finance_rejected' || (e.status === 'rejected' && !!e.financeRemarks)) &&
    !!user?.id &&
    (granted || !!forEmployee || e.salesUserId === user.id || e.enteredBy === user.id || ['sales_admin', 'superadmin', 'org_admin', 'branch_manager'].includes(user?.role || ''));

  const openVerifyDialog = (enrollment: Enrollment) => {
    setVerifyingStudent(enrollment);
    setEnrollDialogOpen(true);
  };

  const fetchPipeline = async () => {
    setLoading(true);
    try {
      const res = await api.get('/sales/student-applications', { params: forEmployee ? { salesUserId: forEmployee.id } : undefined });
      setEnrollments(res.data.data || []);
      setSummary(res.data.summary || null);
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Failed to load pipeline');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchPipeline(); }, []);

  const baseFiltered = enrollments.filter(e => {
    const matchesSearch = !search ||
      e.studentName?.toLowerCase().includes(search.toLowerCase()) ||
      e.studentEmail?.toLowerCase().includes(search.toLowerCase()) ||
      (e.program?.name || '').toLowerCase().includes(search.toLowerCase());
    const matchesSub = salesSubFilter === 'all' || e.salesUserId === salesSubFilter;
    return matchesSearch && matchesSub;
  });

  const filtered = baseFiltered.filter(e => statusFilter === 'all' || e.status === statusFilter);

  // Pagination over the filtered list; any filter change returns to the first page
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedEnrollments = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  useEffect(() => { setPage(1); }, [search, statusFilter, salesSubFilter]);

  const computedSummary = {
    total: baseFiltered.length,
    ops_upgrade_verification: baseFiltered.filter(e => e.status === 'ops_upgrade_verification').length,
    sales_admin_review: baseFiltered.filter(e => e.status === 'sales_admin_review').length,
    sales_verification_pending: baseFiltered.filter(e => e.status === 'sales_verification_pending').length,
    provisional_finance_pending: baseFiltered.filter(e => e.status === 'provisional_finance_pending').length,
    provisional_finance_verified: baseFiltered.filter(e => e.status === 'provisional_finance_verified').length,
    provisional_finance_rejected: baseFiltered.filter(e => e.status === 'provisional_finance_rejected').length,
    document_review: baseFiltered.filter(e => e.status === 'document_review').length,
    finance_review: baseFiltered.filter(e => e.status === 'finance_review').length,
    enrolled: baseFiltered.filter(e => e.status === 'enrolled').length,
    ops_rejected: baseFiltered.filter(e => e.status === 'ops_rejected').length,
    rejected: baseFiltered.filter(e => e.status === 'rejected').length,
  };

  const uniqueSalesUsers = Array.from(
    new Map(
      enrollments
        .filter(e => e.salesUser)
        .map(e => [e.salesUser.id, { id: e.salesUser.id, name: e.salesUser.name }])
    ).values()
  );

  // A Sales Admin rejection is stored with status "rejected" (same as Finance),
  // so tell them apart: Finance sets financeRemarks, Sales Admin leaves a note.
  const isSalesAdminRejection = (e?: Enrollment) => {
    if (!e || e.status !== 'rejected' || e.financeRemarks) return false;
    if (typeof e.rejectedBySalesAdmin === 'boolean') return e.rejectedBySalesAdmin;
    const raw: any = e.statusHistory;
    const list: any[] = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? Object.values(raw) : []);
    const last = list[list.length - 1];
    return !!last?.note && String(last.note).startsWith('Sales Admin rejected');
  };
  const rejectedByLabel = (e?: Enrollment) => isSalesAdminRejection(e) ? 'Rejected by Sales Admin' : e?.financeRemarks ? 'Rejected by Finance' : 'Rejected';
  const statusCfg = (status: string, e?: Enrollment) => status === 'rejected'
    ? { label: rejectedByLabel(e), color: 'bg-red-100 text-red-700 border-red-200', icon: <XCircle className="w-3 h-3" /> }
    : STATUS_CONFIG[status] || { label: status.replace(/_/g, ' '), color: 'bg-muted text-muted-foreground', icon: <Clock className="w-3 h-3" /> };

  // The page demo opens a timeline and the receipt window to explain them. Nothing is sent.
  const expandedBeforeDemo = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const show = (e: Event) => {
      const view = (e as CustomEvent<string>).detail;
      if (view === 'pipe-timeline') {
        const first = pagedEnrollments[0];
        if (!first) return;
        if (expandedBeforeDemo.current === undefined) expandedBeforeDemo.current = expandedId;
        setReceiptTarget(null);
        setExpandedId(first.id);
      } else if (view === 'pipe-receipt') {
        const rejected = pagedEnrollments.find(canReuploadReceipt);
        if (!rejected || receiptTarget) return;
        setNewReceiptUrl('');
        setNewReceiptAmount(rejected.initialPaymentAmount != null ? String(rejected.initialPaymentAmount) : '');
        setReceiptTarget(rejected);
      } else if (view === 'pipe-close') {
        if (receiptTarget) setReceiptTarget(null);
        if (expandedBeforeDemo.current !== undefined) setExpandedId(expandedBeforeDemo.current);
        expandedBeforeDemo.current = undefined;
      }
    };
    window.addEventListener('page-tour:view', show);
    return () => window.removeEventListener('page-tour:view', show);
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 lg:gap-6">
        <div>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">Student Application Pipeline</h2>
          <p className="text-sm text-muted-foreground mt-1.5">Track all applications submitted via your invite links</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <PageGuide guide={PIPELINE_GUIDE} can={{ edit: mayEdit, salesFilter: ['sales_admin', 'sales_sub_admin', 'org_admin', 'superadmin'].includes(user?.role || '') }} />
          <Button data-tour="pipe-refresh" variant="outline" onClick={fetchPipeline} disabled={loading} className="h-11 px-5 rounded-full bg-white border-slate-200 text-sm font-medium gap-2 shadow-sm hover:bg-slate-50">
            <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
            Refresh
          </Button>

          <Button data-tour="pipe-direct"
            className="h-11 px-5 rounded-full text-sm font-semibold gap-2 bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] shadow-sm"
            onClick={() => setEnrollDialogOpen(true)}
          >
            <Plus className="w-4 h-4" />
            Direct Enroll Student
          </Button>

          {/* Trigger shared full wizard form component instead of the simplified modal */}
          <StudentsPanel
            triggerOpen={enrollDialogOpen}
            isSalesMode={true}
            entryEmployee={forEmployee}
            onOpenChange={(open) => {
              setEnrollDialogOpen(open);
              if (!open) {
                setVerifyingStudent(null);
                fetchPipeline();
              }
            }}
            completingEnrollment={verifyingStudent}
          />
        </div>
      </div>

      {/* Overview */}
      {computedSummary && (() => {
        const cs: any = computedSummary;
        const rejectedTotal = (cs.ops_rejected || 0) + (cs.rejected || 0) + (cs.provisional_finance_rejected || 0);
        const enrolledTotal = cs.enrolled || 0;
        const inProgress = Math.max(0, (cs.total || 0) - enrolledTotal - rejectedTotal);
        return (
          <div data-tour="pipe-totals" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-5">
            {[
              { label: 'Total applications', hint: 'Every application you can see, whatever its status.', value: cs.total || 0, icon: GraduationCap },
              { label: 'In progress', hint: 'Applications not yet enrolled and not rejected.', value: inProgress, icon: Clock },
              { label: 'Enrolled', hint: 'Applications that have completed admission.', value: enrolledTotal, icon: CheckCircle },
              { label: 'Rejected', hint: 'Applications sent back by Operations, Finance or Sales Admin.', value: rejectedTotal, icon: XCircle },
            ].map(({ label, hint, value, icon: Icon }) => (
              <CardHint key={label} text={hint}>
                <div tabIndex={0} className="cursor-help *:h-full">
                  <Card className="rounded-3xl gap-0">
                    <CardContent className="p-6 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-xs font-medium text-muted-foreground">{label}</p>
                        <p className="text-3xl font-semibold tracking-tight mt-1">{value}</p>
                      </div>
                      <div className="w-12 h-12 rounded-2xl bg-[#eaf6e6] text-[#256c1d] flex items-center justify-center shrink-0">
                        <Icon className="w-5 h-5" />
                      </div>
                    </CardContent>
                  </Card>
                </div>
              </CardHint>
            ))}
          </div>
        );
      })()}

      {/* Stage filter: one scrollable row, in pipeline order */}
      {computedSummary && (
        <div data-tour="pipe-stages" className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {STAGE_FILTERS.map(({ key, label }) => {
            const cs: any = computedSummary;
            const count = key === 'ops_rejected' ? (cs.ops_rejected || 0) + (cs.rejected || 0) : (cs[key] || 0);
            const active = statusFilter === key;
            return (
              <button
                key={key}
                onClick={() => setStatusFilter(active ? 'all' : key)}
                className={cn(
                  'shrink-0 inline-flex items-center gap-2 pl-4 pr-2 py-2 rounded-full text-xs font-semibold transition-colors',
                  active ? 'bg-[#0b1d14] text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                )}
              >
                {label}
                <span className={cn('min-w-[22px] text-center rounded-full px-1.5 py-0.5 text-[11px]', active ? 'bg-white/15 text-white' : 'bg-[#f1f3ef] text-slate-600')}>{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input data-tour="pipe-search"
            placeholder="Search by name, email or program..."
            className="pl-11 h-11 rounded-full bg-white border-slate-200 shadow-sm text-sm"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        
        <select data-tour="pipe-status"
          className="h-11 px-4 border border-slate-200 rounded-full text-sm bg-white shadow-sm md:w-[200px]"
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value)}
        >
          <option value="all">All Statuses</option>
          {Object.entries(STATUS_CONFIG).map(([key, cfg]) => (
            <option key={key} value={key}>{cfg.label}</option>
          ))}
        </select>

        {['sales_admin', 'sales_sub_admin', 'org_admin', 'superadmin'].includes(user?.role || '') && (
          <select data-tour="pipe-sales"
            className="h-11 px-4 border border-slate-200 rounded-full text-sm bg-white shadow-sm md:w-[220px]"
            value={salesSubFilter}
            onChange={e => setSalesSubFilter(e.target.value)}
          >
            <option value="all">All Sales Users</option>
            {uniqueSalesUsers.map((su: any) => (
              <option key={su.id} value={su.id}>
                {su.name} {su.id === user?.id ? '(Me)' : ''}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Enrollment list */}
      {loading ? (
        <div className="space-y-4">{[1, 2, 3].map(i => <div key={i} className="h-28 bg-[#f4f6f3] rounded-3xl animate-pulse" />)}</div>
      ) : filtered.length === 0 ? (
        <Card data-tour="pipe-empty" className="rounded-3xl border border-dashed border-slate-300 shadow-none">
          <CardContent className="py-16 text-center text-muted-foreground">
            <GraduationCap className="w-10 h-10 mx-auto mb-3 opacity-30" />
            <p className="font-medium">No applications found</p>
            <p className="text-sm mt-1">Share your invite link to collect student applications</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {pagedEnrollments.map(e => {
            const cfg = statusCfg(e.status, e);
            const isExpanded = expandedId === e.id;
            const history: StatusHistoryEntry[] = Array.isArray(e.statusHistory) ? e.statusHistory : [];
            const docs = e.student?.documents || e.documents || [];
            const photoStatus = e.student?.admissionProgress?.photoStatus;
            const rejectedDocs = docs.filter((d: any) => d && d.status === 'rejected');
            const hasRejectedPhoto = photoStatus === 'rejected';
            const hasRejected = rejectedDocs.length > 0 || hasRejectedPhoto;

            return (
              <Card key={e.id} data-tour="pipe-card" className="rounded-3xl gap-0 hover:-translate-y-0.5 transition-all duration-300">
                <CardContent className="p-6">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <CardHint text={STATUS_HINT[e.status]}>
                        <div tabIndex={0} className="cursor-help">
                          <div data-tour="pipe-badge" className="flex items-center gap-2 mb-1 flex-wrap">
                            <span className={cn('inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border font-semibold', cfg.color)}>
                              {cfg.icon}{cfg.label}
                            </span>
                            {e.isUpgrade && (
                              <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 font-semibold">
                                🎓 Program Upgrade
                              </span>
                            )}
                            {e.enrollmentNumber && (
                              <span className="font-mono text-[11px] bg-[#f1f3ef] text-slate-600 px-2.5 py-1 rounded-full">{e.enrollmentNumber}</span>
                            )}
                          </div>
                          <h4 className="font-semibold text-lg text-foreground mt-1">{e.studentName}</h4>
                          <div data-tour="pipe-details" className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-1.5 mt-3 text-sm text-muted-foreground">
                            <span className="flex items-center gap-2 min-w-0"><Mail className="w-3.5 h-3.5 shrink-0" /><span className="truncate">{e.studentEmail}</span></span>
                            <span className="flex items-center gap-2"><Phone className="w-3.5 h-3.5 shrink-0" />{e.studentPhone}</span>
                            <span className="flex items-center gap-2 min-w-0"><GraduationCap className="w-3.5 h-3.5 shrink-0" /><span className="truncate">{e.program?.name || 'N/A'} {e.program?.code ? `(${e.program.code})` : ''}</span></span>
                            <span className="flex items-center gap-2"><Clock className="w-3.5 h-3.5 shrink-0" />Applied {new Date(e.createdAt).toLocaleDateString()}</span>
                          </div>
                        </div>
                      </CardHint>

                      {/* Rejected Items Notice */}
                      {hasRejected && (
                        <div data-tour="pipe-required" className="mt-3 bg-rose-50 text-rose-700 p-3.5 rounded-2xl text-xs">
                          <strong>Action Required:</strong>
                          <ul className="list-disc pl-4 mt-1">
                            {hasRejectedPhoto && <li>Student Photo was rejected.</li>}
                            {rejectedDocs.map((d: any, idx: number) => (
                              <li key={idx}>{d.type} was rejected.</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* Communication Options */}
                      <div data-tour="pipe-contact" className="flex flex-wrap items-center gap-2 mt-3">
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 px-4 rounded-full text-xs text-[#256c1d] hover:text-[#1f6a17] hover:bg-[#eaf6e6] bg-white border-slate-200"
                          asChild
                        >
                          <a
                            href={`https://wa.me/${e.studentPhone.replace(/\D/g, '')}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1.5 font-medium"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            WhatsApp
                          </a>
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 px-4 rounded-full text-xs text-slate-700 hover:bg-[#f4f6f3] bg-white border-slate-200"
                          asChild
                        >
                          <a
                            href={`mailto:${e.studentEmail}`}
                            className="flex items-center gap-1.5 font-medium"
                          >
                            <Mail className="w-3.5 h-3.5" />
                            Email
                          </a>
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 px-4 rounded-full text-xs text-slate-700 hover:bg-[#f4f6f3] bg-white border-slate-200"
                          asChild
                        >
                          <a
                            href={`tel:${e.studentPhone}`}
                            className="flex items-center gap-1.5 font-medium"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            Call
                          </a>
                        </Button>
                      </div>

                      {/* Finance rejected the payment: only the receipt can be re-uploaded */}
                      {canReuploadReceipt(e) && (
                        <div className="mt-4">
                          <Button data-tour="pipe-act-receipt"
                            variant="default"
                            size="sm"
                            className="h-10 px-5 rounded-full bg-rose-600 hover:bg-rose-700"
                            onClick={(evt) => {
                              evt.stopPropagation();
                              setNewReceiptUrl('');
                              setNewReceiptAmount(e.initialPaymentAmount != null ? String(e.initialPaymentAmount) : '');
                              setReceiptTarget(e);
                            }}
                          >
                            <UploadCloud className="w-4 h-4 mr-1.5" />
                            Re-upload Payment Receipt
                          </Button>
                        </div>
                      )}

                      {/* Sales Admin rejected it: the creating sales user or sales admin/manager can edit everything in the same form and re-request */}
                      {mayEdit && isSalesAdminRejection(e) && !!user?.id && (granted || !!forEmployee || e.salesUserId === user.id || e.enteredBy === user.id || ['sales_admin', 'superadmin', 'org_admin', 'branch_manager'].includes(user?.role || '')) && (
                        <div className="mt-4">
                          <Button data-tour="pipe-act-resubmit"
                            variant="default"
                            size="sm"
                            className="h-10 px-5 rounded-full bg-rose-600 hover:bg-rose-700"
                            onClick={(evt) => {
                              evt.stopPropagation();
                              setVerifyingStudent(e);
                              setEnrollDialogOpen(true);
                            }}
                          >
                            <UploadCloud className="w-4 h-4 mr-1.5" />
                            Re-upload & Re-request Enrollment
                          </Button>
                        </div>
                      )}

                      {/* Verification Action (Only for Ops rejection, provisional verified, or link verification) */}
                      {mayEdit && !isSalesAdminRejection(e) && !canReuploadReceipt(e) && !e.financeRemarks && (hasRejected || e.status === 'sales_verification_pending' || e.status === 'rejected' || e.status === 'ops_rejected' || e.status === 'provisional_finance_verified') && (
                        <div className="mt-4">
                          <Button data-tour="pipe-act-verify" variant="default" size="sm" className={cn("h-10 px-5 rounded-full bg-slate-900 hover:bg-slate-800", (hasRejected || e.status === 'ops_rejected' || e.status === 'rejected') && "bg-rose-600 hover:bg-rose-700")} onClick={(evt) => {
                            evt.stopPropagation();
                            if (e.status === 'provisional_finance_verified') {
                              // Open full wizard
                              setVerifyingStudent(e);
                              setEnrollDialogOpen(true);
                            } else {
                              openVerifyDialog(e);
                            }
                          }}>
                            {e.status === 'provisional_finance_verified' 
                              ? 'Complete Enrollment' 
                              : (hasRejected || e.status === 'ops_rejected' || e.status === 'rejected') 
                              ? 'Re-upload Rejected Documents & Resubmit' 
                              : 'Verify & Submit to Ops'}
                          </Button>
                        </div>
                      )}

                      {/* Current handler */}
                      <div data-tour="pipe-handler" className="empty:hidden">
                        {e.status === 'ops_upgrade_verification' && (
                          <p className="text-xs text-emerald-700 mt-1 font-medium">
                            🎓 Awaiting Operations to verify previous program completion & upgrade documents
                          </p>
                        )}
                        {e.status === 'document_review' && !hasRejected && (
                          <p className="text-xs text-yellow-600 mt-1 font-medium">📋 Waiting for Operations review</p>
                        )}
                        {e.status === 'finance_review' && (
                          <p className="text-xs text-emerald-600 mt-1 font-medium">
                            💰 With Finance{e.departmentReviewer ? ` — verified by ${e.departmentReviewer.name}` : ''}
                          </p>
                        )}
                        {e.status === 'enrolled' && (
                          <p className="text-xs text-green-600 mt-1 font-medium">
                            ✅ Enrolled{e.enrolledAt ? ` on ${new Date(e.enrolledAt).toLocaleDateString()}` : ''}
                            {e.financeReviewer ? ` — approved by ${e.financeReviewer.name}` : ''}
                          </p>
                        )}
                        {(e.status === 'ops_rejected' || e.status === 'rejected') && (
                          <p className="text-xs text-red-600 mt-1 font-medium">
                            ❌ {e.departmentRemarks || e.financeRemarks || 'Application rejected — review remarks and resubmit'}
                          </p>
                        )}
                        {e.status === 'provisional_finance_pending' && (
                          <p className="text-xs text-yellow-600 mt-1 font-medium">💰 Waiting for Finance to verify the provisional payment receipt</p>
                        )}
                        {e.status === 'provisional_finance_rejected' && (
                          <p className="text-xs text-red-600 mt-1 font-medium">
                            ❌ Finance rejected the provisional receipt: {e.financeRemarks || 're-upload the payment receipt'}
                          </p>
                        )}
                      </div>
                    </div>
                    <Button data-tour="pipe-expand"
                      variant="outline"
                      size="sm"
                      onClick={() => setExpandedId(isExpanded ? null : e.id)}
                      className="shrink-0 h-10 w-10 p-0 rounded-full bg-white border-slate-200 hover:bg-[#eaf6e6]"
                    >
                      {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </Button>
                  </div>

                  {/* Expanded: full status timeline */}
                  {isExpanded && (
                    <div data-tour="pipe-timeline" className="mt-5 pt-5 border-t border-slate-100 dark:border-white/10">
                      <p className="text-sm font-semibold text-foreground mb-4">Application timeline</p>
                      <div className="space-y-3">
                        {history.map((h, i) => (
                          <div key={i} className="flex gap-3">
                            <div className="flex flex-col items-center">
                              <div className={cn(
                                'w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0',
                                h.status === 'enrolled' ? 'bg-[#e3f7dd] text-[#1f6a17]' :
                                  h.status.includes('rejected') ? 'bg-rose-50 text-rose-700' :
                                    'bg-[#f1f3ef] text-slate-500'
                              )}>
                                <User className="w-3.5 h-3.5" />
                              </div>
                              {i < history.length - 1 && <div className="w-px flex-1 bg-border mt-1" />}
                            </div>
                            <div className="pb-3 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-medium capitalize">{h.status.replace(/_/g, ' ')}</span>
                                {h.actorName && (
                                  <span className="text-xs text-muted-foreground">
                                    by {h.actorName} ({ROLE_LABELS[h.actorRole || ''] || h.actorRole || 'System'})
                                  </span>
                                )}
                                <span className="text-xs text-muted-foreground ml-auto">
                                  {(() => { const d = new Date(h.changedAt || h.timestamp || ''); return isNaN(+d) ? '—' : d.toLocaleString(); })()}
                                </span>
                              </div>
                              {h.note && <p className="text-xs text-muted-foreground mt-0.5">{h.note}</p>}
                              {h.remarks && (
                                <p className="text-xs text-red-600 mt-0.5 font-medium">Reason: {h.remarks}</p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {!loading && filtered.length > PAGE_SIZE && (
        <div data-tour="pipe-pages" className="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>
            Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filtered.length)} of {filtered.length.toLocaleString()}
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              disabled={currentPage <= 1}
              onClick={() => { setPage(currentPage - 1); setExpandedId(null); }}
              className="h-9 rounded-full px-4 bg-white border-slate-200 gap-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Previous
            </Button>
            <span className="px-3 font-medium text-foreground tabular-nums">Page {currentPage} of {totalPages}</span>
            <Button
              variant="outline"
              size="sm"
              disabled={currentPage >= totalPages}
              onClick={() => { setPage(currentPage + 1); setExpandedId(null); }}
              className="h-9 rounded-full px-4 bg-white border-slate-200 gap-1"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      )}

      {/* Re-upload payment receipt (after Finance rejection) */}
      <Dialog open={!!receiptTarget} onOpenChange={(open) => { if (!open) setReceiptTarget(null); }}>
        <DialogContent data-tour="pipe-receipt-window" className="max-w-md">
          <DialogHeader>
            <DialogTitle>Re-upload Payment Receipt</DialogTitle>
          </DialogHeader>
          {receiptTarget && (
            <div className="space-y-4 py-2">
              <div className="text-sm">
                <p className="font-medium">{receiptTarget.studentName}</p>
                <p className="text-muted-foreground">{receiptTarget.program?.name}</p>
              </div>
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                <p className="font-medium mb-0.5">Finance rejected this payment</p>
                <p>{receiptTarget.financeRemarks}</p>
              </div>
              <p className="text-xs text-muted-foreground">
                {receiptTarget.status === 'provisional_finance_rejected'
                  ? 'Upload a new receipt and correct the paid amount if needed. All other details are locked.'
                  : 'Only the payment receipt can be changed. All other details are locked.'}
              </p>
              {receiptTarget.status === 'provisional_finance_rejected' && (
                <div className="space-y-1.5">
                  <Label>Amount Paid ({CS()})</Label>
                  <Input
                    type="number"
                    min="1"
                    value={newReceiptAmount}
                    onChange={(ev) => setNewReceiptAmount(ev.target.value)}
                  />
                </div>
              )}
              <div className="space-y-1.5">
                <Label>New Payment Receipt / Screenshot</Label>
                <Input
                  type="file"
                  accept="image/*,application/pdf"
                  disabled={uploadingReceipt}
                  className="text-xs"
                  onChange={async (ev) => {
                    const file = ev.target.files?.[0];
                    if (!file) return;
                    setUploadingReceipt(true);
                    const toastId = toast.loading('Compressing & uploading receipt...');
                    try {
                      const url = await uploadFormFile(file);
                      setNewReceiptUrl(url);
                      toast.success('Receipt uploaded', { id: toastId });
                    } catch (err: any) {
                      toast.error(err.message || 'Failed to upload receipt', { id: toastId });
                    } finally {
                      setUploadingReceipt(false);
                    }
                  }}
                />
                {newReceiptUrl && <p className="text-xs text-green-600">New receipt ready to submit.</p>}
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setReceiptTarget(null)}>Cancel</Button>
            <Button
              disabled={
                !newReceiptUrl || uploadingReceipt || submittingReceipt ||
                (receiptTarget?.status === 'provisional_finance_rejected' && !(Number(newReceiptAmount) > 0))
              }
              onClick={async () => {
                if (!receiptTarget) return;
                setSubmittingReceipt(true);
                try {
                  const isProv = receiptTarget.status === 'provisional_finance_rejected';
                  await api.put(`/sales/student-applications/${receiptTarget.id}/resubmit-receipt`, {
                    receiptUrl: newReceiptUrl,
                    ...(isProv ? { initialPaymentAmount: Number(newReceiptAmount) } : {}),
                  });
                  toast.success('Receipt re-uploaded and sent to Finance');
                  setReceiptTarget(null);
                  fetchPipeline();
                } catch (e: any) {
                  toast.error(e.response?.data?.message || 'Failed to re-upload receipt');
                } finally {
                  setSubmittingReceipt(false);
                }
              }}
            >
              {submittingReceipt ? 'Submitting...' : 'Submit to Finance'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Verification Dialog */}
      <Dialog open={verifyDialogOpen} onOpenChange={setVerifyDialogOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Verify Student Application</DialogTitle>
          </DialogHeader>
          {verifyingStudent && (
            <div className="space-y-4 py-2">
              <p className="text-sm text-muted-foreground">
                Review and complete the student's details before submitting it to Operations.
              </p>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>Student Name</Label>
                  <Input
                    value={verifyForm.studentName || ''}
                    onChange={e => setVerifyForm({ ...verifyForm, studentName: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Email</Label>
                  <Input
                    value={verifyForm.studentEmail || ''}
                    onChange={e => setVerifyForm({ ...verifyForm, studentEmail: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Phone</Label>
                  <Input
                    value={verifyForm.studentPhone || ''}
                    onChange={e => setVerifyForm({ ...verifyForm, studentPhone: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Father's Name</Label>
                  <Input
                    value={verifyForm.fatherName || ''}
                    onChange={e => setVerifyForm({ ...verifyForm, fatherName: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Date of Birth</Label>
                  <Input
                    type="date"
                    value={verifyForm.dob ? new Date(verifyForm.dob).toISOString().split('T')[0] : ''}
                    onChange={e => setVerifyForm({ ...verifyForm, dob: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Alternate Phone</Label>
                  <Input
                    value={verifyForm.altPhone || ''}
                    onChange={e => setVerifyForm({ ...verifyForm, altPhone: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Gender</Label>
                  <Input value={verifyForm.gender || ''} onChange={e => setVerifyForm({ ...verifyForm, gender: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Category</Label>
                  <Input value={verifyForm.category || ''} onChange={e => setVerifyForm({ ...verifyForm, category: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Religion</Label>
                  <Input value={verifyForm.religion || ''} onChange={e => setVerifyForm({ ...verifyForm, religion: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Marital Status</Label>
                  <Input value={verifyForm.maritalStatus || ''} onChange={e => setVerifyForm({ ...verifyForm, maritalStatus: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Employment Status</Label>
                  <Input value={verifyForm.employmentStatus || ''} onChange={e => setVerifyForm({ ...verifyForm, employmentStatus: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Caste</Label>
                  <Input value={verifyForm.caste || ''} onChange={e => setVerifyForm({ ...verifyForm, caste: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Mother's Name</Label>
                  <Input value={verifyForm.motherName || ''} onChange={e => setVerifyForm({ ...verifyForm, motherName: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Mother's Phone</Label>
                  <Input value={verifyForm.motherPhone || ''} onChange={e => setVerifyForm({ ...verifyForm, motherPhone: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Father's Phone</Label>
                  <Input value={verifyForm.fatherPhone || ''} onChange={e => setVerifyForm({ ...verifyForm, fatherPhone: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Guardian's Name</Label>
                  <Input value={verifyForm.guardianName || ''} onChange={e => setVerifyForm({ ...verifyForm, guardianName: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Family Phone</Label>
                  <Input value={verifyForm.familyPhone || ''} onChange={e => setVerifyForm({ ...verifyForm, familyPhone: e.target.value })} />
                </div>
                <div className="space-y-1.5 col-span-2">
                  <Label>Address</Label>
                  <Input
                    value={verifyForm.studentAddress || ''}
                    onChange={e => setVerifyForm({ ...verifyForm, studentAddress: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>PIN Code</Label>
                  <Input
                    value={verifyForm.pinCode || ''}
                    onChange={e => setVerifyForm({ ...verifyForm, pinCode: e.target.value })}
                  />
                </div>
              </div>

              <div className="border-t pt-4 mt-4 space-y-4">
                <h4 className="font-medium text-sm">Verify Documents & Photo</h4>

                {/* Photo Upload */}
                <div className="mb-4">
                  <Label className="text-xs mb-1.5 block">Profile Photo</Label>
                  <div className="flex items-center gap-4">
                    {verifyForm.photo ? (
                      <div className="relative group cursor-pointer inline-block">
                        <img src={api.getFileUrl(verifyForm.photo)} alt="Student" className="w-16 h-16 rounded-full object-cover border" />
                        <button
                          type="button"
                          onClick={() => setVerifyForm({ ...verifyForm, photo: '' })}
                          className="absolute -top-1 -right-1 bg-rose-500 text-white rounded-full p-1 hover:bg-rose-600 transition-colors shadow-sm"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className={cn("w-16 h-16 rounded-full flex items-center justify-center border border-dashed", verifyingStudent?.student?.admissionProgress?.photoStatus === 'rejected' ? 'bg-red-50 border-red-300' : 'bg-slate-100 border-slate-300')}>
                        <UploadCloud className={cn("w-6 h-6", verifyingStudent?.student?.admissionProgress?.photoStatus === 'rejected' ? 'text-red-400' : 'text-slate-400')} />
                      </div>
                    )}
                    <div className="flex-1">
                      {verifyingStudent?.student?.admissionProgress?.photoStatus === 'rejected' && (
                        <p className="text-xs text-red-600 mb-1 font-medium">Photo Rejected. Please re-upload.</p>
                      )}
                      <Input
                        type="file"
                        accept="image/*"
                        className="text-xs file:h-7 file:py-0 file:px-2"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const toastId = toast.loading('Compressing & uploading photo...');
                          try {
                            const url = await uploadFormFile(file);
                            setVerifyForm({ ...verifyForm, photo: url });
                            toast.success('Photo uploaded successfully', { id: toastId });
                          } catch (err: any) {
                            toast.error(err.message || 'Failed to upload photo', { id: toastId });
                          }
                        }}
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {visibleDocTypes(verifyingStudent?.program?.university?.enrollmentFormConfig).map((docType) => {
                    const existing = (verifyForm.documents || []).find((d: any) => d.type === docType);
                    const requiredDocs: string[] = verifyingStudent?.program?.university?.enrollmentFormConfig?.requiredDocuments || ['Aadhaar Card', 'SSLC Certificate', 'Plus Two Certificate'];
                    const isOptional = !requiredDocs.some((req: string) => 
                      req.toLowerCase() === docType.toLowerCase() ||
                      (req.toLowerCase() === 'transfer certificate' && docType.toLowerCase() === 'tc / migration / affidavit') ||
                      (req.toLowerCase() === 'tc / migration / affidavit' && docType.toLowerCase() === 'transfer certificate')
                    );
                    const elementId = `sales-doc-upload-${docType.replace(/\s+/g, '-')}`;
                    return (
                      <div key={docType} className="p-3 rounded-lg border bg-slate-50 dark:bg-slate-900/10 flex flex-col justify-between">
                        <div className="flex justify-between items-start mb-2">
                          <span className="text-sm font-medium">
                            {docType} {isOptional ? <span className="text-xs text-muted-foreground font-normal">(optional)</span> : '*'}
                          </span>
                          {existing?.url && (
                            <a
                              href={api.getFileUrl(existing.url)}
                              target="_blank"
                              rel="noreferrer"
                              className={cn("text-xs hover:underline", existing.status === 'rejected' ? "text-red-600 font-semibold" : "text-primary")}
                            >
                              View
                            </a>
                          )}
                        </div>
                        {existing?.status === 'rejected' && (
                          <p className="text-xs text-red-600 mb-2 font-medium bg-red-50 p-1 rounded">
                            ✕ Rejected: {isOptional ? 'Please re-upload or click Remove' : 'Please re-upload'}
                          </p>
                        )}
                        <div>
                          <input
                            type="file"
                            id={elementId}
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              const toastId = toast.loading(`Compressing & uploading ${docType}...`);
                              try {
                                const url = await uploadFormFile(file);
                                const newDocs = (verifyForm.documents || []).filter((d: any) => d.type !== docType);
                                newDocs.push({
                                  type: docType,
                                  url: url,
                                  label: docType === 'Other' ? 'Other Document' : docType,
                                  status: 'pending'
                                });
                                setVerifyForm({ ...verifyForm, documents: newDocs });
                                toast.success(`${docType} uploaded successfully`, { id: toastId });
                              } catch (err: any) {
                                toast.error(err.message || `Failed to upload ${docType}`, { id: toastId });
                              }
                            }}
                          />
                          <div className="flex items-center gap-2">
                            {existing?.url && isOptional && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  const newDocs = (verifyForm.documents || []).filter((d: any) => d.type !== docType);
                                  setVerifyForm({ ...verifyForm, documents: newDocs });
                                  toast.success(`${docType} removed`);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 hover:text-red-700 text-xs font-medium cursor-pointer shadow-sm transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Remove
                              </Button>
                            )}
                            <Label
                              htmlFor={elementId}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border bg-white dark:bg-slate-800 hover:bg-slate-100 cursor-pointer text-xs font-semibold shadow-sm transition-all flex-1 justify-center"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              {existing?.url ? (existing.status === 'rejected' ? 'Re-upload' : 'Change File') : 'Upload File'}
                            </Label>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="border-t pt-4 mt-4 space-y-4">
                <h4 className="font-medium text-sm">Fee Details</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label>Payment Plan <span className="text-red-500">*</span></Label>
                    <select
                      required
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                      value={verifyForm.paymentPlan || ''}
                      onChange={e => setVerifyForm({ ...verifyForm, paymentPlan: e.target.value })}
                    >
                      <option value="">Select a plan</option>
                      <option value="lumpsum">One-Time Payment (Lump Sum)</option>
                      <option value="installment">Installment Plan</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Initial Fee Amount Paid <span className="text-rose-500">*</span></Label>
                    <Input
                      type="number"
                      placeholder="e.g. 5000"
                      value={verifyForm.initialPaymentAmount || ''}
                      onChange={e => setVerifyForm({ ...verifyForm, initialPaymentAmount: e.target.value })}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label>Fee Payment Screenshot / Receipt <span className="text-rose-500">*</span></Label>
                  <div className="flex items-center gap-4">
                    {verifyForm.receiptUrl ? (
                      <div className="relative group inline-block">
                        <img src={api.getFileUrl(verifyForm.receiptUrl)} alt="Receipt" className="h-20 w-auto object-contain border rounded" />
                        <button
                          type="button"
                          onClick={() => setVerifyForm({ ...verifyForm, receiptUrl: '' })}
                          className="absolute -top-2 -right-2 bg-rose-500 text-white rounded-full p-1 hover:bg-rose-600 shadow"
                        >
                          <XCircle className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="w-full max-w-sm">
                        <Input
                          id="fee-receipt-upload"
                          type="file"
                          accept="image/*,application/pdf"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const toastId = toast.loading('Compressing & uploading receipt...');
                            try {
                              const url = await uploadFormFile(file);
                              setVerifyForm({ ...verifyForm, receiptUrl: url });
                              toast.success('Receipt uploaded', { id: toastId });
                            } catch (err: any) {
                              toast.error(err.message || 'Failed to upload receipt', { id: toastId });
                            }
                          }}
                        />
                        <Label
                          htmlFor="fee-receipt-upload"
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border bg-white dark:bg-slate-800 hover:bg-slate-100 cursor-pointer text-xs font-semibold shadow-sm transition-all w-full justify-center"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          Upload Screenshot
                        </Label>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setVerifyDialogOpen(false)}>Cancel</Button>
            <Button disabled={isVerifying} onClick={async () => {
              if (!verifyForm.initialPaymentAmount || verifyForm.initialPaymentAmount === '' || parseFloat(verifyForm.initialPaymentAmount) <= 0) {
                toast.error('Please enter a valid Initial Fee Amount Paid (must be greater than 0)');
                return;
              }

              if (!verifyForm.receiptUrl) {
                toast.error('Please upload the Fee Payment Screenshot / Receipt');
                return;
              }

              setIsVerifying(true);
              try {
                await api.put(`/sales/student-applications/${verifyingStudent?.id}/verify`, verifyForm);
                toast.success('Application verified and submitted!');
                setVerifyDialogOpen(false);
                fetchPipeline();
              } catch (e: any) {
                toast.error(e.response?.data?.message || 'Verification failed');
              } finally {
                setIsVerifying(false);
              }
            }}>
              {isVerifying ? 'Submitting...' : 'Submit to Operations'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
