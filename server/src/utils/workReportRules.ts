/** Rules behind the Work Report. Pure, so they can be tested without a database. */
import { historyList } from './statusHistory.js';

export const TEAMS = ['sales', 'operations', 'finance', 'others'] as const;
export type Team = (typeof TEAMS)[number];

/** A verification or review waiting longer than this is late. */
export const LATE_AFTER_DAYS = 2;

const NOT_STAFF = ['superadmin', 'org_admin', 'ceo', 'student', 'center_admin', 'study_abroad_admin', 'university_admin'];

/** Which table a person appears in; null for people who are not reported on. */
export const teamOf = (role: string, departmentType?: string | null): Team | null => {
  if (NOT_STAFF.includes(role)) return null;
  if (role.startsWith('sales')) return 'sales';
  if (role.startsWith('ops')) return 'operations';
  if (role.startsWith('finance') || role.startsWith('collections')) return 'finance';
  if (role === 'employee') {
    if (departmentType === 'sales' || departmentType === 'data_entry') return 'sales';
    if (departmentType === 'operations') return 'operations';
    if (departmentType === 'finance' || departmentType === 'collections') return 'finance';
  }
  return 'others';
};

/** A link application is marked when the student submits it; every other one was typed in by staff. */
export const enrollmentOrigin = (history: unknown): 'link' | 'direct' =>
  (historyList(history).some((e) => e?.actorId === 'student' && /link/i.test(e?.note || '')) ? 'link' : 'direct');

/** When it last moved to one of these statuses, at or before `before`. */
export const enteredAt = (history: unknown, statuses: string[], fallback: Date, before?: Date): Date => {
  let latest: Date | null = null;
  for (const entry of historyList(history)) {
    const at = new Date(entry?.timestamp ?? '');
    if (!statuses.includes(entry?.status) || Number.isNaN(at.getTime()) || (before && at > before)) continue;
    if (!latest || at > latest) latest = at;
  }
  return latest ?? fallback;
};

export const daysBetween = (from: Date, to: Date): number => Math.max(0, (to.getTime() - from.getTime()) / 86_400_000);

/** Waiting longer than this, it is more likely abandoned than backlog, so it is counted apart. */
export const STALE_AFTER_DAYS = 30;

export const AGE_BUCKETS = ['0–1 days', '2–3 days', '4–7 days', '8–30 days', 'Over 30 days'];
export const ageBucket = (days: number): number => (days < 2 ? 0 : days < 4 ? 1 : days <= 7 ? 2 : days <= STALE_AFTER_DAYS ? 3 : 4);

export const isLate = (days: number): boolean => days > LATE_AFTER_DAYS && days <= STALE_AFTER_DAYS;

/** Where a target will end if work carries on at the same pace; null once the window is over or not yet begun. */
export const forecast = (percentDone: number, from: string, to: string, today: string): number | null => {
  if (today < from || today > to) return null;
  const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000 + 1;
  return Math.round(percentDone * (days(from, to) / days(from, today)));
};

/** The calendar window a target of this period covers on the given date (YYYY-MM-DD). */
export const targetWindow = (period: string, date: string): { from: string; to: string } => {
  const [y, m, d] = date.split('-').map(Number);
  const key = (value: Date) => value.toISOString().slice(0, 10);
  const day = (year: number, month: number, dayOfMonth: number) => key(new Date(Date.UTC(year, month, dayOfMonth)));
  if (period === 'weekly') {
    const monday = d - ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7);
    return { from: day(y, m - 1, monday), to: day(y, m - 1, monday + 6) };
  }
  if (period === 'quarterly') {
    const start = Math.floor((m - 1) / 3) * 3;
    return { from: day(y, start, 1), to: day(y, start + 3, 0) };
  }
  if (period === 'yearly') return { from: day(y, 0, 1), to: day(y, 11, 31) };
  return { from: day(y, m - 1, 1), to: day(y, m, 0) };
};

export const addDays = (date: string, days: number): string => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
