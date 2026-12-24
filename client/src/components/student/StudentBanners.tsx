import { useEffect, useState } from 'react';
import api from '@/lib/api';

interface Banner { id: string; title: string; imageUrl: string; linkUrl: string | null }

/** Swipeable strip of the organization's running banners. Renders nothing when there are none. */
export function StudentBanners() {
  const [banners, setBanners] = useState<Banner[]>([]);

  useEffect(() => {
    api.get('/student-portal/banners').then(r => setBanners(r.data?.data || [])).catch(() => {});
  }, []);

  if (!banners.length) return null;

  return (
    <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory">
      {banners.map(b => {
        const image = <img src={api.getFileUrl(b.imageUrl)} alt={b.title} className="w-full aspect-[3/1] object-cover rounded-2xl border border-slate-200/60" />;
        const cls = `shrink-0 snap-start ${banners.length > 1 ? 'w-[92%] md:w-[70%]' : 'w-full'}`;
        return b.linkUrl
          ? <a key={b.id} href={b.linkUrl} target="_blank" rel="noopener noreferrer" className={cls}>{image}</a>
          : <div key={b.id} className={cls}>{image}</div>;
      })}
    </div>
  );
}
