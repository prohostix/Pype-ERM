import prisma from '../lib/prisma.js';

/**
 * The allocation that applies to an employee in a leave month: their own row if HR has set the
 * month up, otherwise the latest earlier one. Nothing is written, so a month HR has not yet
 * generated does not turn everyone's leave into unpaid leave.
 */
export const allocationFor = async (userId: string, year: number, month: number) => {
  const exact = await prisma.leaveAllocation.findFirst({ where: { userId, year, month } });
  if (exact) return exact;
  return prisma.leaveAllocation.findFirst({
    where: { userId, OR: [{ year: { lt: year } }, { year, month: { lt: month } }] },
    orderBy: [{ year: 'desc' }, { month: 'desc' }],
  });
};
