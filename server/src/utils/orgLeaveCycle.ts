import prisma from '../lib/prisma.js';
import { dayCycleOf, leaveMonthOf, leaveWindows, todayInIndia } from './leavePeriod.js';

export const orgLeaveCycle = async (organizationId: string | null | undefined) => {
  if (!organizationId) return null;
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { metadata: true } });
  return dayCycleOf((org?.metadata as any)?.salaryCycle);
};

/** The leave month running today, with its first and last day. */
export const currentLeaveMonthFor = async (organizationId: string | null | undefined) => {
  const cycle = await orgLeaveCycle(organizationId);
  const label = leaveMonthOf(cycle, todayInIndia());
  const { gte, lt } = leaveWindows(cycle, label).month;
  // The window runs from noon UTC before the first day to noon UTC on the last
  const date = (d: Date, addHours: number) => new Date(d.getTime() + addHours * 3600000).toISOString().slice(0, 10);
  return { ...label, from: date(gte, 12), to: date(lt, -12) };
};
