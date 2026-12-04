import prisma from '../lib/prisma.js';
import type { LeaveMonth } from './leavePeriod.js';

/** The leave month `n` months before `label` (month 1 steps back into December of the year before). */
export const monthsBack = ({ year, month }: LeaveMonth, n: number): LeaveMonth => {
  const i = year * 12 + (month - 1) - n;
  return { year: Math.floor(i / 12), month: (i % 12) + 1 };
};

/**
 * Casual leave given over the three leave months ending at `label`: what was actually allocated in
 * each of them. A month with no allocation counts as nothing. If the month itself has not been
 * generated yet, the allocation that applies to it (`current`) stands in, so late generation does not cost leave.
 */
export const casualQuotaFor = async (userId: string, label: LeaveMonth, current: { casualLeave: number } | null): Promise<number> => {
  const labels = [0, 1, 2].map(n => monthsBack(label, n));
  const rows = await prisma.leaveAllocation.findMany({
    where: { userId, OR: labels.map(l => ({ year: l.year, month: l.month })) },
    select: { year: true, month: true, casualLeave: true },
  });
  return labels.reduce((sum, l, i) => {
    const row = rows.find(r => r.year === l.year && r.month === l.month);
    return sum + (row ? row.casualLeave : i === 0 && current ? current.casualLeave : 0);
  }, 0);
};
