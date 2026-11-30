import { ClipboardCheck, FileWarning, Hash, Send } from 'lucide-react';
import { QuickActions } from '@/components/panels/QuickActions';

// Quick actions for the Operations Admin and Sub Admin overview
export function OpsQuickActions({ onNavigate, onDocuments }: { onNavigate: (tab: string) => void; onDocuments: () => void }) {
  return (
    <QuickActions actions={[
      { title: 'Review Admissions', text: 'Check applications and approve or send them back.', icon: ClipboardCheck, onClick: () => onNavigate('admission_review') },
      { title: 'Pending Documents', text: 'See students whose documents still need attention.', icon: FileWarning, onClick: onDocuments },
      { title: 'University Submission', text: 'Track students waiting to be submitted to the university.', icon: Send, onClick: () => onNavigate('university_submission') },
      { title: 'Enrollment Numbers', text: 'Record the numbers the university has given.', icon: Hash, onClick: () => onNavigate('enrollment_number_update') },
    ]} />
  );
}
