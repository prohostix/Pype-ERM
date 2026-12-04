import { useState, useEffect, useRef } from 'react';
import { Plus, Trash2, CheckCircle, XCircle, Clock, RefreshCw, RotateCcw, ChevronDown, ChevronUp, CalendarPlus, ShieldAlert, FileText, UserCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { CarriedForward } from '@/components/leave/CarriedForward';
import api from '@/lib/api';
import { useLeavePeriodDates } from '@/hooks/useLeavePeriodDates';
import { isGiven, mayOn } from '@/lib/access';

interface LeaveRequest {
  id: string;
  employeeId: string;
  user?: { name: string; email: string; designation?: string } | null;
  departmentId?: string;
  department?: { name: string } | null;
  type: string;
  startDate: string;
  endDate: string;
  reason: string;
  status: 'pending' | 'dept_approved' | 'approved' | 'rejected' | 'withdraw_pending' | 'withdrawn';
  deptAdminRemarks?: string;
  hrRemarks?: string;
  deptApprover?: { name: string; role?: string; designation?: string } | null;
  hrApprover?: { name: string; role?: string; designation?: string } | null;
  appliedAt: string;
  createdAt: string;
  isHalfDay?: boolean;
  halfDayType?: string;
}

const STATUS_CONFIG: Record<string, { label: string; color: string }> = {
  pending: { label: 'Pending', color: 'bg-yellow-500/10 text-yellow-600 border-yellow-500/20' },
  dept_approved: { label: 'Dept Approved', color: 'bg-blue-500/10 text-blue-600 border-blue-500/20' },
  approved: { label: 'Fully Approved', color: 'bg-green-500/10 text-green-600 border-green-500/20' },
  rejected: { label: 'Rejected', color: 'bg-red-500/10 text-red-600 border-red-500/20' },
  withdraw_pending: { label: 'Withdrawal Pending', color: 'bg-orange-500/10 text-orange-600 border-orange-500/20' },
  withdrawn: { label: 'Withdrawn', color: 'bg-slate-500/10 text-slate-600 border-slate-500/20' },
};

const DEPT_MANAGER_ROLES = ['ops_admin', 'finance_admin', 'finance_sub_admin', 'sales_admin', 'sales_sub_admin', 'center_admin', 'ops_sub_admin'];

export function LeavesPanel({ isMyPortal = false }: { isMyPortal?: boolean }) {
  const { user } = useAuth();
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [balances, setBalances] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('all');

  // Create dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ type: 'sick', startDate: '', endDate: '', permissionTime: '', reason: '', isHalfDay: false, halfDayType: 'first_half' });
  const [submitting, setSubmitting] = useState(false);
  // How the leave being filled in would be recorded and covered (carry-forward days, monthly quota)
  const [preview, setPreview] = useState<null | { finalType: string; converted: boolean; days: number; split: null | { fromCarryForward: number; fromQuota: number; quotaLeft: number }; notes: string[] }>(null);
  const previewRequest = useRef(0);

  // Action dialog (approve/reject with remarks)
  const [actionDialog, setActionDialog] = useState(false);
  const [actionLeave, setActionLeave] = useState<LeaveRequest | null>(null);
  const [actionType, setActionType] = useState<'dept' | 'hr' | 'employee'>('dept');
  const [actionMode, setActionMode] = useState<'approve' | 'reject' | 'withdraw'>('approve');
  const [remarks, setRemarks] = useState('');
  const [actionSubmitting, setActionSubmitting] = useState(false);

  // Delete dialog
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteLeave, setDeleteLeave] = useState<LeaveRequest | null>(null);

  // Expanded card for remarks
  const [expanded, setExpanded] = useState<string | null>(null);

  const role = user?.role || '';
  const userId = user?.id?.toString() || '';
  const isBranchManager = Boolean((user as any)?.isBranchManager);
  const isDeptManager = DEPT_MANAGER_ROLES.includes(role) || isBranchManager;
  const isHR = role === 'hr_admin' || role === 'hr_sub_admin';
  // Added by an Org Admin: sees the team's requests and, if allowed, gives the final decision
  const given = !isMyPortal && isGiven(user, 'leave_requests');
  const mayApprove = mayOn(user, 'leave_requests', 'approve', true);
  const isEmployee = !given && !isDeptManager && !isHR && role !== 'superadmin' && role !== 'org_admin' && role !== 'ceo' && role !== 'general_manager' && role !== 'branch_manager';

  // The salary cycle running today; balances are always for this period
  const [period, setPeriod] = useState<{ year: number; month: number } | null>(null);
  const periodDates = useLeavePeriodDates(period?.year ?? 0, period?.month ?? 0);

  // A type is empty only when nothing is left, counting carried-forward days that have not expired yet
  const empty = (t: 'sick' | 'casual' | 'earned') => {
    const b = balances?.[t];
    if (!b) return false;
    return b.available <= 0 && !(b.carriedForward?.grants || []).some((g: any) => g.remaining > 0);
  };

  const fetchLeaves = async () => {
    setLoading(true);
    try {
      const endpoint = (isEmployee || isMyPortal) ? '/hr/leaves/my' : '/hr/leaves';
      const res = await api.get(endpoint);
      setLeaves(res.data.data || []);

      const balRes = await api.get('/hr/leaves/balance');
      setBalances(balRes.data.data);
    } catch {
      toast.error('Failed to fetch leave requests');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchLeaves(); }, []);

  useEffect(() => {
    const counted = ['sick', 'casual', 'earned', 'wfh'].includes(form.type);
    const end = form.isHalfDay ? form.startDate : form.endDate;
    if (!counted || !form.startDate || !end || end < form.startDate) { setPreview(null); return; }
    const id = ++previewRequest.current;
    const t = setTimeout(() => {
      api.get('/hr/leaves/preview', { params: { type: form.type, startDate: form.startDate, endDate: end, isHalfDay: form.isHalfDay } })
        .then(res => { if (id === previewRequest.current) setPreview(res.data.data); })
        .catch(() => { if (id === previewRequest.current) setPreview(null); });
    }, 300);
    return () => clearTimeout(t);
  }, [form.type, form.startDate, form.endDate, form.isHalfDay]);

  // Leave months follow the salary cycle, so today's may not be the calendar month
  useEffect(() => {
    api.get('/hr/leaves/period')
      .then(res => setPeriod(res.data.data))
      .catch(() => {});
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const isPermission = form.type === 'late_coming' || form.type === 'early_exit';
      const reasonWithTime = isPermission && form.permissionTime
        ? `[Time: ${form.permissionTime}] ${form.reason}`
        : form.reason;

      const { permissionTime, ...restForm } = form;
      const payload = {
        ...restForm,
        endDate: isPermission ? form.startDate : form.endDate,
        isHalfDay: isPermission ? false : form.isHalfDay,
        reason: reasonWithTime,
      };

      await api.post('/hr/leaves', payload);
      toast.success(isPermission ? 'Permission request submitted. Your manager will review it.' : 'Leave request submitted. Your department manager will review it.');
      setCreateOpen(false);
      setForm({ type: 'sick', startDate: '', endDate: '', permissionTime: '', reason: '', isHalfDay: false, halfDayType: 'first_half' });
      fetchLeaves();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to submit request');
    } finally {
      setSubmitting(false);
    }
  };

  const openAction = (leave: LeaveRequest, type: 'dept' | 'hr' | 'employee', mode: 'approve' | 'reject' | 'withdraw') => {
    setActionLeave(leave);
    setActionType(type);
    setActionMode(mode);
    setRemarks('');
    setActionDialog(true);
  };

  const handleAction = async () => {
    if (!actionLeave) return;
    if (actionMode === 'reject' && !remarks.trim()) {
      toast.error('Please provide a reason for rejection');
      return;
    }
    setActionSubmitting(true);
    try {
      const endpoint = actionType === 'employee'
        ? `/hr/leaves/${actionLeave.id}/withdraw`
        : actionType === 'dept'
          ? `/hr/leaves/${actionLeave.id}/dept-approve`
          : `/hr/leaves/${actionLeave.id}/hr-approve`;
      await api.patch(endpoint, { action: actionMode, remarks });
      toast.success(actionMode === 'approve' ? 'Leave approved' : actionMode === 'withdraw' ? 'Leave withdrawal requested' : 'Leave rejected');
      setActionDialog(false);
      fetchLeaves();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Action failed');
    } finally {
      setActionSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteLeave) return;
    try {
      await api.delete(`/hr/leaves/${deleteLeave.id}`);
      toast.success('Leave request deleted');
      setDeleteOpen(false);
      fetchLeaves();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to delete');
    }
  };

  // Filter tabs
  const filtered = leaves.filter(l => {
    if (activeTab === 'all') return true;
    if (activeTab === 'mine') return l.employeeId === userId;
    return l.status === activeTab;
  });

  const counts = {
    all: leaves.length,
    pending: leaves.filter(l => l.status === 'pending').length,
    dept_approved: leaves.filter(l => l.status === 'dept_approved').length,
    approved: leaves.filter(l => l.status === 'approved').length,
    rejected: leaves.filter(l => l.status === 'rejected').length,
    withdraw_pending: leaves.filter(l => l.status === 'withdraw_pending').length,
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">Leave Requests</h2>
            <p className="text-muted-foreground text-sm mt-1.5">
              {isDeptManager
                ? 'Review and approve leave requests from your department.'
                : isHR
                  ? 'Final approval for department-approved leave requests.'
                  : 'Submit and track your leave requests.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Button variant="outline" onClick={fetchLeaves} disabled={loading} className="h-11 px-5 rounded-full bg-white border-slate-200 hover:bg-[#eaf6e6]">
            <RefreshCw className={cn('w-4 h-4 mr-2 text-muted-foreground', loading && 'animate-spin')} />
            Refresh
          </Button>
          {(!isHR || isMyPortal) && (
            <Button onClick={() => setCreateOpen(true)} className="h-11 px-5 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold">
              <Plus className="w-4 h-4 mr-2" />
              New Request
            </Button>
          )}
        </div>
      </div>

      {/* My Leave Balances */}
      {/* My Leave Balances */}
      {balances && user?.role !== 'ceo' && user?.role !== 'general_manager' && user?.role !== 'branch_manager' && (
        <div className="mb-6">
          <div className="flex justify-between items-center mb-3">
            <div>
              <h3 className="text-lg font-semibold tracking-tight">My Leave Balances</h3>
              {periodDates && <p className="text-sm text-muted-foreground">Leave period: {periodDates}</p>}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Sick Leave */}
            <Card className="rounded-3xl bg-white border border-slate-100 shadow-none py-0">
              <CardContent className="p-6">
                <div className="flex justify-between items-start mb-2">
                  <p className="font-semibold text-slate-900">Sick Leave</p>
                  <Badge variant="outline" className="rounded-full bg-[#eaf6e6] text-[#256c1d] border-[#cfe9c9]">{balances.sick.available.toFixed(1)} Available</Badge>
                </div>
                <div className="text-sm text-muted-foreground mb-1">
                  Accrued (This Month): {balances.sick.accrued.toFixed(1)}
                </div>
                <div className="text-sm text-muted-foreground">
                  Taken: {balances.sick.used.toFixed(1)}
                </div>
                <CarriedForward info={balances.sick?.carriedForward} />
              </CardContent>
            </Card>

            {/* Casual Leave */}
            <Card className="rounded-3xl bg-white border border-slate-100 shadow-none py-0">
              <CardContent className="p-6">
                <div className="flex justify-between items-start mb-2">
                  <p className="font-semibold text-slate-900">Casual Leave</p>
                  <Badge variant="outline" className="rounded-full bg-[#eaf6e6] text-[#256c1d] border-[#cfe9c9]">{balances.casual.available.toFixed(1)} Available</Badge>
                </div>
                <div className="text-sm text-muted-foreground mb-1">
                  Accrued (Last 3m): {balances.casual.accrued.toFixed(1)}
                </div>
                <div className="text-sm text-muted-foreground mb-1">
                  Taken: {balances.casual.used.toFixed(1)}
                </div>
                {balances.casual.carryForward > 0 && (
                  <Badge variant="secondary" className="text-xs mt-1">
                    +{balances.casual.carryForward.toFixed(1)} unused from earlier months
                  </Badge>
                )}
                <CarriedForward info={balances.casual?.carriedForward} />
              </CardContent>
            </Card>

            {/* Earned Leave */}
            <Card className="rounded-3xl bg-white border border-slate-100 shadow-none py-0">
              <CardContent className="p-6">
                <div className="flex justify-between items-start mb-2">
                  <p className="font-semibold text-slate-900">Earned Leave</p>
                  <Badge variant="outline" className="rounded-full bg-[#eaf6e6] text-[#256c1d] border-[#cfe9c9]">{balances.earned.available.toFixed(1)} Available</Badge>
                </div>
                <div className="text-sm text-muted-foreground mb-1">
                  Accrued (YTD): {balances.earned.accrued.toFixed(1)}
                </div>
                <div className="text-sm text-muted-foreground">
                  Taken: {balances.earned.used.toFixed(1)}
                </div>
                <CarriedForward info={balances.earned?.carriedForward} />
              </CardContent>
            </Card>

            {/* WFH */}
            <Card className="rounded-3xl bg-white border border-slate-100 shadow-none py-0">
              <CardContent className="p-6">
                <div className="flex justify-between items-start mb-2">
                  <p className="font-medium text-purple-600">Work From Home</p>
                  <Badge variant="outline" className="rounded-full border-purple-200 text-purple-600 bg-purple-50">{balances.wfh?.available.toFixed(1) || 0} Available</Badge>
                </div>
                <div className="text-sm text-muted-foreground mb-1">
                  Allocated: {balances.wfh?.accrued.toFixed(1) || 0}
                </div>
                <div className="text-sm text-muted-foreground">
                  Taken: {balances.wfh?.used.toFixed(1) || 0}
                </div>
                <CarriedForward info={balances.wfh?.carriedForward} />
              </CardContent>
            </Card>

            {/* Unpaid */}
            <Card className="rounded-3xl bg-white border border-slate-100 shadow-none py-0">
              <CardContent className="p-6">
                <div className="flex justify-between items-start mb-2">
                  <p className="font-medium text-red-600">Loss of Pay</p>
                  <Badge variant="destructive" className="rounded-full">{balances.unpaid.taken.toFixed(1)} Days</Badge>
                </div>
                <div className="text-sm text-muted-foreground mt-2">
                  Leaves marked as unpaid due to insufficient balance.
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {[
          { label: 'Pending', count: counts.pending, color: 'text-yellow-600', bg: 'bg-yellow-500/10' },
          { label: 'Dept Approved', count: counts.dept_approved, color: 'text-blue-600', bg: 'bg-blue-500/10' },
          { label: 'Approved', count: counts.approved, color: 'text-green-600', bg: 'bg-green-500/10' },
          { label: 'Withdrawals', count: counts.withdraw_pending, color: 'text-orange-600', bg: 'bg-orange-500/10' },
          { label: 'Rejected', count: counts.rejected, color: 'text-red-600', bg: 'bg-red-500/10' },
        ].map(({ label, count, color, bg }) => (
          <Card key={label} className="rounded-3xl bg-white border border-slate-100 shadow-none py-0">
            <CardContent className="p-6 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500 mb-1">{label}</p>
                <p className={cn('text-3xl font-semibold tracking-tight', color)}>{count}</p>
              </div>
              <div className={cn("w-11 h-11 rounded-2xl flex items-center justify-center", bg)}>
                <FileText className={cn("w-5 h-5", color)} />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="flex-wrap h-auto gap-1.5 bg-white p-2 rounded-3xl border border-slate-100 w-fit max-w-full">
          <TabsTrigger value="all" className="rounded-full px-4 py-2 text-sm font-semibold text-slate-600 data-[state=active]:bg-[#8ae47e] data-[state=active]:text-[#0b1d14] data-[state=active]:shadow-none">All ({counts.all})</TabsTrigger>
          <TabsTrigger value="pending" className="rounded-full px-4 py-2 text-sm font-semibold text-slate-600 data-[state=active]:bg-[#8ae47e] data-[state=active]:text-[#0b1d14] data-[state=active]:shadow-none">Pending ({counts.pending})</TabsTrigger>
          <TabsTrigger value="dept_approved" className="rounded-full px-4 py-2 text-sm font-semibold text-slate-600 data-[state=active]:bg-[#8ae47e] data-[state=active]:text-[#0b1d14] data-[state=active]:shadow-none">Dept Approved ({counts.dept_approved})</TabsTrigger>
          <TabsTrigger value="approved" className="rounded-full px-4 py-2 text-sm font-semibold text-slate-600 data-[state=active]:bg-[#8ae47e] data-[state=active]:text-[#0b1d14] data-[state=active]:shadow-none">Approved ({counts.approved})</TabsTrigger>
          <TabsTrigger value="withdraw_pending" className="rounded-full px-4 py-2 text-sm font-semibold text-slate-600 data-[state=active]:bg-[#8ae47e] data-[state=active]:text-[#0b1d14] data-[state=active]:shadow-none">Withdrawals ({counts.withdraw_pending})</TabsTrigger>
          <TabsTrigger value="rejected" className="rounded-full px-4 py-2 text-sm font-semibold text-slate-600 data-[state=active]:bg-[#8ae47e] data-[state=active]:text-[#0b1d14] data-[state=active]:shadow-none">Rejected ({counts.rejected})</TabsTrigger>
          {!isEmployee && !isMyPortal && <TabsTrigger value="mine" className="rounded-full px-4 py-2 text-sm font-semibold text-slate-600 data-[state=active]:bg-[#8ae47e] data-[state=active]:text-[#0b1d14] data-[state=active]:shadow-none">My Requests</TabsTrigger>}
        </TabsList>

        <TabsContent value={activeTab} className="mt-6">
          {loading ? (
            <div className="space-y-4">
              {[1, 2, 3].map(i => <div key={i} className="h-32 bg-slate-100 rounded-3xl animate-pulse" />)}
            </div>
          ) : filtered.length === 0 ? (
            <Card className="rounded-3xl bg-white border border-slate-100 shadow-none py-0">
              <CardContent className="py-20 text-center text-muted-foreground flex flex-col items-center">
                <div className="w-14 h-14 bg-[#eaf6e6] text-[#256c1d] rounded-2xl mb-4 flex items-center justify-center">
                  <Clock className="w-7 h-7" />
                </div>
                <p className="text-lg font-medium">No leave requests found</p>
                <p className="text-sm opacity-70 mt-1">Check back later or submit a new request.</p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {filtered.map(leave => {
                const cfg = STATUS_CONFIG[leave.status] || STATUS_CONFIG.pending;
                const isExpanded = expanded === leave.id;
                const isOwner = leave.employeeId === userId;
                const isExecutive = role === 'ceo' || role === 'superadmin' || role === 'org_admin' || role === 'general_manager' || role === 'branch_manager';
                // The General Manager's requests are decided by the CEO (or org admin); others can only view them
                const isGmLeave = (leave as any).user?.role === 'general_manager';
                const canDecideGm = ['ceo', 'org_admin', 'superadmin'].includes(role);
                const blockedGm = isGmLeave && !canDecideGm;
                const canDeptAct = mayApprove && !isOwner && !blockedGm && ((isDeptManager && leave.status === 'pending') || (isHR && leave.status === 'pending'));
                const canHRAct = mayApprove && !isOwner && !blockedGm && ((given && (leave.status === 'pending' || leave.status === 'dept_approved')) || (isHR && leave.status === 'dept_approved') || (isExecutive && (leave.status === 'pending' || leave.status === 'dept_approved')));
                const canWithdrawAct = mayApprove && !isOwner && !blockedGm && leave.status === 'withdraw_pending' && (given || isHR || isExecutive);

                return (
                  <Card key={leave.id} className="rounded-3xl bg-white border border-slate-100 hover:border-[#8ae47e] shadow-none py-0 transition-colors group overflow-hidden">
                    <CardContent className="p-0">
                      <div className="p-5 sm:p-6 flex flex-col sm:flex-row items-start justify-between gap-5">
                        <div className="flex-1 min-w-0">
                          {/* Top row */}
                          <div className="flex items-center gap-2 flex-wrap mb-3">
                            <Badge className={cn('text-[11px] font-bold uppercase border px-2.5 py-0.5 rounded-full', cfg.color)}>
                              {cfg.label}
                            </Badge>
                            {leave.type === 'wfh' ? (
                              <Badge variant="outline" className="text-[11px] capitalize rounded-full bg-purple-500/10 text-purple-600 border-purple-500/20">
                                WFH
                              </Badge>
                            ) : leave.type === 'late_coming' ? (
                              <Badge variant="outline" className="text-[11px] font-semibold rounded-full bg-amber-500/10 text-amber-600 border-amber-500/30">
                                Late Coming Permission
                              </Badge>
                            ) : leave.type === 'early_exit' ? (
                              <Badge variant="outline" className="text-[11px] font-semibold rounded-full bg-indigo-500/10 text-indigo-600 border-indigo-500/30">
                                Early Exit Permission
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-[11px] capitalize rounded-full bg-background/50 backdrop-blur-sm">
                                {leave.type} Leave
                              </Badge>
                            )}
                            {leave.department && (
                              <Badge variant="outline" className="text-[11px] rounded-full bg-background/50 backdrop-blur-sm">{leave.department.name}</Badge>
                            )}
                            {leave.isHalfDay && (
                              <Badge variant="outline" className="text-[11px] bg-[#eaf6e6] text-[#256c1d] border-[#cfe9c9] rounded-full">
                                Half Day ({leave.halfDayType === 'first_half' ? '1st Half' : '2nd Half'})
                              </Badge>
                            )}
                          </div>

                          {/* Employee name */}
                          <div className="flex items-center gap-3 mb-2">
                            <div className="w-10 h-10 rounded-2xl bg-[#eaf6e6] flex items-center justify-center text-[#256c1d]">
                              <UserCircle2 className="w-5 h-5" />
                            </div>
                            <div>
                              <p className="font-bold text-base">
                                {leave.user?.name || 'Employee'}
                              </p>
                              {leave.user?.designation && (
                                <p className="text-muted-foreground text-xs">{leave.user.designation}</p>
                              )}
                            </div>
                          </div>

                          {/* Dates + reason */}
                          <div className="bg-[#f4f6f3] rounded-2xl p-4 mt-3">
                            <div className="flex items-center gap-2 text-xs font-medium text-foreground/80 mb-1.5">
                              <Clock className="w-3.5 h-3.5 text-muted-foreground" />
                              {new Date(leave.startDate).toDateString() === new Date(leave.endDate).toDateString() ? (
                                <span>{new Date(leave.startDate).toLocaleDateString('en-US', { dateStyle: 'medium' })}</span>
                              ) : (
                                <>
                                  <span>{new Date(leave.startDate).toLocaleDateString('en-US', { dateStyle: 'medium' })}</span>
                                  <span className="text-muted-foreground">→</span>
                                  <span>{new Date(leave.endDate).toLocaleDateString('en-US', { dateStyle: 'medium' })}</span>
                                </>
                              )}
                            </div>
                            <p className="text-sm text-muted-foreground leading-relaxed">
                              "{leave.reason}"
                            </p>
                          </div>

                          {/* Approvers */}
                          {(leave.deptApprover || leave.hrApprover) && (
                            <div className="flex items-center gap-2 mt-3 flex-wrap">
                              {leave.deptApprover && (
                                <div className="flex items-center gap-1.5 text-xs text-muted-foreground bg-[#f4f6f3] px-2.5 py-1 rounded-full">
                                  <UserCircle2 className="w-3 h-3 opacity-70" />
                                  <span>Dept: <span className="font-medium text-foreground/80">{leave.deptApprover.name}</span>{leave.deptApprover.designation ? ` (${leave.deptApprover.designation})` : ''}</span>
                                </div>
                              )}
                              {leave.hrApprover && (
                                <div className="flex items-center gap-1.5 text-xs text-muted-foreground bg-[#f4f6f3] px-2.5 py-1 rounded-full">
                                  <UserCircle2 className="w-3 h-3 opacity-70" />
                                  <span>Final: <span className="font-medium text-foreground/80">{leave.hrApprover.name}</span>{leave.hrApprover.designation ? ` (${leave.hrApprover.designation})` : ''}</span>
                                </div>
                              )}
                            </div>
                          )}

                          {/* Expandable remarks */}
                          {(leave.deptAdminRemarks || leave.hrRemarks) && (
                            <button
                              className="flex items-center gap-1.5 mt-2 text-xs font-medium text-[#256c1d] hover:bg-[#dff3da] transition-colors bg-[#eaf6e6] px-3 py-1.5 rounded-full"
                              onClick={() => setExpanded(isExpanded ? null : leave.id)}
                            >
                              {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                              {isExpanded ? 'Hide Review Remarks' : 'View Review Remarks'}
                            </button>
                          )}

                          {isExpanded && (
                            <div className="mt-3 space-y-3 text-sm bg-[#f4f6f3] p-4 rounded-2xl">
                              {leave.deptAdminRemarks && (
                                <div className="space-y-1">
                                  <div className="flex items-center gap-2">
                                    <span className="font-semibold text-foreground/80 text-xs uppercase tracking-wider">
                                      {leave.deptApprover?.designation || 'Dept Manager'}
                                    </span>
                                    {leave.deptApprover && (
                                      <span className="text-xs text-muted-foreground">— {leave.deptApprover.name}</span>
                                    )}
                                  </div>
                                  <p className="text-muted-foreground text-sm bg-white p-3 rounded-xl">{leave.deptAdminRemarks}</p>
                                </div>
                              )}
                              {leave.hrRemarks && (() => {
                                const hasWithdrawal = leave.hrRemarks.includes('Withdrawal Reason:');
                                let withdrawalReason: string | null = null;
                                let reviewerRemarks: string | null = leave.hrRemarks;

                                if (hasWithdrawal) {
                                  if (leave.hrRemarks.includes('\n')) {
                                    const lines = leave.hrRemarks.split('\n');
                                    const wLine = lines.find(l => l.startsWith('Withdrawal Reason:'));
                                    if (wLine) {
                                      withdrawalReason = wLine.replace(/^Withdrawal Reason:\s*/, '').trim();
                                      reviewerRemarks = lines.filter(l => !l.startsWith('Withdrawal Reason:')).join('\n').trim() || null;
                                    }
                                  } else {
                                    withdrawalReason = leave.hrRemarks.replace(/^Withdrawal Reason:\s*/, '').trim();
                                    reviewerRemarks = null;
                                  }
                                }

                                return (
                                  <>
                                    {withdrawalReason && (
                                      <div className="space-y-1">
                                        <div className="flex items-center gap-2">
                                          <span className="font-semibold text-orange-600 dark:text-orange-400 text-xs uppercase tracking-wider">Withdrawal Reason</span>
                                          {leave.user && (
                                            <span className="text-xs text-muted-foreground">— {leave.user.name}</span>
                                          )}
                                        </div>
                                        <p className="text-muted-foreground text-sm bg-orange-500/5 p-2 rounded-lg border border-orange-500/20 whitespace-pre-wrap">{withdrawalReason}</p>
                                      </div>
                                    )}

                                    {reviewerRemarks && (
                                      <div className="space-y-1">
                                        <div className="flex items-center gap-2">
                                          <span className="font-semibold text-foreground/80 text-xs uppercase tracking-wider">
                                            {leave.hrApprover?.designation || (
                                              leave.hrApprover?.role === 'ceo'
                                                ? 'CEO'
                                                : leave.hrApprover?.role === 'branch_manager'
                                                  ? 'Branch In Charge'
                                                  : leave.hrApprover?.role === 'general_manager'
                                                    ? 'General Manager'
                                                    : 'HR Admin'
                                            )}
                                          </span>
                                          {leave.hrApprover && (
                                            <span className="text-xs text-muted-foreground">— {leave.hrApprover.name}</span>
                                          )}
                                        </div>
                                        <p className="text-muted-foreground text-sm bg-white p-3 rounded-xl whitespace-pre-wrap">{reviewerRemarks}</p>
                                      </div>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                          )}
                        </div>

                        {/* Action buttons & Workflow */}
                        <div className="flex flex-col sm:items-end justify-between gap-6 shrink-0 w-full sm:w-auto">

                          <div className="flex sm:flex-col gap-2 w-full sm:w-auto">
                            {canDeptAct && (
                              <>
                                <Button size="sm" className="rounded-full h-9 px-4 bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold w-full sm:w-auto" onClick={() => openAction(leave, 'dept', 'approve')}>
                                  <CheckCircle className="w-4 h-4 mr-1.5" /> Approve
                                </Button>
                                <Button size="sm" variant="outline" className="rounded-full border-red-200 h-9 px-4 text-red-600 hover:bg-red-50 hover:text-red-700 w-full sm:w-auto" onClick={() => openAction(leave, 'dept', 'reject')}>
                                  <XCircle className="w-4 h-4 mr-1.5" /> Reject
                                </Button>
                              </>
                            )}
                            {canHRAct && (
                              <>
                                <Button size="sm" className="rounded-full h-9 px-4 bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold w-full sm:w-auto" onClick={() => openAction(leave, 'hr', 'approve')}>
                                  <CheckCircle className="w-4 h-4 mr-1.5" /> Final Approve
                                </Button>
                                <Button size="sm" variant="outline" className="rounded-full border-red-200 h-9 px-4 text-red-600 hover:bg-red-50 hover:text-red-700 w-full sm:w-auto" onClick={() => openAction(leave, 'hr', 'reject')}>
                                  <XCircle className="w-4 h-4 mr-1.5" /> Reject
                                </Button>
                              </>
                            )}
                            {canWithdrawAct && (
                              <>
                                <Button size="sm" className="rounded-full h-9 px-4 bg-orange-500 hover:bg-orange-600 text-white font-semibold w-full sm:w-auto" onClick={() => openAction(leave, 'hr', 'approve')}>
                                  <CheckCircle className="w-4 h-4 mr-1.5" /> Approve Withdrawal
                                </Button>
                                <Button size="sm" variant="outline" className="rounded-full border-red-200 h-9 px-4 text-red-600 hover:bg-red-50 hover:text-red-700 w-full sm:w-auto" onClick={() => openAction(leave, 'hr', 'reject')}>
                                  <XCircle className="w-4 h-4 mr-1.5" /> Reject Withdrawal
                                </Button>
                              </>
                            )}
                            {isOwner && ['pending', 'approved', 'dept_approved'].includes(leave.status) && (
                              <Button size="sm" variant="ghost" className="rounded-full h-9 px-4 text-red-500 hover:text-red-600 hover:bg-red-50 w-full sm:w-auto" onClick={() => openAction(leave, 'employee', 'withdraw')}>
                                <Trash2 className="w-4 h-4 mr-1.5" /> Withdraw Request
                              </Button>
                            )}
                          </div>

                          {/* Workflow progress bar */}
                          {(() => {
                            const hasDeptStep = Boolean(leave.departmentId || leave.department || leave.deptApprover || leave.deptAdminRemarks || leave.status === 'dept_approved');
                            const isWithdrawn = leave.status === 'withdrawn';
                            const isWithdrawPending = leave.status === 'withdraw_pending';
                            const isFinalApproved = ['approved', 'withdraw_pending', 'withdrawn'].includes(leave.status);
                            const finalApproverLabel = leave.hrApprover?.designation
                              ? (leave.hrApprover.designation === 'Branch In Charge' ? 'Branch In-Charge' : leave.hrApprover.designation.length > 15 ? leave.hrApprover.designation.slice(0, 13) + '..' : leave.hrApprover.designation)
                              : leave.hrApprover?.role === 'ceo'
                                ? 'CEO'
                                : leave.hrApprover?.role === 'branch_manager'
                                  ? 'Branch In-Charge'
                                  : leave.hrApprover?.role === 'general_manager'
                                    ? 'Gen. Manager'
                                    : 'HR Admin';

                            return (
                              <div className="flex items-center gap-2 text-[10px] text-muted-foreground w-full sm:w-auto justify-center sm:justify-end">
                                {/* 1. Submitted */}
                                <StepDot active={true} done={true} label="Submitted" />

                                {/* 2. Dept Manager Step */}
                                {hasDeptStep && (
                                  <>
                                    <div className={cn('w-8 sm:w-6 h-[2px] rounded-full', 'bg-primary')} />
                                    <StepDot
                                      active={leave.status === 'pending'}
                                      done={['dept_approved', 'approved', 'withdraw_pending', 'withdrawn'].includes(leave.status)}
                                      rejected={leave.status === 'rejected' && !!leave.deptAdminRemarks && !leave.hrRemarks}
                                      label={leave.deptApprover?.designation || (leave.department?.name ? `${leave.department.name} Manager` : "Dept Manager")}
                                    />
                                  </>
                                )}

                                {/* 3. Final Approver Step (Branch In-Charge / HR / CEO) */}
                                <div className={cn(
                                  'w-8 sm:w-6 h-[2px] rounded-full',
                                  hasDeptStep
                                    ? (['dept_approved', 'approved', 'withdraw_pending', 'withdrawn'].includes(leave.status) ? 'bg-primary' : 'bg-muted')
                                    : (isFinalApproved || (leave.status === 'rejected' && !!leave.hrRemarks) ? 'bg-primary' : 'bg-muted')
                                )} />
                                <StepDot
                                  active={hasDeptStep ? leave.status === 'dept_approved' : (leave.status === 'pending')}
                                  done={isFinalApproved}
                                  rejected={leave.status === 'rejected' && !!leave.hrRemarks}
                                  label={finalApproverLabel}
                                />

                                {/* 4. Withdrawn Step (If the leave was cancelled/withdrawn) */}
                                {(isWithdrawn || isWithdrawPending) && (
                                  <>
                                    <div className={cn('w-8 sm:w-6 h-[2px] rounded-full', isWithdrawn ? 'bg-orange-500' : 'bg-muted')} />
                                    <StepDot
                                      active={isWithdrawPending}
                                      done={isWithdrawn}
                                      withdrawn={isWithdrawn}
                                      label={isWithdrawn ? "Withdrawn" : "Withdrawal"}
                                    />
                                  </>
                                )}
                              </div>
                            );
                          })()}

                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Create Leave / Permission Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md wizard-form border-0 rounded-[2rem] overflow-hidden p-0 bg-white" style={{ fontFamily: "Urbanist, ui-sans-serif, system-ui, sans-serif" }}>
          <div className="bg-[#f4f6f3] p-6 border-b border-slate-100 flex items-center gap-3">
            <div className="w-11 h-11 bg-white rounded-2xl text-[#256c1d] flex items-center justify-center">
              <CalendarPlus className="w-5 h-5" />
            </div>
            <div>
              <DialogTitle className="text-xl font-semibold tracking-tight">
                {(form.type === 'late_coming' || form.type === 'early_exit') ? 'Request Permission' : 'Submit Leave Request'}
              </DialogTitle>
              <p className="text-sm text-muted-foreground mt-0.5">
                {(form.type === 'late_coming' || form.type === 'early_exit')
                  ? 'Fill out the details below to request attendance permission.'
                  : 'Fill out the details below to request time off.'}
              </p>
            </div>
          </div>

          <form onSubmit={handleCreate} className="p-6 space-y-5">
            <div className="space-y-2">
              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Request Type</Label>
              <Select
                value={form.type}
                onValueChange={v => setForm(f => ({
                  ...f,
                  type: v,
                  isHalfDay: (v === 'late_coming' || v === 'early_exit') ? false : f.isHalfDay,
                  endDate: (v === 'late_coming' || v === 'early_exit') ? f.startDate : f.endDate
                }))}
              >
                <SelectTrigger className="rounded-xl h-11"><SelectValue /></SelectTrigger>
                <SelectContent className="rounded-xl">
                  <SelectItem value="sick" disabled={empty('sick')}>Sick Leave {empty('sick') ? '(Empty)' : ''}</SelectItem>
                  <SelectItem value="casual" disabled={empty('casual')}>Casual Leave {empty('casual') ? '(Empty)' : ''}</SelectItem>
                  <SelectItem value="earned" disabled={empty('earned')}>Earned Leave {empty('earned') ? '(Empty)' : ''}</SelectItem>
                  <SelectItem value="wfh">Work From Home {balances?.wfh?.available <= 0 ? '(Penalty applies)' : ''}</SelectItem>
                  <SelectItem value="unpaid">Unpaid Leave</SelectItem>
                  <SelectItem value="late_coming">Late Coming (Permission)</SelectItem>
                  <SelectItem value="early_exit">Early Exit (Permission)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {(form.type === 'late_coming' || form.type === 'early_exit') ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div className="space-y-2">
                  <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Date</Label>
                  <Input
                    type="date"
                    className="rounded-xl h-11"
                    value={form.startDate}
                    onChange={e => setForm(f => ({ ...f, startDate: e.target.value, endDate: e.target.value }))}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    {form.type === 'late_coming' ? 'Expected In-Time' : 'Expected Exit-Time'}
                  </Label>
                  <Input
                    type="time"
                    className="rounded-xl h-11"
                    value={form.permissionTime}
                    onChange={e => setForm(f => ({ ...f, permissionTime: e.target.value }))}
                    required
                  />
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Start Date</Label>
                    <Input type="date" className="rounded-xl h-11" value={form.startDate} onChange={e => setForm(f => ({ ...f, startDate: e.target.value, endDate: f.isHalfDay ? e.target.value : f.endDate }))} required />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">End Date</Label>
                    <Input type="date" className="rounded-xl h-11" value={form.endDate} onChange={e => setForm(f => ({ ...f, endDate: e.target.value }))} required disabled={form.isHalfDay} />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 bg-muted/30 p-4 rounded-2xl border border-border/40">
                  <div className="flex items-center space-x-3">
                    <Switch
                      id="isHalfDay"
                      checked={form.isHalfDay}
                      onCheckedChange={(checked) => {
                        setForm(f => ({
                          ...f,
                          isHalfDay: checked,
                          endDate: checked ? f.startDate : f.endDate
                        }));
                      }}
                    />
                    <Label htmlFor="isHalfDay" className="cursor-pointer font-semibold">Half Day Leave?</Label>
                  </div>

                  {form.isHalfDay && (
                    <div className="space-y-2">
                      <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Which Half?</Label>
                      <Select value={form.halfDayType} onValueChange={v => setForm(f => ({ ...f, halfDayType: v }))}>
                        <SelectTrigger className="rounded-xl h-10"><SelectValue /></SelectTrigger>
                        <SelectContent className="rounded-xl">
                          <SelectItem value="first_half">First Half</SelectItem>
                          <SelectItem value="second_half">Second Half</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>
              </>
            )}

            {preview && (preview.split || preview.notes.length > 0) && (
              <div className={`rounded-2xl border p-4 text-sm space-y-1 ${preview.converted || preview.notes.some(n => n.includes('only be used')) ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-[#eaf6e6] border-[#cfe9c9] text-[#256c1d]'}`}>
                {preview.split && (
                  <div className="font-semibold">
                    {preview.days} day{preview.days === 1 ? '' : 's'}: {preview.split.fromCarryForward} from carry-forward, {preview.split.fromQuota} from your {preview.finalType} quota
                    <span className="font-normal"> ({preview.split.quotaLeft} left in the quota before this request)</span>
                  </div>
                )}
                {preview.notes.map((n, i) => <div key={i}>{n}</div>)}
              </div>
            )}

            <div className="space-y-2">
              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Reason</Label>
              <Textarea
                className="rounded-xl resize-none"
                value={form.reason}
                onChange={e => setForm(f => ({ ...f, reason: e.target.value }))}
                placeholder={(form.type === 'late_coming' || form.type === 'early_exit') ? "Explain reason for late coming / early departure in detail..." : "Explain the reason for your leave in detail..."}
                rows={3}
                required
              />
            </div>
            <div className="pt-2 flex justify-end gap-2">
              <Button type="button" variant="ghost" className="rounded-full h-11 px-6" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit" className="rounded-full h-11 px-7 bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold" disabled={submitting}>
                {submitting ? 'Submitting...' : (form.type === 'late_coming' || form.type === 'early_exit') ? 'Submit Permission' : 'Submit Request'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Approve/Reject Action Dialog */}
      <Dialog open={actionDialog} onOpenChange={setActionDialog}>
        <DialogContent className="max-w-md wizard-form border-0 rounded-[2rem] overflow-hidden p-0 bg-white" style={{ fontFamily: "Urbanist, ui-sans-serif, system-ui, sans-serif" }}>
          <div className={cn("p-6 border-b flex items-center gap-3", actionMode === 'approve' ? 'bg-green-500/10 border-green-500/10 text-green-700' : actionMode === 'withdraw' ? 'bg-orange-500/10 border-orange-500/10 text-orange-700' : 'bg-red-500/10 border-red-500/10 text-red-700')}>
            <div className={cn("p-2.5 rounded-2xl", actionMode === 'approve' ? 'bg-green-500/20' : actionMode === 'withdraw' ? 'bg-orange-500/20' : 'bg-red-500/20')}>
              {actionMode === 'withdraw' ? <Trash2 className="w-5 h-5" /> : <ShieldAlert className="w-5 h-5" />}
            </div>
            <div>
              <DialogTitle className="text-xl font-semibold tracking-tight">
                {actionMode === 'approve' ? 'Approve' : actionMode === 'withdraw' ? 'Withdraw' : 'Reject'} Request
              </DialogTitle>
              <p className="text-sm opacity-80 mt-0.5">
                ({actionType === 'dept' ? 'Department' : actionType === 'hr' ? 'HR' : 'Employee'} Review)
              </p>
            </div>
          </div>

          <div className="p-6 space-y-5">
            {actionLeave && (
              <div className="p-4 rounded-2xl bg-muted/40 border border-border/40 text-sm space-y-2">
                <p className="font-bold text-base flex items-center gap-2">
                  <UserCircle2 className="w-4 h-4 text-muted-foreground" />
                  {actionLeave.user?.name || 'Employee'}
                </p>
                <div className="flex items-center gap-2 flex-wrap text-xs font-medium">
                  <Badge variant="outline" className="capitalize bg-background rounded-full px-2">
                    {actionLeave.type === 'late_coming'
                      ? 'Late Coming Permission'
                      : actionLeave.type === 'early_exit'
                        ? 'Early Exit Permission'
                        : `${actionLeave.type} leave`}
                  </Badge>
                  <span className="text-muted-foreground">
                    {new Date(actionLeave.startDate).toDateString() === new Date(actionLeave.endDate).toDateString()
                      ? new Date(actionLeave.startDate).toLocaleDateString()
                      : `${new Date(actionLeave.startDate).toLocaleDateString()} → ${new Date(actionLeave.endDate).toLocaleDateString()}`}
                  </span>
                </div>
                <p className="text-muted-foreground text-sm italic mt-2">"{actionLeave.reason}"</p>
              </div>
            )}
            <div className="space-y-2">
              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                {actionMode === 'reject' ? 'Rejection Reason' : 'Remarks'}{' '}
                {actionMode === 'reject' && <span className="text-destructive">*</span>}
              </Label>
              <Textarea
                className="rounded-xl resize-none focus-visible:ring-1"
                value={remarks}
                onChange={e => setRemarks(e.target.value)}
                placeholder={actionMode === 'reject' ? 'Explain why this leave is being rejected...' : 'Optional review remarks...'}
                rows={3}
              />
            </div>
            <div className="pt-2 flex justify-end gap-2">
              <Button variant="ghost" className="rounded-full h-11 px-6" onClick={() => setActionDialog(false)} disabled={actionSubmitting}>Cancel</Button>
              <Button
                onClick={handleAction}
                disabled={actionSubmitting || (actionMode === 'withdraw' && !remarks.trim())}
                className={cn("rounded-full h-11 px-7 font-semibold", actionMode === 'approve' ? 'bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14]' : actionMode === 'withdraw' ? 'bg-orange-500 hover:bg-orange-600 text-white' : 'bg-red-600 hover:bg-red-700 text-white')}
              >
                {actionSubmitting ? 'Processing...' : actionMode === 'approve' ? 'Confirm Approval' : actionMode === 'withdraw' ? 'Submit Withdrawal' : 'Confirm Rejection'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Dialog */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="max-w-sm wizard-form border-0 rounded-[2rem] overflow-hidden p-0 bg-white" style={{ fontFamily: "Urbanist, ui-sans-serif, system-ui, sans-serif" }}>
          <div className="bg-red-500/10 p-6 border-b border-red-500/10 flex items-center gap-3">
            <div className="p-2.5 bg-red-500/20 rounded-2xl text-red-600">
              <Trash2 className="w-5 h-5" />
            </div>
            <div>
              <DialogTitle className="text-xl text-red-600">Withdraw Request</DialogTitle>
            </div>
          </div>
          <div className="p-6">
            <p className="text-sm text-muted-foreground leading-relaxed mb-6">Are you sure you want to withdraw this leave request? This action cannot be undone.</p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" className="rounded-full h-11 px-6" onClick={() => setDeleteOpen(false)}>Cancel</Button>
              <Button variant="destructive" className="rounded-full h-11 px-7" onClick={handleDelete}>Withdraw</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function StepDot({ active, done, rejected, withdrawn, label }: { active: boolean; done: boolean; rejected?: boolean; withdrawn?: boolean; label: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className={cn(
        'w-6 h-6 rounded-full flex items-center justify-center transition-all duration-300',
        withdrawn ? 'bg-orange-500 text-white shadow-md shadow-orange-500/30' :
          done ? 'bg-green-500 text-white shadow-md shadow-green-500/30' :
            rejected ? 'bg-red-500 text-white shadow-md shadow-red-500/30' :
              active ? 'bg-primary text-white shadow-md shadow-primary/30 ring-4 ring-primary/20' :
                'bg-muted border border-border text-muted-foreground'
      )}>
        {withdrawn && <RotateCcw className="w-3.5 h-3.5" />}
        {done && !withdrawn && <CheckCircle className="w-3.5 h-3.5" />}
        {rejected && !withdrawn && <XCircle className="w-3.5 h-3.5" />}
        {active && !done && !rejected && !withdrawn && <div className="w-2 h-2 rounded-full bg-white animate-pulse" />}
        {!active && !done && !rejected && !withdrawn && <div className="w-1.5 h-1.5 rounded-full bg-muted-foreground/30" />}
      </div>
      <span className={cn(
        "text-[10px] font-bold whitespace-nowrap transition-colors tracking-wide",
        withdrawn ? "text-orange-600 dark:text-orange-400" :
          done ? "text-green-600 dark:text-green-500" :
            rejected ? "text-red-600 dark:text-red-500" :
              active ? "text-primary" :
                "text-muted-foreground"
      )}>
        {label}
      </span>
    </div>
  );
}
