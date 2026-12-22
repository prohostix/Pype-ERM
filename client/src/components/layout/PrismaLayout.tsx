import { PageErrorBoundary } from '@/components/PageErrorBoundary';
import { useState, useEffect } from 'react';
import {
  Database,
  ChevronRight,
  LogOut,
  Search,
  Sun,
  Moon,
  LayoutDashboard,
  Users,
  CheckCircle2,
  Building2,
  GraduationCap,
  FileText,
  TrendingUp,
  UserCircle,
  Settings,
  ShieldCheck,
  Calendar,
  MessageSquare,
  Wallet,
  Clock,
  Menu,
  GitBranch,
  Bell,
  Video,
  BookOpen,
  Target,
  Activity,
  Sparkles
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { PunchWidget } from '@/components/attendance/PunchWidget';
import { useAuth } from '@/hooks/useAuth';
import { LeaveAllocationReminder } from '@/components/layout/LeaveAllocationReminder';
import api from '@/lib/api';
import { EnrollStudentPanel } from '../panels/EnrollStudentPanel';
import { CardHint } from '../panels/CardHint';
import { menuHint } from '@/lib/menuHints';
import { AutoPageGuide } from '../panels/AutoPageGuide';
import { AutoHints } from '../panels/AutoHints';
import { InternalMarksPanel } from '../panels/InternalMarksPanel';
import { StudyCenterWalletPanel } from '../panels/StudyCenterWalletPanel';
import { StudyCenterEnrollmentsPanel } from '../panels/StudyCenterEnrollmentsPanel';

export interface TableItem {
  hint?: string; // overrides the sidebar hint from lib/menuHints
  id: string;
  label: string;
  icon?: React.ReactNode;
  isSection?: boolean;
}

interface PrismaLayoutProps {
  children: React.ReactNode;
  tables: string[] | TableItem[];
  activeTable: string;
  onTableChange: (table: string) => void;
  onLogout?: () => void;
  userName?: string;
  userAvatar?: string | null;
  userRole?: string;
  userId?: string;
  organizationId?: string;
  schema?: string;
}

export function PrismaLayout({
  children,
  tables,
  activeTable,
  onTableChange,
  onLogout,
  userName,
  userAvatar,
  userRole,
  userId,
  organizationId,
  schema = 'public'
}: PrismaLayoutProps) {
  const { user } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isDarkMode, setIsDarkMode] = useState(() => {
    return document.documentElement.classList.contains('dark') ||
      localStorage.getItem('theme') === 'dark';
  });

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  }, [isDarkMode]);

  // Public pages (landing, sign-in) are light only, so leave dark mode behind when the app shell goes away.
  useEffect(() => () => document.documentElement.classList.remove('dark'), []);

  const toggleTheme = () => setIsDarkMode(!isDarkMode);

  // Attendance settings, salary config and leave allocation are HR admin tools.
  // The server only accepts these roles, so other roles never see the menu items.
  const canManageHRSettings = ['hr_admin', 'hr_sub_admin'].includes(userRole || '');

  // Normalize tables to TableItem format with enhanced icons
  const normalizedTables: TableItem[] = tables.map(table => {
    if (typeof table === 'string') {
      return {
        id: table,
        label: table.split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' '),
        icon: getLucideIcon(table)
      };
    }
    if (table.isSection) return table;
    // If icon is a string (emoji), replace with lucide icon
    return {
      ...table,
      icon: typeof table.icon === 'string' ? getLucideIcon(table.id) : (table.icon ?? getLucideIcon(table.id))
    };
  });

  const filteredTables = normalizedTables.filter(table =>
    table.isSection ||
    table.label.toLowerCase().includes(searchQuery.toLowerCase()) ||
    table.id.toLowerCase().includes(searchQuery.toLowerCase())
  );

  function getLucideIcon(tableId: string): React.ReactNode {
    const iconClass = "w-4 h-4";
    switch (tableId) {
      case 'dashboard':
      case 'overview': return <LayoutDashboard className={iconClass} />;
      case 'ai_reports': return <Sparkles className={iconClass} />;
      case 'usage': return <Activity className={iconClass} />;
      case 'audit_logs': return <ShieldCheck className={iconClass} />;
      case 'classes':
      case 'live_classes': return <Video className={iconClass} />;
      case 'materials': return <BookOpen className={iconClass} />;
      case 'exams': return <ShieldCheck className={iconClass} />;
      case 'users':
      case 'incentive_approval':
      case 'salary_approval':
      case 'managers': return <Users className={iconClass} />;
      case 'students':
      case 'enroll_student': return <GraduationCap className={iconClass} />;
      case 'invoices':
      case 'program_fees':
      case 'fees':
      case 'fee_structures':
      case 'admission_review':
      case 'admission_status_overview':
      case 'admission_pipeline':
      case 'provisional_enrollment':
      case 'bill_receipts':
      case 'committed_payments':
      case 'discounts':
      case 'leave-alloc': return <FileText className={iconClass} />;
      case 'leads':
      case 'targets':
      case 'kpi-kra':
      case 'sales_target':
      case 'my_target':
      case 'performance': return <TrendingUp className={iconClass} />;
      case 'employees': return <UserCircle className={iconClass} />;
      case 'departments':
      case 'universities':
      case 'study_centers':
      case 'study-centers':
      case 'branches': return <Building2 className={iconClass} />;
      case 'organizations': return <ShieldCheck className={iconClass} />;
      case 'tasks':
      case 'my_tasks':
      case 'delete_approvals': return <CheckCircle2 className={iconClass} />;
      case 'calendar':
      case 'sessions':
      case 'admission_sessions': return <Calendar className={iconClass} />;
      case 'meetings':
      case 'class-meetings': return <Video className={iconClass} />;
      case 'holidays':
      case 'leaves':
      case 'leave_requests':
      case 'my_leaves':
      case 'vacancies': return <Calendar className={iconClass} />;
      case 'complaints':
      case 'notice_board':
      case 'notice-board': return <MessageSquare className={iconClass} />;
      case 'payroll':
      case 'my_payslips':
      case 'payslips':
      case 'wallet_topups':
      case 'center_wallet': return <Wallet className={iconClass} />;
      case 'attendance':
      case 'activity_report':
      case 'activity-logs':
      case 'my_attendance':
      case 'pending_payment':
      case 'pending_payments':
      case 'auth_fees': return <Clock className={iconClass} />;
      case 'hierarchy':
      case 'my_subdept':
      case 'sub_departments':
      case 'subdepartments': return <GitBranch className={iconClass} />;
      case 'announcements':
      case 'notifications': return <Bell className={iconClass} />;
      case 'programs':
      case 'ld_portal':
      case 'ld-portal':
      case 'center_enrollments':
      case 'admissions':
      case 'enrollments':
      case 'student_collections':
      case 'enrollments_finance': return <GraduationCap className={iconClass} />;
      case 'licenses': return <ShieldCheck className={iconClass} />;
      case 'centers':
      case 'pending_verification': return <ShieldCheck className={iconClass} />;
      case 'program_allocations':
      case 'payroll-batches':
      case 'payroll_batches': return <FileText className={iconClass} />;
      case 'marks': return <FileText className={iconClass} />;
      case 'polls':
      case 'my_team': return <Users className={iconClass} />;
      case 'settings':
      case 'salary-config':
      case 'att-settings': return <Settings className={iconClass} />;
      case 'org-chart': return <GitBranch className={iconClass} />;
      case 'invite_links': return <TrendingUp className={iconClass} />;
      case 'escalations': return <FileText className={iconClass} />;
      case 'expenses':
      case 'payment_gateway':
      case 'wallet_topup':
      case 'university_fee':
      case 'university_commissions':
      case 'income':
      case 'finance_heads':
      case 'payments': return <Wallet className={iconClass} />;
      case 'refer_admission': return <TrendingUp className={iconClass} />;
      case 'terms': return <ShieldCheck className={iconClass} />;
      case 'help': return <MessageSquare className={iconClass} />;
      case 'income_expense':
      case 'profit_loss':
      case 'collection_report':
      case 'fee_pending_report':
      case 'incentive_report': return <FileText className={iconClass} />;
      case 'my_leave_request': return <Calendar className={iconClass} />;
      case 'pay_slips': return <FileText className={iconClass} />;
      default: return <FileText className={iconClass} />;
    }
  }

  const activeTableItem = normalizedTables.find(t => !t.isSection && t.id === activeTable) || normalizedTables.find(t => !t.isSection);

  return (
    <div className="h-dvh flex bg-[#f2f4f0] dark:bg-background font-sans overflow-hidden relative">
      {/* Mobile Sidebar Overlay */}
      {isSidebarOpen && (
        <div
          className="fixed inset-0 bg-background/80 backdrop-blur-sm z-40 lg:hidden"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      {/* Premium Sidebar */}
      <aside className={cn(
        "fixed inset-y-0 left-0 w-[260px] flex flex-col z-50 transition-all duration-300 lg:relative lg:translate-x-0 lg:m-3 lg:h-[calc(100vh-1.5rem)] rounded-r-[28px] lg:rounded-[28px] border-0",
        "bg-[#0b1d14] text-slate-100 shadow-[0_20px_50px_-20px_rgba(4,18,10,0.6)]",
        isSidebarOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full"
      )}>

        <div className="h-[80px] flex items-center px-5 gap-3 relative z-10">
          {/* Platform Branding */}
          <div className="flex flex-col items-center justify-center flex-shrink-0 min-w-[50px]">
            <img src="/erm-logo-white.png" alt="Pype ERM Logo" className="h-14 w-auto opacity-90" />
            {/* <span className="text-[8px] font-black tracking-[0.15em] text-slate-400 mt-1 uppercase">Pype ERM</span> */}
          </div>

          {/* Divider */}
          <div className="w-px h-10 bg-white/10 shrink-0" />

          {/* Organization Branding */}
          <div className="flex flex-col overflow-hidden justify-center flex-1 pl-1">
            {user?.organization?.logo ? (
              <img src={api.getFileUrl(user.organization.logo)} alt={user.organization.name || "Organization Logo"} className="max-h-10 w-auto object-contain drop-shadow-sm self-start" />
            ) : (
              <div className="flex flex-col">
                <span className="text-[9px] text-emerald-400/80 uppercase font-bold tracking-widest truncate mb-0.5">Workspace</span>
                <span className="font-bold text-[13px] leading-tight tracking-tight text-slate-100 truncate" title={user?.organization?.name || "Organization"}>
                  {user?.organization?.name || "Organization"}
                </span>
              </div>
            )}
          </div>
          {/* Mobile Close Button */}
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden ml-auto h-8 w-8 text-slate-400 hover:text-slate-100 hover:bg-white/10 rounded-lg"
            onClick={() => setIsSidebarOpen(false)}
          >
            <ChevronRight className="w-4 h-4 rotate-180" />
          </Button>
        </div>

        <div className="p-4 relative z-10">
          <div className="relative group">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-emerald-400/60 group-focus-within:text-[#54b947] transition-colors" />
            <input
              placeholder="Search features..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-10 pl-10 pr-4 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-sm text-slate-200 outline-none focus:border-[#54b947]/60 focus:ring-1 focus:ring-[#54b947]/30 transition-all placeholder:text-slate-400/50"
            />
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto pb-6 relative z-10 flex flex-col gap-1.5 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
          <div className="px-6 mb-2 mt-4">
            <span className="text-[10px] font-bold text-emerald-400/80 uppercase tracking-[0.2em]">Main Navigation</span>
          </div>
          {filteredTables.map((table) => {
            if (table.isSection) {
              return (
                <div key={table.id} className="px-6 pt-5 pb-1">
                  <span className="text-[10px] font-bold text-emerald-400/80 uppercase tracking-[0.2em]">{table.label}</span>
                </div>
              );
            }
            const isActive = activeTable === table.id;
            return (
              <CardHint key={table.id} text={table.hint ?? menuHint(table.id, userRole)} side="right">
                <button
                  onClick={() => { onTableChange(table.id); setIsSidebarOpen(false); }}
                  className={cn(
                    'min-h-[46px] py-2.5 mx-3 px-4 flex items-center gap-3 text-sm text-left rounded-full outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8ae47e]/60 border-0 transition-colors duration-200',
                    isActive
                      ? 'bg-[#8ae47e] text-[#0b1d14] font-semibold'
                      : 'bg-transparent text-slate-300 hover:bg-white/10 hover:text-white'
                  )}
                >
                  <span className={cn('shrink-0 [&>svg]:w-[18px] [&>svg]:h-[18px]', isActive ? 'text-[#0b1d14]' : 'text-slate-400')}>
                    {table.icon}
                  </span>
                  <span className="truncate">{table.label}</span>
                </button>
              </CardHint>
            );
          })}
        </nav>

        <div className="p-4 relative z-10">
          <div className="flex items-center gap-3 px-2 py-2 mb-4">
            <div className="w-10 h-10 rounded-xl bg-[#54b947]/20 border border-[#54b947]/40 flex items-center justify-center text-[#8ae47e] font-bold shrink-0 shadow-sm overflow-hidden">
              {userAvatar ? <img src={api.getFileUrl(userAvatar)} alt={userName || 'User'} className="w-full h-full object-cover" /> : (userName?.charAt(0) || 'U')}
            </div>
            <div className="flex flex-col min-w-0">
              <span className="text-sm font-semibold truncate text-slate-200">{userName || 'User'}</span>
              <span className="text-[10px] text-emerald-400/90 font-medium truncate uppercase tracking-wider">{(userRole === 'student' ? 'student' : userRole)?.replace(/_/g, ' ')}</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={toggleTheme}
              className="flex items-center justify-center gap-2 h-9 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-slate-100 transition-all text-xs font-medium"
            >
              {isDarkMode ? <Sun className="w-4 h-4 text-emerald-400" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              onClick={onLogout}
              className="flex items-center justify-center gap-2 h-9 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-rose-400 hover:text-rose-300 transition-all text-xs font-medium group"
            >
              <LogOut className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col overflow-hidden relative min-w-0 bg-transparent">
        <header className={cn(
          "h-14 sm:h-[72px] flex items-center px-4 lg:px-8 gap-3 sm:gap-4 sticky top-0 z-20 transition-all safe-area-pt",
          // Students on a phone get an app-style bar: solid, with the notch kept clear
          userRole === 'student' ? "bg-[#f2f4f0]/95 dark:bg-background/95 backdrop-blur-md border-b border-border/40 lg:border-0 lg:bg-transparent" : "bg-transparent"
        )}>

          <Button
            variant="ghost"
            size="icon"
            className={cn("lg:hidden hover:bg-muted/80 rounded-xl transition-all", userRole === 'student' && "hidden")}
            onClick={() => setIsSidebarOpen(true)}
          >
            <Menu className="w-5 h-5" />
          </Button>

          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              className={cn("h-11 w-11 shrink-0 rounded-full bg-white dark:bg-card shadow-sm border border-slate-200/70 dark:border-white/10 flex items-center justify-center text-slate-600 dark:text-muted-foreground hover:bg-slate-50 hover:border-slate-300 dark:hover:bg-muted hover:text-foreground transition-all group outline-none focus-visible:ring-2 focus-visible:ring-[#54b947]/50", userRole === 'student' && activeTable === 'dashboard' && "hidden lg:flex")}
              onClick={() => window.history.back()}
              title="Go Back"
              aria-label="Go back"
            >
              <ChevronRight className="w-4 h-4 rotate-180 group-hover:-translate-x-0.5 transition-transform" />
            </button>
            <div className="flex flex-col min-w-0">
              <span className="text-xl sm:text-2xl font-semibold text-foreground tracking-tight leading-tight truncate">{activeTableItem?.label}</span>
              <span className="text-xs text-muted-foreground hidden sm:block truncate">Hello, {userName || 'there'}</span>
            </div>
          </div>

          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <AutoPageGuide pageName={activeTableItem?.label || 'this page'} purpose={menuHint(activeTable || '', userRole)} />

            <div className="hidden md:flex items-center gap-2 h-11 px-4 rounded-full bg-white dark:bg-card shadow-sm border border-slate-200/70 dark:border-white/10">
              <span className="w-1.5 h-1.5 rounded-full bg-[#54b947] animate-pulse" />
              <span className="text-xs font-medium text-slate-600 dark:text-muted-foreground capitalize">{schema}</span>
            </div>

            {!['student', 'teacher'].includes(userRole || '') && (
              <PunchWidget compact={true} />
            )}

            <div className="flex items-center justify-center h-11 w-11 rounded-full bg-white dark:bg-card shadow-sm border border-slate-200/70 dark:border-white/10">
              <NotificationBell userId={userId} organizationId={organizationId} />
            </div>

            {/* Settings dropdown */}
            <div className="relative">
              <button
                className="h-11 w-11 rounded-full bg-white dark:bg-card shadow-sm border border-slate-200/70 dark:border-white/10 flex items-center justify-center hover:bg-slate-50 hover:border-slate-300 dark:hover:bg-muted transition-all outline-none focus-visible:ring-2 focus-visible:ring-[#54b947]/50 "
                onClick={() => setIsSettingsOpen(o => !o)}
                title="Settings"
              >
                <Settings className="w-[18px] h-[18px] text-slate-600 dark:text-muted-foreground" />
              </button>
              {isSettingsOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setIsSettingsOpen(false)} />
                  <div className="absolute right-0 top-full mt-2 w-56 bg-popover border border-border rounded-xl shadow-xl z-40 overflow-hidden animate-in fade-in slide-in-from-top-2 duration-150">
                    {canManageHRSettings && (<>
                    <div className="px-3 py-2 border-b border-border">
                      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Settings</p>
                    </div>
                    <div className="p-1">
                      <button
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-foreground hover:bg-muted transition-colors text-left"
                        onClick={() => { onTableChange('att-settings'); setIsSettingsOpen(false); }}
                      >
                        <Clock className="w-4 h-4 text-muted-foreground" />
                        Attendance Settings
                      </button>
                      <button
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-foreground hover:bg-muted transition-colors text-left"
                        onClick={() => { onTableChange('salary-config'); setIsSettingsOpen(false); }}
                      >
                        <Settings className="w-4 h-4 text-muted-foreground" />
                        Salary Config
                      </button>
                      <button
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-foreground hover:bg-muted transition-colors text-left"
                        onClick={() => { onTableChange('leave-alloc'); setIsSettingsOpen(false); }}
                      >
                        <Calendar className="w-4 h-4 text-muted-foreground" />
                        Leave Allocation
                      </button>
                    </div>
                    </>)}
                    <div className={canManageHRSettings ? 'p-1 border-t border-border' : 'p-1'}>
                      <button
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-foreground hover:bg-muted transition-colors text-left"
                        onClick={() => { toggleTheme(); setIsSettingsOpen(false); }}
                      >
                        {isDarkMode ? <Sun className="w-4 h-4 text-muted-foreground" /> : <Moon className="w-4 h-4 text-muted-foreground" />}
                        {isDarkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                      </button>
                      <button
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors text-left"
                        onClick={() => { onLogout?.(); setIsSettingsOpen(false); }}
                      >
                        <LogOut className="w-4 h-4" />
                        Sign Out
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div title={userName || 'User'} className="h-11 w-11 shrink-0 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold text-sm flex items-center justify-center shadow-sm transition-colors cursor-default overflow-hidden">
              {userAvatar ? <img src={api.getFileUrl(userAvatar)} alt={userName || 'User'} className="h-full w-full object-cover" /> : (userName?.charAt(0) || 'U').toUpperCase()}
            </div>
          </div>
        </header>

        <section className="flex-1 overflow-auto p-3 sm:p-4 lg:p-8 lg:pt-2 bg-transparent">
          <div key={activeTable} data-page-content className="max-w-[1600px] mx-auto animate-in fade-in zoom-in-[0.98] slide-in-from-bottom-4 duration-500 ease-out fill-mode-both">
            <PageErrorBoundary>{children}</PageErrorBoundary>
          </div>
        </section>
        <LeaveAllocationReminder />
        <AutoHints />
      </main>
    </div>
  );
}
