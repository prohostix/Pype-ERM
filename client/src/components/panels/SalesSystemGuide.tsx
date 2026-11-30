import { useState } from 'react';
import { CircleHelp, ClipboardList, Link2, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

// "How to use" button on the Sales Admin and Sales Sub Admin overview pages; opens the system guide in a window.
// Keep in step with the sidebar in getSalesNavItems (ModernSalesDashboard).

const METHODS = [
  {
    title: 'Generate Student Link', icon: Link2, tab: 'invite_links',
    what: 'A link that the student opens to fill in their own application.',
    when: 'Use it when the student can fill in the form themselves.',
    where: 'Sidebar → Student Pipeline → Generate Student Link, or the overview card.',
    steps: ['Press Generate Invite and choose the university, program and session.', 'Send the copied link to the student.', 'When they apply, check it in Admission Status Overview and press Verify & Submit to Ops.'],
  },
  {
    title: 'Provisional Enrollment', icon: Zap, tab: 'provisional_enrollment',
    what: 'A quick enrollment with only a few details and the payment receipt.',
    when: 'Use it when the student has paid but the full details or documents are not ready.',
    where: 'Sidebar → Student Pipeline → Provisional Enrollment, or the overview card.',
    steps: ['Choose the program and enter the name, email, phone and amount paid.', 'Upload the receipt and press Submit to Finance.', 'After Finance verifies it, press Complete Enrollment in Admission Status Overview.'],
  },
  {
    title: 'Direct Enrollment', icon: ClipboardList,
    what: 'The full application, with all details, documents and payment receipt.',
    when: 'Use it when you have everything and the student is with you.',
    where: 'The Direct Enrollment card on the overview, or Direct Enroll Student in Admission Status Overview.',
    steps: ['Check the student’s phone and email.', 'Fill in the admission, personal and family details.', 'Upload the documents and receipt, then save.'],
  },
];

const JOURNEY = [
  ['Sales', 'You enter or check the application.'],
  ['Sales Admin', 'Approves it, if your organisation uses this step. This is Admission Approval.'],
  ['Operations', 'Checks the documents.'],
  ['Finance', 'Verifies the payment.'],
  ['Enrolled', 'The admission is complete.'],
];

type Feature = { title: string; text: string; where: string; tab: string };

const SUB_ADMIN_FEATURES: Feature[] = [
  { title: 'Enrolled Students', text: 'Find your students and see their profiles.', where: 'Dashboard', tab: 'enrolled_students' },
  { title: 'Admission Status Overview', text: 'Follow every application and fix the ones sent back.', where: 'Student Pipeline', tab: 'admission_status_overview' },
  { title: 'My Tasks', text: 'See your tasks and update their progress.', where: 'Tasks', tab: 'tasks' },
  { title: 'Target', text: 'Your sales targets and progress.', where: 'My Performance', tab: 'targets' },
  { title: 'Incentive Status', text: 'The incentives linked to your targets.', where: 'My Performance', tab: 'incentive_status' },
  { title: 'Course Details', text: 'Courses you can offer.', where: 'Sales Resources', tab: 'course_details_res' },
  { title: 'University Details', text: 'Universities and their information.', where: 'Sales Resources', tab: 'university_details_res' },
  { title: 'Brochures & Materials', text: 'Material to share with students. Coming soon.', where: 'Sales Resources', tab: 'brochures' },
  { title: 'Support Requests', text: 'Raise and follow concerns.', where: 'Requests', tab: 'support_requests' },
  { title: 'Lead Management Flow', text: 'Add prospective students and follow them up.', where: 'Admission Flow', tab: 'lead_management' },
  { title: 'Meetings', text: 'Your meetings.', where: 'Admission Flow', tab: 'meetings' },
  { title: 'My Profile, Attendance and Leave', text: 'Your own details, attendance and leave requests.', where: 'My Portal', tab: 'my_profile' },
];

const ADMIN_FEATURES: Feature[] = [
  { title: 'Today’s Performance', text: 'Sales and enrollment figures for your team.', where: 'Dashboard', tab: 'todays_performance' },
  { title: 'Target vs Achievement', text: 'Compare targets with what has been achieved.', where: 'Dashboard', tab: 'target_vs_achievement' },
  { title: 'Pending Actions', text: 'Tasks that still need attention.', where: 'Dashboard', tab: 'pending_actions' },
  { title: 'Admission Pipeline', text: 'Follow every application and fix the ones sent back.', where: 'Enrollment', tab: 'admission_pipeline' },
  { title: 'Student Status', text: 'Your team’s students and their profiles.', where: 'Enrollment', tab: 'student_status' },
  { title: 'Lead Management', text: 'Add prospective students and follow them up.', where: 'Enrollment', tab: 'leads' },
  { title: 'Team Members', text: 'Your team and each person’s performance.', where: 'My Team', tab: 'team_members' },
  { title: 'Team Permissions', text: 'Choose which features your team can use.', where: 'My Team', tab: 'team_permissions' },
  { title: 'Assign Tasks', text: 'Create tasks and give them to your team.', where: 'Task Management', tab: 'assign_tasks' },
  { title: 'Team Target and Individual Target', text: 'Set and track targets.', where: 'Target Management', tab: 'targets' },
  { title: 'Team Reports', text: 'How your sales team is performing.', where: 'Performance & Reports', tab: 'team_reports' },
  { title: 'Admission Reports', text: 'Admissions brought in by the team.', where: 'Performance & Reports', tab: 'admission_reports' },
  { title: 'Conversion Report', text: 'How many leads turn into admissions.', where: 'Performance & Reports', tab: 'conversion_report' },
  { title: 'Team Announcements', text: 'Read and share announcements.', where: 'Team Communication', tab: 'team_announcements' },
  { title: 'Important Updates', text: 'High priority announcements that are still active.', where: 'Team Communication', tab: 'important_updates' },
  { title: 'Team Notes', text: 'Shared notes for the team. Coming soon.', where: 'Team Communication', tab: 'team_notes' },
  { title: 'Course and University Details', text: 'Courses and universities you can offer.', where: 'Sales Resources', tab: 'course_details' },
  { title: 'Sales Materials', text: 'Material to share with students. Coming soon.', where: 'Sales Resources', tab: 'sales_materials' },
  { title: 'Admission Approval', text: 'Approve or reject applications before they reach Operations.', where: 'Requests & Approvals', tab: 'admission_approval' },
  { title: 'Team Requests', text: 'Issues escalated to you that need a decision.', where: 'Requests & Approvals', tab: 'team_requests' },
  { title: 'Support Requests', text: 'Track and resolve concerns.', where: 'Requests & Approvals', tab: 'support_requests' },
  { title: 'Leave Approvals', text: 'Review your team’s leave requests.', where: 'Requests & Approvals', tab: 'leaves' },
  { title: 'My Portal', text: 'Your profile, attendance, leave, holidays and meetings.', where: 'My Portal', tab: 'my_profile' },
];

export function SalesSystemGuide({ onNavigate, admin }: { onNavigate: (tab: string) => void; admin?: boolean }) {
  // The two roles have different sidebar names for the same pages
  const pipeline = admin ? 'Admission Pipeline' : 'Admission Status Overview';
  const section = admin ? 'Enrollment' : 'Student Pipeline';
  const named = (text: string) => text.replace(/Admission Status Overview/g, pipeline).replace(/Student Pipeline/g, section);
  const [shown, setShown] = useState(false);
  const open = (label: string, tab: string) => (
    <Button variant="outline" aria-label={`Open ${label}`} onClick={() => { setShown(false); onNavigate(tab); }} className="h-9 shrink-0 rounded-full px-4 bg-white border-[#cfe9c9] text-[#256c1d] hover:bg-[#eaf6e6] font-semibold">Open</Button>
  );

  return (
    <Dialog open={shown} onOpenChange={setShown}>
      <DialogTrigger asChild>
        {/* data-page-guide: stands in for the top bar's How to use button on this page */}
        <Button data-page-guide variant="outline" className="h-11 px-5 rounded-full bg-white border-slate-200 text-sm font-medium shadow-sm hover:bg-slate-50">
          <CircleHelp className="w-4 h-4 mr-2" />How to use
        </Button>
      </DialogTrigger>
      <DialogContent className="w-[95vw] sm:max-w-5xl max-h-[92vh] p-0 gap-0 overflow-hidden flex flex-col rounded-[2rem] border-0 bg-white text-slate-900">
        <DialogHeader className="px-6 sm:px-8 pt-7 pb-4 pr-14 text-left border-b border-slate-100 shrink-0">
          <DialogTitle className="text-2xl font-semibold tracking-tight">How to use your sales system</DialogTitle>
          <DialogDescription>What each feature is for and where to find it.</DialogDescription>
        </DialogHeader>

      <div className="flex-1 overflow-y-auto p-5 sm:p-8 space-y-7">
        <section>
          <h4 className="text-sm font-semibold mb-3">Three ways to admit a student</h4>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {METHODS.map(({ title, icon: Icon, tab, what, when, where, steps }) => (
              <article key={title} className="rounded-2xl bg-[#f4f6f3] p-4 flex flex-col gap-3">
                <div className="flex items-center gap-3">
                  <span className="w-10 h-10 shrink-0 rounded-2xl bg-[#8ae47e] text-[#0b1d14] flex items-center justify-center"><Icon className="w-5 h-5" /></span>
                  <h5 className="text-sm font-semibold">{title}</h5>
                </div>
                <p className="text-sm text-slate-700">{what} {when}</p>
                <ol className="list-decimal pl-4 space-y-1 text-[13px] text-slate-600">
                  {steps.map((s) => <li key={s}>{named(s)}</li>)}
                </ol>
                <div className="mt-auto flex items-end justify-between gap-3 pt-2">
                  <p className="text-xs text-slate-500"><span className="font-semibold">Where:</span> {named(where)}</p>
                  {tab && open(title, tab)}
                </div>
              </article>
            ))}
          </div>
        </section>

        <section>
          <h4 className="text-sm font-semibold mb-1">What happens after you submit</h4>
          <p className="text-[13px] text-slate-600 mb-3">A provisional enrollment goes to Finance first for the receipt, then comes back to you to complete.</p>
          <ol className="grid grid-cols-1 sm:grid-cols-5 gap-2">
            {JOURNEY.map(([stage, text], i) => {
              // Sales is your step; a Sales Admin also does the approval
              const approval = admin && stage === 'Sales Admin';
              const yours = stage === 'Sales' || approval;
              return (
                <li key={stage} className={`rounded-2xl border p-3 ${yours ? 'border-[#54b947] bg-[#eaf6e6] ring-2 ring-[#8ae47e]' : 'border-slate-100'}`}>
                  {yours && <span className="inline-block rounded-full bg-[#0b1d14] px-2 py-0.5 mb-1.5 text-[11px] font-semibold text-white">Your step</span>}
                  <p className="text-sm font-semibold">{i + 1}. {stage}</p>
                  <p className="text-xs text-slate-600 mt-1">{approval ? 'You approve it in Admission Approval, if your organisation uses this step.' : text}</p>
                </li>
              );
            })}
          </ol>
        </section>

        <section>
          <h4 className="text-sm font-semibold mb-3">Other features</h4>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {(admin ? ADMIN_FEATURES : SUB_ADMIN_FEATURES).map((f) => (
              <li key={f.title} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 p-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{f.title}</p>
                  <p className="text-xs text-slate-600">{f.text}</p>
                  <p className="text-xs text-slate-400 mt-0.5">Sidebar → {f.where}</p>
                </div>
                {open(f.title, f.tab)}
              </li>
            ))}
          </ul>
        </section>

        <p className="text-xs text-slate-500">Need help on a page? Press <span className="font-semibold">How to use</span> there for a guide and demo, or hover a menu item for a short hint.</p>
      </div>
      </DialogContent>
    </Dialog>
  );
}
