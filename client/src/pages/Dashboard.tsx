import { CollectionsPanel } from '@/components/panels/CollectionsPanel';
import { MyProfilePanel } from '@/components/panels/MyProfilePanel';
import { PageLoader } from '@/components/ui/page-loader';
import { useState, useEffect, type ReactElement } from 'react';
import { useAuth } from '@/hooks/useAuth';
import api from '@/lib/api';
import { ModernCEODashboard } from './ModernCEODashboard';
import { ModernFinanceDashboard } from './ModernFinanceDashboard';
import { ModernOpsDashboard } from './ModernOpsDashboard';
import { ModernHRDashboard } from './ModernHRDashboard';
import { ModernSalesDashboard } from './ModernSalesDashboard';
import { ModernSalesEntryDashboard } from './ModernSalesEntryDashboard';
import { ModernCollectionsDashboard } from './ModernCollectionsDashboard';
import { ModernSuperadminDashboard } from './ModernSuperadminDashboard';
import { ModernOrgAdminDashboard } from './ModernOrgAdminDashboard';
import { ModernStudyCenterDashboard } from './ModernStudyCenterDashboard';
import { ModernStudyAbroadPartnerDashboard } from './ModernStudyAbroadPartnerDashboard';
import { ModernEmployeeDashboard } from './ModernEmployeeDashboard';
import { ModernStaffPortal } from './ModernStaffPortal';
import { ModernBranchManagerDashboard } from './ModernBranchManagerDashboard';
import { ModernStudentPortal } from './ModernStudentPortal';
import { ModernFacultyPortal } from './ModernFacultyPortal';
import { AIReportBuilder } from '@/components/ai-reports/AIReportBuilder';
import { accessScreen } from '@/lib/accessPages';
import { WorkReportPanel, MyPerformancePanel } from '@/components/panels/WorkReportPanel';
import { WORK_REPORT_TAB, MY_PERFORMANCE_TAB } from '@/lib/workReport';
import { ComplaintsPanel } from '@/components/panels/ComplaintsPanel';
import { canRaiseComplaints, COMPLAINT_TABS } from '@/lib/complaints';


interface DashboardProps {
  onNavigateToTable?: (table: string) => void;
  useDepartmentDashboard?: boolean;
  initialTab?: string;
}

export function Dashboard({ onNavigateToTable, useDepartmentDashboard, initialTab }: DashboardProps) {
  const { user } = useAuth();
  const [departmentType, setDepartmentType] = useState<string | null>(null);
  const [hasSubDept, setHasSubDept] = useState(false);
  const [deptLoading, setDeptLoading] = useState(false);

  useEffect(() => {
    if (!useDepartmentDashboard || !user) return;
    const fetchDeptAndSubDept = async () => {
      setDeptLoading(true);
      try {
        // Fetch subdepartment status
        const subDeptId = (user as any).subDepartmentId;
        const subDept = typeof subDeptId === 'object' ? subDeptId : null;
        setHasSubDept(Boolean(subDeptId));

        // Fetch department type
        const dept = (user as any).department || user.departmentId;
        if (dept) {
          if (typeof dept === 'object' && (dept as any).type) {
            setDepartmentType((dept as any).type);
            setDeptLoading(false);
            return;
          }
          const deptId = typeof dept === 'object'
            ? (dept as any).id?.toString()
            : dept.toString();
          if (deptId) {
            const res = await api.get(`/departments/${deptId}`);
            if (res.data.data?.type) {
              setDepartmentType(res.data.data.type);
              setDeptLoading(false);
              return;
            }
          }
        }

        // Try from subdepartment parent
        const parentDeptId = subDept?.parentDeptId;
        if (parentDeptId) {
          if (typeof parentDeptId === 'object' && parentDeptId.type) {
            setDepartmentType(parentDeptId.type);
            setDeptLoading(false);
            return;
          }
          const pid = typeof parentDeptId === 'object' ? parentDeptId.id?.toString() : parentDeptId?.toString();
          if (pid) {
            const res = await api.get(`/departments/${pid}`);
            if (res.data.data?.type) {
              setDepartmentType(res.data.data.type);
              setDeptLoading(false);
              return;
            }
          }
        }

        // Last resort: fetch from /sub-departments/my
        try {
          const res = await api.get('/sub-departments/my');
          const parentType = res.data.data?.subDepartment?.parentDeptId?.type;
          if (parentType) {
            setDepartmentType(parentType);
          }
        } catch (_) {}
      } catch (err) {
        console.error('Failed to load dept for dashboard routing:', err);
      } finally {
        setDeptLoading(false);
      }
    };
    fetchDeptAndSubDept();
  }, [useDepartmentDashboard, user]);

  // "AI Reports" tab — Org Admin, CEO and General Manager only (the server enforces this too).
  // The panel name only picks which datasets are offered.
  const aiAllowed = ['org_admin', 'ceo', 'general_manager'].includes(user?.role || '');
  const ai = (panel: string, dashboard: ReactElement) =>
    (initialTab === 'ai_reports' && aiAllowed ? <AIReportBuilder panel={panel} /> : dashboard);

  const isBranchManager = Boolean((user as any)?.isBranchManager) && user?.role !== 'student';

  // All staff can raise a complaint, so this comes before the page blocks; the server decides who handles them
  if (initialTab && COMPLAINT_TABS.includes(initialTab) && canRaiseComplaints(user?.role)) return <ComplaintsPanel />;

  // The server decides who may see whose figures
  if (initialTab === WORK_REPORT_TAB) return <WorkReportPanel />;
  if (initialTab === MY_PERFORMANCE_TAB) return <MyPerformancePanel />;

  // A page added for this person, or one blocked for them, whatever their dashboard
  const accessPage = accessScreen(user, initialTab);
  if (accessPage) return accessPage;

  // Every user type can open their own profile, whatever their dashboard
  if (initialTab === 'my_profile') return <MyProfilePanel />;

  // Branch managers always get the branch dashboard — skip all other routing
  if (isBranchManager) {
    if (initialTab === 'collections') return <CollectionsPanel />;
    return ai('branch', <ModernBranchManagerDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
  }

  // While fetching department type, don't render anything yet to avoid flash
  if (useDepartmentDashboard && deptLoading) {
    return (
      <PageLoader label="Loading your dashboard" />
    );
  }

  // A Collection Agent of any role opens the Collections panel itself. Only some dashboards have a Collections tab
  // of their own (Organisation Admin, CEO, Collections, the plain employee dashboard); the server decides who may see it.
  if (initialTab === 'collections') {
    const hasOwnTab = ['org_admin', 'ceo', 'general_manager', 'superadmin', 'collections', 'collections_admin', 'finance_admin', 'finance_sub_admin', 'finance'].includes(user?.role || '');
    const employeeWithOwnTab = user?.role === 'employee' && (!useDepartmentDashboard || !departmentType
      || (hasSubDept ? ['collections', 'ceo', 'general_manager'].includes(departmentType) : !['sales', 'data_entry'].includes(departmentType)));
    if (!hasOwnTab && !employeeWithOwnTab) return <CollectionsPanel />;
  }

  // Route employees to department-specific dashboards
  if (useDepartmentDashboard) {
    const isSubDeptManager = hasSubDept;

    // If we have a department type, route accordingly
    if (departmentType) {
      // Regular employees (not sub-dept managers) always get the employee dashboard, except collections and sales
      if (!isSubDeptManager && departmentType !== 'collections' && departmentType !== 'sales' && departmentType !== 'data_entry') {
        return ai('employee', <ModernEmployeeDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
      }
      // Sub-dept managers and department employees get the department dashboard
      switch (departmentType) {
        case 'hr':
          return ai('hr', <ModernHRDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
        case 'finance':
          return ai('finance', <ModernFinanceDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
        case 'operations':
          return ai('ops', <ModernOpsDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
        case 'sales':
          return ai('sales', <ModernSalesDashboard initialTab={initialTab} isSubDeptManager={isSubDeptManager} onNavigate={onNavigateToTable} />);
        case 'data_entry':
          return <ModernSalesEntryDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
        case 'collections':
          return ai('collections', <ModernCollectionsDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
        case 'ceo':
        case 'general_manager':
          return ai('ceo', <ModernCEODashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
        case 'branch_manager':
          return ai('branch', <ModernBranchManagerDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
        default:
          return ai('employee', <ModernEmployeeDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
      }
    }

    // No department type found — sub-dept manager with unknown parent dept type
    // Show employee dashboard (it has a My Sub-Dept tab for sub-dept managers)
    return ai('employee', <ModernEmployeeDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
  }

  if (user?.role === 'superadmin') {
    return <ModernSuperadminDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
  }

  if (user?.role === 'ceo' || user?.role === 'general_manager') {
    return ai('ceo', <ModernCEODashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
  }

  if (user?.role === 'branch_manager') {
    return ai('branch', <ModernBranchManagerDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
  }

  if (user?.role === 'org_admin') {
    return ai('org_admin', <ModernOrgAdminDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
  }

  if (user?.role === 'faculty') {
    return ai('faculty', <ModernFacultyPortal initialTab={initialTab} onNavigate={onNavigateToTable} />);
  }

  if (['finance_admin', 'finance_sub_admin', 'finance'].includes(user?.role || '')) {
    return ai('finance', <ModernFinanceDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
  }

  if (['ops_admin', 'ops_sub_admin'].includes(user?.role || '')) {
    return ai('ops', <ModernOpsDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
  }

  if (user?.role === 'hr_admin' || user?.role === 'hr_sub_admin') {
    return ai('hr', <ModernHRDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
  }

  if (['sales_admin', 'sales_sub_admin', 'sales'].includes(user?.role || '')) {
    return ai('sales', <ModernSalesDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
  }

  if (user?.role === 'sales_entry') {
    return <ModernSalesEntryDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
  }

  if (['collections_admin', 'collections'].includes(user?.role || '')) {
    return ai('collections', <ModernCollectionsDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
  }

  if (user?.role === 'student') {
    return ai('student', <ModernStudentPortal initialTab={initialTab} onNavigate={onNavigateToTable} />);
  }

  if (user?.role === 'center_admin') {
    return ai('center', <ModernStudyCenterDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
  }

  if (user?.role === 'study_abroad_admin') {
    return <ModernStudyAbroadPartnerDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />;
  }

  if (user?.role === 'employee') {
    return ai('employee', <ModernEmployeeDashboard initialTab={initialTab} onNavigate={onNavigateToTable} />);
  }

  // Fallback for other staff/admin roles
  return ai('staff', <ModernStaffPortal />);
}
