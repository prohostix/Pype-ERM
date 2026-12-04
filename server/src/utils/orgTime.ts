import tzLookup from 'tz-lookup';
// Organisation-local time helpers for attendance.
// The timezone lives in HRSettings.officeHours.timezone (IANA name, e.g. "Asia/Dubai").
// When it is not set the organisation is treated as Indian (the original behaviour).

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

export function resolveTimezone(officeHours: any): string {
  const tz = officeHours && typeof officeHours === 'object' ? officeHours.timezone : undefined;
  if (typeof tz === 'string' && isValidTimezone(tz)) return tz;
  return DEFAULT_TIMEZONE;
}

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function wallClock(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find(p => p.type === t)!.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') % 24, minute: get('minute'), second: get('second') };
}

/** Offset of the timezone from UTC at the given instant, in ms (Dubai = +4h). */
export function tzOffsetMs(date: Date, tz: string): number {
  const w = wallClock(date, tz);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Weekday name and minutes since local midnight for an instant, in the organisation's timezone. */
export function localClock(date: Date, tz: string) {
  const w = wallClock(date, tz);
  const dayIndex = new Date(Date.UTC(w.year, w.month - 1, w.day)).getUTCDay();
  return { weekday: WEEKDAYS[dayIndex], minutes: w.hour * 60 + w.minute };
}

/** Instant for a wall-clock time written in the given timezone (e.g. a biometric device timestamp). */
export function zonedTimeToInstant(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): Date {
  const naive = Date.UTC(y, mo - 1, d, h, mi, s);
  let instant = naive - tzOffsetMs(new Date(naive), tz);
  instant = naive - tzOffsetMs(new Date(instant), tz); // second pass settles DST edges
  return new Date(instant);
}

/**
 * Start and end of the calendar day containing `date`.
 * Indian (default) organisations keep the original server-local day so that attendance
 * rows already stored keep matching; any other timezone uses its true local day.
 */
export function localDayRange(date: Date, tz: string): { start: Date; end: Date } {
  if (tz === DEFAULT_TIMEZONE) {
    const start = new Date(date);
    start.setHours(0, 0, 0, 0);
    const end = new Date(date);
    end.setHours(23, 59, 59, 999);
    return { start, end };
  }
  const w = wallClock(date, tz);
  const start = zonedTimeToInstant(w.year, w.month, w.day, 0, 0, 0, tz);
  const next = zonedTimeToInstant(w.year, w.month, w.day + 1, 0, 0, 0, tz);
  return { start, end: new Date(next.getTime() - 1) };
}

/** Timezone of the office, worked out from its geofence coordinates; null when there are none. */
export function detectTimezoneFromSettings(settings: any): string | null {
  if (!settings) return null;
  const locs: any[] = Array.isArray(settings.locations) ? settings.locations : [];
  const loc = locs.find(l => l?.isDefault) || locs[0];
  const lat = Number(loc?.latitude ?? settings.location?.officeLatitude);
  const lng = Number(loc?.longitude ?? settings.location?.officeLongitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  try {
    const tz = tzLookup(lat, lng);
    return isValidTimezone(tz) ? tz : null;
  } catch {
    return null;
  }
}

/**
 * Office hours with the timezone filled in: the saved choice first, then the one detected
 * from the office location, then India. Use this wherever attendance times are worked out.
 */
export function effectiveOfficeHours(settings: any): any {
  const base = (settings && settings.officeHours) || {};
  if (typeof base.timezone === 'string' && isValidTimezone(base.timezone)) return base;
  return { ...base, timezone: detectTimezoneFromSettings(settings) || DEFAULT_TIMEZONE };
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.000)?Z)?$/;

/**
 * Day window for a value that came from a query string or form: a plain calendar date
 * ("2026-12-04", or its midnight-UTC ISO form) means that day in the organisation's timezone;
 * any other instant means the day it falls on there. India keeps the original server-day behaviour.
 */
export function dayRangeFor(value: Date | string, tz: string): { start: Date; end: Date } {
  if (tz !== DEFAULT_TIMEZONE && typeof value === 'string') {
    const m = value.match(DATE_ONLY);
    if (m) {
      const start = zonedTimeToInstant(+m[1], +m[2], +m[3], 0, 0, 0, tz);
      const next = zonedTimeToInstant(+m[1], +m[2], +m[3] + 1, 0, 0, 0, tz);
      return { start, end: new Date(next.getTime() - 1) };
    }
  }
  return localDayRange(typeof value === 'string' ? new Date(value) : value, tz);
}

/** First and last instant of a calendar month (1-12) in the organisation's timezone. */
export function monthRange(year: number, month: number, tz: string): { start: Date; end: Date } {
  if (tz === DEFAULT_TIMEZONE) {
    return { start: new Date(year, month - 1, 1), end: new Date(year, month, 0, 23, 59, 59) };
  }
  const start = zonedTimeToInstant(year, month, 1, 0, 0, 0, tz);
  const next = zonedTimeToInstant(year, month + 1, 1, 0, 0, 0, tz);
  return { start, end: new Date(next.getTime() - 1) };
}

/** Calendar date (YYYY-MM-DD) of an instant in the organisation's timezone. */
export function localDateKey(date: Date, tz: string): string {
  const w = wallClock(date, tz);
  return `${w.year}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;
}
