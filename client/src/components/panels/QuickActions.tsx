import { ArrowRight, type LucideIcon } from 'lucide-react';

// Daily-work cards at the top of a department overview
export interface QuickAction { title: string; text: string; icon: LucideIcon; onClick: () => void }

export function QuickActions({ actions }: { actions: QuickAction[] }) {
  return (
    <section aria-labelledby="quick-actions" className="rounded-3xl bg-[#0b1d14] p-5 sm:p-6">
      <h3 id="quick-actions" className="text-lg font-semibold tracking-tight text-white">Quick actions</h3>
      <p className="text-sm text-white/70 mt-0.5">Jump to the work you do most.</p>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mt-4">
        {actions.map(({ title, text, icon: Icon, onClick }) => (
          <button
            key={title}
            type="button"
            onClick={onClick}
            // The description is already on the card, so no extra hover hint
            data-slot="tooltip-trigger"
            className="group flex items-center gap-3 text-left rounded-2xl bg-white p-4 transition hover:bg-[#eaf6e6] hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#8ae47e]"
          >
            <span className="w-11 h-11 shrink-0 rounded-2xl bg-[#8ae47e] text-[#0b1d14] flex items-center justify-center"><Icon className="w-5 h-5" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-slate-900">{title}</span>
              <span className="block text-xs text-slate-600 mt-1">{text}</span>
            </span>
            <ArrowRight className="w-4 h-4 shrink-0 text-[#256c1d] transition-transform group-hover:translate-x-1" />
          </button>
        ))}
      </div>
    </section>
  );
}
