import { useCallback, useEffect, useState } from 'react';
import { CircleHelp, Play } from 'lucide-react';
import { PageTour } from '@/components/panels/PageTour';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import type { PageGuideContent } from '@/lib/pageGuides';

// "How to use" button for a page header; opens the guide in a side panel, only on click.
// "Watch demo" plays the same steps on the page itself.
// `can` holds what this person is allowed to do, so steps they cannot perform are left out.
export function PageGuide({ guide, build, can = {}, next, autoPlay }: {
  guide?: PageGuideContent;
  build?: () => PageGuideContent; // read from the screen each time it is opened
  can?: Record<string, boolean>;
  next?: { label: string; run: () => void };
  autoPlay?: boolean; // arrived here from another page's demo
}) {
  const [built, setBuilt] = useState<PageGuideContent | null>(null);
  const content = guide ?? built ?? { title: 'How to use this page', purpose: '', steps: [] };
  const steps = content.steps.filter((step) => !step.needs || can[step.needs]);

  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const stop = useCallback(() => setPlaying(false), []);
  const demoSteps = steps.filter((step) => step.demo);

  useEffect(() => {
    if (!autoPlay) return;
    const timer = setTimeout(() => setPlaying(true), 800);
    return () => clearTimeout(timer);
  }, [autoPlay]);

  const watch = () => {
    setOpen(false);
    // Let the side panel finish closing before pointing at the page
    setTimeout(() => setPlaying(true), 350);
  };

  return (
    <>
    <Sheet open={open} onOpenChange={(value) => { if (value && build) setBuilt(build()); setOpen(value); }}>
      <SheetTrigger asChild>
        <Button data-page-guide={build ? undefined : true} variant="outline" aria-label="How to use this page" className="h-11 px-5 rounded-full bg-white border-slate-200 text-sm font-medium shadow-sm hover:bg-slate-50">
          <CircleHelp className="w-4 h-4 sm:mr-2" />
          <span className="hidden sm:inline">How to use</span>
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="w-[92vw] sm:max-w-lg gap-0 bg-white text-slate-900">
        <SheetHeader className="p-6 pb-4 pr-12 border-b border-slate-100">
          <SheetTitle className="text-xl tracking-tight text-slate-900">{content.title}</SheetTitle>
          <SheetDescription>{content.purpose}</SheetDescription>
          {demoSteps.length > 0 && (
            <Button onClick={watch} className="mt-3 h-11 rounded-full text-sm font-semibold bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14]">
              <Play className="w-4 h-4 mr-2" />Watch demo
            </Button>
          )}
        </SheetHeader>
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <ol className="space-y-3">
            {steps.map((step, i) => (
              <li key={step.title} className="flex gap-3 rounded-2xl bg-[#f4f6f3] p-4">
                <span className="w-7 h-7 shrink-0 rounded-full bg-[#8ae47e] text-[#0b1d14] text-xs font-bold flex items-center justify-center">{i + 1}</span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{step.title}</p>
                  <p className="text-sm text-slate-700 mt-1 leading-relaxed">{step.text}</p>
                  {step.details && (
                    <ul className="list-disc pl-4 mt-2 space-y-1 text-[13px] text-slate-600 leading-relaxed">
                      {step.details.map((item) => <li key={item}>{item}</li>)}
                    </ul>
                  )}
                </div>
              </li>
            ))}
          </ol>
          {content.notes?.map((note) => (
            <section key={note.title} className="rounded-2xl border border-slate-100 p-4">
              <h3 className="text-sm font-semibold">{note.title}</h3>
              <ul className="list-disc pl-4 mt-2 space-y-1.5 text-[13px] text-slate-600 leading-relaxed">
                {note.items.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </section>
          ))}
        </div>
      </SheetContent>
    </Sheet>
    {playing && <PageTour steps={demoSteps} onClose={stop} next={next} restoreTab={content.restoreTab} restoreView={content.restoreView} />}
    </>
  );
}
