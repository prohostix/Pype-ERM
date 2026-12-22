import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import api from '@/lib/api';

export interface Sitting {
  sessionKey: string; endsAt: string; serverNow: string; answers: Record<string, number>; warnings: number;
  maxWarnings: number; subject: string; maxMarks: number;
  questions: { id: string; questionText: string; options: string[]; marks: number }[];
}

const primary = 'h-11 rounded-full px-6 bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold';

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

/** The exam screen: covers the portal until the attempt is over. */
export function ExamRunner({ paperId, sitting, onClose }: { paperId: string; sitting: Sitting; onClose: () => void }) {
  const url = `/student-portal/exams/${paperId}`;
  const { sessionKey } = sitting;
  // The server's clock, so changing the device clock changes nothing
  const [offset] = useState(() => new Date(sitting.serverNow).getTime() - Date.now());
  const endsAt = new Date(sitting.endsAt).getTime();
  const [left, setLeft] = useState(endsAt - Date.now() - offset);
  const [answers, setAnswers] = useState(sitting.answers);
  const [unsaved, setUnsaved] = useState(0);
  const [warnings, setWarnings] = useState(sitting.warnings);
  const [away, setAway] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [finished, setFinished] = useState<string | null>(null);

  const pending = useRef(new Map<string, number>());
  const saving = useRef<Promise<void> | null>(null);
  const isAway = useRef(false);
  const over = useRef(false);

  const finish = useCallback((message: string) => {
    over.current = true;
    setFinished(message);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }, []);

  /** True when the server says this window can no longer write. */
  const closedByServer = useCallback((err: any) => {
    const code = err?.response?.data?.code;
    if (code !== 'SUBMITTED' && code !== 'OTHER_WINDOW') return false;
    finish(err.response.data.message);
    return true;
  }, [finish]);

  // One save at a time, so a later choice can never be overwritten by an earlier one
  const flush = useCallback((): Promise<void> => {
    if (saving.current) return saving.current;
    const run = async () => {
      while (pending.current.size && !over.current) {
        const [questionId, selected] = pending.current.entries().next().value as [string, number];
        try {
          await api.put(`${url}/answers`, { sessionKey, questionId, selected });
          if (pending.current.get(questionId) === selected) pending.current.delete(questionId);
          setUnsaved(pending.current.size);
        } catch (err) {
          closedByServer(err);
          break; // kept, and tried again shortly
        }
      }
    };
    // Cleared afterwards even when there was nothing to save
    saving.current = run().finally(() => { saving.current = null; });
    return saving.current;
  }, [url, sessionKey, closedByServer]);

  const submit = useCallback(async (timeUp = false) => {
    if (over.current) return;
    setSubmitting(true);
    await flush();
    if (over.current) return;
    if (pending.current.size && !timeUp) {
      toast.error('Some answers are not saved yet. Check your internet connection and try again.');
      setSubmitting(false);
      return;
    }
    try {
      await api.post(`${url}/submit`, { sessionKey });
      finish(timeUp ? 'Time is over. Your exam has been submitted.' : 'Your exam has been submitted.');
    } catch (err) {
      if (closedByServer(err)) return;
      // At time up the server submits the saved answers by itself
      if (timeUp) finish('Time is over. The answers saved before now will be marked.');
      else toast.error('Could not submit. Check your internet connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }, [url, sessionKey, flush, finish, closedByServer]);

  useEffect(() => {
    let ended = false;
    const timer = setInterval(() => {
      const remaining = endsAt - Date.now() - offset;
      setLeft(remaining);
      if (remaining <= 0 && !ended) { ended = true; submit(true); }
    }, 500);
    const retry = setInterval(() => { flush(); }, 5000);
    return () => { clearInterval(timer); clearInterval(retry); };
  }, [endsAt, offset, submit, flush]);

  // Leaving the window counts once until the student comes back to the exam
  useEffect(() => {
    const leave = async (type: 'left_window' | 'left_fullscreen') => {
      if (over.current || isAway.current) return;
      isAway.current = true;
      setAway(true);
      try {
        const res = await api.post(`${url}/events`, { sessionKey, type });
        setWarnings(res.data.warnings);
        if (res.data.submitted) finish('You left the exam too many times, so it has been submitted.');
      } catch (err) {
        closedByServer(err);
      }
    };
    const hidden = () => { if (document.hidden) leave('left_window'); };
    const blurred = () => leave('left_window');
    const screen = () => { if (!document.fullscreenElement) leave('left_fullscreen'); };
    const block = (e: Event) => e.preventDefault();
    const blocked = ['copy', 'cut', 'paste', 'contextmenu'];
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('blur', blurred);
    document.addEventListener('fullscreenchange', screen);
    blocked.forEach((name) => document.addEventListener(name, block));
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('blur', blurred);
      document.removeEventListener('fullscreenchange', screen);
      blocked.forEach((name) => document.removeEventListener(name, block));
    };
  }, [url, sessionKey, finish, closedByServer]);

  const choose = (questionId: string, selected: number) => {
    setAnswers((current) => ({ ...current, [questionId]: selected }));
    pending.current.set(questionId, selected);
    setUnsaved(pending.current.size);
    flush();
  };

  const comeBack = async () => {
    // Some phones have no full screen; the exam continues without it there
    if (document.fullscreenEnabled && !document.fullscreenElement) await document.documentElement.requestFullscreen().catch(() => {});
    isAway.current = false;
    setAway(false);
  };

  const answered = sitting.questions.filter((q) => answers[q.id] !== undefined).length;

  return createPortal(
    <div className="fixed inset-0 z-[100] overflow-y-auto bg-[#f4f6f3] select-none text-slate-900" style={{ pointerEvents: 'auto' }}>
      {finished ? (
        <div className="min-h-full flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-3xl bg-white p-8 text-center space-y-4">
            <p className="text-lg font-semibold">{finished}</p>
            <p className="text-sm text-muted-foreground">Results are shown after they are published.</p>
            <Button className={primary} onClick={onClose}>Back to exams</Button>
          </div>
        </div>
      ) : away ? (
        <div className="min-h-full flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-3xl bg-white p-8 text-center space-y-4">
            <p className="text-lg font-semibold text-red-600">You left the exam window</p>
            <p className="text-sm text-slate-600">Warning {warnings} of {sitting.maxWarnings}. The exam is submitted if you leave after the last warning. The time is still running.</p>
            <p className="font-mono text-2xl">{clock(left)}</p>
            <Button className={primary} onClick={comeBack}>Return to exam</Button>
          </div>
        </div>
      ) : (
        <>
          <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-semibold truncate">{sitting.subject}</div>
              <div className={`text-xs ${unsaved ? 'text-amber-700' : 'text-muted-foreground'}`}>
                {answered} of {sitting.questions.length} answered · {unsaved ? `${unsaved} not saved yet` : 'all saved'}
                {warnings > 0 && ` · ${warnings} warning${warnings > 1 ? 's' : ''}`}
              </div>
            </div>
            <div className={`font-mono text-xl font-semibold ${left < 300_000 ? 'text-red-600' : ''}`}>{clock(left)}</div>
          </div>
          <div className="max-w-3xl mx-auto p-4 space-y-4 pb-24">
            {sitting.questions.map((q, i) => (
              <fieldset key={q.id} className="rounded-3xl bg-white p-5 space-y-3">
                <legend className="sr-only">Question {i + 1}</legend>
                <div className="flex items-start justify-between gap-3">
                  <p className="font-semibold whitespace-pre-wrap">{i + 1}. {q.questionText}</p>
                  <span className="shrink-0 text-xs text-muted-foreground">{q.marks} marks</span>
                </div>
                {q.options.map((option, n) => (
                  <label key={n} className={`flex items-center gap-3 rounded-2xl border p-3 text-sm cursor-pointer ${answers[q.id] === n ? 'border-[#54b947] bg-[#eaf6e6]' : 'border-slate-200'}`}>
                    <input type="radio" name={q.id} checked={answers[q.id] === n} onChange={() => choose(q.id, n)} />
                    <span>{option}</span>
                  </label>
                ))}
              </fieldset>
            ))}
            <div className="rounded-3xl bg-white p-5 flex flex-wrap items-center justify-end gap-3">
              {confirming ? (
                <>
                  <span className="text-sm">Submit now? {sitting.questions.length - answered} unanswered. You cannot change answers afterwards.</span>
                  <Button variant="outline" className="h-11 rounded-full px-6" onClick={() => setConfirming(false)}>Keep writing</Button>
                  <Button className={primary} disabled={submitting} onClick={() => submit()}>{submitting ? 'Submitting…' : 'Yes, submit'}</Button>
                </>
              ) : (
                <Button className={primary} onClick={() => setConfirming(true)}>Submit exam</Button>
              )}
            </div>
          </div>
        </>
      )}
    </div>,
    document.body,
  );
}
