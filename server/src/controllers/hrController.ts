import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import { sendPushNotification } from '../services/notification.service.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { leaveVisibilityWhere, hrAdminsFor, executivesFor, isGeneralManagerLeaveLocked } from '../utils/leaveScope.js';
import { refuseOwnRecord, type PageRequest } from '../access/pageGuard.js';
import { cancelAbsenceLeaves } from '../utils/absenceLeave.js';
import { currentLeaveMonthFor, leaveMonthFor, orgLeaveCycle } from '../utils/orgLeaveCycle.js';
import { leaveMonthOf, leaveWindows } from '../utils/leavePeriod.js';

// --- Leave Requests ---
export const getLeaveRequests = asyncHandler(async (req: PageRequest, res: Response) => {
  const { role } = req.user;

  // Visibility rules live in utils/leaveScope.ts (HR only receives their own branch's requests).
  const where: any = leaveVisibilityWhere(req);

  const isHR = ['hr_admin', 'hr_sub_admin'].includes(role);
  const isGlobalAdmin = ['superadmin', 'org_admin', 'ceo', 'general_manager'].includes(role);
  const isBranchManager = role === 'branch_manager' || Boolean(req.ownBranchOnly);

  if (req.query.status) {
    if (req.query.status === 'pending' && (isHR || isGlobalAdmin || isBranchManager)) {
      where.status = { in: ['pending', 'dept_approved'] };
    } else {
      where.status = req.query.status;
    }
  }

  const leaves = await prisma.leaveRequest.findMany({
    where,
    include: {
      user: { select: { name: true, email: true, designation: true, role: true } },
      department: { select: { name: true } },
      deptApprover: { select: { name: true, role: true, designation: true } },
      hrApprover: { select: { name: true, role: true, designation: true } }
    },
    orderBy: { createdAt: 'desc' }
  });
  res.json({ success: true, count: leaves.length, data: leaves });
});

/** The dates of a leave month, which follows the salary cycle: the one asked for, or today's. */
export const getCurrentLeavePeriod = asyncHandler(async (req: AuthRequest, res: Response) => {
  const asked = { year: Number(req.query.year), month: Number(req.query.month) };
  const valid = Number.isInteger(asked.year) && asked.year >= 2000 && asked.year <= 2100
    && Number.isInteger(asked.month) && asked.month >= 1 && asked.month <= 12;
  const { year, month, from, to } = await leaveMonthFor(req.user.organizationId, valid ? asked : undefined);
  res.json({ success: true, data: { year, month, from, to } });
});

export const getMyLeaveBalance = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { month } = req.query;
  
  const cycle = await orgLeaveCycle(req.user.organizationId);
  let { year: currentYear, month: currentMonth } = await currentLeaveMonthFor(req.user.organizationId);

  if (month && typeof month === 'string') {
    const parts = month.split('-');
    if (parts.length === 2) {
      currentYear = parseInt(parts[0], 10);
      currentMonth = parseInt(parts[1], 10);
    }
  }

  const allocation = await prisma.leaveAllocation.findFirst({
    where: { userId: req.user.id, year: currentYear, month: currentMonth }
  });
  const windows = leaveWindows(cycle, { year: currentYear, month: currentMonth });

  const defaultBalance = {
    sick: { yearlyLimit: 0, accrued: 0, used: 0, available: 0, carryForward: 0 },
    casual: { yearlyLimit: 0, accrued: 0, used: 0, available: 0, carryForward: 0 },
    earned: { yearlyLimit: 0, accrued: 0, used: 0, available: 0, carryForward: 0 },
    wfh: { yearlyLimit: 0, accrued: 0, used: 0, available: 0, carryForward: 0 },
    unpaid: { taken: 0 }
  };

  if (!allocation) {
    return res.json({ success: true, data: defaultBalance });
  }

  // 1. Sick Leave
  const sickMonthlyAccrual = allocation.sickLeave;
  const usedSickThisMonthRaw = await prisma.leaveRequest.findMany({
    where: {
      employeeId: req.user.id, type: 'sick',
      status: { in: ['approved', 'dept_approved'] },
      startDate: windows.month
    }
  });
  const usedSickThisMonth = usedSickThisMonthRaw.reduce((acc, l: any) => acc + (l.isHalfDay ? 0.5 : (l.endDate.getTime() - l.startDate.getTime()) / 86400000 + 1), 0);

  // 2. Casual Leave (3 month lookback)
  const casualMonthlyAccrual = allocation.casualLeave;
  const usedCasualRecentRaw = await prisma.leaveRequest.findMany({
    where: {
      employeeId: req.user.id, type: 'casual',
      status: { in: ['approved', 'dept_approved'] },
      startDate: windows.casual
    }
  });
  const usedCasualRecent = usedCasualRecentRaw.reduce((acc, l: any) => acc + (l.isHalfDay ? 0.5 : (l.endDate.getTime() - l.startDate.getTime()) / 86400000 + 1), 0);
  const availableCasual = Math.max(0, (casualMonthlyAccrual * 3) - usedCasualRecent);
  const carryForwardCasual = Math.max(0, availableCasual - casualMonthlyAccrual);

  // 3. Earned Leave (YTD)
  const earnedMonthlyAccrual = allocation.earnedLeave;
  const accruedEarned = earnedMonthlyAccrual * currentMonth;
  const usedEarnedRaw = await prisma.leaveRequest.findMany({
    where: {
      employeeId: req.user.id, type: 'earned',
      status: { in: ['approved', 'dept_approved'] },
      startDate: windows.year
    }
  });
  const usedEarned = usedEarnedRaw.reduce((acc, l: any) => acc + (l.isHalfDay ? 0.5 : (l.endDate.getTime() - l.startDate.getTime()) / 86400000 + 1), 0);

  // 4. Unpaid Leave
  const unpaidRaw = await prisma.leaveRequest.findMany({
    where: {
      employeeId: req.user.id, type: 'unpaid',
      status: { in: ['approved', 'dept_approved'] },
      startDate: windows.year
    }
  });
  const unpaidTaken = unpaidRaw.reduce((acc, l: any) => acc + (l.isHalfDay ? 0.5 : (l.endDate.getTime() - l.startDate.getTime()) / 86400000 + 1), 0);

  // 5. WFH (Monthly)
  const wfhMonthlyAccrual = allocation.wfh;
  const usedWfhRaw = await prisma.leaveRequest.findMany({
    where: {
      employeeId: req.user.id, type: 'wfh',
      status: { in: ['approved', 'dept_approved'] },
      startDate: windows.month
    }
  });
  const usedWfhThisMonth = usedWfhRaw.reduce((acc, l: any) => acc + (l.isHalfDay ? 0.5 : (l.endDate.getTime() - l.startDate.getTime()) / 86400000 + 1), 0);

  const balance = {
    sick: {
      yearlyLimit: allocation.sickLeave,
      accrued: sickMonthlyAccrual,
      used: usedSickThisMonth,
      available: Math.max(0, sickMonthlyAccrual - usedSickThisMonth),
      carryForward: 0
    },
    casual: {
      yearlyLimit: allocation.casualLeave,
      accrued: casualMonthlyAccrual,
      used: usedCasualRecent,
      available: availableCasual,
      carryForward: carryForwardCasual
    },
    earned: {
      yearlyLimit: allocation.earnedLeave,
      accrued: accruedEarned,
      used: usedEarned,
      available: Math.max(0, accruedEarned - usedEarned),
      carryForward: 0
    },
    wfh: {
      yearlyLimit: allocation.wfh,
      accrued: wfhMonthlyAccrual,
      used: usedWfhThisMonth,
      available: Math.max(0, wfhMonthlyAccrual - usedWfhThisMonth),
      carryForward: 0
    },
    unpaid: { taken: unpaidTaken }
  };

  res.json({ success: true, data: balance });
});

export const getLeaveRequest = asyncHandler(async (req: AuthRequest, res: Response) => {
  const leave = await prisma.leaveRequest.findFirst({
    where: { id: req.params.id, ...leaveVisibilityWhere(req) }
  });
  if (!leave) {
    res.status(404).json({ success: false, message: 'Leave request not found' });
    return;
  }
  res.json({ success: true, data: leave });
});

export const createLeaveRequest = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { startDate, endDate, departmentId, isHalfDay, halfDayType, type, reason, permissionTime } = req.body;
  
  const isPermission = type === 'late_coming' || type === 'early_exit';
  const start = new Date(startDate);
  const end = isPermission ? new Date(startDate) : new Date(endDate);
  const requestedDays = isPermission ? 0 : (isHalfDay ? 0.5 : (end.getTime() - start.getTime()) / 86400000 + 1);
  const cycle = await orgLeaveCycle(req.user.organizationId);
  const { year: currentYear, month: currentMonth } = leaveMonthOf(cycle, start);
  const windows = leaveWindows(cycle, { year: currentYear, month: currentMonth });

  let finalType = type;
  let formattedReason = reason || '';
  if (isPermission && permissionTime && !formattedReason.includes(`[Time: ${permissionTime}]`)) {
    formattedReason = `[Time: ${permissionTime}] ${formattedReason}`.trim();
  }

  if (type === 'sick' || type === 'casual' || type === 'wfh') {
    const allocation = await prisma.leaveAllocation.findFirst({
      where: { userId: req.user.id, year: currentYear, month: currentMonth }
    });

    if (!allocation) {
      finalType = 'unpaid';
    } else {
      const getUsedSick = async () => {
        const usedSickThisMonth = await prisma.leaveRequest.findMany({
          where: {
            employeeId: req.user.id, type: 'sick',
            status: { in: ['approved', 'dept_approved', 'pending'] },
            startDate: windows.month
          }
        });
        return usedSickThisMonth.reduce((acc: number, l: any) => acc + (l.isHalfDay ? 0.5 : (l.endDate.getTime() - l.startDate.getTime()) / 86400000 + 1), 0);
      };

      const getUsedCasual = async () => {
        const usedCasualRecent = await prisma.leaveRequest.findMany({
          where: {
            employeeId: req.user.id, type: 'casual',
            status: { in: ['approved', 'dept_approved', 'pending'] },
            startDate: windows.casual
          }
        });
        return usedCasualRecent.reduce((acc: number, l: any) => acc + (l.isHalfDay ? 0.5 : (l.endDate.getTime() - l.startDate.getTime()) / 86400000 + 1), 0);
      };

      if (type === 'sick') {
        const monthlyAccrual = allocation.sickLeave;
        const usedDays = await getUsedSick();
        const availableBalance = monthlyAccrual - usedDays;

        if (requestedDays > availableBalance) {
          // Fallback to casual
          const casualMonthlyAccrual = allocation.casualLeave;
          const usedCasual = await getUsedCasual();
          const availableCasual = (casualMonthlyAccrual * 3) - usedCasual;

          if (requestedDays <= availableCasual) {
            finalType = 'casual';
          } else {
            finalType = 'unpaid';
          }
        }
      } else if (type === 'casual') {
        const casualMonthlyAccrual = allocation.casualLeave;
        const usedCasual = await getUsedCasual();
        const availableCasual = (casualMonthlyAccrual * 3) - usedCasual;
        
        if (requestedDays > availableCasual) {
          // Fallback to sick
          const sickMonthlyAccrual = allocation.sickLeave;
          const usedSick = await getUsedSick();
          const availableSick = sickMonthlyAccrual - usedSick;

          if (requestedDays <= availableSick) {
            finalType = 'sick';
          } else {
            finalType = 'unpaid';
          }
        }
      } else if (type === 'wfh') {
        // WFH limits are handled strictly via salary deductions for exceeded days, 
        // so we don't force a fallback to unpaid here.
      }
    }
  }

  const leave = await prisma.leaveRequest.create({
    data: { 
      reason: formattedReason,
      type: finalType,
      isHalfDay: isPermission ? false : (isHalfDay || false),
      halfDayType: isPermission ? null : (halfDayType || null),
      startDate: start,
      endDate: end,
      employeeId: req.user.id, 
      organizationId: req.user.organizationId,
      departmentId: departmentId || req.user.departmentId || null
    }
  });

  try {
    const me = await prisma.user.findUnique({ where: { id: req.user.id } });
    let notifyUserId = me?.reportingTo;
    const reqLabel = finalType === 'late_coming' ? 'Late Coming Permission' : finalType === 'early_exit' ? 'Early Exit Permission' : 'Leave';
    
    if (me?.role === 'hr_admin') {
      const executives = await executivesFor(req.user.organizationId, me.branchId);
      executives.forEach(exec => {
        sendPushNotification(exec.id, `New ${reqLabel} Request from HR`, `${me?.name || 'HR'} has requested ${reqLabel.toLowerCase()}. Pending your approval.`, { type: 'leave_request', leaveId: leave.id }).catch(console.error);
      });
    } else {
      if (!notifyUserId && (departmentId || me?.departmentId)) {
        const deptId = departmentId || me?.departmentId;
        if (deptId) {
          const dept = await prisma.department.findUnique({ where: { id: deptId } });
          notifyUserId = dept?.managerId;
        }
      }

      if (notifyUserId) {
        sendPushNotification(notifyUserId, `New ${reqLabel} Request`, `${me?.name || 'An employee'} has requested ${reqLabel.toLowerCase()}`, { type: 'leave_request', leaveId: leave.id }).catch(console.error);
      } else {
        const hrAdmins = await hrAdminsFor(req.user.organizationId, me?.branchId);
        hrAdmins.forEach(hr => {
          sendPushNotification(hr.id, `New ${reqLabel} Request`, `${me?.name || 'An employee'} has requested ${reqLabel.toLowerCase()}`, { type: 'leave_request', leaveId: leave.id }).catch(console.error);
        });
      }
    }
  } catch (err) {
    console.error("Failed to send notification:", err);
  }

  res.status(201).json({ success: true, data: leave });
});

export const updateLeaveRequest = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (await isGeneralManagerLeaveLocked(req, req.params.id)) {
    res.status(403).json({ success: false, message: "Only the CEO can decide the General Manager's leave requests." });
    return;
  }
  const exists = await prisma.leaveRequest.findFirst({ where: { id: req.params.id, ...leaveVisibilityWhere(req) } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Leave request not found' });
    return;
  }
  const { startDate, endDate, leaveType, reason, status, remarks, isHalfDay, halfDayType } = req.body;
  const updateData: any = {};
  if (startDate) updateData.startDate = new Date(startDate);
  if (endDate) updateData.endDate = new Date(endDate);
  if (leaveType !== undefined) updateData.type = leaveType;
  if (reason !== undefined) updateData.reason = reason;
  if (status !== undefined) updateData.status = status;
  if (remarks !== undefined) updateData.remarks = remarks;
  if (isHalfDay !== undefined) updateData.isHalfDay = isHalfDay;
  if (halfDayType !== undefined) updateData.halfDayType = halfDayType;
  const leave = await prisma.leaveRequest.update({ where: { id: req.params.id }, data: updateData });
  res.json({ success: true, data: leave });
});

export const deleteLeaveRequest = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (await isGeneralManagerLeaveLocked(req, req.params.id)) {
    res.status(403).json({ success: false, message: "Only the CEO can decide the General Manager's leave requests." });
    return;
  }
  const exists = await prisma.leaveRequest.findFirst({ where: { id: req.params.id, ...leaveVisibilityWhere(req) } });
  if (!exists) {
    res.status(404).json({ success: false, message: 'Leave request not found' });
    return;
  }
  await prisma.leaveRequest.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});

export const deptApproveLeave = asyncHandler(async (req: PageRequest, res: Response) => {
  if (await isGeneralManagerLeaveLocked(req, req.params.id)) {
    res.status(403).json({ success: false, message: "Only the CEO can decide the General Manager's leave requests." });
    return;
  }
  const { action, remarks } = req.body;
  // Only requests the caller can see (their own organization, branch or department).
  const visible = await prisma.leaveRequest.findFirst({ where: { id: req.params.id, ...leaveVisibilityWhere(req) }, select: { id: true, employeeId: true } });
  if (!visible) {
    res.status(404).json({ success: false, message: 'Leave request not found' });
    return;
  }
  if (refuseOwnRecord(req, res, visible.employeeId, 'leave')) return;
  const leave = await prisma.leaveRequest.update({
    where: { id: req.params.id },
    data: { 
      status: action === 'approve' ? 'dept_approved' : 'rejected', 
      deptAdminRemarks: remarks,
      deptApprovedBy: req.user.id
    }
  });

  // Payroll counts department-approved leave, so the automatic unpaid leave must not stay beside it
  if (leave.status === 'dept_approved' && leave.type !== 'late_coming' && leave.type !== 'early_exit') {
    await cancelAbsenceLeaves(leave.employeeId, leave.startDate, leave.endDate);
  }

  try {
    const employee = await prisma.user.findUnique({ where: { id: leave.employeeId }});
    const typeLabel = leave.type === 'late_coming' ? 'late coming request' : leave.type === 'early_exit' ? 'early exit request' : 'leave request';
    const statusText = action === 'approve' ? 'approved by your department' : 'rejected by your department';
    if (employee) {
      sendPushNotification(employee.id, "Request Update", `Your ${typeLabel} was ${statusText}.`, { type: 'leave_request', leaveId: leave.id }).catch(console.error);
    }
    
    if (action === 'approve' && employee) {
      const approvalTitle = leave.type === 'late_coming' ? 'Late Coming' : leave.type === 'early_exit' ? 'Early Exit' : 'Leave';
      if (req.user.role === 'hr_admin') {
        const execs = await executivesFor(employee.organizationId, employee.branchId);
        execs.forEach(exec => {
          sendPushNotification(exec.id, "Pending Final Approval", `HR approved ${approvalTitle.toLowerCase()} for ${employee.name}. Pending your final approval.`, { type: 'leave_request', leaveId: leave.id }).catch(console.error);
        });
      } else {
        const hrAdmins = await hrAdminsFor(employee.organizationId, employee.branchId);
        hrAdmins.forEach(hr => {
          sendPushNotification(hr.id, "Pending HR Approval", `Department approved ${approvalTitle.toLowerCase()} for ${employee.name}. Pending final HR approval.`, { type: 'leave_request', leaveId: leave.id }).catch(console.error);
        });
      }
    }
  } catch (err) {
    console.error(err);
  }

  res.json({ success: true, data: leave });
});

export const hrApproveLeave = asyncHandler(async (req: PageRequest, res: Response) => {
  if (await isGeneralManagerLeaveLocked(req, req.params.id)) {
    res.status(403).json({ success: false, message: "Only the CEO can decide the General Manager's leave requests." });
    return;
  }
  const { action, remarks } = req.body;
  const currentLeave = await prisma.leaveRequest.findUnique({ where: { id: req.params.id } });
  if (!currentLeave) return res.status(404).json({ success: false, message: 'Not found' });
  if (refuseOwnRecord(req, res, currentLeave.employeeId, 'leave')) return;

  // A branch manager can only decide leaves of employees in their own branch.
  if (req.user.role === 'branch_manager') {
    const emp = await prisma.user.findUnique({ where: { id: currentLeave.employeeId }, select: { branchId: true, organizationId: true } });
    if (!req.user.branchId || !emp || emp.organizationId !== req.user.organizationId || emp.branchId !== req.user.branchId) {
      return res.status(403).json({ success: false, message: 'You can only approve leave requests from your own branch.' });
    }
  }

  // Everyone else may only decide requests they can see: HR their own branch, managers their own team.
  const visible = await prisma.leaveRequest.findFirst({ where: { id: req.params.id, ...leaveVisibilityWhere(req) }, select: { id: true } });
  if (!visible) return res.status(404).json({ success: false, message: 'Not found' });

  let newStatus: any = action === 'approve' ? 'approved' : 'rejected';
  if (currentLeave.status === 'withdraw_pending') {
    newStatus = action === 'approve' ? 'withdrawn' : 'approved'; // if reject withdrawal, goes back to approved
  }

  const leave = await prisma.leaveRequest.update({
    where: { id: req.params.id },
    data: { 
      status: newStatus, 
      hrRemarks: remarks ? (currentLeave.hrRemarks ? currentLeave.hrRemarks + '\n' + remarks : remarks) : currentLeave.hrRemarks,
      hrApprovedBy: req.user.id
    }
  });

  try {
    const employee = await prisma.user.findUnique({ where: { id: leave.employeeId }});
    const typeLabel = leave.type === 'late_coming' ? 'late coming request' : leave.type === 'early_exit' ? 'early exit request' : 'leave request';
    const statusText = action === 'approve' ? 'fully approved by HR' : 'rejected by HR';
    if (employee) {
      sendPushNotification(employee.id, "Request Update", `Your ${typeLabel} was ${statusText}.`, { type: 'leave_request', leaveId: leave.id }).catch(console.error);
    }
  } catch (err) {
    console.error(err);
  }

  // Approved leave replaces the unpaid leave recorded for a missed punch-in
  if (newStatus === 'approved' && leave.type !== 'late_coming' && leave.type !== 'early_exit') {
    await cancelAbsenceLeaves(leave.employeeId, leave.startDate, leave.endDate);
  }

  if (newStatus === 'withdrawn') {
    const startDate = new Date(leave.startDate);
    const endDate = new Date(leave.endDate);
    for (let d = new Date(startDate); d <= endDate; d.setDate(d.getDate() + 1)) {
      const dateOnly = new Date(d);
      dateOnly.setHours(0, 0, 0, 0);
      if (leave.type === 'late_coming' || leave.type === 'early_exit') {
        // For permissions, only delete placeholder if there is no checkIn punch
        const existing = await prisma.attendance.findFirst({
          where: { employeeId: leave.employeeId, date: dateOnly }
        });
        if (existing && !existing.checkIn && !existing.checkOut) {
          await prisma.attendance.delete({ where: { id: existing.id } });
        }
      } else {
        await prisma.attendance.deleteMany({
          where: { employeeId: leave.employeeId, date: dateOnly, status: { in: ['leave', 'half_day', 'wfh'] } }
        });
      }
    }
  } else if (action === 'approve' && newStatus === 'approved') {
    const startDate = new Date(leave.startDate);
    const endDate = new Date(leave.endDate);
    const isLateComing = leave.type === 'late_coming';
    const isEarlyExit = leave.type === 'early_exit';
    const statusToSet = leave.type === 'wfh' ? 'wfh' : (leave.isHalfDay ? 'half_day' : 'leave');

    // Loop through each day (inclusive)
    for (let d = new Date(startDate); d <= endDate; d.setDate(d.getDate() + 1)) {
      const dateOnly = new Date(d);
      dateOnly.setHours(0, 0, 0, 0);

      const dayStart = new Date(dateOnly);
      dayStart.setHours(0, 0, 0, 0);
      const dayEnd = new Date(dateOnly);
      dayEnd.setHours(23, 59, 59, 999);

      // Check if an attendance record exists for this employee on this date
      const existing = await prisma.attendance.findFirst({
        where: {
          employeeId: leave.employeeId,
          date: {
            gte: dayStart,
            lte: dayEnd
          }
        }
      });

      if (isLateComing) {
        if (existing) {
          const updatedNotes = existing.notes 
            ? (existing.notes.includes('Late Coming Approved') ? existing.notes : `${existing.notes} | Late Coming Approved: ${leave.reason}`)
            : `Late Coming Approved: ${leave.reason}`;
          await prisma.attendance.update({
            where: { id: existing.id },
            data: {
              status: existing.status === 'late' ? 'present' : existing.status,
              isLate: false,
              lateMinutes: 0,
              notes: updatedNotes
            }
          });
        } else {
          await prisma.attendance.create({
            data: {
              employeeId: leave.employeeId,
              organizationId: leave.organizationId,
              date: dateOnly,
              status: 'present',
              isLate: false,
              lateMinutes: 0,
              notes: `Late Coming Approved: ${leave.reason}`
            }
          });
        }
      } else if (isEarlyExit) {
        if (existing) {
          const updatedNotes = existing.notes 
            ? (existing.notes.includes('Early Exit Approved') ? existing.notes : `${existing.notes} | Early Exit Approved: ${leave.reason}`)
            : `Early Exit Approved: ${leave.reason}`;
          await prisma.attendance.update({
            where: { id: existing.id },
            data: {
              isEarlyExit: false,
              earlyExitMinutes: 0,
              notes: updatedNotes
            }
          });
        } else {
          await prisma.attendance.create({
            data: {
              employeeId: leave.employeeId,
              organizationId: leave.organizationId,
              date: dateOnly,
              status: 'present',
              isEarlyExit: false,
              earlyExitMinutes: 0,
              notes: `Early Exit Approved: ${leave.reason}`
            }
          });
        }
      } else {
        // Standard full day / half day / wfh leave
        if (existing) {
          const updateData: any = { status: statusToSet as any };
          if (leave.isHalfDay) {
            updateData.isLate = false;
            updateData.lateMinutes = 0;
          }
          await prisma.attendance.update({
            where: { id: existing.id },
            data: updateData
          });
        } else {
          await prisma.attendance.create({
            data: {
              employeeId: leave.employeeId,
              organizationId: leave.organizationId,
              date: dateOnly,
              status: statusToSet as any,
              notes: `Leave Approved: ${leave.reason}`
            }
          });
        }
      }
    }
  }

  res.json({ success: true, data: leave });
});

export const getLeaveStats = asyncHandler(async (req: AuthRequest, res: Response) => {
  // Counts cover only the requests this person can see (HR: their own branch).
  const visible = leaveVisibilityWhere(req);
  const [pending, approved, rejected, deptApproved, total] = await Promise.all([
    prisma.leaveRequest.count({ where: { ...visible, status: 'pending' } }),
    prisma.leaveRequest.count({ where: { ...visible, status: 'approved' } }),
    prisma.leaveRequest.count({ where: { ...visible, status: 'rejected' } }),
    prisma.leaveRequest.count({ where: { ...visible, status: 'dept_approved' } }),
    prisma.leaveRequest.count({ where: visible }),
  ]);
  res.json({ success: true, data: { pending, approved, rejected, deptApproved, total } });
});

export const getMyLeaves = asyncHandler(async (req: AuthRequest, res: Response) => {
  const leaves = await prisma.leaveRequest.findMany({
    where: { employeeId: req.user.id },
    include: {
      user: { select: { name: true, email: true, designation: true } },
      department: { select: { name: true } },
      deptApprover: { select: { name: true, role: true, designation: true } },
      hrApprover: { select: { name: true, role: true, designation: true } }
    },
    orderBy: { createdAt: 'desc' }
  });
  res.json({ success: true, data: leaves });
});

// --- Vacancies ---
export const getVacancies = asyncHandler(async (req: AuthRequest, res: Response) => {
  const vacancies = await prisma.vacancy.findMany({ where: { organizationId: req.user.organizationId } });
  res.json({ success: true, data: vacancies });
});
export const getVacancy = asyncHandler(async (req: AuthRequest, res: Response) => {
  const vacancy = await prisma.vacancy.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId }
  });
  if (!vacancy) {
    res.status(404).json({ success: false, message: 'Vacancy not found' });
    return;
  }
  res.json({ success: true, data: vacancy });
});
export const createVacancy = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { designation, departmentId, count, status } = req.body;
  const vacancy = await prisma.vacancy.create({ 
    data: { 
      designation,
      departmentId,
      count: count ? Number(count) : 1,
      status: status || 'open',
      organizationId: req.user.organizationId 
    } 
  });
  res.status(201).json({ success: true, data: vacancy });
});
export const updateVacancy = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.vacancy.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!exists) { res.status(404).json({ success: false, message: 'Vacancy not found' }); return; }
  
  const { designation, departmentId, count, status } = req.body;
  const updateData: any = {};
  if (designation !== undefined) updateData.designation = designation;
  if (departmentId !== undefined) updateData.departmentId = departmentId;
  if (count !== undefined) updateData.count = Number(count);
  if (status !== undefined) updateData.status = status;
  
  const vacancy = await prisma.vacancy.update({ where: { id: req.params.id }, data: updateData });
  res.json({ success: true, data: vacancy });
});
export const deleteVacancy = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.vacancy.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!exists) { res.status(404).json({ success: false, message: 'Vacancy not found' }); return; }
  await prisma.vacancy.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});
export const closeVacancy = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.vacancy.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!exists) { res.status(404).json({ success: false, message: 'Vacancy not found' }); return; }
  const vacancy = await prisma.vacancy.update({ where: { id: req.params.id }, data: { status: 'closed' } });
  res.json({ success: true, data: vacancy });
});
export const validateVacancyForHiring = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { departmentId, designation } = req.body;
  const vacancy = await prisma.vacancy.findFirst({
    where: { organizationId: req.user.organizationId, departmentId, designation, status: 'open' }
  });
  res.json({ success: true, valid: !!vacancy, data: vacancy });
});
export const fillVacancyPosition = asyncHandler(async (req: AuthRequest, res: Response) => {
  const vacancy = await prisma.vacancy.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId }
  });
  if (!vacancy || vacancy.status !== 'open') {
    res.status(400);
    throw new Error('Invalid or already filled vacancy');
  }
  const updated = await prisma.vacancy.update({
    where: { id: vacancy.id },
    data: { status: 'filled' }
  });
  res.json({ success: true, data: updated });
});
export const getVacancyStats = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;
  const [open, closed, filled, total] = await Promise.all([
    prisma.vacancy.count({ where: { organizationId: orgId, status: 'open' } }),
    prisma.vacancy.count({ where: { organizationId: orgId, status: 'closed' } }),
    prisma.vacancy.count({ where: { organizationId: orgId, status: 'filled' } }),
    prisma.vacancy.count({ where: { organizationId: orgId } }),
  ]);
  res.json({ success: true, data: { open, closed, filled, total } });
});

// --- Complaints ---
/** Someone given this page works with complaints from their own branch */
const complaintScope = (req: PageRequest) => ({
  organizationId: req.user.organizationId,
  ...(req.ownBranchOnly && req.user.branchId && { user: { branchId: req.user.branchId } }),
});

export const getComplaints = asyncHandler(async (req: PageRequest, res: Response) => {
  const complaints = await prisma.complaint.findMany({
    where: complaintScope(req),
    include: { user: { select: { id: true, name: true } } },
    orderBy: { submittedAt: 'desc' },
  });
  res.json({ success: true, data: complaints });
});
export const getComplaint = asyncHandler(async (req: PageRequest, res: Response) => {
  const complaint = await prisma.complaint.findFirst({
    where: { id: req.params.id, ...complaintScope(req) }
  });
  if (!complaint) { res.status(404).json({ success: false, message: 'Complaint not found' }); return; }
  res.json({ success: true, data: complaint });
});
const COMPLAINT_STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
const COMPLAINT_PRIORITIES = ['low', 'medium', 'high'];
const COMPLAINT_CATEGORIES = ['general', 'harassment', 'discrimination', 'workplace', 'management', 'other'];

export const createComplaint = asyncHandler(async (req: AuthRequest, res: Response) => {
  const subject = typeof req.body.subject === 'string' ? req.body.subject.trim() : '';
  const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
  const category = req.body.category ?? 'general';
  const priority = req.body.priority ?? 'medium';
  if (!subject || !description) {
    res.status(400).json({ success: false, message: 'Subject and description are required' });
    return;
  }
  if (!COMPLAINT_CATEGORIES.includes(category)) {
    res.status(400).json({ success: false, message: 'Invalid complaint category' });
    return;
  }
  if (!COMPLAINT_PRIORITIES.includes(priority)) {
    res.status(400).json({ success: false, message: 'Invalid complaint priority' });
    return;
  }
  // Only these fields come from the client: the filer, organization and status are set here
  const complaint = await prisma.complaint.create({
    data: {
      subject: subject.slice(0, 200),
      description,
      category,
      priority,
      status: 'open',
      organizationId: req.user.organizationId,
      employeeId: req.user.id,
    },
    include: { user: { select: { id: true, name: true } } },
  });
  res.status(201).json({ success: true, data: complaint });
});
export const updateComplaint = asyncHandler(async (req: PageRequest, res: Response) => {
  const exists = await prisma.complaint.findFirst({ where: { id: req.params.id, ...complaintScope(req) } });
  if (!exists) { res.status(404).json({ success: false, message: 'Complaint not found' }); return; }
  if (refuseOwnRecord(req, res, exists.employeeId, 'complaint')) return;
  const { subject, description, category, priority, status } = req.body;
  const updateData: any = {};
  if (subject !== undefined) {
    if (typeof subject !== 'string' || !subject.trim()) { res.status(400).json({ success: false, message: 'Subject cannot be empty' }); return; }
    updateData.subject = subject.trim().slice(0, 200);
  }
  if (description !== undefined) {
    if (typeof description !== 'string' || !description.trim()) { res.status(400).json({ success: false, message: 'Description cannot be empty' }); return; }
    updateData.description = description.trim();
  }
  if (category !== undefined) {
    if (!COMPLAINT_CATEGORIES.includes(category)) { res.status(400).json({ success: false, message: 'Invalid complaint category' }); return; }
    updateData.category = category;
  }
  if (priority !== undefined) {
    if (!COMPLAINT_PRIORITIES.includes(priority)) { res.status(400).json({ success: false, message: 'Invalid complaint priority' }); return; }
    updateData.priority = priority;
  }
  if (status !== undefined) {
    if (!COMPLAINT_STATUSES.includes(status)) { res.status(400).json({ success: false, message: 'Invalid complaint status' }); return; }
    updateData.status = status;
    // Keep the resolved date in step with the status
    if (status === 'resolved' || status === 'closed') { if (!exists.resolvedAt) updateData.resolvedAt = new Date(); }
    else updateData.resolvedAt = null;
  }

  const complaint = await prisma.complaint.update({ where: { id: req.params.id }, data: updateData, include: { user: { select: { id: true, name: true } } } });
  res.json({ success: true, data: complaint });
});
export const deleteComplaint = asyncHandler(async (req: PageRequest, res: Response) => {
  const exists = await prisma.complaint.findFirst({ where: { id: req.params.id, ...complaintScope(req) } });
  if (!exists) { res.status(404).json({ success: false, message: 'Complaint not found' }); return; }
  if (refuseOwnRecord(req, res, exists.employeeId, 'complaint')) return;
  await prisma.complaint.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});
export const resolveComplaint = asyncHandler(async (req: PageRequest, res: Response) => {
  const exists = await prisma.complaint.findFirst({ where: { id: req.params.id, ...complaintScope(req) } });
  if (!exists) { res.status(404).json({ success: false, message: 'Complaint not found' }); return; }
  if (refuseOwnRecord(req, res, exists.employeeId, 'complaint')) return;
  const complaint = await prisma.complaint.update({ where: { id: req.params.id }, data: { status: 'resolved', resolvedAt: exists.resolvedAt ?? new Date() } });
  res.json({ success: true, data: complaint });
});

// --- Holidays ---
export const getHolidays = asyncHandler(async (req: AuthRequest, res: Response) => {
  const holidays = await prisma.holiday.findMany({ where: { organizationId: req.user.organizationId } });
  res.json({ success: true, data: holidays });
});
export const getHoliday = asyncHandler(async (req: AuthRequest, res: Response) => {
  const holiday = await prisma.holiday.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId }
  });
  if (!holiday) { res.status(404).json({ success: false, message: 'Holiday not found' }); return; }
  res.json({ success: true, data: holiday });
});
export const createHoliday = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { date, ...rest } = req.body;
  const holiday = await prisma.holiday.create({ 
    data: { 
      ...rest, 
      date: new Date(date),
      organizationId: req.user.organizationId 
    } 
  });
  res.status(201).json({ success: true, data: holiday });
});
export const updateHoliday = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.holiday.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!exists) { res.status(404).json({ success: false, message: 'Holiday not found' }); return; }
  const { date, name, description, type, status } = req.body;
  const updateData: any = {};
  if (date !== undefined) updateData.date = new Date(date);
  if (name !== undefined) updateData.name = name;
  if (description !== undefined) updateData.description = description;
  if (type !== undefined) updateData.type = type;
  if (status !== undefined) updateData.status = status;

  const holiday = await prisma.holiday.update({ where: { id: req.params.id }, data: updateData });
  res.json({ success: true, data: holiday });
});
export const deleteHoliday = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.holiday.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!exists) { res.status(404).json({ success: false, message: 'Holiday not found' }); return; }
  await prisma.holiday.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});

// --- Announcements ---
export const getAnnouncements = asyncHandler(async (req: AuthRequest, res: Response) => {
  const announcements = await prisma.announcement.findMany({ where: { organizationId: req.user.organizationId } });
  res.json({ success: true, data: announcements });
});
export const createAnnouncement = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { expiresAt, ...rest } = req.body;
  const announcement = await prisma.announcement.create({
    data: { 
      ...rest, 
      expiresAt: expiresAt ? new Date(expiresAt) : null,
      organizationId: req.user.organizationId, 
      postedBy: req.user.id 
    }
  });
  res.status(201).json({ success: true, data: announcement });
});
export const updateAnnouncement = asyncHandler(async (req: AuthRequest, res: Response) => {
  // The owner and author are never changed from a request
  const { expiresAt, id: _id, organizationId: _organizationId, postedBy: _postedBy, ...rest } = req.body;
  const updateData: any = { ...rest };
  if (expiresAt) updateData.expiresAt = new Date(expiresAt);

  const announcement = await prisma.announcement.update({ where: { id: req.params.id }, data: updateData });
  res.json({ success: true, data: announcement });
});
export const deleteAnnouncement = asyncHandler(async (req: AuthRequest, res: Response) => {
  await prisma.announcement.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});


export const withdrawLeaveRequest = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { remarks } = req.body;
  const leave = await prisma.leaveRequest.findFirst({ where: { id: req.params.id, employeeId: req.user.id } });
  if (!leave) {
    res.status(404).json({ success: false, message: 'Leave request not found' });
    return;
  }
  
  if (leave.status === 'pending') {
    // If it's pending, just delete it directly since no one approved it yet
    await prisma.leaveRequest.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: 'Leave request withdrawn and deleted' });
  } else {
    // If it's already approved, set it to withdraw_pending for CEO/HR to approve
    await prisma.leaveRequest.update({
      where: { id: req.params.id },
      data: { status: 'withdraw_pending', hrRemarks: remarks ? ('Withdrawal Reason: ' + remarks) : undefined }
    });
    res.json({ success: true, message: 'Withdrawal requested' });
  }
});
