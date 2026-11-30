import { useState } from 'react';
import { CircleHelp, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

// "How to use" button for a department overview; opens the system guide in a window.
export interface GuideTask { title: string; icon: LucideIcon; tab: string; what: string; where: string; steps: string[] }

export function SystemGuide({ title: heading, journeyTitle, journeyNote, main, journey, features, onNavigate }: {
  title: string;
  journeyTitle: string;
  journeyNote?: string;
  main: GuideTask[];
  journey: { stage: string; text: string; yours?: boolean }[];
  features: string[][]; // [title, text, sidebar section, tab]
  onNavigate: (tab: string) => void;
}) {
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
          <DialogTitle className="text-2xl font-semibold tracking-tight">{heading}</DialogTitle>
          <DialogDescription>What each feature is for and where to find it.</DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto p-5 sm:p-8 space-y-7">
          <section>
            <h4 className="text-sm font-semibold mb-3">Your main work</h4>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              {main.map(({ title, icon: Icon, tab, what, where, steps }) => (
                <article key={title} className="rounded-2xl bg-[#f4f6f3] p-4 flex flex-col gap-3">
                  <div className="flex items-center gap-3">
                    <span className="w-10 h-10 shrink-0 rounded-2xl bg-[#8ae47e] text-[#0b1d14] flex items-center justify-center"><Icon className="w-5 h-5" /></span>
                    <h5 className="text-sm font-semibold">{title}</h5>
                  </div>
                  <p className="text-sm text-slate-700">{what}</p>
                  <ol className="list-decimal pl-4 space-y-1 text-[13px] text-slate-600">
                    {steps.map((s) => <li key={s}>{s}</li>)}
                  </ol>
                  <div className="mt-auto flex items-end justify-between gap-3 pt-2">
                    <p className="text-xs text-slate-500"><span className="font-semibold">Where:</span> {where}</p>
                    {open(title, tab)}
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section>
            <h4 className={`text-sm font-semibold ${journeyNote ? 'mb-1' : 'mb-3'}`}>{journeyTitle}</h4>
            {journeyNote && <p className="text-[13px] text-slate-600 mb-3">{journeyNote}</p>}
            <ol className="grid grid-cols-1 sm:grid-flow-col sm:auto-cols-fr gap-2">
              {journey.map(({ stage, text, yours }, i) => (
                <li key={stage} className={`rounded-2xl border p-3 ${yours ? 'border-[#54b947] bg-[#eaf6e6] ring-2 ring-[#8ae47e]' : 'border-slate-100'}`}>
                  {yours && <span className="inline-block rounded-full bg-[#0b1d14] px-2 py-0.5 mb-1.5 text-[11px] font-semibold text-white">Your step</span>}
                  <p className="text-sm font-semibold">{i + 1}. {stage}</p>
                  <p className="text-xs text-slate-600 mt-1">{text}</p>
                </li>
              ))}
            </ol>
          </section>

          <section>
            <h4 className="text-sm font-semibold mb-3">Other features</h4>
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {features.map(([title, text, where, tab]) => (
                <li key={title} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 p-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{title}</p>
                    <p className="text-xs text-slate-600">{text}</p>
                    <p className="text-xs text-slate-400 mt-0.5">Sidebar → {where}</p>
                  </div>
                  {open(title, tab)}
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
