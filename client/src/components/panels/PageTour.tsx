import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MousePointer2, Pause, Play, RotateCcw, SkipBack, SkipForward, X } from 'lucide-react';
import type { GuideStep } from '@/lib/pageGuides';

// Self-playing demo on the live page: a pointer moves to each control, highlights it and shows a
// caption. It only points, opens and closes; it never saves, deletes, sends or downloads.

const SPEEDS = [1, 1.5, 2, 0.75];
const readingTime = (text: string) => 3000 + text.length * 40;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// A target is a data-tour name, or a CSS selector when it starts with "["
const findVisible = (target: string) =>
  Array.from(document.querySelectorAll<HTMLElement>(target.startsWith('[') ? target : `[data-tour="${target}"]`))
    .find((el) => el.getClientRects().length > 0 && el.offsetWidth > 0);

const waitFor = async (target: string, tries = 25) => { // tabs load their data when opened
  for (let i = 0; i < tries; i++) {
    const el = findVisible(target);
    if (el) return el;
    await wait(80);
  }
  return undefined;
};

// React tracks input values, so the native setter is needed for onChange to fire
const setInputValue = (input: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};

const closePopup = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

// Radix tabs switch on mouse down
const pressTab = (el: HTMLElement) => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));

// Tall sections are shown from their top, the rest centred
const bringIntoView = (el: HTMLElement) =>
  el.scrollIntoView({ block: el.offsetHeight > window.innerHeight * 0.6 ? 'start' : 'center', behavior: 'smooth' });

const askView = (view: string) => window.dispatchEvent(new CustomEvent('page-tour:view', { detail: view }));

export function PageTour({ steps, onClose, next, restoreTab, restoreView }: {
  steps: GuideStep[];
  onClose: () => void;
  next?: { label: string; run: () => void }; // offered when the demo finishes
  restoreTab?: string;
  restoreView?: string;
}) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [done, setDone] = useState(false);
  const [speed, setSpeed] = useState(0);
  const [clicking, setClicking] = useState(false);
  const [ready, setReady] = useState(false);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const direction = useRef(1);
  const step = steps[index];

  const go = useCallback((delta: number) => {
    direction.current = delta;
    const to = index + delta;
    if (to >= steps.length) setDone(true);
    else if (to >= 0) setIndex(to);
  }, [index, steps.length]);

  const jump = (to: number) => {
    direction.current = 1;
    setDone(false);
    setIndex(to);
  };

  useEffect(() => () => {
    const el = restoreTab && findVisible(restoreTab);
    if (el) pressTab(el);
    if (restoreView) askView(restoreView);
  }, [restoreTab, restoreView]);

  // Kept in a ref so a new callback does not restart the step that is playing
  const goRef = useRef(go);
  useEffect(() => { goRef.current = go; }, [go]);

  // Set up the current step, and undo whatever it opened or typed when leaving it
  useEffect(() => {
    let cancelled = false;
    let undo: (() => void) | undefined;
    let tracker: ReturnType<typeof setInterval> | undefined;
    setReady(false);
    setClicking(false);
    if (done) {
      setRect(null);
      return;
    }

    const skip = () => {
      if (index === 0) direction.current = 1;
      goRef.current(direction.current);
    };

    const run = async () => {
      const { target, action, sample, show, optional, view } = step.demo!;
      if (view) {
        askView(view);
        await wait(250);
      }
      // A field that this form or course does not have is not worth a long wait
      let el = await waitFor(target, optional ? 8 : 25);
      if (cancelled) return;
      // Nothing to point at (no students in the list, button not shown on this screen): move on
      if (!el) return skip();
      bringIntoView(el);
      const follow = () => setRect(el!.isConnected ? el!.getBoundingClientRect() : null);
      follow();
      tracker = setInterval(follow, 100);
      await wait(700);
      if (cancelled) return;

      if (action === 'type' && el instanceof HTMLInputElement) {
        const input = el;
        const before = input.value;
        undo = () => setInputValue(input, before);
        for (let i = 1; i <= (sample || '').length && !cancelled; i++) {
          setInputValue(input, sample!.slice(0, i));
          await wait(180);
        }
      } else if (action) {
        setClicking(true);
        const control = el;
        // Menus open on pointer down, tabs on mouse down, other controls on click
        if (action === 'menu') control.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }));
        else if (action === 'tab') pressTab(control);
        else control.click();
        if (action === 'check') undo = () => control.click();
        else if (action !== 'tab') undo = closePopup;
        await wait(450);
        const shown = show ? await waitFor(show, optional ? 15 : 25) : undefined;
        if (cancelled) return;
        setClicking(false);
        if (shown) {
          el = shown;
          bringIntoView(shown);
        } else if (optional) return skip();
      }
      if (!cancelled) setReady(true);
    };
    run();

    return () => {
      cancelled = true;
      clearInterval(tracker);
      undo?.();
    };
  }, [step, index, done]);

  useEffect(() => {
    if (!ready || paused || done) return;
    const timer = setTimeout(() => goRef.current(1), readingTime(step.text) / SPEEDS[speed]);
    return () => clearTimeout(timer);
  }, [ready, paused, done, speed, step]);

  // The page is not to be operated while the demo plays: keys control the demo instead
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.isTrusted || e.key === 'Tab') return;
      if (rootRef.current?.contains(e.target as Node) && (e.key === 'Enter' || e.key === ' ')) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') goRef.current(1);
      else if (e.key === 'ArrowLeft') goRef.current(-1);
      else if (e.key === ' ') setPaused((p) => !p);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  // Keep clicks on the demo from counting as "outside" and closing the popup it is showing
  const attach = useCallback((node: HTMLDivElement | null) => {
    rootRef.current = node;
    node?.addEventListener('pointerdown', (e) => e.stopPropagation());
  }, []);

  const captionOnTop = !!rect && rect.top + rect.height / 2 > window.innerHeight * 0.6;
  const control = 'h-10 w-10 shrink-0 rounded-full flex items-center justify-center border border-slate-200 bg-white text-slate-700 hover:bg-[#eaf6e6] disabled:opacity-40';

  const pill = 'h-10 rounded-full px-4 text-sm font-semibold flex items-center gap-2';

  return createPortal(
    <div ref={attach} onMouseDown={(e) => e.preventDefault()} className="fixed inset-0 z-[100] pointer-events-auto" role="dialog" aria-label="Page demo">
      {rect ? (
        <>
          <div
            className="absolute rounded-2xl transition-all duration-500 motion-reduce:transition-none"
            style={{ top: rect.top - 6, left: rect.left - 6, width: rect.width + 12, height: rect.height + 12, boxShadow: '0 0 0 4px #8ae47e, 0 0 0 9999px rgba(11,29,20,0.55)' }}
          />
          {clicking && (
            <span
              aria-hidden
              className="absolute w-10 h-10 -ml-5 -mt-5 rounded-full bg-[#8ae47e]/70 animate-ping motion-reduce:hidden"
              style={{ top: Math.min(rect.top + rect.height / 2, window.innerHeight - 40), left: Math.min(rect.left + rect.width / 2, window.innerWidth - 40) }}
            />
          )}
          <MousePointer2
            aria-hidden
            className="absolute w-8 h-8 fill-white text-[#0b1d14] drop-shadow-lg transition-all duration-700 ease-in-out motion-reduce:transition-none"
            style={{ top: Math.min(rect.top + rect.height / 2, window.innerHeight - 40), left: Math.min(rect.left + rect.width / 2, window.innerWidth - 40) }}
          />
        </>
      ) : <div className="absolute inset-0 bg-[#0b1d14]/55" />}

      <div className={`absolute left-1/2 -translate-x-1/2 w-[min(92vw,30rem)] rounded-3xl bg-white p-5 shadow-2xl text-slate-900 ${captionOnTop ? 'top-4' : 'bottom-4'}`}>
        {done ? (
          <>
            <div aria-live="polite">
              <p className="text-base font-semibold">That’s the whole page</p>
              <p className="text-sm text-slate-600 mt-1">Watch it again, or close and try it yourself.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-4">
              <button type="button" onClick={() => jump(0)} className={`${pill} border border-slate-200 text-slate-700`}><RotateCcw className="w-4 h-4" />Replay</button>
              {next && <button type="button" onClick={() => { onClose(); next.run(); }} className={`${pill} bg-[#8ae47e] text-[#0b1d14]`}><Play className="w-4 h-4" />{next.label}</button>}
              <button type="button" onClick={onClose} className={`${pill} ml-auto bg-[#0b1d14] text-white`}><X className="w-4 h-4" />Close</button>
            </div>
          </>
        ) : (
          <>
            <div aria-live="polite">
              <p className="text-xs font-semibold text-[#256c1d]">Step {index + 1} of {steps.length}</p>
              <p className="text-base font-semibold mt-1">{step.title}</p>
              <p className="text-sm text-slate-600 mt-1 leading-relaxed">{step.text}</p>
            </div>
            {/* One segment per step: click to jump to it */}
            <div className="flex gap-0.5 mt-3">
              {steps.map((s, i) => (
                <button key={s.title} type="button" onClick={() => jump(i)} title={s.title} aria-label={`Go to step ${i + 1}: ${s.title}`} className="group flex-1 py-1.5">
                  <span className={`block h-1.5 rounded-full group-hover:bg-[#256c1d] ${i <= index ? 'bg-[#54b947]' : 'bg-slate-200'}`} />
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 mt-2">
              <button type="button" className={control} onClick={() => go(-1)} disabled={index === 0} aria-label="Back"><SkipBack className="w-4 h-4" /></button>
              <button type="button" className={control} onClick={() => setPaused((p) => !p)} aria-label={paused ? 'Play' : 'Pause'}>
                {paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              </button>
              <button type="button" className={control} onClick={() => go(1)} aria-label="Next"><SkipForward className="w-4 h-4" /></button>
              <button type="button" className={`${control} text-xs font-bold`} onClick={() => setSpeed((v) => (v + 1) % SPEEDS.length)} aria-label="Change speed" title="Change speed">{SPEEDS[speed]}×</button>
              <button type="button" onClick={onClose} className={`${pill} ml-auto bg-[#0b1d14] text-white`}><X className="w-4 h-4" />Stop</button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
