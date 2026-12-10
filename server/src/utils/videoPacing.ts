// The pacing rules of an online program, judged together: the unlock gap, the daily limit and the weekly limit.
// A video plays only when none of them locks it. When more than one does, the student is told about the
// one that opens last, so they are never told "tomorrow" and then locked again.
import { formatUnlockDate, gapMessage, type GapStatus } from './videoGap.js';
import { getNextIstDayStart, getNextIstWeekStart } from './videoAccess.js';

export type PacingReason = 'unlock_gap' | 'daily_limit' | 'weekly_limit';
export interface PacingLock { reason: PacingReason; unlockAt: Date | null; message: string }

export const dailyLimitMessage = (limit: number, watched: number) =>
  `Daily viewing limit of ${limit} classes reached for today (${watched}/${limit} watched). New classes unlock tomorrow at 12:00 AM.`;

export const weeklyLimitMessage = (limit: number, watched: number, unlockAt: Date) =>
  `Weekly viewing limit of ${limit} classes reached for this week (${watched}/${limit} watched). New classes unlock on ${formatUnlockDate(unlockAt)} (IST).`;

export interface PacingInput {
  gapStatus?: GapStatus | null;
  gapDays: number | null;
  dailyLimit: number | null;
  dailyCount: number;
  /** The video already counts today, or was finished on an earlier day (a free replay) */
  dailyExempt: boolean;
  weeklyLimit: number | null;
  weeklyCount: number;
  /** The video already counts this week, or was finished in an earlier week */
  weeklyExempt: boolean;
  now?: Date;
}

export function evaluatePacing(i: PacingInput): PacingLock | null {
  const now = i.now ?? new Date();
  const found: PacingLock[] = [];

  if (i.gapStatus && i.gapStatus.locked && i.gapDays !== null) {
    // Until the previous video is done there is no date to wait for, so that comes first
    if (i.gapStatus.reason === 'previous_incomplete') {
      return { reason: 'unlock_gap', unlockAt: null, message: gapMessage(i.gapStatus, i.gapDays) };
    }
    found.push({ reason: 'unlock_gap', unlockAt: i.gapStatus.unlockAt, message: gapMessage(i.gapStatus, i.gapDays) });
  }
  if (i.weeklyLimit !== null && !i.weeklyExempt && i.weeklyCount >= i.weeklyLimit) {
    const unlockAt = getNextIstWeekStart(now);
    found.push({ reason: 'weekly_limit', unlockAt, message: weeklyLimitMessage(i.weeklyLimit, i.weeklyCount, unlockAt) });
  }
  if (i.dailyLimit !== null && !i.dailyExempt && i.dailyCount >= i.dailyLimit) {
    found.push({ reason: 'daily_limit', unlockAt: getNextIstDayStart(now), message: dailyLimitMessage(i.dailyLimit, i.dailyCount) });
  }

  // The latest opening time wins; on a tie the earlier entry (gap, weekly, daily) is kept
  return found.reduce<PacingLock | null>((best, f) => (!best || (f.unlockAt?.getTime() ?? 0) > (best.unlockAt?.getTime() ?? 0) ? f : best), null);
}
