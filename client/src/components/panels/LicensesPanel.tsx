import { useState, useEffect, useMemo } from 'react';
import { 
  Receipt, 
  Building2, 
  Users, 
  School, 
  Search, 
  FileText, 
  Printer, 
  Sliders, 
  TrendingUp, 
  Check, 
  X,
  Calendar,
  CheckCircle2,
  RefreshCw,
  Eye,
  Info,
  UserCheck,
  Download,
  History,
  Loader2,
  Globe2,
  Trash2
} from 'lucide-react';
import html2pdf from 'html2pdf.js';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { toast } from 'sonner';
import api from '@/lib/api';

import { CS, numLocale } from '@/lib/currency';
export interface MonthEnrollmentItem {
  id: string;
  studentName: string;
  studentEmail: string;
  studentPhone: string;
  enrollmentNumber: string;
  programName: string;
  studyCenterId?: string | null;
  studyCenterName?: string | null;
  isPartnerEnrollment: boolean;
  enrollmentType: 'Academic Partner' | 'Direct Admission';
  enrolledAt: string;
  status: string;
  source: 'enrollment' | 'student';
}

export interface GeneratedBillItem {
  id: string;
  billNo: string;
  organizationId: string;
  organizationName: string;
  organizationEmail?: string;
  organizationPhone?: string;
  organizationAddress?: string;
  billingMonth: string; // e.g. "2026-10"
  billingMonthLabel: string; // e.g. "October 2026"
  billingCycleLabel?: string;
  billingCycleStart?: string;
  billingCycleEnd?: string;
  generatedAt: string;
  status: 'paid' | 'unpaid';
  studentCount: number;
  partnerStudentCount?: number;
  directStudentCount?: number;
  studyAbroadStudentCount?: number;
  totalStudentCount?: number;
  enrollments?: MonthEnrollmentItem[];
  academicPartner: {
    enabled: boolean;
    basePrice: number;
    perEnrollmentFee: number;
    studentCount?: number;
    enrollmentTotal: number;
    subtotal: number;
  };
  directEnrollment?: {
    perEnrollmentFee: number;
    studentCount: number;
    enrollmentTotal: number;
    subtotal: number;
  };
  academicCenter: {
    enabled: boolean;
    basePrice: number;
    subtotal: number;
  };
  studyAbroad?: {
    enabled: boolean;
    basePrice: number;
    perEnrollmentFee: number;
    studentCount: number;
    enrollmentTotal: number;
    subtotal: number;
  };
  totalAmount: number;
}

export interface OrganizationPlanItem {
  id: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  logo?: string | null;
  status: string;
  licenseId?: string | null;
  license?: {
    id: string;
    name: string;
    tag?: string | null;
    price: number;
    perEnrollmentFee: number;
    features: string[];
    status: string;
  } | null;
  metadata?: {
    planConfig?: {
      planName?: string;
      academicPartnerBasePrice?: number;
      academicPartnerPerEnrollmentFee?: number;
      directPerEnrollmentFee?: number;
      academicCenterBasePrice?: number;
      studyAbroadBasePrice?: number;
      studyAbroadPerEnrollmentFee?: number;
      features?: string[];
      status?: string;
    };
    billingConfig?: {
      academicPartnerBasePrice?: number;
      academicPartnerPerEnrollmentFee?: number;
      directPerEnrollmentFee?: number;
      academicCenterBasePrice?: number;
      studyAbroadBasePrice?: number;
      studyAbroadPerEnrollmentFee?: number;
      features?: string[];
    };
    billHistory?: GeneratedBillItem[];
    [key: string]: any;
  } | null;
  selectedMonth?: string;
  monthEnrollmentCount?: number;
  monthPartnerEnrollmentCount?: number;
  monthDirectEnrollmentCount?: number;
  monthStudyAbroadEnrollmentCount?: number;
  monthTotalEnrollmentCount?: number;
  _count?: {
    students?: number;
    enrollments?: number;
    users?: number;
    academicCenters?: number;
    studyCenters?: number;
  };
}

// Generate Month Options (Past 12 months, current, next 2)
const generateMonthOptions = () => {
  const options = [];
  const now = new Date();
  for (let i = -11; i <= 2; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const value = `${yyyy}-${mm}`;
    const label = d.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    options.push({ value, label });
  }
  return options;
};

export function LicensesPanel() {
  const [activeTab, setActiveTab] = useState<'current' | 'history'>('current');
  const [organizations, setOrganizations] = useState<OrganizationPlanItem[]>([]);
  const [billHistory, setBillHistory] = useState<GeneratedBillItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [generateOrgId, setGenerateOrgId] = useState<string | null>(null);
  const [monthlyCounts, setMonthlyCounts] = useState<{ month: string; label: string; partner: number; direct: number; studyAbroad: number; total: number }[]>([]);
  const [monthlyCountsLoading, setMonthlyCountsLoading] = useState(false);

  useEffect(() => {
    if (!generateOrgId) { setMonthlyCounts([]); return; }
    let cancelled = false;
    setMonthlyCountsLoading(true);
    api.get(`/organizations/${generateOrgId}/monthly-student-counts?months=12`)
      .then(res => { if (!cancelled) setMonthlyCounts(res.data.data || []); })
      .catch(() => { if (!cancelled) toast.error('Failed to load monthly student counts'); })
      .finally(() => { if (!cancelled) setMonthlyCountsLoading(false); });
    return () => { cancelled = true; };
  }, [generateOrgId]);

  // Month selection for billing cycle (Defaults to current YYYY-MM)
  const now = new Date();
  const currentMonthValue = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthValue);
  const monthOptions = useMemo(() => generateMonthOptions(), []);

  const selectedMonthLabel = useMemo(() => {
    return monthOptions.find(m => m.value === selectedMonth)?.label || selectedMonth;
  }, [selectedMonth, monthOptions]);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [featureFilter, setFeatureFilter] = useState<string>('all');
  const [historyMonthFilter, setHistoryMonthFilter] = useState<string>('all');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<string>('all');

  // Configure Plan Dialog State
  const [configDialogOpen, setConfigDialogOpen] = useState(false);
  const [selectedOrg, setSelectedOrg] = useState<OrganizationPlanItem | null>(null);
  const [planForm, setPlanForm] = useState({
    planName: '',
    academic_partners: true,
    academicPartnerBasePrice: '0',
    academicPartnerPerEnrollmentFee: '0',
    directPerEnrollmentFee: '0',
    academic_centers: true,
    academicCenterBasePrice: '0',
    study_abroad_partners: false,
    studyAbroadBasePrice: '0',
    studyAbroadPerEnrollmentFee: '0',
  });

  // Statement / Invoice Dialog State
  const [statementDialogOpen, setStatementDialogOpen] = useState(false);
  const [statementData, setStatementData] = useState<{
    orgName: string;
    orgEmail: string;
    orgPhone: string;
    orgAddress: string;
    invoiceNo: string;
    billingMonthLabel: string;
    billingCycleLabel?: string;
    generatedAt: string;
    partnerEnabled: boolean;
    partnerBase: number;
    partnerPerEnrollment: number;
    partnerEnrollmentTotal: number;
    partnerSubtotal: number;
    directPerEnrollment: number;
    directEnrollmentTotal: number;
    centerEnabled: boolean;
    centerBase: number;
    centerSubtotal: number;
    studyAbroadEnabled: boolean;
    studyAbroadBase: number;
    studyAbroadPerEnrollment: number;
    studyAbroadStudentCount: number;
    studyAbroadSubtotal: number;
    studentCount: number;
    partnerStudentCount: number;
    directStudentCount: number;
    totalStudentCount: number;
    totalAmount: number;
    status: 'paid' | 'unpaid';
    enrollments?: MonthEnrollmentItem[];
  } | null>(null);

  // Month Enrollments Dialog State
  const [enrollmentsDialogOpen, setEnrollmentsDialogOpen] = useState(false);
  const [enrollmentsLoading, setEnrollmentsLoading] = useState(false);
  const [enrollmentsSearch, setEnrollmentsSearch] = useState('');
  const [enrollmentsTypeFilter, setEnrollmentsTypeFilter] = useState<'all' | 'partner' | 'direct'>('all');
  const [activeOrgEnrollments, setActiveOrgEnrollments] = useState<{
    org: OrganizationPlanItem;
    month: string;
    monthLabel: string;
    partnerCount: number;
    directCount: number;
    list: MonthEnrollmentItem[];
  } | null>(null);

  useEffect(() => {
    fetchData(selectedMonth);
  }, [selectedMonth]);

  const fetchData = async (targetMonth = selectedMonth) => {
    setLoading(true);
    try {
      const [orgsRes, historyRes] = await Promise.all([
        api.get(`/organizations?month=${targetMonth}`),
        api.get('/organizations/bills/history'),
      ]);
      setOrganizations(orgsRes.data.data || []);
      setBillHistory(historyRes.data.data || []);
    } catch (err) {
      console.error('Failed to fetch billing data:', err);
      toast.error('Failed to load organization plans & bill history');
    } finally {
      setLoading(false);
    }
  };

  // Extract organization plan details for the selected billing month
  const getOrgPlanDetails = (org: OrganizationPlanItem) => {
    const planConfig = org.metadata?.planConfig || {};
    const billingConfig = org.metadata?.billingConfig || {};

    const planName = planConfig.planName || org.license?.name || `${org.name} Plan`;

    const features = Array.isArray(planConfig.features) 
      ? planConfig.features 
      : (Array.isArray(billingConfig.features) ? billingConfig.features : (Array.isArray(org.license?.features) ? org.license.features : ['academic_partners', 'academic_centers']));

    const hasAcademicPartners = features.includes('academic_partners');
    const hasAcademicCenters = features.includes('academic_centers');
    // Opt-in: only enabled when Superadmin switches it on (never part of the default feature set).
    const hasStudyAbroad = features.includes('study_abroad_partners');

    // Academic Partner: Base value + Per enrollment value
    const academicPartnerBasePrice = planConfig.academicPartnerBasePrice !== undefined
      ? Number(planConfig.academicPartnerBasePrice)
      : (billingConfig.academicPartnerBasePrice !== undefined ? Number(billingConfig.academicPartnerBasePrice) : 0);

    const academicPartnerPerEnrollmentFee = planConfig.academicPartnerPerEnrollmentFee !== undefined 
      ? Number(planConfig.academicPartnerPerEnrollmentFee) 
      : (billingConfig.academicPartnerPerEnrollmentFee !== undefined 
          ? Number(billingConfig.academicPartnerPerEnrollmentFee) 
          : Number(org.license?.perEnrollmentFee || 0));

    // Direct Admissions: Per enrollment value
    const directPerEnrollmentFee = planConfig.directPerEnrollmentFee !== undefined
      ? Number(planConfig.directPerEnrollmentFee)
      : (billingConfig.directPerEnrollmentFee !== undefined ? Number(billingConfig.directPerEnrollmentFee) : 0);

    // Academic Center: Base value
    const academicCenterBasePrice = planConfig.academicCenterBasePrice !== undefined
      ? Number(planConfig.academicCenterBasePrice)
      : (billingConfig.academicCenterBasePrice !== undefined ? Number(billingConfig.academicCenterBasePrice) : 0);

    // Study Abroad Partner: Base value + Per study-abroad enrollment value
    const studyAbroadBasePrice = Number(planConfig.studyAbroadBasePrice ?? billingConfig.studyAbroadBasePrice ?? 0);
    const studyAbroadPerEnrollmentFee = Number(planConfig.studyAbroadPerEnrollmentFee ?? billingConfig.studyAbroadPerEnrollmentFee ?? 0);

    // Check if bill for selected month has already been generated
    const orgHistory = org.metadata?.billHistory || [];
    const generatedBillForSelectedMonth = orgHistory.find(b => b.billingMonth === selectedMonth);

    // Always show actual month's enrollment counts (current month by default, or the selected month)
    const partnerStudentCount = org.monthPartnerEnrollmentCount !== undefined 
      ? org.monthPartnerEnrollmentCount 
      : (generatedBillForSelectedMonth 
          ? (generatedBillForSelectedMonth.partnerStudentCount ?? (generatedBillForSelectedMonth.academicPartner?.studentCount ?? generatedBillForSelectedMonth.studentCount))
          : 0);

    const directStudentCount = org.monthDirectEnrollmentCount !== undefined
      ? org.monthDirectEnrollmentCount
      : (generatedBillForSelectedMonth
          ? (generatedBillForSelectedMonth.directStudentCount ?? (generatedBillForSelectedMonth.directEnrollment?.studentCount ?? 0))
          : 0);

    const studyAbroadStudentCount = org.monthStudyAbroadEnrollmentCount !== undefined
      ? org.monthStudyAbroadEnrollmentCount
      : (generatedBillForSelectedMonth ? (generatedBillForSelectedMonth.studyAbroadStudentCount ?? 0) : 0);

    const totalStudentCount = org.monthTotalEnrollmentCount !== undefined
      ? org.monthTotalEnrollmentCount
      : (partnerStudentCount + directStudentCount + studyAbroadStudentCount);

    // Calculations
    const partnerEnrollmentTotal = partnerStudentCount * academicPartnerPerEnrollmentFee;
    const effectivePartnerTotal = hasAcademicPartners ? (academicPartnerBasePrice + partnerEnrollmentTotal) : 0;
    const directEnrollmentTotal = directStudentCount * directPerEnrollmentFee;
    const effectiveCenterTotal = hasAcademicCenters ? academicCenterBasePrice : 0;
    const effectiveStudyAbroadTotal = hasStudyAbroad ? (studyAbroadBasePrice + studyAbroadStudentCount * studyAbroadPerEnrollmentFee) : 0;
    const totalBill = effectivePartnerTotal + directEnrollmentTotal + effectiveCenterTotal + effectiveStudyAbroadTotal;

    return {
      planName,
      academicPartnerBasePrice,
      academicPartnerPerEnrollmentFee,
      directPerEnrollmentFee,
      academicCenterBasePrice,
      hasAcademicPartners,
      hasAcademicCenters,
      hasStudyAbroad,
      studyAbroadBasePrice,
      studyAbroadPerEnrollmentFee,
      studyAbroadStudentCount,
      effectiveStudyAbroadTotal,
      studentCount: totalStudentCount,
      partnerStudentCount,
      directStudentCount,
      totalStudentCount,
      partnerEnrollmentTotal,
      directEnrollmentTotal,
      effectivePartnerTotal,
      effectiveCenterTotal,
      totalBill,
      generatedBillForSelectedMonth,
    };
  };

  // Open Configure Plan Dialog
  const handleOpenConfigure = (org: OrganizationPlanItem) => {
    setSelectedOrg(org);
    const details = getOrgPlanDetails(org);
    setPlanForm({
      planName: details.planName,
      academic_partners: details.hasAcademicPartners,
      academicPartnerBasePrice: details.academicPartnerBasePrice.toString(),
      academicPartnerPerEnrollmentFee: details.academicPartnerPerEnrollmentFee.toString(),
      directPerEnrollmentFee: details.directPerEnrollmentFee.toString(),
      academic_centers: details.hasAcademicCenters,
      academicCenterBasePrice: details.academicCenterBasePrice.toString(),
      study_abroad_partners: details.hasStudyAbroad,
      studyAbroadBasePrice: details.studyAbroadBasePrice.toString(),
      studyAbroadPerEnrollmentFee: details.studyAbroadPerEnrollmentFee.toString(),
    });
    setConfigDialogOpen(true);
  };

  // Save Plan specifically for this Organization
  const handleSaveOrgPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrg) return;

    const features: string[] = [];
    if (planForm.academic_partners) features.push('academic_partners');
    if (planForm.academic_centers) features.push('academic_centers');
    if (planForm.study_abroad_partners) features.push('study_abroad_partners');

    const payload = {
      planName: planForm.planName.trim() || `${selectedOrg.name} Plan`,
      academicPartnerBasePrice: Number(planForm.academicPartnerBasePrice || 0),
      academicPartnerPerEnrollmentFee: Number(planForm.academicPartnerPerEnrollmentFee || 0),
      directPerEnrollmentFee: Number(planForm.directPerEnrollmentFee || 0),
      academicCenterBasePrice: Number(planForm.academicCenterBasePrice || 0),
      studyAbroadBasePrice: Number(planForm.studyAbroadBasePrice || 0),
      studyAbroadPerEnrollmentFee: Number(planForm.studyAbroadPerEnrollmentFee || 0),
      features,
    };

    try {
      await api.put(`/organizations/${selectedOrg.id}/license`, payload);
      toast.success(`Plan and pricing updated for ${selectedOrg.name}`);
      setConfigDialogOpen(false);
      fetchData(selectedMonth);
    } catch (err: unknown) {
      toast.error((err as { response?: { data?: { message?: string } } }).response?.data?.message || 'Failed to update organization plan');
    }
  };

  // Open Month Enrollments Dialog
  const handleOpenMonthEnrollments = async (org: OrganizationPlanItem) => {
    setActiveOrgEnrollments({
      org,
      month: selectedMonth,
      monthLabel: selectedMonthLabel,
      partnerCount: 0,
      directCount: 0,
      list: [],
    });
    setEnrollmentsDialogOpen(true);
    setEnrollmentsLoading(true);
    setEnrollmentsSearch('');
    setEnrollmentsTypeFilter('all');

    try {
      const res = await api.get(`/organizations/${org.id}/month-enrollments?month=${selectedMonth}`);
      const rawList: MonthEnrollmentItem[] = res.data.data || [];
      const partnerCount = res.data.partnerCount ?? rawList.filter(e => e.isPartnerEnrollment).length;
      const directCount = res.data.directCount ?? rawList.filter(e => !e.isPartnerEnrollment).length;

      setActiveOrgEnrollments({
        org,
        month: selectedMonth,
        monthLabel: res.data.billingMonthLabel || selectedMonthLabel,
        partnerCount,
        directCount,
        list: rawList,
      });
    } catch (err) {
      console.error('Failed to load month enrollments:', err);
      toast.error('Failed to load enrollments for this month');
    } finally {
      setEnrollmentsLoading(false);
    }
  };

  // Generate Bill for Selected Month
  const handleGenerateBill = async (org: OrganizationPlanItem) => {
    setGeneratingId(org.id);
    try {
      const res = await api.post(`/organizations/${org.id}/generate-bill`, {
        billingMonth: selectedMonth,
      });
      const generatedBill: GeneratedBillItem = res.data.data;
      toast.success(`Bill generated for ${org.name} (${selectedMonthLabel})!`);

      // Open Statement Dialog for this bill
      handleViewStatementFromBill(generatedBill, org);
      fetchData(selectedMonth);
    } catch (err: unknown) {
      toast.error((err as { response?: { data?: { message?: string } } }).response?.data?.message || 'Failed to generate bill');
    } finally {
      setGeneratingId(null);
    }
  };

  // Update Status of a historical bill
  const handleToggleBillStatus = async (bill: GeneratedBillItem) => {
    const nextStatus = bill.status === 'paid' ? 'unpaid' : 'paid';
    try {
      await api.patch(`/organizations/${bill.organizationId}/bills/${bill.id}/status`, {
        status: nextStatus,
      });
      toast.success(`Bill ${bill.billNo} marked as ${nextStatus.toUpperCase()}`);
      fetchData(selectedMonth);
    } catch (err) {
      console.error('Failed to update bill status:', err);
      toast.error('Failed to update status');
    }
  };

  // Permanently remove a generated bill from an organization's history
  const handleDeleteBill = async (bill: GeneratedBillItem) => {
    if (!window.confirm(`Delete bill ${bill.billNo} for ${bill.organizationName || 'this organization'}? This cannot be undone.`)) return;
    try {
      await api.delete(`/organizations/${bill.organizationId}/bills/${bill.id}`);
      toast.success(`Bill ${bill.billNo} deleted`);
      fetchData(selectedMonth);
    } catch (err) {
      console.error('Failed to delete bill:', err);
      toast.error((err as { response?: { data?: { message?: string } } }).response?.data?.message || 'Failed to delete bill');
    }
  };

  // View Statement from Organization (Live preview or latest bill)
  const handleViewStatementFromOrg = async (org: OrganizationPlanItem) => {
    const details = getOrgPlanDetails(org);
    const existingBill = details.generatedBillForSelectedMonth;

    if (existingBill) {
      handleViewStatementFromBill(existingBill, org);
      return;
    }

    let enrollments: MonthEnrollmentItem[] = [];
    let partnerCount = details.partnerStudentCount;
    let directCount = details.directStudentCount;
    let studyAbroadCount = details.studyAbroadStudentCount;

    try {
      const res = await api.get(`/organizations/${org.id}/month-enrollments?month=${selectedMonth}`);
      enrollments = res.data.data || [];
      partnerCount = res.data.partnerCount ?? enrollments.filter(e => e.isPartnerEnrollment).length;
      studyAbroadCount = details.hasStudyAbroad ? (res.data.studyAbroadCount ?? 0) : 0;
      directCount = details.hasStudyAbroad
        ? (res.data.directCount ?? enrollments.filter(e => !e.isPartnerEnrollment).length)
        : enrollments.filter(e => !e.isPartnerEnrollment).length;
    } catch (err) {
      console.warn('Failed to load month enrollments for preview:', err);
    }

    const partnerTotal = partnerCount * details.academicPartnerPerEnrollmentFee;
    const directTotal = directCount * details.directPerEnrollmentFee;

    setStatementData({
      orgName: org.name,
      orgEmail: org.email,
      orgPhone: org.phone,
      orgAddress: org.address,
      invoiceNo: `PREVIEW-${selectedMonth.replace('-', '')}-${org.id.slice(0, 4).toUpperCase()}`,
      billingMonthLabel: selectedMonthLabel,
      billingCycleLabel: (res?.data?.billingCycleLabel) || '',
      generatedAt: new Date().toLocaleDateString(),
      partnerEnabled: details.hasAcademicPartners,
      partnerBase: details.academicPartnerBasePrice,
      partnerPerEnrollment: details.academicPartnerPerEnrollmentFee,
      partnerEnrollmentTotal: partnerTotal,
      partnerSubtotal: details.effectivePartnerTotal,
      directPerEnrollment: details.directPerEnrollmentFee,
      directEnrollmentTotal: directTotal,
      centerEnabled: details.hasAcademicCenters,
      centerBase: details.academicCenterBasePrice,
      centerSubtotal: details.effectiveCenterTotal,
      studyAbroadEnabled: details.hasStudyAbroad,
      studyAbroadBase: details.studyAbroadBasePrice,
      studyAbroadPerEnrollment: details.studyAbroadPerEnrollmentFee,
      studyAbroadStudentCount: studyAbroadCount,
      studyAbroadSubtotal: details.hasStudyAbroad ? details.studyAbroadBasePrice + studyAbroadCount * details.studyAbroadPerEnrollmentFee : 0,
      studentCount: partnerCount + directCount + studyAbroadCount,
      partnerStudentCount: partnerCount,
      directStudentCount: directCount,
      totalStudentCount: partnerCount + directCount + studyAbroadCount,
      totalAmount: details.totalBill,
      status: 'unpaid',
      enrollments,
    });
    setStatementDialogOpen(true);
  };

  // View Statement from exact Generated Bill
  const handleViewStatementFromBill = async (bill: GeneratedBillItem, orgFallback?: OrganizationPlanItem) => {
    let enrollments: MonthEnrollmentItem[] = bill.enrollments || [];

    if (!enrollments.length && bill.studentCount > 0) {
      try {
        const res = await api.get(`/organizations/${bill.organizationId}/month-enrollments?month=${bill.billingMonth}`);
        enrollments = res.data.data || [];
      } catch (err) {
        console.warn('Could not fetch enrollment fallback for bill:', err);
      }
    }

    const partnerCount = bill.partnerStudentCount ?? (bill.academicPartner?.studentCount ?? enrollments.filter(e => e.isPartnerEnrollment).length);
    const directCount = bill.directStudentCount ?? (bill.directEnrollment?.studentCount ?? enrollments.filter(e => !e.isPartnerEnrollment).length);
    const totalCount = bill.totalStudentCount ?? (partnerCount + directCount);

    const directFee = bill.directEnrollment?.perEnrollmentFee ?? 0;
    const directTotal = bill.directEnrollment?.enrollmentTotal ?? (directCount * directFee);

    setStatementData({
      orgName: bill.organizationName || orgFallback?.name || 'Institution',
      orgEmail: bill.organizationEmail || orgFallback?.email || '',
      orgPhone: bill.organizationPhone || orgFallback?.phone || '',
      orgAddress: bill.organizationAddress || orgFallback?.address || '',
      invoiceNo: bill.billNo,
      billingMonthLabel: bill.billingMonthLabel,
      billingCycleLabel: bill.billingCycleLabel,
      generatedAt: new Date(bill.generatedAt).toLocaleDateString(),
      partnerEnabled: bill.academicPartner.enabled,
      partnerBase: bill.academicPartner.basePrice,
      partnerPerEnrollment: bill.academicPartner.perEnrollmentFee,
      partnerEnrollmentTotal: bill.academicPartner.enrollmentTotal,
      partnerSubtotal: bill.academicPartner.subtotal,
      directPerEnrollment: directFee,
      directEnrollmentTotal: directTotal,
      centerEnabled: bill.academicCenter.enabled,
      centerBase: bill.academicCenter.basePrice,
      centerSubtotal: bill.academicCenter.subtotal,
      studyAbroadEnabled: Boolean(bill.studyAbroad?.enabled),
      studyAbroadBase: bill.studyAbroad?.basePrice ?? 0,
      studyAbroadPerEnrollment: bill.studyAbroad?.perEnrollmentFee ?? 0,
      studyAbroadStudentCount: bill.studyAbroad?.studentCount ?? bill.studyAbroadStudentCount ?? 0,
      studyAbroadSubtotal: bill.studyAbroad?.subtotal ?? 0,
      studentCount: totalCount,
      partnerStudentCount: partnerCount,
      directStudentCount: directCount,
      totalStudentCount: totalCount,
      totalAmount: bill.totalAmount,
      status: bill.status,
      enrollments,
    });
    setStatementDialogOpen(true);
  };

  // 1-Click PDF Download directly from historical bill row
  const handleDownloadBillPDFFromRow = async (bill: GeneratedBillItem) => {
    await handleViewStatementFromBill(bill);
    setTimeout(() => {
      handleDownloadStatementPDF(bill.billNo);
    }, 400);
  };

  // Download PDF of the rendered statement
  const handleDownloadStatementPDF = (invoiceNo: string) => {
    const content = document.getElementById('statement-print-area');
    if (!content) {
      toast.error('Statement content not found');
      return;
    }

    const opt = {
      margin:       8,
      filename:     `Invoice_${invoiceNo || 'Statement'}.pdf`,
      image:        { type: 'jpeg', quality: 0.98 },
      html2canvas:  { scale: 2, useCORS: true, backgroundColor: '#ffffff' },
      jsPDF:        { unit: 'mm', format: 'a4', orientation: 'portrait' }
    };

    try {
      (html2pdf as any)().set(opt).from(content).save();
      toast.success(`Downloading PDF for invoice ${invoiceNo}...`);
    } catch (err) {
      console.error('PDF export error:', err);
      window.print();
    }
  };

  // Download CSV of itemized students
  const handleDownloadEnrollmentsCSV = (list: MonthEnrollmentItem[], fileName = 'Enrollments_List.csv') => {
    if (!list || list.length === 0) {
      toast.error('No enrollments to export');
      return;
    }
    const headers = ['#', 'Student Name', 'Email', 'Phone', 'Enrollment Number', 'Admission Channel', 'Study Center', 'Program', 'Enrolled Date', 'Status'];
    const rows = list.map((st, idx) => [
      idx + 1,
      `"${(st.studentName || '').replace(/"/g, '""')}"`,
      `"${(st.studentEmail || '').replace(/"/g, '""')}"`,
      `"${(st.studentPhone || '').replace(/"/g, '""')}"`,
      `"${(st.enrollmentNumber || '').replace(/"/g, '""')}"`,
      `"${st.isPartnerEnrollment ? 'Academic Partner' : 'Direct Admission'}"`,
      `"${(st.studyCenterName || (st.isPartnerEnrollment ? 'Partner Center' : 'Direct Admission')).replace(/"/g, '""')}"`,
      `"${(st.programName || '').replace(/"/g, '""')}"`,
      `"${st.enrolledAt ? new Date(st.enrolledAt).toLocaleDateString() : ''}"`,
      `"${st.status || ''}"`
    ]);

    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', fileName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success('Enrollments list downloaded as CSV!');
  };

  // Aggregated Metrics
  const totalOrgs = organizations.length;
  const totalPartnerEnrollments = organizations.reduce((acc, org) => acc + getOrgPlanDetails(org).partnerStudentCount, 0);
  const totalDirectEnrollments = organizations.reduce((acc, org) => acc + getOrgPlanDetails(org).directStudentCount, 0);
  const totalStudyAbroadEnrollments = organizations.reduce((acc, org) => acc + getOrgPlanDetails(org).studyAbroadStudentCount, 0);
  const totalAllEnrollments = totalPartnerEnrollments + totalDirectEnrollments + totalStudyAbroadEnrollments;
  const totalCalculatedBilling = organizations.reduce((acc, org) => acc + getOrgPlanDetails(org).totalBill, 0);
  const billsGenerated = organizations.filter(org => getOrgPlanDetails(org).generatedBillForSelectedMonth).length;
  const billsPaid = organizations.filter(org => getOrgPlanDetails(org).generatedBillForSelectedMonth?.status === 'paid').length;

  // Filtered Organizations
  const filteredOrgs = organizations.filter(org => {
    const details = getOrgPlanDetails(org);
    const matchesSearch = org.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
                          org.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          details.planName.toLowerCase().includes(searchQuery.toLowerCase());
    if (!matchesSearch) return false;

    if (featureFilter === 'partners' && !details.hasAcademicPartners) return false;
    if (featureFilter === 'centers' && !details.hasAcademicCenters) return false;
    if (featureFilter === 'abroad' && !details.hasStudyAbroad) return false;
    if (featureFilter === 'both' && (!details.hasAcademicPartners || !details.hasAcademicCenters)) return false;

    return true;
  });

  // Filtered Bill History
  const filteredHistory = billHistory.filter(b => {
    if (historyMonthFilter !== 'all' && b.billingMonth !== historyMonthFilter) return false;
    if (historyStatusFilter !== 'all' && b.status !== historyStatusFilter) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return b.organizationName.toLowerCase().includes(q) || b.billNo.toLowerCase().includes(q);
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 lg:gap-6">
        <div>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">Pricings and Bills</h2>
          <p className="text-muted-foreground text-sm mt-1.5 max-w-2xl">
            Configure partner & direct pricing, generate monthly institutional bills, and review/download historical invoices.
          </p>
        </div>

        {/* Month Selector Control */}
        <div className="flex items-center gap-2 h-11 rounded-full bg-white dark:bg-card shadow-sm border border-slate-200/70 dark:border-white/10 pl-4 pr-1.5 shrink-0">
          <Calendar className="w-4 h-4 text-[#256c1d] shrink-0" />
          <span className="text-xs font-medium text-muted-foreground shrink-0">Billing month</span>
          <Select value={selectedMonth} onValueChange={setSelectedMonth}>
            <SelectTrigger className="h-8 text-sm font-semibold w-[165px] border-0 shadow-none focus:ring-0 bg-transparent">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="rounded-2xl">
              {monthOptions.map(m => (
                <SelectItem key={m.value} value={m.value} className="text-xs">
                  {m.label} {m.value === currentMonthValue && '(Current)'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button 
            variant="ghost" 
            size="icon" 
            className="h-8 w-8 rounded-full bg-[#f4f6f3] text-muted-foreground hover:text-foreground hover:bg-[#eaf6e6]"
            onClick={() => fetchData(selectedMonth)}
            title="Refresh billing data"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={val => setActiveTab(val as 'current' | 'history')}>
        <TabsList className="bg-white dark:bg-card border border-slate-200/70 shadow-sm rounded-full p-1 h-auto">
          <TabsTrigger value="current" className="text-xs font-semibold rounded-full px-4 h-9 data-[state=active]:bg-[#0b1d14] data-[state=active]:text-white data-[state=active]:shadow-none">
            <Receipt className="w-3.5 h-3.5 mr-1.5" />
            Organizations & Plans ({selectedMonthLabel})
          </TabsTrigger>
          <TabsTrigger value="history" className="text-xs font-semibold relative rounded-full px-4 h-9 data-[state=active]:bg-[#0b1d14] data-[state=active]:text-white data-[state=active]:shadow-none">
            <History className="w-3.5 h-3.5 mr-1.5 text-green-600 dark:text-green-400" />
            Bill History & Invoices
            <Badge variant="secondary" className="ml-1.5 text-[10px] px-1.5 py-0 h-4 bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300">
              {billHistory.length} bills
            </Badge>
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: Current Month Billing */}
        <TabsContent value="current" className="space-y-5 mt-6">
          {/* Summary strip */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="lg:col-span-1 rounded-3xl gap-0 bg-[#0b1d14] text-white">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-emerald-100/70">{selectedMonthLabel} billing</p>
                  <TrendingUp className="w-4 h-4 text-[#8ae47e]" />
                </div>
                <p className="mt-3 text-4xl font-semibold tracking-tight text-[#8ae47e]">
                  {CS()}{totalCalculatedBilling.toLocaleString(numLocale())}
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-emerald-50/80">
                  <span className="inline-flex items-center gap-1"><Building2 className="w-3.5 h-3.5" />{totalOrgs} organizations</span>
                  <span className="inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5 text-[#8ae47e]" />{billsGenerated} generated</span>
                  <span>{billsPaid} paid</span>
                </div>
              </CardContent>
            </Card>

            <Card className="lg:col-span-2 rounded-3xl gap-0">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-muted-foreground">Enrollments this month</p>
                  <p className="text-sm font-bold">{totalAllEnrollments.toLocaleString()} total</p>
                </div>
                <div className="mt-4 flex h-2.5 w-full overflow-hidden rounded-full bg-[#f1f3ef]">
                  {totalAllEnrollments > 0 && (
                    <>
                      <div className="bg-green-500" style={{ width: `${(totalPartnerEnrollments / totalAllEnrollments) * 100}%` }} />
                      <div className="bg-slate-500" style={{ width: `${(totalDirectEnrollments / totalAllEnrollments) * 100}%` }} />
                      <div className="bg-teal-500" style={{ width: `${(totalStudyAbroadEnrollments / totalAllEnrollments) * 100}%` }} />
                    </>
                  )}
                </div>
                <div className="mt-4 grid grid-cols-3 gap-3">
                  {[
                    { label: 'Academic Partner', value: totalPartnerEnrollments, dot: 'bg-green-500', icon: Users },
                    { label: 'Direct Admissions', value: totalDirectEnrollments, dot: 'bg-slate-500', icon: UserCheck },
                    { label: 'Study Abroad', value: totalStudyAbroadEnrollments, dot: 'bg-teal-500', icon: Globe2 },
                  ].map(item => (
                    <div key={item.label}>
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span className={`h-2 w-2 rounded-full ${item.dot}`} />{item.label}
                      </div>
                      <p className="mt-0.5 text-2xl font-semibold tracking-tight">{item.value.toLocaleString()}</p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Search & Feature Filter */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search organization, email or plan..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="pl-10 h-11 text-sm rounded-full bg-white border-slate-200 shadow-sm"
              />
            </div>
            <Select value={featureFilter} onValueChange={setFeatureFilter}>
              <SelectTrigger className="h-11 text-sm w-full sm:w-[230px] rounded-full bg-white border-slate-200 shadow-sm px-4">
                <SelectValue placeholder="Filter Feature" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Organizations</SelectItem>
                <SelectItem value="partners">Academic Partner enabled</SelectItem>
                <SelectItem value="centers">Academic Center enabled</SelectItem>
                <SelectItem value="abroad">Study Abroad enabled</SelectItem>
                <SelectItem value="both">Partner + Center enabled</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Organization cards */}
          {loading ? (
            <div className="flex justify-center items-center py-20">
              <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary" />
            </div>
          ) : filteredOrgs.length === 0 ? (
            <Card className="border border-dashed border-slate-300 shadow-none rounded-3xl p-12 text-center text-muted-foreground space-y-2">
              <Building2 className="w-10 h-10 mx-auto text-muted-foreground/40" />
              <p className="text-base font-semibold text-foreground">No organizations found</p>
              <p className="text-xs">Adjust your search query or filters.</p>
            </Card>
          ) : (
            <div className="space-y-4">
              {filteredOrgs.map(org => {
                const details = getOrgPlanDetails(org);
                const existingBill = details.generatedBillForSelectedMonth;
                const orgHistory = (org.metadata as any)?.billHistory || [];
                const stale = Boolean(existingBill && existingBill.totalStudentCount !== details.totalStudentCount);

                return (
                  <Card key={org.id} className="rounded-3xl overflow-hidden gap-0">
                    {/* Card header */}
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 px-6 pt-6 pb-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold truncate">{org.name}</h3>
                          <Badge variant="outline" className="text-[11px] font-medium border-green-200 text-green-700 bg-green-50/70 dark:bg-green-950/40 dark:text-green-300">
                            {details.planName}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground truncate mt-0.5">{org.email}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {existingBill ? (
                          <>
                            <Badge variant="outline" className="text-[11px] bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-300">
                              <CheckCircle2 className="w-3 h-3 mr-1" /> Bill generated
                            </Badge>
                            <Badge className={`text-[11px] capitalize ${existingBill.status === 'paid' ? 'bg-emerald-600 text-white' : 'bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-300'}`}>
                              {existingBill.status}
                            </Badge>
                          </>
                        ) : (
                          <Badge variant="secondary" className="text-[11px] font-normal text-muted-foreground">Not generated yet</Badge>
                        )}
                      </div>
                    </div>

                    <CardContent className="px-6 pt-3 pb-6 space-y-5">
                      {stale && (
                        <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:bg-amber-950/30 dark:border-amber-800 dark:text-amber-300">
                          <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                          <span>
                            The generated bill covers {existingBill!.totalStudentCount} students but there are now {details.totalStudentCount}. Regenerate the bill to include the latest enrollments.
                          </span>
                        </div>
                      )}

                      {/* Component breakdown */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                        <ComponentTile
                          icon={Users} tone="indigo" title="Academic Partner"
                          enabled={details.hasAcademicPartners}
                          amount={details.effectivePartnerTotal}
                          lines={[
                            `Base ${CS()}${details.academicPartnerBasePrice.toLocaleString(numLocale())}`,
                            `${details.partnerStudentCount} students × ${CS()}${details.academicPartnerPerEnrollmentFee}`,
                          ]}
                        />
                        <ComponentTile
                          icon={UserCheck} tone="slate" title="Direct Admissions"
                          enabled
                          amount={details.directEnrollmentTotal}
                          lines={[`${details.directStudentCount} students × ${CS()}${details.directPerEnrollmentFee}`]}
                        />
                        <ComponentTile
                          icon={Globe2} tone="sky" title="Study Abroad"
                          enabled={details.hasStudyAbroad}
                          amount={details.effectiveStudyAbroadTotal}
                          lines={[
                            `Base ${CS()}${details.studyAbroadBasePrice.toLocaleString(numLocale())}`,
                            `${details.studyAbroadStudentCount} students × ${CS()}${details.studyAbroadPerEnrollmentFee}`,
                          ]}
                        />
                        <ComponentTile
                          icon={School} tone="emerald" title="Academic Center"
                          enabled={details.hasAcademicCenters}
                          amount={details.effectiveCenterTotal}
                          lines={[`Base ${CS()}${details.academicCenterBasePrice.toLocaleString(numLocale())}`]}
                        />
                      </div>

                      {/* Footer: total + actions */}
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pt-5 border-t border-slate-100 dark:border-white/10">
                        <div className="flex items-center gap-6">
                          <div>
                            <p className="text-xs font-medium text-muted-foreground">{selectedMonthLabel} bill</p>
                            <p className="text-3xl font-semibold tracking-tight text-[#256c1d] dark:text-emerald-400">
                              {CS()}{details.totalBill.toLocaleString(numLocale())}
                            </p>
                          </div>
                          <div className="text-xs text-muted-foreground">
                            <p><strong className="text-foreground">{details.totalStudentCount}</strong> enrollments</p>
                            <button
                              type="button"
                              className="mt-0.5 inline-flex items-center gap-1 text-green-600 hover:text-green-800 dark:text-green-400 font-medium"
                              onClick={() => handleOpenMonthEnrollments(org)}
                              title={`View itemized list for ${selectedMonthLabel}`}
                            >
                              <Eye className="w-3 h-3" /> View list
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="sm"
                            className="h-10 px-5 rounded-full text-xs font-semibold bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14]"
                            onClick={() => setGenerateOrgId(org.id)}
                            disabled={generatingId === org.id}
                          >
                            {generatingId === org.id ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Receipt className="w-3.5 h-3.5 mr-1" />}
                            {existingBill ? 'Regenerate bill' : 'Generate bill'}
                          </Button>
                          <Button variant="outline" size="sm" className="h-10 px-4 rounded-full text-xs bg-white border-slate-200 hover:bg-slate-50" onClick={() => handleOpenConfigure(org)}>
                            <Sliders className="w-3.5 h-3.5 mr-1" /> Configure pricing
                          </Button>
                          <Button variant="outline" size="sm" className="h-10 px-4 rounded-full text-xs bg-white border-slate-200 hover:bg-slate-50" onClick={() => handleViewStatementFromOrg(org)}>
                            <FileText className="w-3.5 h-3.5 mr-1" /> Statement
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-10 px-4 rounded-full text-xs text-muted-foreground hover:bg-[#f4f6f3]"
                            onClick={() => {
                              setSearchQuery(org.name);
                              setHistoryMonthFilter('all');
                              setActiveTab('history');
                            }}
                          >
                            <History className="w-3.5 h-3.5 mr-1" /> History ({orgHistory.length})
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* TAB 2: Historical Bills & Invoices */}
        <TabsContent value="history" className="space-y-5 mt-6">
          {/* History Header & Search */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input 
                placeholder="Search bill no or organization..." 
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="pl-10 h-11 text-sm rounded-full bg-white border-slate-200 shadow-sm"
              />
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <Select value={historyMonthFilter} onValueChange={setHistoryMonthFilter}>
                <SelectTrigger className="h-11 text-sm w-[180px] rounded-full bg-white border-slate-200 shadow-sm px-4">
                  <SelectValue placeholder="All Months" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Billing Months</SelectItem>
                  {monthOptions.map(m => (
                    <SelectItem key={m.value} value={m.value} className="text-xs">{m.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={historyStatusFilter} onValueChange={setHistoryStatusFilter}>
                <SelectTrigger className="h-11 text-sm w-[140px] rounded-full bg-white border-slate-200 shadow-sm px-4">
                  <SelectValue placeholder="All Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="paid">Paid</SelectItem>
                  <SelectItem value="unpaid">Unpaid</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {filteredHistory.length === 0 ? (
            <Card className="border border-dashed border-slate-300 shadow-none rounded-3xl p-12 text-center text-muted-foreground space-y-2">
              <Receipt className="w-10 h-10 mx-auto text-muted-foreground/40" />
              <p className="text-base font-semibold text-foreground">No historical bills found</p>
              <p className="text-xs">Generated monthly bills will be listed here with payment tracking and download options.</p>
            </Card>
          ) : (
            <div className="rounded-3xl bg-card overflow-hidden p-3 shadow-[0_1px_2px_rgba(16,24,40,0.04),0_10px_28px_-14px_rgba(16,24,40,0.10)]">
              <Table>
                <TableHeader className="[&_tr]:border-0 [&_th]:bg-[#f4f6f3] [&_th:first-child]:rounded-l-full [&_th:last-child]:rounded-r-full">
                  <TableRow>
                    <TableHead className="font-semibold text-xs">Bill / Invoice #</TableHead>
                    <TableHead className="font-semibold text-xs">Organization</TableHead>
                    <TableHead className="font-semibold text-xs text-center">Billing Month</TableHead>
                    <TableHead className="font-semibold text-xs text-right">Academic Partner</TableHead>
                    <TableHead className="font-semibold text-xs text-right">Direct Admissions</TableHead>
                    <TableHead className="font-semibold text-xs text-right">Academic Center</TableHead>
                    <TableHead className="font-semibold text-xs text-right">Total Amount</TableHead>
                    <TableHead className="font-semibold text-xs text-center">Payment Status</TableHead>
                    <TableHead className="font-semibold text-xs text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredHistory.map(bill => {
                    const partnerCount = bill.partnerStudentCount ?? (bill.academicPartner?.studentCount ?? 0);
                    const directCount = bill.directStudentCount ?? (bill.directEnrollment?.studentCount ?? 0);
                    const directTotal = bill.directEnrollment?.enrollmentTotal ?? 0;

                    return (
                      <TableRow key={bill.id} className="hover:bg-[#f4f6f3] border-0">
                        {/* Bill No */}
                        <TableCell>
                          <div className="font-mono font-bold text-xs text-foreground">{bill.billNo}</div>
                          <div className="text-[10px] text-muted-foreground">
                            {new Date(bill.generatedAt).toLocaleDateString()}
                          </div>
                        </TableCell>

                        {/* Organization */}
                        <TableCell>
                          <div className="font-medium text-xs text-foreground">
                            {bill.organizationName}
                          </div>
                          {bill.organizationEmail && (
                            <div className="text-[11px] text-muted-foreground truncate max-w-[180px]">
                              {bill.organizationEmail}
                            </div>
                          )}
                        </TableCell>

                        {/* Billing Month */}
                        <TableCell className="text-center">
                          <Badge variant="outline" className="font-medium text-xs bg-muted/60">
                            {bill.billingMonthLabel}
                          </Badge>
                          {bill.billingCycleLabel && (
                            <div className="text-[10px] text-muted-foreground mt-0.5 whitespace-nowrap">
                              {bill.billingCycleLabel}
                            </div>
                          )}
                        </TableCell>

                        {/* Academic Partner */}
                        <TableCell className="text-right">
                          {bill.academicPartner.enabled ? (
                            <div>
                              <div className="font-semibold text-xs text-green-700 dark:text-green-300">
                                {CS()}{bill.academicPartner.subtotal.toLocaleString(numLocale())}
                              </div>
                              <div className="text-[10px] text-muted-foreground">
                                Base: {CS()}{bill.academicPartner.basePrice} + Usage ({partnerCount} sts): {CS()}{bill.academicPartner.enrollmentTotal}
                              </div>
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">Disabled</span>
                          )}
                        </TableCell>

                        {/* Direct Admissions */}
                        <TableCell className="text-right">
                          <div className="font-semibold text-xs text-foreground">
                            {CS()}{directTotal.toLocaleString(numLocale())}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {directCount} direct students @ {CS()}{bill.directEnrollment?.perEnrollmentFee ?? 0}
                          </div>
                        </TableCell>

                        {/* Academic Center */}
                        <TableCell className="text-right">
                          {bill.academicCenter.enabled ? (
                            <span className="font-semibold text-xs text-emerald-700 dark:text-emerald-300">
                              {CS()}{bill.academicCenter.subtotal.toLocaleString(numLocale())}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">Disabled</span>
                          )}
                        </TableCell>

                        {/* Total Amount */}
                        <TableCell className="text-right">
                          <span className="font-bold text-sm text-foreground">
                            {CS()}{bill.totalAmount.toLocaleString(numLocale())}
                          </span>
                        </TableCell>

                        {/* Status */}
                        <TableCell className="text-center">
                          <button 
                            onClick={() => handleToggleBillStatus(bill)}
                            title="Click to toggle Paid / Unpaid"
                            className="focus:outline-none"
                          >
                            <Badge 
                              variant={bill.status === 'paid' ? 'default' : 'secondary'} 
                              className={`cursor-pointer capitalize text-[10px] px-2 py-0.5 ${
                                bill.status === 'paid' 
                                ? 'bg-emerald-600 hover:bg-emerald-700 text-white' 
                                : 'bg-amber-100 hover:bg-amber-200 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300'
                              }`}
                            >
                              {bill.status}
                            </Badge>
                          </button>
                        </TableCell>

                        {/* Actions */}
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button 
                              variant="outline" 
                              size="sm" 
                              className="h-8 text-xs px-2.5"
                              onClick={() => handleViewStatementFromBill(bill)}
                              title="View Invoice Statement"
                            >
                              <FileText className="w-3.5 h-3.5 mr-1" /> View Invoice
                            </Button>
                            <Button 
                              variant="outline" 
                              size="sm" 
                              className="h-8 text-xs px-2 text-green-700 bg-green-50/60 hover:bg-green-100 border-green-200 dark:bg-green-950/40 dark:text-green-300 dark:border-green-800"
                              onClick={() => handleDownloadBillPDFFromRow(bill)}
                              title="Download Invoice as PDF"
                            >
                              <Download className="w-3.5 h-3.5 mr-1" /> PDF
                            </Button>
                            <Button 
                              variant="outline" 
                              size="sm" 
                              className="h-8 text-xs px-2 text-red-600 bg-red-50/60 hover:bg-red-100 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800"
                              onClick={() => handleDeleteBill(bill)}
                              title="Delete this bill"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* DIALOG 1: Configure Plan Per Organization */}
      <Dialog open={configDialogOpen} onOpenChange={setConfigDialogOpen}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Configure Plan: {selectedOrg?.name}</DialogTitle>
            <DialogDescription>
              Configure base pricing and per-enrollment fees for Academic Partners, Direct Admissions, and Academic Centers.
            </DialogDescription>
          </DialogHeader>

          {selectedOrg && (() => {
            const partnerCount = selectedOrg.monthPartnerEnrollmentCount ?? 0;
            const directCount = selectedOrg.monthDirectEnrollmentCount ?? 0;

            const partnerBase = planForm.academic_partners ? Number(planForm.academicPartnerBasePrice || 0) : 0;
            const partnerPerFee = planForm.academic_partners ? Number(planForm.academicPartnerPerEnrollmentFee || 0) : 0;
            const partnerEnrollmentTotal = partnerCount * partnerPerFee;
            const partnerSubtotal = partnerBase + partnerEnrollmentTotal;

            const directPerFee = Number(planForm.directPerEnrollmentFee || 0);
            const directEnrollmentTotal = directCount * directPerFee;

            const centerBase = planForm.academic_centers ? Number(planForm.academicCenterBasePrice || 0) : 0;
            const studyAbroadCount = selectedOrg.monthStudyAbroadEnrollmentCount ?? 0;
            const studyAbroadBase = planForm.study_abroad_partners ? Number(planForm.studyAbroadBasePrice || 0) : 0;
            const studyAbroadPerFee = planForm.study_abroad_partners ? Number(planForm.studyAbroadPerEnrollmentFee || 0) : 0;
            const studyAbroadSubtotal = studyAbroadBase + studyAbroadCount * studyAbroadPerFee;
            const previewTotalBill = partnerSubtotal + directEnrollmentTotal + centerBase + studyAbroadSubtotal;

            return (
              <form onSubmit={handleSaveOrgPlan} className="space-y-4 pt-1">
                {/* Organization Snapshot Bar */}
                <div className="p-3 rounded-xl border bg-muted/40 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-muted-foreground">{selectedMonthLabel} Live Enrollments:</span>
                      <span className="font-bold text-foreground ml-1.5 text-sm">
                        {partnerCount} partner + {directCount} direct ({partnerCount + directCount} total)
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Campus Centers:</span>
                      <span className="font-semibold text-foreground ml-1.5">{selectedOrg._count?.academicCenters || 0}</span>
                    </div>
                  </div>
                  {(() => {
                    const orgHistory = selectedOrg.metadata?.billHistory || [];
                    const generatedBill = orgHistory.find((b: any) => b.billingMonth === selectedMonth);
                    if (generatedBill && (generatedBill.totalStudentCount ?? 0) !== (partnerCount + directCount)) {
                      return (
                        <div className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-500/10 px-2.5 py-1.5 rounded-lg border border-amber-500/20">
                          ⚠️ An earlier generated bill exists for this month with <strong>{generatedBill.totalStudentCount} students ({CS()}{(generatedBill.totalAmount || 0).toLocaleString(numLocale())})</strong>. Click <strong>"Regenerate Bill"</strong> on the main table to update the bill with all {partnerCount + directCount} current enrollments.
                        </div>
                      );
                    }
                    return null;
                  })()}
                </div>

                {/* Plan Identifier */}
                <div className="space-y-1.5">
                  <Label>Plan Name / Tier Identifier *</Label>
                  <Input 
                    value={planForm.planName} 
                    onChange={e => setPlanForm({ ...planForm, planName: e.target.value })} 
                    placeholder="e.g. Standard Academic Plan, Franchise Growth Tier" 
                    required 
                  />
                </div>

                {/* FEATURE 1: Academic Partner — shown only when enabled under Organizations → Manage Features */}
                {planForm.academic_partners && (
                <div className="rounded-xl border border-green-200/90 bg-green-50/30 dark:bg-green-950/20 dark:border-green-900/60 p-4 space-y-3">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-lg bg-green-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                        <Users className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-sm font-semibold text-foreground">Academic Partner</h4>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Franchise study center portal, student allocations, and center wallet top-ups
                        </p>
                      </div>
                    </div>
                  </div>

                  {(
                    <div className="pt-3 border-t border-green-200/60 dark:border-green-900/50 space-y-3">
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <Label className="text-xs font-semibold text-green-950 dark:text-green-200">
                            Base Value ({CS()}) *
                          </Label>
                          <Input 
                            type="number" 
                            min="0" 
                            step="0.01" 
                            value={planForm.academicPartnerBasePrice} 
                            onChange={e => setPlanForm({ ...planForm, academicPartnerBasePrice: e.target.value })} 
                            placeholder="e.g. 10000" 
                            className="bg-white dark:bg-slate-900 font-semibold"
                            required 
                          />
                          <p className="text-[10px] text-muted-foreground">Fixed periodic fee for Academic Partner</p>
                        </div>

                        <div className="space-y-1">
                          <Label className="text-xs font-semibold text-green-950 dark:text-green-200">
                            Rate Per Partner Student ({CS()}) *
                          </Label>
                          <Input 
                            type="number" 
                            min="0" 
                            step="0.01" 
                            value={planForm.academicPartnerPerEnrollmentFee} 
                            onChange={e => setPlanForm({ ...planForm, academicPartnerPerEnrollmentFee: e.target.value })} 
                            placeholder="e.g. 50" 
                            className="bg-white dark:bg-slate-900 font-semibold"
                            required 
                          />
                          <p className="text-[10px] text-muted-foreground">Charged per student enrolled via Academic Partner centers</p>
                        </div>
                      </div>

                      <div className="text-xs text-green-900/80 dark:text-green-300 bg-green-100/50 dark:bg-green-950/60 px-3 py-1.5 rounded-lg flex items-center justify-between">
                        <span>Partner Subtotal:</span>
                        <strong>{CS()}{partnerBase.toLocaleString(numLocale())} (Base) + ({partnerCount} partner students × {CS()}{partnerPerFee}) = {CS()}{partnerSubtotal.toLocaleString(numLocale())}</strong>
                      </div>
                    </div>
                  )}
                </div>
                )}

                {/* Study Abroad Partner — shown only when enabled under Organizations → Manage Features */}
                {planForm.study_abroad_partners && (
                <div className="rounded-xl border border-teal-200/90 bg-teal-50/30 dark:bg-teal-950/20 dark:border-teal-900/60 p-4 space-y-3">
                  <div className="flex items-start gap-3">
                    <div className="w-8 h-8 rounded-lg bg-teal-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                      <Globe2 className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-sm font-semibold text-foreground">Study Abroad Partner</h4>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Overseas-education partners, their student applications and wallets
                      </p>
                    </div>
                  </div>
                  <div className="pt-3 border-t border-teal-200/60 dark:border-teal-900/50 space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label className="text-xs font-semibold text-teal-950 dark:text-teal-200">Base Value ({CS()}) *</Label>
                        <Input
                          type="number" min="0" step="0.01"
                          value={planForm.studyAbroadBasePrice}
                          onChange={e => setPlanForm({ ...planForm, studyAbroadBasePrice: e.target.value })}
                          placeholder="e.g. 5000"
                          className="bg-white dark:bg-slate-900 font-semibold"
                          required
                        />
                        <p className="text-[10px] text-muted-foreground">Fixed periodic fee for Study Abroad Partner</p>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs font-semibold text-teal-950 dark:text-teal-200">Rate Per Study Abroad Student ({CS()}) *</Label>
                        <Input
                          type="number" min="0" step="0.01"
                          value={planForm.studyAbroadPerEnrollmentFee}
                          onChange={e => setPlanForm({ ...planForm, studyAbroadPerEnrollmentFee: e.target.value })}
                          placeholder="e.g. 100"
                          className="bg-white dark:bg-slate-900 font-semibold"
                          required
                        />
                        <p className="text-[10px] text-muted-foreground">Charged per student enrolled via Study Abroad partners</p>
                      </div>
                    </div>
                    <div className="text-xs text-teal-900/80 dark:text-teal-300 bg-teal-100/50 dark:bg-teal-950/60 px-3 py-1.5 rounded-lg flex items-center justify-between">
                      <span>Study Abroad Subtotal:</span>
                      <strong>{CS()}{studyAbroadBase.toLocaleString(numLocale())} (Base) + ({studyAbroadCount} study abroad students × {CS()}{studyAbroadPerFee}) = {CS()}{studyAbroadSubtotal.toLocaleString(numLocale())}</strong>
                    </div>
                  </div>
                </div>
                )}

                {/* FEATURE 2: Direct Student Admissions Pricing */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/50 dark:bg-slate-900/40 dark:border-slate-800 p-4 space-y-3">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-lg bg-slate-700 text-white flex items-center justify-center shrink-0 mt-0.5">
                        <UserCheck className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-sm font-semibold text-foreground">Direct Admissions (Institution Admissions)</h4>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Students admitted directly via main campus / online desk (non-partner admissions)
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-4">
                    <div>
                      <Label className="text-xs font-semibold text-foreground">
                        Rate Per Direct Student ({CS()})
                      </Label>
                      <p className="text-[10px] text-muted-foreground">Set {CS()}0 if direct enrollments are exempt</p>
                    </div>
                    <div className="w-44 shrink-0">
                      <Input 
                        type="number" 
                        min="0" 
                        step="0.01" 
                        value={planForm.directPerEnrollmentFee} 
                        onChange={e => setPlanForm({ ...planForm, directPerEnrollmentFee: e.target.value })} 
                        placeholder="e.g. 25 or 0" 
                        className="bg-white dark:bg-slate-900 font-semibold"
                        required 
                      />
                    </div>
                  </div>

                  <div className="text-xs text-slate-800 dark:text-slate-200 bg-slate-200/60 dark:bg-slate-800/80 px-3 py-1.5 rounded-lg flex items-center justify-between">
                    <span>Direct Admissions Total:</span>
                    <strong>{directCount} direct students × {CS()}{directPerFee} = {CS()}{directEnrollmentTotal.toLocaleString(numLocale())}</strong>
                  </div>
                </div>

                {/* FEATURE 3: Academic Center — shown only when enabled under Organizations → Manage Features */}
                {planForm.academic_centers && (
                <div className="rounded-xl border border-emerald-200/90 bg-emerald-50/30 dark:bg-emerald-950/20 dark:border-emerald-900/60 p-4 space-y-3">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                        <School className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-sm font-semibold text-foreground">Academic Center</h4>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Physical center venues, offline classroom batches, and venue scheduling
                        </p>
                      </div>
                    </div>
                  </div>

                  {(
                    <div className="pt-3 border-t border-emerald-200/60 dark:border-emerald-900/50 flex items-center justify-between gap-4">
                      <div>
                        <Label className="text-xs font-semibold text-emerald-950 dark:text-emerald-200">
                          Base Value ({CS()}) *
                        </Label>
                        <p className="text-[11px] text-muted-foreground">Fixed base fee for Academic Center</p>
                      </div>
                      <div className="w-44 shrink-0">
                        <Input 
                          type="number" 
                          min="0" 
                          step="0.01" 
                          value={planForm.academicCenterBasePrice} 
                          onChange={e => setPlanForm({ ...planForm, academicCenterBasePrice: e.target.value })} 
                          placeholder="e.g. 5000" 
                          className="bg-white dark:bg-slate-900 font-semibold"
                          required 
                        />
                      </div>
                    </div>
                  )}
                </div>
                )}

                {/* Live Bill Preview Box */}
                <div className="rounded-xl border border-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/30 dark:border-emerald-800 p-4 space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                    Monthly Calculation Preview ({selectedMonthLabel})
                  </p>
                  <div className="flex items-baseline justify-between">
                    <div className="text-xs text-muted-foreground space-y-0.5">
                      {planForm.academic_partners && (
                        <div>
                          Academic Partner: {CS()}{partnerBase.toLocaleString(numLocale())} (Base) + ({partnerCount} partner × {CS()}{partnerPerFee}) = {CS()}{partnerSubtotal.toLocaleString(numLocale())}
                        </div>
                      )}
                      <div>
                        Direct Admissions: {directCount} direct × {CS()}{directPerFee} = {CS()}{directEnrollmentTotal.toLocaleString(numLocale())}
                      </div>
                      {planForm.study_abroad_partners && (
                        <div>
                          Study Abroad: {CS()}{studyAbroadBase.toLocaleString(numLocale())} (Base) + ({studyAbroadCount} × {CS()}{studyAbroadPerFee}) = {CS()}{studyAbroadSubtotal.toLocaleString(numLocale())}
                        </div>
                      )}
                      {planForm.academic_centers && (
                        <div>
                          Academic Center: {CS()}{centerBase.toLocaleString(numLocale())} (Base)
                        </div>
                      )}
                    </div>
                    <div className="text-right">
                      <span className="text-2xl font-black text-emerald-700 dark:text-emerald-300">
                        {CS()}{previewTotalBill.toLocaleString(numLocale())}
                      </span>
                      <p className="text-[10px] text-muted-foreground">monthly total</p>
                    </div>
                  </div>
                </div>

                <DialogFooter className="pt-2">
                  <Button type="button" variant="outline" onClick={() => setConfigDialogOpen(false)}>Cancel</Button>
                  <Button type="submit">Save Organization Plan</Button>
                </DialogFooter>
              </form>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* DIALOG 2: Statement / Invoice Preview */}
      <Dialog open={statementDialogOpen} onOpenChange={setStatementDialogOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto print:p-0">
          <DialogHeader className="print:hidden">
            <div className="flex items-center justify-between pr-6">
              <div>
                <DialogTitle>Billing Statement / Invoice</DialogTitle>
                <DialogDescription>
                  Itemized statement of Academic Partner, Direct Admissions, and Academic Center components.
                </DialogDescription>
              </div>
              {statementData && (
                <div className="flex items-center gap-2">
                  <Button 
                    type="button" 
                    variant="outline" 
                    size="sm" 
                    className="h-8 text-xs text-green-700 bg-green-50 border-green-200 hover:bg-green-100 dark:bg-green-950 dark:text-green-300 dark:border-green-800"
                    onClick={() => handleDownloadStatementPDF(statementData.invoiceNo)}
                  >
                    <Download className="w-3.5 h-3.5 mr-1" /> Download PDF
                  </Button>
                  <Button 
                    type="button" 
                    variant="ghost" 
                    size="sm" 
                    className="h-8 text-xs"
                    onClick={() => window.print()}
                  >
                    <Printer className="w-3.5 h-3.5 mr-1" /> Print
                  </Button>
                </div>
              )}
            </div>
          </DialogHeader>

          {statementData && (
            <>
              <div id="statement-print-area" className="bg-white text-slate-900 p-8 print:p-0" style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}>
                {/* Letterhead */}
                <div className="flex items-start justify-between pb-4 border-b-2 border-slate-800">
                  <div className="flex items-center gap-3">
                    <img src="/erm-logo-green.png" alt="Pype ERM" className="h-14 w-14 object-contain" crossOrigin="anonymous" />
                    <div>
                      <h3 className="text-2xl font-bold tracking-wide text-slate-900 leading-none">Pype ERM</h3>
                      <p className="text-[11px] text-slate-500 mt-1.5 tracking-wide">Institutional Software Subscription &amp; Licensing</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <h2 className="text-xl font-bold tracking-[0.25em] text-slate-900">BILL</h2>
                    <p className="text-[11px] text-slate-500 mt-1">Original for Recipient</p>
                  </div>
                </div>

                {/* Bill meta + Billed to */}
                <div className="grid grid-cols-2 gap-8 mt-6 text-xs">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-1.5">Billed To</p>
                    <p className="text-sm font-bold text-slate-900">{statementData.orgName}</p>
                    {statementData.orgAddress && <p className="text-slate-600 mt-0.5">{statementData.orgAddress}</p>}
                    {statementData.orgEmail && <p className="text-slate-600">{statementData.orgEmail}</p>}
                    {statementData.orgPhone && <p className="text-slate-600">{statementData.orgPhone}</p>}
                  </div>
                  <div>
                    <table className="w-full text-xs">
                      <tbody>
                        <tr>
                          <td className="py-0.5 text-slate-500">Bill No.</td>
                          <td className="py-0.5 text-right font-bold font-mono">{statementData.invoiceNo}</td>
                        </tr>
                        <tr>
                          <td className="py-0.5 text-slate-500">Bill Date</td>
                          <td className="py-0.5 text-right font-semibold">{statementData.generatedAt}</td>
                        </tr>
                        <tr>
                          <td className="py-0.5 text-slate-500">Billing Month</td>
                          <td className="py-0.5 text-right font-semibold">{statementData.billingMonthLabel}</td>
                        </tr>
                        {statementData.billingCycleLabel && (
                          <tr>
                            <td className="py-0.5 text-slate-500">Billing Period</td>
                            <td className="py-0.5 text-right font-semibold">{statementData.billingCycleLabel}</td>
                          </tr>
                        )}
                        <tr>
                          <td className="py-0.5 text-slate-500">Status</td>
                          <td className="py-0.5 text-right font-bold uppercase tracking-wider">{statementData.status}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Particulars */}
                <table className="w-full mt-7 text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-800 text-white">
                      <th className="py-2 px-3 text-left font-semibold w-10">S.No</th>
                      <th className="py-2 px-3 text-left font-semibold">Description</th>
                      <th className="py-2 px-3 text-center font-semibold">Students</th>
                      <th className="py-2 px-3 text-right font-semibold">Rate</th>
                      <th className="py-2 px-3 text-right font-semibold">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(() => {
                      const rows: { desc: string; sub: string; count: string; rate: string; amount: number }[] = [];
                      if (statementData.partnerEnabled) {
                        rows.push({ desc: 'Academic Partner — Platform Fee', sub: 'Partner study center portal and wallet system', count: '—', rate: '—', amount: statementData.partnerBase });
                        rows.push({ desc: 'Academic Partner — Enrollments', sub: `Enrollments via partner centers, ${statementData.billingCycleLabel || statementData.billingMonthLabel}`, count: String(statementData.partnerStudentCount), rate: `${CS()}${statementData.partnerPerEnrollment.toLocaleString(numLocale())}`, amount: statementData.partnerEnrollmentTotal });
                      }
                      rows.push({ desc: 'Direct Admissions — Enrollments', sub: `Direct institutional admissions, ${statementData.billingCycleLabel || statementData.billingMonthLabel}`, count: String(statementData.directStudentCount), rate: `${CS()}${statementData.directPerEnrollment.toLocaleString(numLocale())}`, amount: statementData.directEnrollmentTotal });
                      if (statementData.studyAbroadEnabled) {
                        rows.push({ desc: 'Study Abroad Partner', sub: `Platform fee ${CS()}${statementData.studyAbroadBase.toLocaleString(numLocale())} + per-enrollment fee`, count: String(statementData.studyAbroadStudentCount), rate: `${CS()}${statementData.studyAbroadPerEnrollment.toLocaleString(numLocale())}`, amount: statementData.studyAbroadSubtotal });
                      }
                      if (statementData.centerEnabled) {
                        rows.push({ desc: 'Academic Center — Platform Fee', sub: 'Center venues, offline batches and scheduling', count: '—', rate: '—', amount: statementData.centerBase });
                      }
                      return rows.map((r, i) => (
                        <tr key={i} className="border-b border-slate-200" style={{ pageBreakInside: 'avoid' }}>
                          <td className="py-2.5 px-3 text-slate-500">{i + 1}</td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900">{r.desc}</div>
                            <div className="text-[10px] text-slate-500">{r.sub}</div>
                          </td>
                          <td className="py-2.5 px-3 text-center">{r.count}</td>
                          <td className="py-2.5 px-3 text-right">{r.rate}</td>
                          <td className="py-2.5 px-3 text-right font-semibold">{CS()}{r.amount.toLocaleString(numLocale())}</td>
                        </tr>
                      ));
                    })()}
                  </tbody>
                </table>

                {/* Summary + Totals */}
                <div className="grid grid-cols-2 gap-8 mt-6 items-start">
                  <div className="text-xs border border-slate-300 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500 mb-1.5">Enrollment Summary</p>
                    <div className="flex justify-between py-0.5"><span className="text-slate-600">Partner enrollments</span><span className="font-semibold">{statementData.partnerStudentCount}</span></div>
                    <div className="flex justify-between py-0.5"><span className="text-slate-600">Direct admissions</span><span className="font-semibold">{statementData.directStudentCount}</span></div>
                    {statementData.studyAbroadEnabled && (
                      <div className="flex justify-between py-0.5"><span className="text-slate-600">Study abroad</span><span className="font-semibold">{statementData.studyAbroadStudentCount}</span></div>
                    )}
                    <div className="flex justify-between pt-1.5 mt-1 border-t border-slate-300 font-bold"><span>Total students</span><span>{statementData.totalStudentCount}</span></div>
                  </div>
                  <div className="text-xs">
                    {statementData.partnerEnabled && (
                      <div className="flex justify-between py-1 text-slate-600"><span>Academic Partner</span><span>{CS()}{statementData.partnerSubtotal.toLocaleString(numLocale())}</span></div>
                    )}
                    <div className="flex justify-between py-1 text-slate-600"><span>Direct Admissions</span><span>{CS()}{statementData.directEnrollmentTotal.toLocaleString(numLocale())}</span></div>
                    {statementData.studyAbroadEnabled && (
                      <div className="flex justify-between py-1 text-slate-600"><span>Study Abroad</span><span>{CS()}{statementData.studyAbroadSubtotal.toLocaleString(numLocale())}</span></div>
                    )}
                    {statementData.centerEnabled && (
                      <div className="flex justify-between py-1 text-slate-600"><span>Academic Center</span><span>{CS()}{statementData.centerSubtotal.toLocaleString(numLocale())}</span></div>
                    )}
                    <div className="flex justify-between mt-2 py-2 px-3 bg-slate-800 text-white text-sm font-bold">
                      <span>Total Amount Due</span>
                      <span>{CS()}{statementData.totalAmount.toLocaleString(numLocale())}</span>
                    </div>
                  </div>
                </div>

                {/* Footer */}
                <div className="mt-10 pt-3 border-t border-slate-300 flex items-end justify-between text-[10px] text-slate-500">
                  <div>
                    <p>This is a computer-generated bill issued by <strong className="text-slate-700">Pype ERM</strong> and does not require a signature.</p>
                    <p className="mt-0.5">Student-level details are available on request.</p>
                  </div>
                  <div className="text-right">
                    <p>Generated on {statementData.generatedAt}</p>
                  </div>
                </div>
              </div>

            {/* Statement Dialog Footer (UI controls OUTSIDE the printable PDF area) */}
            <DialogFooter className="print:hidden pt-4 flex items-center justify-between sm:justify-between border-t mt-4">
              <div>
                {statementData.enrollments && statementData.enrollments.length > 0 && (
                  <Button 
                    type="button" 
                    variant="outline" 
                    size="sm" 
                    className="h-9 text-xs"
                    onClick={() => handleDownloadEnrollmentsCSV(statementData.enrollments!, `Enrollments_${statementData.invoiceNo}.csv`)}
                  >
                    <Download className="w-3.5 h-3.5 mr-1.5" /> Download Enrollments (CSV)
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" size="sm" className="h-9 text-xs" onClick={() => setStatementDialogOpen(false)}>Close</Button>
                <Button 
                  type="button" 
                  size="sm" 
                  className="h-9 text-xs bg-green-600 hover:bg-green-700 text-white" 
                  onClick={() => handleDownloadStatementPDF(statementData.invoiceNo)}
                >
                  <Download className="w-4 h-4 mr-1.5" /> Download PDF
                </Button>
                <Button type="button" variant="outline" size="sm" className="h-9 text-xs" onClick={() => window.print()}>
                  <Printer className="w-4 h-4 mr-1.5" /> Print
                </Button>
              </div>
            </DialogFooter>
          </>
        )}
        </DialogContent>
      </Dialog>

      {/* DIALOG: Generate Bill — pick month + simple overview */}
      <Dialog open={!!generateOrgId} onOpenChange={(o) => { if (!o) setGenerateOrgId(null); }}>
        <DialogContent className="max-w-md">
          {(() => {
            const org = organizations.find(o => o.id === generateOrgId);
            if (!org) return null;
            const d = getOrgPlanDetails(org);
            const money = (n: number) => `${CS()}${n.toLocaleString(numLocale())}`;
            const lines: { label: string; count?: number; amount: number }[] = [];
            if (d.hasAcademicPartners) {
              lines.push({ label: 'Academic Partner base', amount: d.academicPartnerBasePrice });
              lines.push({ label: 'Partner students', count: d.partnerStudentCount, amount: d.partnerEnrollmentTotal });
            }
            lines.push({ label: 'Direct students', count: d.directStudentCount, amount: d.directEnrollmentTotal });
            if (d.hasStudyAbroad) lines.push({ label: 'Study Abroad', count: d.studyAbroadStudentCount, amount: d.effectiveStudyAbroadTotal });
            if (d.hasAcademicCenters) lines.push({ label: 'Academic Center base', amount: d.academicCenterBasePrice });
            return (
              <>
                <DialogHeader>
                  <DialogTitle>Generate bill</DialogTitle>
                  <DialogDescription>{org.name}</DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Billing month</Label>
                    <Select value={selectedMonth} onValueChange={setSelectedMonth}>
                      <SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {monthOptions.map(m => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="rounded-lg border p-3 text-xs space-y-1.5">
                    {loading ? (
                      <div className="flex items-center gap-2 text-muted-foreground py-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading {selectedMonthLabel}…</div>
                    ) : (
                      <>
                        {lines.map(l => (
                          <div key={l.label} className="flex justify-between">
                            <span className="text-muted-foreground">{l.label}{l.count !== undefined ? ` (${l.count})` : ''}</span>
                            <span className="font-medium">{money(l.amount)}</span>
                          </div>
                        ))}
                        <div className="flex justify-between pt-1.5 mt-1 border-t font-semibold text-sm">
                          <span>Total · {d.totalStudentCount} students</span>
                          <span>{money(d.totalBill)}</span>
                        </div>
                      </>
                    )}
                  </div>
                  <div className="rounded-lg border overflow-hidden">
                    <div className="px-3 py-1.5 bg-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Students by month</div>
                    <div className="max-h-44 overflow-y-auto">
                      {monthlyCountsLoading ? (
                        <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading…</div>
                      ) : (
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-muted-foreground">
                              <th className="text-left font-medium px-3 py-1">Month</th>
                              <th className="text-right font-medium px-2 py-1">Partner</th>
                              <th className="text-right font-medium px-2 py-1">Direct</th>
                              {d.hasStudyAbroad && <th className="text-right font-medium px-2 py-1">Abroad</th>}
                              <th className="text-right font-medium px-3 py-1">Total</th>
                            </tr>
                          </thead>
                          <tbody>
                            {monthlyCounts.map(m => (
                              <tr
                                key={m.month}
                                onClick={() => setSelectedMonth(m.month)}
                                className={`cursor-pointer border-t hover:bg-muted/40 ${m.month === selectedMonth ? 'bg-emerald-50 font-semibold' : ''}`}
                              >
                                <td className="px-3 py-1">{m.label}</td>
                                <td className="px-2 py-1 text-right">{m.partner}</td>
                                <td className="px-2 py-1 text-right">{m.direct}</td>
                                {d.hasStudyAbroad && <td className="px-2 py-1 text-right">{m.studyAbroad}</td>}
                                <td className="px-3 py-1 text-right">{m.total}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>
                  {d.generatedBillForSelectedMonth && (
                    <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">
                      A bill for {selectedMonthLabel} already exists ({d.generatedBillForSelectedMonth.billNo}). Generating again will replace it.
                    </p>
                  )}
                </div>
                <DialogFooter>
                  <Button variant="outline" size="sm" onClick={() => setGenerateOrgId(null)}>Cancel</Button>
                  <Button
                    size="sm"
                    className="bg-green-600 hover:bg-green-700 text-white"
                    disabled={loading || generatingId === org.id}
                    onClick={async () => { await handleGenerateBill(org); setGenerateOrgId(null); }}
                  >
                    {generatingId === org.id ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Receipt className="w-3.5 h-3.5 mr-1" />}
                    Generate bill
                  </Button>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* DIALOG 3: Month Enrollments Dialog */}
      <Dialog open={enrollmentsDialogOpen} onOpenChange={setEnrollmentsDialogOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex items-center gap-2">
              <Users className="w-5 h-5 text-green-600" />
              <DialogTitle>
                Enrollments: {activeOrgEnrollments?.org.name} ({activeOrgEnrollments?.monthLabel})
              </DialogTitle>
            </div>
            <DialogDescription>
              Review all student enrollments for this monthly billing cycle, distinguishing between Academic Partner centers and Direct Admissions.
            </DialogDescription>
          </DialogHeader>

          {activeOrgEnrollments && (() => {
            const { org, monthLabel, list } = activeOrgEnrollments;
            const details = getOrgPlanDetails(org);

            const filteredList = list.filter(s => {
              if (enrollmentsTypeFilter === 'partner' && !s.isPartnerEnrollment) return false;
              if (enrollmentsTypeFilter === 'direct' && s.isPartnerEnrollment) return false;

              if (!enrollmentsSearch) return true;
              const q = enrollmentsSearch.toLowerCase();
              return (
                s.studentName.toLowerCase().includes(q) ||
                s.studentEmail.toLowerCase().includes(q) ||
                s.enrollmentNumber.toLowerCase().includes(q) ||
                s.programName.toLowerCase().includes(q) ||
                (s.studyCenterName && s.studyCenterName.toLowerCase().includes(q))
              );
            });

            const partnerCount = list.filter(e => e.isPartnerEnrollment).length;
            const directCount = list.filter(e => !e.isPartnerEnrollment).length;

            return (
              <div className="space-y-4 pt-1">
                {/* Information Callout */}
                <div className="rounded-xl border border-green-100 bg-green-50/50 dark:bg-green-950/20 dark:border-green-900/40 p-3 flex items-start gap-2.5 text-xs">
                  <Info className="w-4 h-4 text-green-600 shrink-0 mt-0.5" />
                  <div className="text-muted-foreground">
                    <strong className="text-foreground">Monthly Enrollment Breakdown: </strong>
                    Academic Partner enrollments are billed at {CS()}{details.academicPartnerPerEnrollmentFee}/partner student. Direct admissions are billed at {CS()}{details.directPerEnrollmentFee}/direct student.
                  </div>
                </div>

                {/* Summary Banner with Type Filters */}
                <div className="p-3.5 rounded-xl border bg-muted/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEnrollmentsTypeFilter('all')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                        enrollmentsTypeFilter === 'all' 
                          ? 'bg-foreground text-background shadow-xs' 
                          : 'bg-background hover:bg-muted text-muted-foreground'
                      }`}
                    >
                      All ({list.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setEnrollmentsTypeFilter('partner')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                        enrollmentsTypeFilter === 'partner' 
                          ? 'bg-green-600 text-white shadow-xs' 
                          : 'bg-background hover:bg-muted text-muted-foreground'
                      }`}
                    >
                      Academic Partners ({partnerCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setEnrollmentsTypeFilter('direct')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                        enrollmentsTypeFilter === 'direct' 
                          ? 'bg-slate-700 text-white shadow-xs' 
                          : 'bg-background hover:bg-muted text-muted-foreground'
                      }`}
                    >
                      Direct Admissions ({directCount})
                    </button>
                  </div>

                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <Input 
                      placeholder="Search student, email, enroll #..."
                      value={enrollmentsSearch}
                      onChange={e => setEnrollmentsSearch(e.target.value)}
                      className="pl-8 h-8 text-xs bg-background"
                    />
                  </div>
                </div>

                {/* Billed Partner & Direct Usage Summary */}
                <div className="flex items-center justify-between text-xs px-1 text-muted-foreground">
                  <div>
                    Partner Students: <strong className="text-foreground">{partnerCount}</strong> × {CS()}{details.academicPartnerPerEnrollmentFee} = <strong className="text-green-600 dark:text-green-400">{CS()}{(partnerCount * details.academicPartnerPerEnrollmentFee).toLocaleString(numLocale())}</strong>
                  </div>
                  <div>
                    Direct Admissions: <strong className="text-foreground">{directCount}</strong> × {CS()}{details.directPerEnrollmentFee} = <strong className="text-foreground">{CS()}{(directCount * details.directPerEnrollmentFee).toLocaleString(numLocale())}</strong>
                  </div>
                </div>

                {/* Enrollments Table */}
                {enrollmentsLoading ? (
                  <div className="flex justify-center items-center py-16">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
                  </div>
                ) : filteredList.length === 0 ? (
                  <div className="rounded-xl border border-dashed p-10 text-center text-muted-foreground space-y-1">
                    <Users className="w-8 h-8 mx-auto text-muted-foreground/40 mb-2" />
                    <p className="text-sm font-semibold text-foreground">
                      {list.length === 0 ? `No enrollments found for ${monthLabel}` : 'No matching students'}
                    </p>
                    <p className="text-xs">
                      {list.length === 0 
                        ? 'Only students enrolled in this specific calendar month are counted in this billing cycle.' 
                        : 'Try adjusting your search criteria or tab filters.'}
                    </p>
                  </div>
                ) : (
                  <div className="rounded-xl border border-border/80 overflow-hidden shadow-xs">
                    <Table>
                      <TableHeader className="[&_tr]:border-0 [&_th]:bg-[#f4f6f3] [&_th:first-child]:rounded-l-full [&_th:last-child]:rounded-r-full">
                        <TableRow>
                          <TableHead className="text-xs font-semibold w-10">#</TableHead>
                          <TableHead className="text-xs font-semibold">Student</TableHead>
                          <TableHead className="text-xs font-semibold">Enrollment #</TableHead>
                          <TableHead className="text-xs font-semibold">Channel / Center</TableHead>
                          <TableHead className="text-xs font-semibold">Program</TableHead>
                          <TableHead className="text-xs font-semibold">Enrolled Date</TableHead>
                          <TableHead className="text-xs font-semibold text-center">Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredList.map((st, idx) => (
                          <TableRow key={st.id || idx} className="hover:bg-muted/30">
                            <TableCell className="text-xs text-muted-foreground font-mono">{idx + 1}</TableCell>
                            <TableCell>
                              <div className="font-medium text-xs text-foreground">{st.studentName}</div>
                              <div className="text-[11px] text-muted-foreground">{st.studentEmail}</div>
                            </TableCell>
                            <TableCell className="font-mono text-xs font-medium">
                              {st.enrollmentNumber}
                            </TableCell>
                            <TableCell>
                              {st.isPartnerEnrollment ? (
                                <Badge variant="outline" className="text-[10px] bg-green-50 text-green-700 border-green-200 dark:bg-green-950/40 dark:text-green-300">
                                  Partner: {st.studyCenterName || 'Study Center'}
                                </Badge>
                              ) : (
                                <Badge variant="secondary" className="text-[10px] text-muted-foreground">
                                  Direct Admission
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell className="text-xs font-medium">
                              {st.programName}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {st.enrolledAt ? new Date(st.enrolledAt).toLocaleDateString() : '—'}
                            </TableCell>
                            <TableCell className="text-center">
                              <Badge variant="outline" className="text-[10px] capitalize">
                                {st.status}
                              </Badge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}

                <DialogFooter className="pt-2 flex items-center justify-between sm:justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                      Showing {filteredList.length} of {list.length} student(s)
                    </span>
                    {filteredList.length > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 text-xs text-green-600 hover:text-green-800"
                        onClick={() => handleDownloadEnrollmentsCSV(filteredList, `Enrollments_${org.name.replace(/\s+/g, '_')}_${monthLabel.replace(/\s+/g, '_')}.csv`)}
                      >
                        <Download className="w-3 h-3 mr-1" /> Export CSV
                      </Button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => setEnrollmentsDialogOpen(false)}>
                      Close
                    </Button>
                    <Button 
                      type="button" 
                      size="sm" 
                      className="bg-green-600 hover:bg-green-700 text-white"
                      onClick={() => {
                        setEnrollmentsDialogOpen(false);
                        handleGenerateBill(org);
                      }}
                    >
                      <Receipt className="w-3.5 h-3.5 mr-1" /> Generate Bill for {monthLabel}
                    </Button>
                  </div>
                </DialogFooter>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}


const TILE_TONES = {
  indigo: { box: 'border-transparent bg-[#f4f6f3] dark:bg-muted/30', icon: 'bg-[#256c1d]', text: 'text-[#256c1d] dark:text-emerald-300' },
  slate: { box: 'border-transparent bg-[#f4f6f3] dark:bg-muted/30', icon: 'bg-[#0b1d14]', text: 'text-foreground' },
  sky: { box: 'border-transparent bg-[#f4f6f3] dark:bg-muted/30', icon: 'bg-[#54b947]', text: 'text-[#256c1d] dark:text-emerald-300' },
  emerald: { box: 'border-transparent bg-[#f4f6f3] dark:bg-muted/30', icon: 'bg-[#8ae47e] !text-[#0b1d14]', text: 'text-[#256c1d] dark:text-emerald-300' },
} as const;

/** One billable component of an organization's plan: what it is, how it is priced, what it adds to the bill. */
function ComponentTile({ icon: Icon, tone, title, enabled, amount, lines }: {
  icon: any;
  tone: keyof typeof TILE_TONES;
  title: string;
  enabled: boolean;
  amount: number;
  lines: string[];
}) {
  const t = TILE_TONES[tone];
  if (!enabled) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 p-4 opacity-60">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-muted text-muted-foreground flex items-center justify-center"><Icon className="w-3.5 h-3.5" /></div>
          <span className="text-sm font-medium text-muted-foreground">{title}</span>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">Not enabled for this organization</p>
      </div>
    );
  }
  return (
    <div className={`rounded-2xl border p-4 ${t.box}`}>
      <div className="flex items-center gap-2">
        <div className={`w-8 h-8 rounded-full text-white flex items-center justify-center ${t.icon}`}><Icon className="w-3.5 h-3.5" /></div>
        <span className="text-sm font-medium">{title}</span>
      </div>
      <p className={`mt-3 text-xl font-semibold tracking-tight ${t.text}`}>{CS()}{amount.toLocaleString(numLocale())}</p>
      <div className="mt-1 space-y-0.5">
        {lines.map(l => <p key={l} className="text-[11px] text-muted-foreground">{l}</p>)}
      </div>
    </div>
  );
}
