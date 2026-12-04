import cron from 'node-cron';
import prisma from '../lib/prisma.js';
import { startEscalationCron } from './escalationService.js';
import { halfDayLeaveType } from '../utils/autoPunchOutLeave.js';
import { dayCycleOf, isFirstDayOfLeaveMonth, leaveMonthOf, todayInIndia } from '../utils/leavePeriod.js';
import { createAbsenceLeave } from '../utils/absenceLeave.js';
import { absentRuleApplies } from '../utils/absentDays.js';
import { effectiveOfficeHours, resolveTimezone, localClock, localDayRange, tzOffsetMs } from '../utils/orgTime.js';

export const startAllCronJobs = () => {
  startInviteExpiryCron();
  startEscalationCron();
  startAutoPunchOutCron();
  startAutoAbsentCron();
  startLeaveAllocationCron();
  console.log('✅ All cron jobs started');
};

const startInviteExpiryCron = () => {
  cron.schedule('0 1 * * *', async () => {
    console.log('🔄 Running invite token expiry check...');
    try {
      const result = await prisma.studyCenterInvite.updateMany({
        where: {
          status: 'pending',
          expiresAt: { lt: new Date() }
        },
        data: { status: 'expired' }
      });
      console.log(`✅ Expired ${result.count} invite tokens`);
    } catch (error) {
      console.error('❌ Invite expiry cron error:', error);
    }
  });
};

export const runAutoPunchOut = async () => {
  console.log('🔄 Running auto punch-out for unclosed attendances...');
  try {
    // Wide net first (any org timezone is within a day of the server's); each record is
    // then checked against its own organisation's local "today" below.
    const pendingAttendances = await prisma.attendance.findMany({
      where: {
        checkOut: null,
        date: { lt: new Date(Date.now() + 24 * 3600000) }
      }
    });

    const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const orgSettingsCache: Record<string, any> = {};

    let updatedCount = 0;
    let halfDayCount = 0;

    for (const record of pendingAttendances) {
      if (!record.checkIn) continue;

      const orgId = record.organizationId;
      if (orgId && !orgSettingsCache[orgId]) {
        const settings = await prisma.hRSettings.findFirst({
          where: { organizationId: orgId }
        });
        orgSettingsCache[orgId] = (settings ? effectiveOfficeHours(settings) : null) || {
          checkInTime: '09:00',
          checkOutTime: '18:00',
          dayOverrides: [],
          autoPunchOutAsHalfDay: false
        };
      }

      const officeHours = (orgId && orgSettingsCache[orgId]) ? orgSettingsCache[orgId] : {
        checkInTime: '09:00',
        checkOutTime: '18:00',
        dayOverrides: [],
        autoPunchOutAsHalfDay: false
      };

      const checkInDate = new Date(record.checkIn);
      const orgTz = resolveTimezone(officeHours);
      if (record.date >= localDayRange(new Date(), orgTz).start) continue; // still today for this organisation
      const currentDayName = localClock(checkInDate, orgTz).weekday;
      const istOffset = tzOffsetMs(checkInDate, orgTz);
      const istCheckIn = new Date(checkInDate.getTime() + istOffset); // wall-clock-as-UTC in the org timezone
      const existingNotes = record.notes ? record.notes + '\n' : '';

      const isHalfDayRule = officeHours.autoPunchOutAsHalfDay === true;

      if (isHalfDayRule) {
        // Rule: Mark as half day, assign 4.0 working hours, and record half a day of leave
        const checkOutTime = new Date(checkInDate.getTime() + (4 * 3600000));
        const workingHours = 4.0;

        await prisma.attendance.update({
          where: { id: record.id },
          data: {
            status: 'half_day',
            checkOut: checkOutTime,
            workingHours,
            isEarlyExit: false,
            earlyExitMinutes: 0,
            notes: existingNotes + 'Auto-punched out as Half Day by system (No punch-out detected). Half-day leave applied.'
          }
        });

        const recordDateStart = new Date(record.date);
        recordDateStart.setHours(0, 0, 0, 0);
        const recordDateEnd = new Date(record.date);
        recordDateEnd.setHours(23, 59, 59, 999);

        // Check if auto-deducted leave record already exists for this attendance date to prevent duplicate deductions
        const existingAutoLeave = await prisma.leaveRequest.findFirst({
          where: {
            employeeId: record.employeeId,
            startDate: { gte: recordDateStart, lte: recordDateEnd },
            reason: { contains: 'Auto Punch-Out' }
          }
        });

        if (!existingAutoLeave) {
          const leaveType = await halfDayLeaveType(record.employeeId, record.date);

          const emp = await prisma.user.findUnique({
            where: { id: record.employeeId },
            select: { departmentId: true }
          });

          await prisma.leaveRequest.create({
            data: {
              employeeId: record.employeeId,
              organizationId: record.organizationId,
              departmentId: emp?.departmentId || null,
              type: leaveType,
              status: 'approved',
              isHalfDay: true,
              halfDayType: 'second_half',
              startDate: record.date,
              endDate: record.date,
              reason: `Auto Punch-Out: Half-day ${leaveType} leave (no punch-out)`,
              hrRemarks: 'System auto-approved half-day leave (Auto punch-out policy)',
              appliedAt: new Date()
            }
          });
        }

        halfDayCount++;
        updatedCount++;
      } else {
        // Existing behavior: punch out at organization / day override checkout time
        const overrides = officeHours.dayOverrides || [];
        const dayOverride = overrides.find((o: any) => o.day === currentDayName);
        const checkOutTarget = dayOverride?.checkOutTime || officeHours.checkOutTime || '18:00';

        const [outH, outM] = checkOutTarget.split(':').map(Number);
        const year = istCheckIn.getUTCFullYear();
        const month = istCheckIn.getUTCMonth();
        const day = istCheckIn.getUTCDate();

        let checkOutTime = new Date(Date.UTC(year, month, day, outH, outM, 0) - istOffset);

        // If check-in happened after the target punch-out time, set check-out to check-in
        if (checkOutTime.getTime() < checkInDate.getTime()) {
          checkOutTime = new Date(checkInDate.getTime());
        }

        const workingHours = Number(Math.max(0, (checkOutTime.getTime() - checkInDate.getTime()) / 3600000).toFixed(2));

        await prisma.attendance.update({
          where: { id: record.id },
          data: {
            checkOut: checkOutTime,
            workingHours,
            isEarlyExit: false,
            earlyExitMinutes: 0,
            notes: existingNotes + `Auto-punched out by system at organization punch-out time (${checkOutTarget}).`
          }
        });
        updatedCount++;
      }
    }
    
    console.log(`✅ Auto-punched out ${updatedCount} employees (${halfDayCount} marked as half-day with 0.5 leave deduction)`);
    return { updatedCount, halfDayCount };
  } catch (error) {
    console.error('❌ Auto punch-out cron error:', error);
    throw error;
  }
};

const startAutoPunchOutCron = () => {
  // Run at 12:01 AM every day (Asia/Kolkata)
  cron.schedule('1 0 * * *', async () => {
    try {
      await runAutoPunchOut();
    } catch (error) {
      console.error('❌ Auto punch-out cron execution failed:', error);
    }
  }, {
    timezone: 'Asia/Kolkata'
  });
};

const startAutoAbsentCron = () => {
  // Run at 11:58 PM every day
  cron.schedule('58 23 * * *', async () => {
    console.log('🔄 Running auto absent check for missing attendances...');
    try {
      const today = new Date();
      const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      const todayName = days[today.getDay()];
      
      const todayStart = new Date(today);
      todayStart.setHours(0, 0, 0, 0);
      
      const todayEnd = new Date(today);
      todayEnd.setHours(23, 59, 59, 999);

      const activeEmployees = await prisma.user.findMany({
        where: {
          role: { notIn: ['superadmin'] },
          status: 'active'
        }
      });

      let insertedCount = 0;
      let presentCount = 0;
      const orgSettingsCache: Record<string, any> = {};

      for (const emp of activeEmployees) {
        if (!emp.organizationId) continue;

        // Cache settings per organization
        if (!orgSettingsCache[emp.organizationId]) {
          const settings = await prisma.hRSettings.findUnique({
            where: { organizationId: emp.organizationId }
          });
          let workingDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
          let stdHours = 8;
          
          if (settings && settings.officeHours) {
            const officeHours = settings.officeHours as any;
            if (officeHours.workingDays && Array.isArray(officeHours.workingDays)) {
              workingDays = officeHours.workingDays;
            }
            if (officeHours.startTime && officeHours.endTime) {
              const startParts = officeHours.startTime.split(':');
              const endParts = officeHours.endTime.split(':');
              if (startParts.length >= 2 && endParts.length >= 2) {
                const startDec = parseInt(startParts[0]) + (parseInt(startParts[1]) / 60);
                const endDec = parseInt(endParts[0]) + (parseInt(endParts[1]) / 60);
                if (endDec > startDec) {
                  stdHours = Number((endDec - startDec).toFixed(2));
                }
              }
            }
          }
          const org = await prisma.organization.findUnique({ where: { id: emp.organizationId }, select: { metadata: true } });
          const absentUnpaid = (settings?.officeHours as any)?.absentAsUnpaidLeave === true
            && absentRuleApplies(todayStart, (org?.metadata as any)?.salaryCycle);
          orgSettingsCache[emp.organizationId] = { workingDays, stdHours, absentUnpaid };
        }

        const orgSettings = orgSettingsCache[emp.organizationId];
        const isWorkingDay = orgSettings.workingDays.includes(todayName);

        // Check if today is a Holiday in the database
        const holiday = await prisma.holiday.findFirst({
          where: {
            organizationId: emp.organizationId,
            date: { gte: todayStart, lte: todayEnd }
          }
        });

        // Only generate absent/present records on normal working days
        if (!isWorkingDay || !!holiday) {
           continue; 
        }

        const existingRecord = await prisma.attendance.findFirst({
          where: {
            employeeId: emp.id,
            date: { gte: todayStart, lte: todayEnd }
          }
        });

        if (!existingRecord) {
          if (emp.requiresAttendance) {
            await prisma.attendance.create({
              data: {
                employeeId: emp.id,
                organizationId: emp.organizationId,
                date: todayStart,
                status: 'absent',
                isLate: false,
                lateMinutes: 0,
                workingHours: 0,
                notes: 'Auto-generated by system (no punch-in)'
              }
            });
            insertedCount++;
            if (orgSettings.absentUnpaid && !['student', 'center_student', 'center_admin'].includes(emp.role)) {
              await createAbsenceLeave(emp, todayStart);
            }
          } else {
            await prisma.attendance.create({
              data: {
                employeeId: emp.id,
                organizationId: emp.organizationId,
                date: todayStart,
                status: 'present',
                isLate: false,
                lateMinutes: 0,
                workingHours: orgSettings.stdHours,
                notes: 'Auto-marked as present (attendance not required)'
              }
            });
            presentCount++;
          }
        }
      }
      
      console.log(`✅ Auto-generated ${insertedCount} absent records and ${presentCount} present records`);
    } catch (error) {
      console.error('❌ Auto absent cron error:', error);
    }
  });
};



export const runLeaveAllocationRollover = async (targetYear?: number, targetMonth?: number, organizationId?: string) => {
  const today = new Date();
  const currentMonth = targetMonth || (today.getMonth() + 1); // 1-12
  const currentYear = targetYear || today.getFullYear();

  // Determine previous month/year
  let prevMonth = currentMonth - 1;
  let prevYear = currentYear;
  if (prevMonth === 0) {
    prevMonth = 12;
    prevYear = currentYear - 1;
  }

  const activeEmployees = await prisma.user.findMany({
    where: {
      role: { notIn: ['superadmin', 'student', 'center_admin'] },
      status: 'active',
      ...(organizationId && { organizationId })
    },
    include: { employeeProfileDetail: true }
  });

  // Batch query allocations for previous month and current month
  const [prevAllocations, currentAllocations] = await Promise.all([
    prisma.leaveAllocation.findMany({
      where: { year: prevYear, month: prevMonth }
    }),
    prisma.leaveAllocation.findMany({
      where: { year: currentYear, month: currentMonth }
    })
  ]);

  const prevAllocMap = new Map(prevAllocations.map(a => [a.userId, a]));
  const currentAllocSet = new Set(currentAllocations.map(a => a.userId));

  const toCreate: Array<{
    userId: string;
    organizationId: string;
    year: number;
    month: number;
    sickLeave: number;
    casualLeave: number;
    earnedLeave: number;
    complementaryLeave: number;
    wfh: number;
  }> = [];

  for (const emp of activeEmployees) {
    if (!emp.organizationId) continue;

    // Skip future joiners
    if (emp.employeeProfileDetail?.joinDate) {
      const joinDate = new Date(emp.employeeProfileDetail.joinDate);
      if (joinDate > today) {
        continue;
      }
    }

    // Skip if current month allocation already exists (preserve HR customizations)
    if (currentAllocSet.has(emp.id)) {
      continue;
    }

    // Only rollover if previous month allocation exists
    const prevAlloc = prevAllocMap.get(emp.id);
    if (!prevAlloc) {
      continue;
    }

    toCreate.push({
      userId: emp.id,
      organizationId: emp.organizationId,
      year: currentYear,
      month: currentMonth,
      sickLeave: prevAlloc.sickLeave,
      casualLeave: prevAlloc.casualLeave,
      earnedLeave: prevAlloc.earnedLeave,
      complementaryLeave: prevAlloc.complementaryLeave,
      wfh: prevAlloc.wfh
    });
  }

  if (toCreate.length > 0) {
    await prisma.leaveAllocation.createMany({
      data: toCreate,
      skipDuplicates: true
    });
  }

  return {
    year: currentYear,
    month: currentMonth,
    prevYear,
    prevMonth,
    allocatedCount: toCreate.length
  };
};

/** Rolls allocations over for each organisation whose leave month starts today. */
export const rollOverLeaveMonthsStartingToday = async () => {
  const today = todayInIndia();
  const organizations = await prisma.organization.findMany({ select: { id: true, name: true, metadata: true } });
  for (const org of organizations) {
    const cycle = dayCycleOf((org.metadata as any)?.salaryCycle);
    if (!isFirstDayOfLeaveMonth(cycle, today)) continue;
    const { year, month } = leaveMonthOf(cycle, today);
    try {
      const result = await runLeaveAllocationRollover(year, month, org.id);
      console.log(`✅ Rolled over leaves for ${result.allocatedCount} employees of ${org.name} (Month ${month}/${year})`);
    } catch (error) {
      console.error(`❌ Leave allocation rollover error for ${org.name}:`, error);
    }
  }
};

const startLeaveAllocationCron = () => {
  // Every day at 00:01 India time; a leave month starts on the 1st or on the salary cycle's first day
  cron.schedule('1 0 * * *', async () => {
    try {
      await rollOverLeaveMonthsStartingToday();
    } catch (error) {
      console.error('❌ Leave allocation rollover error:', error);
    }
  }, { timezone: 'Asia/Kolkata' });
};
