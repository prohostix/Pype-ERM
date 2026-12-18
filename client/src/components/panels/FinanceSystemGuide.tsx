import { BadgeCheck, IndianRupee, ReceiptText } from 'lucide-react';
import { SystemGuide } from '@/components/panels/SystemGuide';

// Finance content for the overview's "How to use" window.
// Keep in step with the sidebar in getFinanceNavItems (ModernFinanceDashboard).

const MAIN = [
  {
    title: 'Provisional Verifications', icon: ReceiptText, tab: 'provisional_verifications',
    what: 'Check the payment receipts of provisional enrollments.',
    where: 'Sidebar → Students',
    steps: ['Open the receipt and compare it with the amount entered.', 'Verify it, so Sales can complete the enrollment.', 'If it is wrong, reject it with a reason so Sales can upload a new one.'],
  },
  {
    title: 'Enrollments', icon: BadgeCheck, tab: 'enrollments',
    what: 'Verify the payment of applications that Operations has approved.',
    where: 'Sidebar → Students',
    steps: ['Find the applications waiting for Finance.', 'Check the payment details and receipt.', 'Approve to complete the admission, or reject with a reason.'],
  },
  {
    title: 'Student Collections', icon: IndianRupee, tab: 'student_collections',
    what: 'Follow up on outstanding fees and instalments.',
    where: 'Sidebar → Collections',
    steps: ['Find students with pending or overdue instalments.', 'Follow up with them.', 'Log what you collect.'],
  },
];

const JOURNEY = [
  { stage: 'Sales', text: 'Enters the application.' },
  { stage: 'Operations', text: 'Checks the documents.' },
  { stage: 'Finance', text: 'You verify the payment.', yours: true },
  { stage: 'Enrolled', text: 'The admission is complete.' },
];

const FEATURES = [
  ['Student Payment Log', 'Each student’s total fee, amount received and balance.', 'Collections', 'student_payment_log'],
  ['Payments', 'Record and track payment entries.', 'Collections', 'payments'],
  ['Pending Payments', 'Verify academic partners’ authorisation fees.', 'Collections', 'pending_payments'],
  ['Bill Receipts', 'Search invoices and download receipts.', 'Collections', 'bill_receipts'],
  ['Payment Gateway', 'Create and share payment links.', 'Collections', 'payment_gateway'],
  ['Wallet Top-up', 'Approve partners’ wallet top-ups.', 'Collections', 'wallet_topup'],
  ['Invoices', 'Create and manage invoices.', 'Billing', 'invoices'],
  ['Fee Structures', 'Set up course fees.', 'Billing', 'fee_structures'],
  ['Discounts', 'Manage student fee discounts.', 'Billing', 'discounts'],
  ['Income', 'Money received besides student and university payments.', 'Finance', 'income'],
  ['Expenses', 'Track and approve expense claims.', 'Finance', 'expenses'],
  ['Finance Heads', 'The income and expense heads money is filed under.', 'Finance', 'finance_heads'],
  ['University Fee', 'Payments made to universities.', 'Finance', 'university_fee'],
  ['University Commissions', 'Commissions received from universities.', 'Finance', 'university_commissions'],
  ['Payroll', 'Salaries for the pay period.', 'Finance', 'payroll'],
  ['Payroll Batches', 'Process the salary batches sent by HR.', 'Finance', 'payroll_batches'],
  ['Salary Approval', 'Approve salary setups made by HR.', 'Finance', 'salary_approval'],
  ['Leave Approvals', 'Review leave requests.', 'Finance', 'leaves'],
  ['Payroll History', 'Past payroll records.', 'Finance', 'payroll_history'],
  ['Incentive Approval', 'Coming soon.', 'Finance', 'incentive_approval'],
  ['Students', 'Student records.', 'Students', 'students'],
  ['Admissions', 'Admission sessions.', 'Students', 'admissions'],
  ['Sales Target', 'Assign and track sales targets.', 'Targets', 'sales_target'],
  ['My Target', 'Your own targets.', 'Targets', 'my_target'],
  ['Income & Expense', 'Money in and out by month.', 'Reports', 'income_expense'],
  ['Profit & Loss', 'Profit or loss for a period.', 'Reports', 'profit_loss'],
  ['Collection Report', 'Fee collections.', 'Reports', 'collection_report'],
  ['Fee Pending Report', 'Coming soon. Use Student Payment Log for now.', 'Reports', 'fee_pending_report'],
  ['Incentive Report', 'Coming soon.', 'Reports', 'incentive_report'],
  ['My Account', 'Your profile, attendance, leave, notices and meetings.', 'My Account', 'my_profile'],
];

const TEAM_PERMISSIONS = ['Team Permissions', 'Choose which features your team can use.', 'Dashboard', 'team_permissions'];

export function FinanceSystemGuide({ onNavigate, teamPermissions }: { onNavigate: (tab: string) => void; teamPermissions?: boolean }) {
  return (
    <SystemGuide
      title="How to use your finance system"
      journeyTitle="Where Finance fits in an admission"
      journeyNote="A provisional enrollment comes to you first for its receipt, then goes back to Sales to be completed."
      main={MAIN}
      journey={JOURNEY}
      features={teamPermissions ? [TEAM_PERMISSIONS, ...FEATURES] : FEATURES}
      onNavigate={onNavigate}
    />
  );
}
