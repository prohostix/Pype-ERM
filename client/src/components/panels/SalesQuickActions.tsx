import { useState } from 'react';
import { ArrowRight, ClipboardList, Link2, Zap } from 'lucide-react';
import { StudentsPanel } from '@/components/panels/StudentsPanel';

// Start-an-admission cards at the top of the Sales Admin and Sales Sub Admin overview pages
export function SalesQuickActions({ onNavigate, onEnrolled }: { onNavigate: (tab: string) => void; onEnrolled?: () => void }) {
  const [directOpen, setDirectOpen] = useState(false);

  const actions = [
    { title: 'Generate Student Link', text: 'Share a link so the student fills in the application.', icon: Link2, onClick: () => onNavigate('invite_links') },
    { title: 'Provisional Enrollment', text: 'Enroll quickly with a few details and the payment receipt.', icon: Zap, onClick: () => onNavigate('provisional_enrollment') },
    { title: 'Direct Enrollment', text: 'Fill in the full application with documents and payment.', icon: ClipboardList, onClick: () => setDirectOpen(true) },
  ];

  return (
    <section aria-labelledby="sales-quick-actions" className="rounded-3xl bg-[#0b1d14] p-5 sm:p-6">
      <h3 id="sales-quick-actions" className="text-lg font-semibold tracking-tight text-white">Start a new admission</h3>
      <p className="text-sm text-white/70 mt-0.5">Choose how you want to enroll the student.</p>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-4">
        {actions.map(({ title, text, icon: Icon, onClick }) => (
          <button
            key={title}
            type="button"
            onClick={onClick}
            className="group flex items-center gap-4 text-left rounded-2xl bg-white p-4 transition hover:bg-[#eaf6e6] hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#8ae47e]"
          >
            <span className="w-12 h-12 shrink-0 rounded-2xl bg-[#8ae47e] text-[#0b1d14] flex items-center justify-center">
              <Icon className="w-5 h-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-slate-900">{title}</span>
              <span className="block text-xs text-slate-600 mt-1">{text}</span>
            </span>
            <ArrowRight className="w-4 h-4 shrink-0 text-[#256c1d] transition-transform group-hover:translate-x-1" />
          </button>
        ))}
      </div>

      {/* Mounted only while open, so the overview does not load the student form's data up front */}
      {directOpen && (
        <StudentsPanel
          triggerOpen
          isSalesMode
          onOpenChange={(open) => {
            setDirectOpen(open);
            if (!open) onEnrolled?.();
          }}
        />
      )}
    </section>
  );
}
