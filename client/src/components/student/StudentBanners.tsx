import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import api from '@/lib/api';

interface Banner { id: string; title: string; imageUrl: string; linkUrl: string | null }

const SLIDE_MS = 5000;

/** Carousel of the organization's running banners. Renders nothing when there are none. */
export function StudentBanners() {
  const [banners, setBanners] = useState<Banner[]>([]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const track = useRef<HTMLDivElement>(null);
  const count = banners.length;

  useEffect(() => {
    api.get('/student-portal/banners').then(r => setBanners(r.data?.data || [])).catch(() => {});
  }, []);

  const goTo = (next: number) => {
    const el = track.current;
    if (el) el.scrollTo({ left: ((next + count) % count) * el.clientWidth, behavior: 'smooth' });
  };

  // Restarts after every slide change, so a manual swipe gets the full time too
  useEffect(() => {
    if (count < 2 || paused || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setTimeout(() => goTo(index + 1), SLIDE_MS);
    return () => window.clearTimeout(timer);
  }, [index, count, paused]);

  if (!count) return null;

  const arrow = 'hidden sm:flex absolute top-1/2 -translate-y-1/2 h-9 w-9 items-center justify-center rounded-full bg-white/90 text-slate-700 shadow hover:bg-white';

  return (
    <div
      role="region"
      aria-roledescription="carousel"
      aria-label="Announcement banners"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={() => setPaused(true)}
      onTouchEnd={() => setPaused(false)}
      onTouchCancel={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="relative">
        <div
          ref={track}
          onScroll={e => setIndex(Math.round(e.currentTarget.scrollLeft / (e.currentTarget.clientWidth || 1)))}
          className="flex overflow-x-auto snap-x snap-mandatory rounded-2xl [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {banners.map(b => {
            const image = <img src={api.getFileUrl(b.imageUrl)} alt={b.title} className="w-full aspect-[3/1] object-cover" />;
            const cls = 'w-full shrink-0 snap-center';
            return b.linkUrl
              ? <a key={b.id} href={b.linkUrl} target="_blank" rel="noopener noreferrer" className={cls}>{image}</a>
              : <div key={b.id} className={cls}>{image}</div>;
          })}
        </div>

        {count > 1 && (
          <>
            <button type="button" aria-label="Previous banner" className={`${arrow} left-3`} onClick={() => goTo(index - 1)}><ChevronLeft className="w-5 h-5" /></button>
            <button type="button" aria-label="Next banner" className={`${arrow} right-3`} onClick={() => goTo(index + 1)}><ChevronRight className="w-5 h-5" /></button>
          </>
        )}
      </div>

      {count > 1 && (
        <div className="flex justify-center gap-1.5 mt-2">
          {banners.map((b, i) => (
            <button key={b.id} type="button" aria-label={`Show banner ${i + 1}`} aria-current={i === index} onClick={() => goTo(i)}
              className={`h-2 rounded-full transition-all ${i === index ? 'w-6 bg-slate-800 dark:bg-slate-200' : 'w-2 bg-slate-300 dark:bg-slate-600'}`} />
          ))}
        </div>
      )}
    </div>
  );
}
