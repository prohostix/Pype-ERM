import { ClipboardCheck, Hash, Send } from 'lucide-react';
import { SystemGuide } from '@/components/panels/SystemGuide';

// Operations content for the overview's "How to use" window.
// Keep in step with the sidebar in getOpsNavItems (ModernOpsDashboard).

const MAIN = [
  {
    title: 'Admission Review', icon: ClipboardCheck, tab: 'admission_review',
    what: 'Check the applications that Sales and partners send to Operations.',
    where: 'Sidebar → Admissions',
    steps: ['Open an application and check each document and the photo.', 'Approve it to send it to Finance.', 'If something is wrong, reject it with a reason so it goes back to be fixed.'],
  },
  {
    title: 'University Submission', icon: Send, tab: 'university_submission',
    what: 'Track admitted students who still have to be submitted to their university.',
    where: 'Sidebar → Universities',
    steps: ['Find the students waiting to be submitted.', 'Submit them to the university.', 'Mark them as submitted here.'],
  },
  {
    title: 'Enrollment Number Update', icon: Hash, tab: 'enrollment_number_update',
    what: 'Record the enrollment numbers that the university gives.',
    where: 'Sidebar → Universities',
    steps: ['Find the student without a number.', 'Type the university’s enrollment number.', 'Save it.'],
  },
];

const JOURNEY = [
  { stage: 'Sales', text: 'Enters the application.' },
  { stage: 'Operations', text: 'You check documents and approve.', yours: true },
  { stage: 'Finance', text: 'Verifies the payment.' },
  { stage: 'University', text: 'You submit the admitted student.', yours: true },
  { stage: 'Enrollment number', text: 'You record the number.', yours: true },
];

const FEATURES = [
  ['Student List', 'Find students and see their profiles.', 'Students', 'students'],
  ['Student Portal Management', 'Manage students’ portal access and settings.', 'Students', 'student_portal_management'],
  ['University List', 'Universities and their details.', 'Universities', 'universities'],
  ['Re-registration', 'Students due for their next semester.', 'Universities', 're_registration'],
  ['Exam Registration', 'Student exam applications.', 'Universities', 'exam_registration'],
  ['Examinations', 'Online exams: subjects, timetable, questions and students.', 'Universities', 'examinations'],
  ['Programs', 'Courses offered.', 'Programs', 'programs'],
  ['Program Allocation', 'Which courses each academic partner can offer.', 'Programs', 'program_allocations'],
  ['Academic Partners', 'Partners and their locations.', 'Academic Partners', 'centers'],
  ['Document Received', 'Log documents that come in.', 'Document Management', 'document_received'],
  ['Document Dispatch', 'Log documents you send out.', 'Document Management', 'document_dispatch'],
  ['Courier Tracking', 'Check the status of packages.', 'Document Management', 'courier_tracking'],
  ['Delivery Confirmation', 'Confirm documents arrived.', 'Document Management', 'delivery_confirmation'],
  ['Announcements', 'Share announcements.', 'Communication', 'announcements'],
  ['Bulk SMS', 'Send one SMS to many students.', 'Communication', 'bulk_sms'],
  ['Bulk WhatsApp', 'Send WhatsApp messages to many students.', 'Communication', 'bulk_whatsapp'],
  ['Email Notifications', 'Send bulk emails.', 'Communication', 'email_notifications'],
  ['My Tasks', 'See and update your tasks.', 'Tasks', 'tasks'],
  ['Leave Requests', 'Review leave requests.', 'Tasks', 'leaves'],
  ['Meetings', 'Your meetings.', 'Tasks', 'meetings'],
  ['Student Report', 'A report on students.', 'Reports', 'student_report'],
  ['Admission Report', 'A report on admissions.', 'Reports', 'admission_report'],
  ['Enrollment Report', 'A report on enrollments.', 'Reports', 'enrollment_report'],
  ['University Report', 'A report by university.', 'Reports', 'university_report'],
  ['Re-registration Report', 'A report on re-registrations.', 'Reports', 're_registration_report'],
  ['My Portal', 'Your profile, attendance, leave, holidays and notices.', 'My Portal', 'my_profile'],
];

const TEAM_PERMISSIONS = ['Team Permissions', 'Choose which features your team can use.', 'Dashboard', 'team_permissions'];

export function OpsSystemGuide({ onNavigate, teamPermissions }: { onNavigate: (tab: string) => void; teamPermissions?: boolean }) {
  return (
    <SystemGuide
      title="How to use your operations system"
      journeyTitle="Where Operations fits in an admission"
      main={MAIN}
      journey={JOURNEY}
      features={teamPermissions ? [TEAM_PERMISSIONS, ...FEATURES] : FEATURES}
      onNavigate={onNavigate}
    />
  );
}
