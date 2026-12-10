import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Loader2, ArrowDown } from 'lucide-react';
import { cn } from '@/lib/utils';

const THRESHOLD = 72;
const MAX_PULL = 110;

/** The closest ancestor that scrolls, which is the page body in this app. */
function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) return n;
  }
  return null;
}

/**
 * Pull down at the top of the page to refresh, like a phone app. Touch screens only, so it
 * does nothing with a mouse. `onRefresh` should resolve when the new data is in.
 */
export function PullToRefresh({ onRefresh, children, disabled }: { onRefresh: () => Promise<unknown>; children: ReactNode; disabled?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const state = useRef({ startY: 0, startX: 0, pulling: false, distance: 0, scroller: null as HTMLElement | null });
  const latest = useRef({ onRefresh, busy, disabled });
  latest.current = { onRefresh, busy, disabled };

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const st = state.current;

    const start = (e: TouchEvent) => {
      if (latest.current.busy || latest.current.disabled || e.touches.length !== 1) return;
      // A video or a form field should keep its own touches
      const target = e.target as HTMLElement;
      if (target.closest('iframe, video, input, textarea, select, [data-no-pull]')) return;
      st.scroller = scrollParent(el) ?? (document.scrollingElement as HTMLElement | null);
      if (!st.scroller || st.scroller.scrollTop > 0) return;
      st.startY = e.touches[0].clientY;
      st.startX = e.touches[0].clientX;
      st.pulling = true;
      st.distance = 0;
    };

    const move = (e: TouchEvent) => {
      if (!st.pulling) return;
      const dy = e.touches[0].clientY - st.startY;
      const dx = Math.abs(e.touches[0].clientX - st.startX);
      if (dy <= 0 || dx > dy || (st.scroller && st.scroller.scrollTop > 0)) {
        st.pulling = false;
        st.distance = 0;
        setPull(0);
        return;
      }
      if (e.cancelable) e.preventDefault();
      st.distance = Math.min(MAX_PULL, dy * 0.5);
      setPull(st.distance);
    };

    const end = async () => {
      if (!st.pulling) return;
      st.pulling = false;
      const reached = st.distance >= THRESHOLD;
      st.distance = 0;
      if (!reached) { setPull(0); return; }
      setBusy(true);
      setPull(THRESHOLD * 0.6);
      try { await latest.current.onRefresh(); } catch { /* the screen shows its own errors */ }
      setBusy(false);
      setPull(0);
    };

    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, []);

  const ready = pull >= THRESHOLD;
  return (
    <div ref={root}>
      <div
        className="lg:hidden flex items-center justify-center overflow-hidden text-muted-foreground"
        style={{ height: pull, transition: pull === 0 || busy ? 'height 200ms ease' : undefined }}
        aria-hidden={pull === 0}
      >
        {pull > 8 && (busy
          ? <Loader2 className="w-5 h-5 animate-spin text-primary" />
          : <ArrowDown className={cn('w-5 h-5 transition-transform', ready && 'rotate-180 text-primary')} />)}
      </div>
      {children}
    </div>
  );
}
