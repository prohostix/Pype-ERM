import { useEffect, useState } from 'react';
import api from '@/lib/api';

const formatDay = (day: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

/** The dates a leave month covers, such as "26 Oct 2026 to 25 Nov 2026"; empty until they are known. */
export function useLeavePeriodDates(year: number, month: number) {
  const key = `${year}-${month}`;
  const [loaded, setLoaded] = useState({ key: '', text: '' });

  useEffect(() => {
    if (!year || !month) return;
    let current = true;
    api.get('/hr/leaves/period', { params: { year, month } })
      .then(res => {
        const { year: y, month: m, from, to } = res.data.data;
        // An older server ignores the month asked for and answers with today's
        if (current && y === year && m === month) setLoaded({ key: `${year}-${month}`, text: `${formatDay(from)} to ${formatDay(to)}` });
      })
      .catch(() => {});
    return () => { current = false; };
  }, [year, month]);

  return loaded.key === key ? loaded.text : '';
}
