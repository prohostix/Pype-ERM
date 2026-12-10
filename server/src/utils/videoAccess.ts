import { findCurrency } from './currency.js';
// Rules for online-center video access: fee-paid locking and the daily viewing quota.

const IST_OFFSET_MS = 330 * 60000;
const NON_BILLABLE_INVOICE_STATUSES = ['cancelled', 'canceled', 'void'];

// The quota resets at midnight IST, whatever timezone the server runs in.
export function getStartOfIstDay(now: Date = new Date()): Date {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - IST_OFFSET_MS);
}

/** The week runs Monday 12:00 AM to the next Monday 12:00 AM, IST. */
export function getStartOfIstWeek(now: Date = new Date()): Date {
  const dayStart = getStartOfIstDay(now);
  const ist = new Date(dayStart.getTime() + IST_OFFSET_MS);
  const daysSinceMonday = (ist.getUTCDay() + 6) % 7; // Sunday is 0
  return new Date(dayStart.getTime() - daysSinceMonday * 86_400_000);
}

export const getNextIstDayStart = (now: Date = new Date()) => new Date(getStartOfIstDay(now).getTime() + 86_400_000);
export const getNextIstWeekStart = (now: Date = new Date()) => new Date(getStartOfIstWeek(now).getTime() + 7 * 86_400_000);

export function getWeeklyLimit(config: any): number | null {
  if (!config?.weeklyClassLimitEnabled) return null;
  const limit = Number(config.weeklyClassLimit);
  return Number.isFinite(limit) && limit > 0 ? limit : null;
}

export function getDailyLimit(config: any): number | null {
  if (!config?.dailyClassLimitEnabled) return null;
  const limit = Number(config.dailyClassLimit);
  return Number.isFinite(limit) && limit > 0 ? limit : null;
}

function getInvoiceTotals(invoices: any[]) {
  let total = 0;
  let paid = 0;
  for (const inv of invoices) {
    const status = inv.status?.toLowerCase();
    const received = (inv.payments || []).reduce((sum: number, p: any) => sum + Number(p.amount || 0), 0);
    // Cancelled invoices and unpaid drafts are not money the student owes yet.
    if (NON_BILLABLE_INVOICE_STATUSES.includes(status) || (status === 'draft' && received === 0)) continue;
    const invTotal = Number(inv.total ?? inv.amount ?? 0);
    total += invTotal;
    paid += status === 'paid' ? Math.max(received, invTotal) : received;
  }
  return { total, paid };
}

function getScheduleTotals(schedules: any[]) {
  let total = 0;
  let paid = 0;
  for (const sch of schedules) {
    const amount = Number(sch.amount || 0);
    total += amount;
    if (sch.status?.toUpperCase() === 'PAID' || sch.paidAt) paid += amount;
  }
  return { total, paid };
}

function getStructureTotal(feeStructures: any[], student?: any) {
  const structure =
    feeStructures.find((f) => student?.specialisation && f.specialisation === student.specialisation) ||
    feeStructures.find((f) => !f.specialisation) ||
    feeStructures[0];
  if (!structure) return 0;
  const base = (structure.tuitionFee || 0) + (structure.registrationFee || 0) + (structure.examFee || 0);
  return base + (base * (structure.gstPercentage || 0)) / 100;
}

/** One step of the fee-based video allowance: paid at least X% → can watch N videos (null = all) */
export interface FeeTier { minPaidPercentage: number; videoCount: number | null }

export function normalizeTiers(raw: any): FeeTier[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((t: any) => ({
      minPaidPercentage: Math.round(Number(t?.minPaidPercentage)),
      videoCount: t?.videoCount === null || t?.videoCount === undefined || t?.videoCount === '' ? null : Math.round(Number(t.videoCount)),
    }))
    .filter((t) => t.minPaidPercentage >= 1 && t.minPaidPercentage <= 100 && (t.videoCount === null || (Number.isFinite(t.videoCount) && t.videoCount >= 0)))
    .sort((a, b) => a.minPaidPercentage - b.minPaidPercentage);
}

/**
 * Position of each lesson that has a video, in course order (class → module → the
 * module's own lessons, then its sub-module lessons). Used to unlock "the first N videos".
 */
export function rankVideoLessons(classes: any[]): Map<string, number> {
  const rank = new Map<string, number>();
  let i = 0;
  const add = (lesson: any) => { if (lesson?.videoUrl && !rank.has(lesson.id)) rank.set(lesson.id, i++); };
  for (const cls of classes) {
    for (const mod of cls.modules || []) {
      (mod.lessons || []).filter((l: any) => !l.classSubModuleId).forEach(add);
      for (const sub of mod.subModules || []) (sub.lessons || []).forEach(add);
    }
  }
  return rank;
}

export function evaluateFeeLock(
  config: any,
  invoices: any[] = [],
  schedules: any[] = [],
  feeStructures: any[] = [],
  student?: any,
  now: Date = new Date(),
  currencyCode: string = 'INR'
) {
  const cur = findCurrency(currencyCode);
  const unlocked = (minPaidPercentage = 0) => ({
    isFeeLocked: false,
    message: '',
    totalFee: 0,
    paidFee: 0,
    paidPercentage: 100,
    minPaidPercentage,
    videoQuota: null as number | null
  });

  if (!config?.feeLocking?.enabled) return unlocked();

  const minPaidPercentage = Number(config.feeLocking.minPaidPercentage ?? 50);

  const schedule = getScheduleTotals(schedules);
  const invoice = getInvoiceTotals(invoices);

  // A payment schedule is the student's full plan. Without one, invoices may cover
  // only part of the course, so the program's fee structure sets the minimum total.
  const totalFee = schedule.total > 0
    ? schedule.total
    : Math.max(invoice.total, getStructureTotal(feeStructures, student));

  // Never lock a student who has no fee records.
  if (totalFee <= 0) return unlocked(minPaidPercentage);

  const paidFee = Math.max(schedule.paid, invoice.paid);
  const paidPercentage = Math.min(100, Math.round((paidFee / totalFee) * 100));

  const paid = paidFee.toLocaleString(cur.locale);
  const total = totalFee.toLocaleString(cur.locale);
  const customMessage = config.feeLocking.lockMessage?.trim();
  const build = (required: number, videoCount: number, fallback: string) => {
    const text = (customMessage || fallback).replace(/₹/g, cur.symbol);
    return text
      .replace(/{paidPercent}/g, String(paidPercentage))
      .replace(/{requiredPercent}/g, String(required))
      .replace(/{paidFee}/g, paid)
      .replace(/{totalFee}/g, total)
      .replace(/{videoCount}/g, String(videoCount));
  };

  // Tiered mode: how much has been paid decides how many videos can be watched
  const tiers = normalizeTiers(config.feeLocking.tiers);
  if (tiers.length > 0) {
    const reached = tiers.filter((t) => paidPercentage >= t.minPaidPercentage);
    if (reached.some((t) => t.videoCount === null)) {
      return { isFeeLocked: false, message: '', totalFee, paidFee, paidPercentage, minPaidPercentage, videoQuota: null as number | null };
    }
    const videoQuota = reached.reduce((max, t) => Math.max(max, t.videoCount as number), 0);
    const next = tiers.find((t) => t.minPaidPercentage > paidPercentage);
    const required = next?.minPaidPercentage ?? 100;
    const message = build(
      required,
      videoQuota,
      videoQuota > 0
        ? `You have paid ${paidPercentage}% of your total course fee (${cur.symbol}${paid} of ${cur.symbol}${total}), so you can watch the first ${videoQuota} videos. Pay at least ${required}% to unlock more.`
        : `Video lectures are locked because you have paid ${paidPercentage}% of your total course fee (${cur.symbol}${paid} of ${cur.symbol}${total}). A minimum payment of ${required}% is required to unlock.`
    );
    return { isFeeLocked: videoQuota === 0, message, totalFee, paidFee, paidPercentage, minPaidPercentage: required, videoQuota: videoQuota as number | null };
  }

  if (paidPercentage >= minPaidPercentage) {
    return { isFeeLocked: false, message: '', totalFee, paidFee, paidPercentage, minPaidPercentage, videoQuota: null as number | null };
  }

  const message = build(
    minPaidPercentage,
    0,
    `Video lectures are locked because you have paid ${paidPercentage}% of your total course fee (${cur.symbol}${paid} of ${cur.symbol}${total}). A minimum payment of ${minPaidPercentage}% is required to unlock.`
  );

  return { isFeeLocked: true, message, totalFee, paidFee, paidPercentage, minPaidPercentage, videoQuota: 0 as number | null };
}

// --- Watch progress ---

const COMPLETION_PERCENT = 90;
const RESTART_PERCENT = 95;
const MAX_PLAYBACK_RATE = 2;
const FORWARD_MARGIN_SECONDS = 5;

export function getWatchedPercent(log: any): number {
  if (!log) return 0;
  if (log.videoDuration > 0) return Math.min(100, Math.round((log.maxPosition / log.videoDuration) * 100));
  // Logs from before progress was tracked only know the video was watched.
  return log.watchDuration > 0 ? 100 : 0;
}

export function isVideoLogWatched(log: any): boolean {
  if (!log) return false;
  return log.isCompleted || (log.videoDuration === 0 && log.watchDuration > 0);
}

/**
 * True when the video was already watched on an earlier day: playing it again does not use the
 * daily quota. completedAt keeps that first date, because lastWatchedAt moves on every replay.
 */
export function isDailyQuotaFree(log: any, now: Date = new Date()): boolean {
  if (!log) return false;
  const watchedAt = log.completedAt || (isVideoLogWatched(log) ? log.lastWatchedAt : null);
  return !!watchedAt && new Date(watchedAt) < getStartOfIstDay(now);
}

/** Like isDailyQuotaFree, for the weekly quota: the video was already watched in an earlier week. */
export function isWeeklyQuotaFree(log: any, now: Date = new Date()): boolean {
  if (!log) return false;
  const watchedAt = log.completedAt || (isVideoLogWatched(log) ? log.lastWatchedAt : null);
  return !!watchedAt && new Date(watchedAt) < getStartOfIstWeek(now);
}

export function getResumePosition(log: any): number {
  if (!log?.lastPosition) return 0;
  // Near the end, start over rather than resume into the last few seconds.
  if (log.videoDuration > 0 && log.lastPosition >= log.videoDuration * (RESTART_PERCENT / 100)) return 0;
  return log.lastPosition;
}

// Skipping ahead moves the resume point, but only time actually played counts toward
// completion: progress grows by at most what the played time could cover at top speed.
export function computeVideoProgress(
  existing: { lastPosition?: number; maxPosition?: number; videoDuration?: number; isCompleted?: boolean } | null,
  update: { position?: unknown; duration?: unknown; playedSeconds: number; markCompleted?: boolean }
) {
  const reportedDuration = Math.round(Number(update.duration));
  const videoDuration = reportedDuration > 0 ? reportedDuration : existing?.videoDuration || 0;
  const previousMax = existing?.maxPosition || 0;

  const reportedPosition = Math.round(Number(update.position));
  const hasPosition = Number.isFinite(reportedPosition) && reportedPosition >= 0;
  const lastPosition = hasPosition
    ? (videoDuration > 0 ? Math.min(reportedPosition, videoDuration) : reportedPosition)
    : existing?.lastPosition || 0;

  const allowedAdvance = update.playedSeconds * MAX_PLAYBACK_RATE + FORWARD_MARGIN_SECONDS;
  const maxPosition = lastPosition > previousMax
    ? previousMax + Math.min(lastPosition - previousMax, allowedAdvance)
    : previousMax;

  const reachedCompletion = videoDuration > 0 && (maxPosition / videoDuration) * 100 >= COMPLETION_PERCENT;
  return {
    lastPosition,
    maxPosition,
    videoDuration,
    isCompleted: !!existing?.isCompleted || !!update.markCompleted || reachedCompletion
  };
}

/**
 * Thumbnail image for a YouTube video link (plain link, youtu.be, embed, shorts, or pasted iframe code).
 * Returns null for anything else, so the page can show a plain icon.
 */
export function youtubeThumbnail(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  let url = rawUrl.trim();
  const iframeSrc = url.match(/src=["']([^"']+)["']/i);
  if (iframeSrc) url = iframeSrc[1];
  const m = url.match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/|v\/))([A-Za-z0-9_-]{11})/);
  return m ? `https://img.youtube.com/vi/${m[1]}/mqdefault.jpg` : null;
}
