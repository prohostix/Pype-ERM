import { salaryCycleDates, type DayCycle } from './salaryCycle.js';

/**
 * Leave allocation months follow the salary cycle: with a 26–25 cycle, November's allocation covers
 * 26 October to 25 November. Without a day cycle they are calendar months.
 */

const HOUR = 3600000;

export interface LeaveMonth { year: number; month: number }
export interface DateRange { gte: Date; lt: Date }

/** The organisation's repeating day cycle, if it has one. A one-off custom range is not one. */
export const dayCycleOf = (salaryCycle: any): DayCycle | null =>
  salaryCycle?.type !== 'custom_range' && salaryCycle?.startDay && salaryCycle?.endDay
    ? { startDay: salaryCycle.startDay, endDay: salaryCycle.endDay, cycleMode: salaryCycle.cycleMode }
    : null;

// Dates are saved at midnight UTC or midnight India time; both fall on the right day 12 hours later
const dayOf = (date: Date) => Math.floor((date.getTime() + 12 * HOUR) / (24 * HOUR));

/** First and last day of a leave month, as day numbers. `month` may run past 1–12. */
const monthDays = (cycle: DayCycle | null, year: number, month: number) => {
  const { startDate, endDate } = cycle
    ? salaryCycleDates(cycle, year, month)
    : { startDate: new Date(year, month - 1, 1), endDate: new Date(year, month, 0) };
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / (24 * HOUR);
  return { first: day(startDate), last: day(endDate) };
};

/** From the first day of one leave month to the last day of another, for a database date filter. */
const between = (cycle: DayCycle | null, from: LeaveMonth, to: LeaveMonth): DateRange => {
  // Starting 12 hours before midnight UTC takes in days saved at midnight India time
  const bound = (day: number) => new Date(day * 24 * HOUR - 12 * HOUR);
  return { gte: bound(monthDays(cycle, from.year, from.month).first), lt: bound(monthDays(cycle, to.year, to.month).last + 1) };
};

/** The leave month a date belongs to. */
export const leaveMonthOf = (cycle: DayCycle | null, date: Date): LeaveMonth => {
  const day = dayOf(date);
  const calendar = new Date(day * 24 * HOUR);
  // The first month, from the one before, that has not ended by this date
  for (let offset = -1; offset <= 2; offset++) {
    const label = new Date(Date.UTC(calendar.getUTCFullYear(), calendar.getUTCMonth() + offset, 1));
    const year = label.getUTCFullYear();
    const month = label.getUTCMonth() + 1;
    if (day <= monthDays(cycle, year, month).last) return { year, month };
  }
  return { year: calendar.getUTCFullYear(), month: calendar.getUTCMonth() + 1 };
};

/** Today's date in India, as midnight UTC. */
export const todayInIndia = (now = new Date()) => new Date(new Date(now.getTime() + 5.5 * HOUR).toISOString().slice(0, 10));

export const isFirstDayOfLeaveMonth = (cycle: DayCycle | null, date: Date): boolean => {
  const { year, month } = leaveMonthOf(cycle, date);
  return dayOf(date) === monthDays(cycle, year, month).first;
};

/**
 * The dates each kind of leave is counted over, for one leave month:
 * sick and WFH that month, casual that month and the two before, earned and unpaid that leave year.
 */
export const leaveWindows = (cycle: DayCycle | null, { year, month }: LeaveMonth) => ({
  month: between(cycle, { year, month }, { year, month }),
  casual: between(cycle, { year, month: month - 2 }, { year, month }),
  year: between(cycle, { year, month: 1 }, { year, month: 12 }),
});
