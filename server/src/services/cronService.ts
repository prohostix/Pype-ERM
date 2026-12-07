import cron from 'node-cron';
import prisma from '../lib/prisma.js';
import { attention } from './workReport.js';
import { sendPushNotification } from './notification.service.js';
import { startEscalationCron } from './escalationService.js';
import { halfDayLeaveType } from '../utils/autoPunchOutLeave.js';
import { createAbsenceLeave } from '../utils/absenceLeave.js';
import { absentRuleApplies } from '../utils/absentDays.js';
import { effectiveOfficeHours, resolveTimezone, localClock, localDayRange, tzOffsetMs, localDateKey, DEFAULT_TIMEZONE } from '../utils/orgTime.js';

export const startAllCronJobs = () => {
  startInviteExpiryCron();
  startEscalationCron();
  startAutoPunchOutCron();
  startAutoAbsentCron();
  startWorkSummaryCron();
  console.log('✅ All cron jobs started');
};

/** Monday morning: tell the CEO and General Manager what is waiting */
const startWorkSummaryCron = () => {
  cron.schedule('0 8 * * 1', async () => {
    try {
      const leaders = await prisma.user.findMany({ where: { role: { in: ['ceo', 'general_manager'] }, status: 'active' }, select: { id: true, organizationId: true } });
      const byOrg = new Map<string, string[]>();
      for (const u of leaders) if (u.organizationId) byOrg.set(u.organizationId, [...(byOrg.get(u.organizationId) || []), u.id]);
      for (const [organizationId, userIds] of byOrg) {
        const { items } = await attention(organizationId);
        if (!items.length) continue;
        const message = items.map((i) => i.text).join('. ');
        await prisma.notification.createMany({ data: userIds.map((userId) => ({ organizationId, userId, title: 'Weekly work summary', message, type: 'system' as const })) });
        userIds.forEach((id) => sendPushNotification(id, 'Weekly work summary', message, { type: 'work_report' }).catch(console.error));
      }
    } catch (error) {
      console.error('❌ Work summary cron error:', error);
    }
  }, { timezone: 'Asia/Kolkata' });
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
      // Closed once the organisation's day of the check-in has ended there (its local date, taken from the check-in
      // itself so a punch just after local midnight is not mistaken for the day before)
      if (localDateKey(checkInDate, orgTz) >= localDateKey(new Date(), orgTz)) continue;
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
    
    if (updatedCount > 0) console.log(`✅ Auto-punched out ${updatedCount} employees (${halfDayCount} marked as half-day with 0.5 leave deduction)`);
    return { updatedCount, halfDayCount };
  } catch (error) {
    console.error('❌ Auto punch-out cron error:', error);
    throw error;
  }
};

let autoPunchOutRunning = false;
const startAutoPunchOutCron = () => {
  // Every hour: each organisation's day ends at a different moment, so a record is closed within the
  // hour after its own midnight. Only records still open are touched, so the repeat runs do nothing.
  cron.schedule('5 * * * *', async () => {
    if (autoPunchOutRunning) return;
    autoPunchOutRunning = true;
    try {
      await runAutoPunchOut();
    } catch (error) {
      console.error('❌ Auto punch-out cron execution failed:', error);
    } finally {
      autoPunchOutRunning = false;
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
      const now = new Date();
      const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

      // The day to mark, per organisation timezone. India keeps the server's own day, as always.
      // Any other zone marks the day that has just ended there: its local date minus one, which at this
      // time of night is the same calendar day the India check covers. Dates are midnight UTC of that day.
      const dayFor = (tz: string) => {
        if (tz === DEFAULT_TIMEZONE) {
          const start = new Date(now);
          start.setHours(0, 0, 0, 0);
          const end = new Date(now);
          end.setHours(23, 59, 59, 999);
          return { start, end, name: days[now.getDay()] };
        }
        const [y, m, d] = localDateKey(now, tz).split('-').map(Number);
        const start = new Date(Date.UTC(y, m - 1, d - 1));
        return { start, end: new Date(start.getTime() + 86400000 - 1), name: days[start.getUTCDay()] };
      };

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
          const day = dayFor(resolveTimezone(settings ? effectiveOfficeHours(settings) : undefined));
          const absentUnpaid = (settings?.officeHours as any)?.absentAsUnpaidLeave === true
            && absentRuleApplies(day.start, (org?.metadata as any)?.salaryCycle);
          orgSettingsCache[emp.organizationId] = { workingDays, stdHours, absentUnpaid, day };
        }

        const orgSettings = orgSettingsCache[emp.organizationId];
        const { start: todayStart, end: todayEnd, name: todayName } = orgSettings.day as { start: Date; end: Date; name: string };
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
