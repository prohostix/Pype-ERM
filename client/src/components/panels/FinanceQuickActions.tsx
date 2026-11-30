import { BadgeCheck, IndianRupee, ReceiptText, Wallet } from 'lucide-react';
import { QuickActions } from '@/components/panels/QuickActions';

// Quick actions for the Finance overview
export function FinanceQuickActions({ onNavigate }: { onNavigate: (tab: string) => void }) {
  return (
    <QuickActions actions={[
      { title: 'Verify Provisional Receipts', text: 'Check receipts of provisional enrollments.', icon: ReceiptText, onClick: () => onNavigate('provisional_verifications') },
      { title: 'Verify Enrollments', text: 'Check payments of applications approved by Operations.', icon: BadgeCheck, onClick: () => onNavigate('enrollments') },
      { title: 'Student Collections', text: 'Follow up on pending and overdue fees.', icon: IndianRupee, onClick: () => onNavigate('student_collections') },
      { title: 'Expenses', text: 'Review and approve expense claims.', icon: Wallet, onClick: () => onNavigate('expenses') },
    ]} />
  );
}
