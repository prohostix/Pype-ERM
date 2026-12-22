import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { card, primaryButton } from './shared';

const HOW = [
  ['Add subjects', 'List the subjects of each program and semester. You do this only once.'],
  ['Create an exam', 'Choose the university, program and semester.'],
  ['Set dates and questions', 'Give each subject a date and time, then add its questions.'],
  ['Schedule', 'Students now see the timetable and can write on the day.'],
  ['Publish results', 'Check the mark list, then let students see their marks.'],
];

/** The whole journey, for someone using the page for the first time. */
export function HowItWorks() {
  return (
    <details className={`${card} group`} open>
      <summary className="cursor-pointer px-6 py-4 text-sm font-semibold">How it works (5 steps)</summary>
      <ol className="grid gap-3 px-4 pb-4 sm:grid-cols-2 lg:grid-cols-5">
        {HOW.map(([title, text], i) => (
          <li key={title} className="rounded-2xl bg-[#f4f6f3] p-4">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0b1d14] text-xs font-semibold text-white">{i + 1}</span>
            <div className="mt-2 text-sm font-semibold text-slate-900">{title}</div>
            <p className="mt-1 text-xs text-muted-foreground">{text}</p>
          </li>
        ))}
      </ol>
    </details>
  );
}

export const EXAM_STEPS = ['Timetable', 'Questions', 'Students', 'Schedule', 'Exam days', 'Results'];

/** Where one exam stands, and the single thing to do next. */
export function ExamProgress({ current, title, text, action }: {
  current: number; title: string; text: string; action?: { label: string; onClick: () => void };
}) {
  return (
    <div className={`${card} p-4 sm:p-5 space-y-4`}>
      <ol className="flex flex-wrap gap-2">
        {EXAM_STEPS.map((step, i) => (
          <li key={step} aria-current={i === current ? 'step' : undefined}
            className={`flex items-center gap-1.5 rounded-full px-3 h-8 text-xs font-semibold ${i < current ? 'bg-[#dff3da] text-[#256c1d]' : i === current ? 'bg-[#0b1d14] text-white' : 'bg-[#f4f6f3] text-slate-500'}`}>
            {i < current ? <Check className="h-3.5 w-3.5" /> : <span>{i + 1}</span>}
            {step}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 border border-amber-100 p-4">
        <div>
          <div className="text-sm font-semibold text-slate-900">{title}</div>
          <p className="text-sm text-slate-600 mt-0.5">{text}</p>
        </div>
        {action && <Button className={primaryButton} onClick={action.onClick}>{action.label}</Button>}
      </div>
    </div>
  );
}
