import { orgLeaveCycle } from './orgLeaveCycle.js';
import { leaveMonthOf, leaveWindows } from './leavePeriod.js';
import { allocationFor } from './leaveAllocationLookup.js';
import { casualQuotaFor } from './casualQuota.js';
import { regularDaysInWindow, previewSplit, rawDays } from './leaveCarryForward.js';

const COUNTED = ['approved', 'dept_approved', 'pending'];
const fmt = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export interface LeaveDecision {
  requestedType: string;
  finalType: string;
  converted: boolean;
  days: number;
  /** Only for sick, casual, earned and WFH */
  split: null | { fromCarryForward: number; fromQuota: number; quotaLeft: number };
  notes: string[];
}

/**
 * What a leave request becomes, and how its days are covered. Used both when the request is
 * submitted and when the form previews it, so the two always agree.
 */
export const decideLeave = async (a: {
  userId: string; organizationId: string | null | undefined; type: string; start: Date; end: Date; isHalfDay: boolean;
}): Promise<LeaveDecision> => {
  const { userId, type, start, end, isHalfDay } = a;
  const asked = { isHalfDay, startDate: start, endDate: end };
  const days = rawDays(asked);
  const out: LeaveDecision = { requestedType: type, finalType: type, converted: false, days, split: null, notes: [] };
  if (!['sick', 'casual', 'earned', 'wfh'].includes(type)) return out;

  const cycle = await orgLeaveCycle(a.organizationId);
  const { year, month } = leaveMonthOf(cycle, start);
  const windows = leaveWindows(cycle, { year, month });
  const allocation = await allocationFor(userId, year, month);

  let finalType = type;
  if (!allocation) {
    if (type !== 'earned') {
      finalType = 'unpaid';
      out.notes.push("Your leave for this month hasn't been set up yet, so this will be recorded as unpaid leave.");
    }
  } else if (type === 'sick' || type === 'casual') {
    // Days a carried-forward grant covers do not use the monthly quota
    const sickOver = async () => (await regularDaysInWindow(userId, 'sick', windows.month, COUNTED, asked)) > allocation.sickLeave;
    const casualQuota = await casualQuotaFor(userId, { year, month }, allocation);
    const casualOver = async () => (await regularDaysInWindow(userId, 'casual', windows.casual, COUNTED, asked)) > casualQuota;
    if (type === 'sick' && (await sickOver())) finalType = (await casualOver()) ? 'unpaid' : 'casual';
    if (type === 'casual' && (await casualOver())) finalType = (await sickOver()) ? 'unpaid' : 'sick';
    if (finalType !== type) out.notes.push(`Not enough ${type} leave for these dates, so this will be recorded as ${finalType === 'unpaid' ? 'unpaid leave' : `${finalType} leave`}.`);
  }
  out.finalType = finalType;
  out.converted = finalType !== type;

  if (['sick', 'casual', 'earned', 'wfh'].includes(finalType) && allocation) {
    const sp = await previewSplit(userId, finalType, COUNTED, asked);
    const quota = finalType === 'sick' ? allocation.sickLeave : finalType === 'casual' ? await casualQuotaFor(userId, { year, month }, allocation)
      : finalType === 'earned' ? allocation.earnedLeave * month : allocation.wfh;
    const window = finalType === 'sick' || finalType === 'wfh' ? windows.month : finalType === 'casual' ? windows.casual : windows.year;
    const used = await regularDaysInWindow(userId, finalType, window, COUNTED);
    out.split = { fromCarryForward: sp.fromGrants, fromQuota: sp.fromQuota, quotaLeft: Math.max(0, quota - used) };

    if (sp.fromGrants > 0) {
      const last = sp.grantsUsed.reduce((m, g) => (g.expiresOn > m ? g.expiresOn : m), sp.grantsUsed[0].expiresOn);
      out.notes.push(`${sp.fromGrants} of these ${days} day${days === 1 ? '' : 's'} will use your carried-forward leave (expires ${fmt(last)}).`);
    }
    if (sp.outsideDays > 0 && sp.windows.length) {
      const w = sp.windows.slice().sort((x, y) => x.expiresOn.getTime() - y.expiresOn.getTime())[0];
      out.notes.push(`Your carried-forward leave can only be used from ${fmt(w.startDate)} to ${fmt(w.expiresOn)}; ${sp.outsideDays} of these days fall outside that.`);
    }
  }
  return out;
};
