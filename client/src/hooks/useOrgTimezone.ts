import { useEffect, useState } from 'react';
import api from '@/lib/api';

// The organisation's attendance timezone (HR settings). Times are shown in it, not in the
// viewer's browser zone, so a Dubai punch reads the same for staff and for an admin elsewhere.
let cached: string | null = null;
let pending: Promise<string> | null = null;

function load(): Promise<string> {
  if (cached) return Promise.resolve(cached);
  if (!pending) {
    pending = api.get('/attendance/settings')
      .then(res => {
        const d = res.data?.data;
        cached = d?.officeHours?.timezone || d?.detectedTimezone || 'Asia/Kolkata';
        return cached as string;
      })
      .catch(() => 'Asia/Kolkata')
      .finally(() => { pending = null; });
  }
  return pending;
}

export function setCachedOrgTimezone(tz: string) { cached = tz; }

export function useOrgTimezone(): string {
  const [tz, setTz] = useState<string>(cached || 'Asia/Kolkata');
  useEffect(() => {
    let live = true;
    load().then(v => { if (live) setTz(v); });
    return () => { live = false; };
  }, []);
  return tz;
}

export function formatOrgTime(iso: string | Date | null | undefined, tz: string, locale = 'en-US'): string {
  if (!iso) return '--';
  return new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: tz });
}
