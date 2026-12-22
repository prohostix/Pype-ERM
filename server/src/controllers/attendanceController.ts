import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getScopedBranchId, isUserInScope } from '../utils/branchScope.js';
import { broadcastNotification } from './notificationController.js';
import fs from 'fs';
import path from 'path';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import csv from 'csv-parser';
import { Readable } from 'stream';
import dotenv from 'dotenv';
import { refuseOwnRecord, type PageRequest } from '../access/pageGuard.js';
import { cancelAutoPunchOutLeave } from '../utils/autoPunchOutLeave.js';
import { cancelAbsenceLeaves } from '../utils/absenceLeave.js';
import { stampPunchPhoto } from '../utils/stampPhoto.js';
import { resolveTimezone, localClock, localDayRange, dayRangeFor, monthRange, localDateKey, zonedTimeToInstant, effectiveOfficeHours, detectTimezoneFromSettings, isValidTimezone } from '../utils/orgTime.js';

dotenv.config();

const s3 = new S3Client({
  region: process.env.AWS_REGION || 'us-east-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '',
  }
});

function getDistanceInMeters(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371000; // metres
  const phi1 = lat1 * Math.PI / 180;
  const phi2 = lat2 * Math.PI / 180;
  const deltaPhi = (lat2 - lat1) * Math.PI / 180;
  const deltaLambda = (lon2 - lon1) * Math.PI / 180;

  const a = Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
            Math.cos(phi1) * Math.cos(phi2) *
            Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c; // in meters
}

export const DEFAULT_OFFICE_HOURS = {
  checkInTime: '09:00',
  checkOutTime: '18:00',
  graceMinutes: 15,
  earlyExitGraceMinutes: 5,
  workingDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
  dayOverrides: [] as any[]
};

export async function getOrgTimezone(organizationId?: string | null): Promise<string> {
  if (!organizationId) return resolveTimezone(undefined);
  const settings = await prisma.hRSettings.findFirst({ where: { organizationId }, select: { officeHours: true, locations: true, location: true } });
  return resolveTimezone(effectiveOfficeHours(settings));
}

export async function calculateLateMinutes(
  checkInDate: Date,
  employeeId: string,
  organizationId: string,
  officeHours: any
): Promise<{ isLate: boolean; lateMinutes: number }> {
  const tz = resolveTimezone(officeHours);
  const clock = localClock(checkInDate, tz);
  const currentDayName = clock.weekday;

  const overrides = officeHours.dayOverrides || [];
  const dayOverride = overrides.find((o: any) => o.day === currentDayName);

  const checkInTarget = dayOverride?.checkInTime || officeHours.checkInTime || '09:00';
  const checkOutTarget = dayOverride?.checkOutTime || officeHours.checkOutTime || '18:00';
  const gracePeriod = officeHours.graceMinutes !== undefined ? officeHours.graceMinutes : 15;

  const punchTotalMins = clock.minutes;

  const [targetHour, targetMin] = checkInTarget.split(':').map(Number);
  let targetTotalMins = targetHour * 60 + targetMin;

  const [outTargetHour, outTargetMin] = checkOutTarget.split(':').map(Number);
  const outTargetTotalMins = outTargetHour * 60 + outTargetMin;

  const { start: startOfDay, end: endOfDay } = localDayRange(checkInDate, tz);

  // 1. Check for any half-day leave for this day (approved, dept_approved, or pending)
  const halfDayLeave = await prisma.leaveRequest.findFirst({
    where: {
      employeeId,
      status: { in: ['approved', 'dept_approved', 'pending'] },
      isHalfDay: true,
      startDate: { lte: endOfDay },
      endDate: { gte: startOfDay }
    }
  });

  // 2. Check if attendance record already exists with half_day status
  const existingAtt = await prisma.attendance.findFirst({
    where: {
      employeeId,
      date: { gte: startOfDay, lte: endOfDay }
    }
  });
  const isExistingHalfDay = existingAtt?.status === 'half_day' || existingAtt?.notes?.toLowerCase().includes('half day');

  // GUARANTEE: If employee has taken a half-day leave or has half_day attendance, NEVER count late minutes
  if (halfDayLeave || isExistingHalfDay) {
    return { isLate: false, lateMinutes: 0 };
  }

  const diffMins = punchTotalMins - targetTotalMins;

  if (diffMins > gracePeriod) {
    return { isLate: true, lateMinutes: diffMins };
  }
  return { isLate: false, lateMinutes: 0 };
}

export async function calculateEarlyExitMinutes(
  checkOutDate: Date,
  employeeId: string,
  organizationId: string,
  officeHours: any
): Promise<{ isEarlyExit: boolean; earlyExitMinutes: number }> {
  const tz = resolveTimezone(officeHours);
  const clock = localClock(checkOutDate, tz);
  const currentDayName = clock.weekday;

  const overrides = officeHours.dayOverrides || [];
  const dayOverride = overrides.find((o: any) => o.day === currentDayName);

  const checkOutTarget = dayOverride?.checkOutTime || officeHours.checkOutTime || '18:00';
  const earlyGrace = officeHours.earlyExitGraceMinutes !== undefined 
    ? officeHours.earlyExitGraceMinutes 
    : (officeHours.graceMinutes !== undefined ? officeHours.graceMinutes : 5);

  const punchTotalMins = clock.minutes;

  const [outTargetHour, outTargetMin] = checkOutTarget.split(':').map(Number);
  const outTargetTotalMins = outTargetHour * 60 + outTargetMin;

  const { start: startOfDay, end: endOfDay } = localDayRange(checkOutDate, tz);

  // 1. Check for approved/pending early_exit leave permission
  const earlyExitLeave = await prisma.leaveRequest.findFirst({
    where: {
      employeeId,
      status: { in: ['approved', 'dept_approved'] },
      type: 'early_exit',
      startDate: { lte: endOfDay },
      endDate: { gte: startOfDay }
    }
  });

  if (earlyExitLeave) {
    return { isEarlyExit: false, earlyExitMinutes: 0 };
  }

  // 2. Check for second-half leave (or full day leave) for today
  const halfDayLeave = await prisma.leaveRequest.findFirst({
    where: {
      employeeId,
      status: { in: ['approved', 'dept_approved'] },
      isHalfDay: true,
      startDate: { lte: endOfDay },
      endDate: { gte: startOfDay }
    }
  });

  if (halfDayLeave && halfDayLeave.halfDayType === 'second_half') {
    return { isEarlyExit: false, earlyExitMinutes: 0 };
  }

  // Calculate early exit minutes
  const diffMins = outTargetTotalMins - punchTotalMins;

  if (diffMins > earlyGrace) {
    return { isEarlyExit: true, earlyExitMinutes: diffMins };
  }
  return { isEarlyExit: false, earlyExitMinutes: 0 };
}

export const punchIn = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!req.user.organizationId) {
    res.status(400).json({ success: false, message: 'Punch-in is only available for tenant organization employees.' });
    return;
  }

  if (req.user.allowSystemPunchIn === false) {
    res.status(403).json({ success: false, message: 'System punch-in is disabled. Please use the biometric device.' });
    return;
  }

  const { latitude, longitude, address, photo } = req.body;

  let checkInPhoto: string | undefined;
  if (req.user.requireSelfiePunchIn) {
    if (!photo) {
      res.status(400).json({ success: false, message: 'Selfie photo is required for punch-in.' });
      return;
    }
    try {
      const buffer = await stampPunchPhoto(photo, {
        employeeName: req.user.name || 'Employee', employeeId: req.user.id, type: 'in',
        at: new Date(), timezone: await getOrgTimezone(req.user.organizationId),
        address: address, latitude: latitude, longitude: longitude,
      });
      const fileName = `selfie-in-${req.user.id}-${Date.now()}.jpg`;
      const command = new PutObjectCommand({
        Bucket: process.env.AWS_S3_BUCKET_NAME || 'pype-erm-uploads',
        Key: fileName,
        Body: buffer,
        ContentType: 'image/jpeg'
      });
      await s3.send(command);
      checkInPhoto = `/api/v1/uploads/${fileName}`;
    } catch (err) {
      console.error('Failed to save selfie:', err);
      res.status(500).json({ success: false, message: 'Failed to process selfie photo.' });
      return;
    }
  }

  const now = new Date();
  const orgTz = await getOrgTimezone(req.user.organizationId);
  const { start: todayStart, end: todayEnd } = localDayRange(new Date(), orgTz);

  // Check if already checked in today (using 24h range check)
  const existing = await prisma.attendance.findFirst({
    where: {
      employeeId: req.user.id,
      date: {
        gte: todayStart,
        lte: todayEnd
      }
    }
  });

  if (existing && existing.checkIn) {
    res.status(400).json({ success: false, message: 'You have already checked in today.' });
    return;
  }

  // Retrieve HR Settings
  const settings = await prisma.hRSettings.findFirst({
    where: { organizationId: req.user.organizationId }
  });

  // 1. Geofencing location check (if required by settings)
  const isWfh = existing?.status === 'wfh';
  if (settings && settings.requireLocation && !req.user.allowAnywherePunchIn && !isWfh) {
    if (latitude === undefined || longitude === undefined) {
      res.status(400).json({ success: false, message: 'Location coordinates are required to check in.' });
      return;
    }

    let isWithinGeofence = false;
    let minDistance = Infinity;
    let closestOfficeName = '';
    let closestAllowedRadius = 100;

    // Check default office location
    const defaultLoc = settings.location as any;
    if (defaultLoc && defaultLoc.officeLatitude && defaultLoc.officeLongitude) {
      const distance = getDistanceInMeters(latitude, longitude, defaultLoc.officeLatitude, defaultLoc.officeLongitude);
      const radius = defaultLoc.allowedRadius || 100;
      if (distance <= radius) {
        isWithinGeofence = true;
      }
      if (distance < minDistance) {
        minDistance = distance;
        closestOfficeName = defaultLoc.name || 'Default Office';
        closestAllowedRadius = radius;
      }
    }

    // Check other office locations
    const locationsList = settings.locations as any[];
    if (Array.isArray(locationsList)) {
      for (const loc of locationsList) {
        if (loc.latitude && loc.longitude) {
          const distance = getDistanceInMeters(latitude, longitude, loc.latitude, loc.longitude);
          const radius = loc.allowedRadius || 100;
          if (distance <= radius) {
            isWithinGeofence = true;
          }
          if (distance < minDistance) {
            minDistance = distance;
            closestOfficeName = loc.name || 'Office';
            closestAllowedRadius = radius;
          }
        }
      }
    }

    if (!isWithinGeofence) {
      const allowedRadiusMsg = minDistance < Infinity
        ? `Nearest location (${closestOfficeName}): ${minDistance.toFixed(0)}m away (max ${closestAllowedRadius}m allowed).`
        : '';
      res.status(400).json({
        success: false,
        message: `Check-in denied: You are outside the allowed office geofences. ${allowedRadiusMsg}`
      });
      return;
    }
  }

  const today = todayStart; // Save exact normalized midnight date to respect unique constraint


  // 2. Late calculation
  let isLate = false;
  let lateMinutes = 0;
  let status: 'present' | 'late' = 'present';

  // Check if user has an approved/pending half-day leave for today
  const hasHalfDayLeave = await prisma.leaveRequest.findFirst({
    where: {
      employeeId: req.user.id,
      status: { in: ['approved', 'dept_approved', 'pending'] },
      isHalfDay: true,
      startDate: { lte: todayEnd },
      endDate: { gte: todayStart }
    }
  });

  // Check if user has an approved/pending late-coming permission for today
  const hasLateComingLeave = await prisma.leaveRequest.findFirst({
    where: {
      employeeId: req.user.id,
      status: { in: ['approved', 'dept_approved'] },
      type: 'late_coming',
      startDate: { lte: todayEnd },
      endDate: { gte: todayStart }
    }
  });

  const isHalfDayToday = !!hasHalfDayLeave || existing?.status === 'half_day' || existing?.notes?.toLowerCase().includes('half day');
  const isLateComingApproved = !!hasLateComingLeave || existing?.notes?.toLowerCase().includes('late coming approved');

  if (isHalfDayToday) {
    status = 'half_day' as any;
    isLate = false;
    lateMinutes = 0;
  } else if (isLateComingApproved) {
    status = 'present';
    isLate = false;
    lateMinutes = 0;
  } else {
    const officeHours = effectiveOfficeHours(settings);
    const lateCalc = await calculateLateMinutes(now, req.user.id, req.user.organizationId, officeHours);
    isLate = lateCalc.isLate;
    lateMinutes = lateCalc.lateMinutes;
    if (isLate) status = 'late';
  }

  let attendance;
  if (existing) {
    const finalStatus = isHalfDayToday ? 'half_day' : (existing.status === 'wfh' ? 'wfh' : status);
    const finalIsLate = (isHalfDayToday || isLateComingApproved) ? false : isLate;
    const finalLateMinutes = (isHalfDayToday || isLateComingApproved) ? 0 : lateMinutes;

    attendance = await prisma.attendance.update({
      where: { id: existing.id },
      data: {
        checkIn: now,
        checkInLocation: latitude ? { latitude, longitude, address } : undefined,
        checkInPhoto,
        status: finalStatus,
        isLate: finalIsLate,
        lateMinutes: finalLateMinutes
      }
    });
  } else {
    attendance = await prisma.attendance.create({
      data: {
        employeeId: req.user.id,
        organizationId: req.user.organizationId,
        date: today,
        checkIn: now,
        checkInLocation: latitude ? { latitude, longitude, address } : undefined,
        checkInPhoto,
        status: isHalfDayToday ? 'half_day' : status,
        isLate: (isHalfDayToday || isLateComingApproved) ? false : isLate,
        lateMinutes: (isHalfDayToday || isLateComingApproved) ? 0 : lateMinutes
      }
    });
  }


  // Notify HRs about the punch in
  await broadcastNotification(
    req.user.organizationId,
    'general',
    'Employee Punched In',
    `${req.user.name} just punched in ${isLate ? `(Late by ${lateMinutes} mins)` : '(On Time)'}.`,
    ['hr_admin', 'hr_sub_admin']
  );

  res.status(201).json({
    success: true,
    message: isLate ? `Punched in successfully! (Late by ${lateMinutes} mins)` : 'Punched in successfully!',
    data: attendance
  });
});

export const punchOut = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!req.user.organizationId) {
    res.status(400).json({ success: false, message: 'Punch-out is only available for tenant organization employees.' });
    return;
  }

  if (req.user.allowSystemPunchIn === false) {
    res.status(403).json({ success: false, message: 'System punch-in is disabled. Please use the biometric device.' });
    return;
  }

  const { latitude, longitude, address, photo } = req.body;

  const orgTz = await getOrgTimezone(req.user.organizationId);
  const { start: todayStart, end: todayEnd } = localDayRange(new Date(), orgTz);

  const existing = await prisma.attendance.findFirst({
    where: {
      employeeId: req.user.id,
      date: {
        gte: todayStart,
        lte: todayEnd
      }
    }
  });

  // Retrieve HR Settings
  const settings = await prisma.hRSettings.findFirst({
    where: { organizationId: req.user.organizationId }
  });

  // 1. Geofencing location check (if required by settings)
  const isWfh = existing?.status === 'wfh';
  if (settings && settings.requireLocation && !req.user.allowAnywherePunchIn && !isWfh) {
    if (latitude === undefined || longitude === undefined) {
      res.status(400).json({ success: false, message: 'Location coordinates are required to check out.' });
      return;
    }

    let isWithinGeofence = false;
    let minDistance = Infinity;
    let closestOfficeName = '';
    let closestAllowedRadius = 100;

    // Check default office location
    const defaultLoc = settings.location as any;
    if (defaultLoc && defaultLoc.officeLatitude && defaultLoc.officeLongitude) {
      const distance = getDistanceInMeters(latitude, longitude, defaultLoc.officeLatitude, defaultLoc.officeLongitude);
      const radius = defaultLoc.allowedRadius || 100;
      if (distance <= radius) {
        isWithinGeofence = true;
      }
      if (distance < minDistance) {
        minDistance = distance;
        closestOfficeName = defaultLoc.name || 'Default Office';
        closestAllowedRadius = radius;
      }
    }

    // Check other office locations
    const locationsList = settings.locations as any[];
    if (Array.isArray(locationsList)) {
      for (const loc of locationsList) {
        if (loc.latitude && loc.longitude) {
          const distance = getDistanceInMeters(latitude, longitude, loc.latitude, loc.longitude);
          const radius = loc.allowedRadius || 100;
          if (distance <= radius) {
            isWithinGeofence = true;
          }
          if (distance < minDistance) {
            minDistance = distance;
            closestOfficeName = loc.name || 'Office';
            closestAllowedRadius = radius;
          }
        }
      }
    }

    if (!isWithinGeofence) {
      const allowedRadiusMsg = minDistance < Infinity
        ? `Nearest location (${closestOfficeName}): ${minDistance.toFixed(0)}m away (max ${closestAllowedRadius}m allowed).`
        : '';
      res.status(400).json({
        success: false,
        message: 'You are outside the permitted punch-out area.',
        distanceInfo: allowedRadiusMsg
      });
      return;
    }
  }

  let checkOutPhoto: string | undefined;
  if (req.user.requireSelfiePunchIn) {
    if (!photo) {
      res.status(400).json({ success: false, message: 'Selfie photo is required for punch-out.' });
      return;
    }
    try {
      const buffer = await stampPunchPhoto(photo, {
        employeeName: req.user.name || 'Employee', employeeId: req.user.id, type: 'out',
        at: new Date(), timezone: await getOrgTimezone(req.user.organizationId),
        address: address, latitude: latitude, longitude: longitude,
      });
      const fileName = `selfie-out-${req.user.id}-${Date.now()}.jpg`;
      const command = new PutObjectCommand({
        Bucket: process.env.AWS_S3_BUCKET_NAME || 'pype-erm-uploads',
        Key: fileName,
        Body: buffer,
        ContentType: 'image/jpeg'
      });
      await s3.send(command);
      checkOutPhoto = `/api/v1/uploads/${fileName}`;
    } catch (err) {
      console.error('Failed to save selfie:', err);
      res.status(500).json({ success: false, message: 'Failed to process selfie photo.' });
      return;
    }
  }
  const now = new Date();

  const attendanceRecord = existing;

  if (!attendanceRecord) {
    res.status(400).json({ success: false, message: 'You must check in first before checking out.' });
    return;
  }

  if (attendanceRecord.checkOut) {
    res.status(400).json({ success: false, message: 'You have already checked out today.' });
    return;
  }

  // Calculate working hours
  const checkInTime = new Date(attendanceRecord.checkIn!).getTime();
  const workingHours = Number(((now.getTime() - checkInTime) / 3600000).toFixed(2));

  // Early Exit Calculation
  let isEarlyExit = false;
  let earlyExitMinutes = 0;
  const officeHours = effectiveOfficeHours(settings);
  const earlyCalc = await calculateEarlyExitMinutes(now, req.user.id, req.user.organizationId, officeHours);
  isEarlyExit = earlyCalc.isEarlyExit;
  earlyExitMinutes = earlyCalc.earlyExitMinutes;

  const attendance = await prisma.attendance.update({
    where: { id: attendanceRecord.id },
    data: {
      checkOut: now,
      checkOutLocation: latitude ? { latitude, longitude, address } : undefined,
      checkOutPhoto,
      workingHours,
      isEarlyExit,
      earlyExitMinutes
    }
  });

  // Notify HRs about the punch out
  await broadcastNotification(
    req.user.organizationId,
    'general',
    'Employee Punched Out',
    `${req.user.name} just punched out after ${workingHours} hrs${isEarlyExit ? ` (Early Exit by ${earlyExitMinutes} mins)` : ''}.`,
    ['hr_admin', 'hr_sub_admin']
  );

  res.json({
    success: true,
    message: isEarlyExit 
      ? `Punched out successfully! (Early exit by ${earlyExitMinutes} mins)` 
      : `Punched out successfully! Total duration: ${workingHours} hrs.`,
    data: attendance
  });
});

export const getTodayAttendance = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!req.user.organizationId) {
    res.json({ success: true, data: null });
    return;
  }
  const orgTz = await getOrgTimezone(req.user.organizationId);
  const { start: todayStart, end: todayEnd } = localDayRange(new Date(), orgTz);

  const attendance = await prisma.attendance.findFirst({
    where: {
      employeeId: req.user.id,
      date: {
        gte: todayStart,
        lte: todayEnd
      }
    }
  });
  res.json({ success: true, data: attendance });
});

export const getMonthlyLateSummary = asyncHandler(async (req: AuthRequest, res: Response) => {
  const month = parseInt(req.query.month as string) || new Date().getMonth() + 1;
  const year = parseInt(req.query.year as string) || new Date().getFullYear();
  const orgId = req.user.organizationId;

  const { start: startDate, end: endDate } = monthRange(year, month, await getOrgTimezone(orgId));

  const lateRecords = await prisma.attendance.findMany({
    where: {
      organizationId: orgId,
      status: 'late',
      date: { gte: startDate, lte: endDate },
      ...(getScopedBranchId(req) ? { user: { branchId: getScopedBranchId(req)! } } : {})
    },
    include: { user: { select: { id: true, name: true, email: true } } },
    orderBy: { date: 'asc' }
  });

  // Group by employee
  const grouped: Record<string, { employee: any; lateCount: number; records: any[] }> = {};
  for (const rec of lateRecords) {
    const empId = rec.employeeId;
    if (!grouped[empId]) {
      grouped[empId] = { employee: (rec as any).user, lateCount: 0, records: [] };
    }
    grouped[empId].lateCount++;
    grouped[empId].records.push(rec);
  }

  res.json({ success: true, data: Object.values(grouped), month, year });
});

export const getAttendancesData = async (req: AuthRequest, forceStatus?: string) => {
  const where: any = { organizationId: req.user.organizationId };
  
  const userFilters: any = { role: { not: 'student' }, requiresAttendance: true };

  if ((req as PageRequest).ownBranchOnly) {
    // Someone given this page sees their own branch, or every branch if they have none
    if (req.user.branchId) userFilters.branchId = req.user.branchId;
  } else if (['superadmin', 'org_admin', 'ceo', 'hr_admin', 'hr_sub_admin', 'general_manager'].includes(req.user.role)) {
    // See all users — limited to their branch when HR is assigned one (or a global admin picks one)
    const scopedBranchId = getScopedBranchId(req);
    if (scopedBranchId) userFilters.branchId = scopedBranchId;
  } else if (req.user.role === 'branch_manager' && req.user.branchId) {
    userFilters.branchId = req.user.branchId;
  } else if (req.user.role === 'center_admin') {
    userFilters.OR = [];
    if (req.user.branchId) userFilters.OR.push({ branchId: req.user.branchId });
    if (req.user.studyCenterId) userFilters.OR.push({ studyCenterId: req.user.studyCenterId });
    if (userFilters.OR.length === 0) delete userFilters.OR;
  } else {
    userFilters.OR = [
      { reportingTo: req.user.id },
      { id: req.user.id }
    ];
    if (req.user.departmentId) {
      userFilters.OR.push({ departmentId: req.user.departmentId });
    }
  }

  where.user = userFilters;
  
  let isDateFiltered = false;
  let targetDate = new Date();
  const orgTz = await getOrgTimezone(req.user.organizationId);
  
  // Date filter
  if (req.query.date) {
    isDateFiltered = true;
    const dateStr = req.query.date as string;
    const { start, end } = dayRangeFor(dateStr, orgTz);
    where.date = { gte: start, lte: end };
    targetDate = start;
  }
  
  // Status filter
  let requestedStatus = forceStatus || (req.query.status as string);
  if (requestedStatus === 'paid_leave') requestedStatus = 'leave';
  
  const mockStatuses = ['absent', 'week_off', 'holiday', 'leave', 'all'];

  // Default to today if filtering by a mock status without a date
  if (!isDateFiltered && requestedStatus && mockStatuses.includes(requestedStatus) && requestedStatus !== 'all') {
    isDateFiltered = true;
    targetDate = new Date();
    const { start, end } = localDayRange(targetDate, orgTz);
    where.date = { gte: start, lte: end };
  }

  if (requestedStatus && !mockStatuses.includes(requestedStatus)) {
    if (requestedStatus === 'present') {
      where.status = { in: ['present', 'late'] };
    } else {
      where.status = requestedStatus;
    }
  }

  const attendances = await prisma.attendance.findMany({ where, include: { user: true }, orderBy: { date: 'desc' } });

  let finalAttendances: any[] = [...attendances];

  if (isDateFiltered && (!requestedStatus || mockStatuses.includes(requestedStatus))) {
    const orgQuery: any = { organizationId: req.user.organizationId, NOT: { role: { in: ['ceo', 'org_admin', 'superadmin', 'student', 'center_admin'] } }, status: { not: 'resigned' }, requiresAttendance: true };
    
    // Apply user filters to orgQuery so non-HR users only see their own/team's mock absents
    if (where.user) {
      if (where.user.branchId) orgQuery.branchId = where.user.branchId;
      if (where.user.studyCenterId) orgQuery.studyCenterId = where.user.studyCenterId;
      if (where.user.departmentId) orgQuery.departmentId = where.user.departmentId;
      if (where.user.OR) orgQuery.OR = where.user.OR;
    }
    
    const allEmployees = await prisma.user.findMany({ where: orgQuery });
    
    let presentEmployeeIds = new Set(attendances.map(a => a.employeeId));
    if (requestedStatus && requestedStatus !== 'all') {
       const allAttendancesForDate = await prisma.attendance.findMany({ 
         where: { organizationId: where.organizationId, date: where.date, ...(where.user ? { user: where.user } : {}) }
       });
       presentEmployeeIds = new Set(allAttendancesForDate.map(a => a.employeeId));
    }

    const absentEmployees = allEmployees.filter(emp => !presentEmployeeIds.has(emp.id));
    
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const todayName = localClock(targetDate, orgTz).weekday;

    const settings = await prisma.hRSettings.findUnique({
      where: { organizationId: req.user.organizationId }
    });
    
    let workingDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
    if (settings && settings.officeHours) {
      const officeHours = settings.officeHours as any;
      if (officeHours.workingDays && Array.isArray(officeHours.workingDays)) {
        workingDays = officeHours.workingDays;
      }
    }
    
    const isWorkingDay = workingDays.some(d => d.toLowerCase() === todayName.toLowerCase());
    
    const { start: startOfDay, end: endOfDay } = localDayRange(targetDate, orgTz);
    
    // Check if it's a holiday in the organization
    const holiday = await prisma.holiday.findFirst({
      where: {
        organizationId: req.user.organizationId,
        date: { gte: startOfDay, lte: endOfDay }
      }
    });

    const leaves = await prisma.leaveRequest.findMany({
      where: {
        organizationId: req.user.organizationId,
        status: 'approved',
        startDate: { lte: endOfDay },
        endDate: { gte: startOfDay }
      }
    });
    
    const leaveMap = new Map(leaves.map(l => [l.employeeId, l]));

    // Annotate present/late attendances with leave info if any (e.g. half days, permissions)
    finalAttendances.forEach(a => {
      const empLeave = leaveMap.get(a.employeeId);
      if (empLeave) {
        let leaveNote = empLeave.type === 'late_coming'
          ? 'Late Coming Permission'
          : empLeave.type === 'early_exit'
            ? 'Early Exit Permission'
            : empLeave.isHalfDay 
              ? `Half Day (${empLeave.halfDayType === 'first_half' ? '1st Half' : '2nd Half'}) - ${empLeave.type} Leave` 
              : `${empLeave.type} Leave`;
        a.remarks = a.remarks ? `${a.remarks} | ${leaveNote}` : leaveNote;
        (a as any)._hasLeave = true;
      }
    });

    const isHolidayOrWeekOff = !isWorkingDay || !!holiday;

    const mockAbsentRecords: any[] = absentEmployees.map(emp => {
      let computedStatus = isHolidayOrWeekOff ? 'holiday' : 'absent';
      let notes = holiday ? holiday.name : (!isWorkingDay ? 'Week Off' : null);
      
      const empLeave = leaveMap.get(emp.id);
      if (empLeave) {
        if (empLeave.type === 'late_coming') {
          notes = `Late Coming Permission: ${empLeave.reason}`;
        } else if (empLeave.type === 'early_exit') {
          notes = `Early Exit Permission: ${empLeave.reason}`;
        } else {
          computedStatus = 'leave';
          if (empLeave.isHalfDay) {
            const hdText = empLeave.halfDayType === 'first_half' ? '1st Half' : '2nd Half';
            notes = `Half Day (${hdText}) - ${empLeave.type} Leave`;
          } else {
            notes = `${empLeave.type} Leave`;
          }
        }
      }

      return {
        id: `${computedStatus}-${emp.id}-${targetDate.getTime()}`,
        employeeId: emp.id,
        organizationId: emp.organizationId,
        branchId: emp.branchId,
        date: targetDate,
        status: computedStatus,
        checkIn: null,
        checkOut: null,
        checkInLocation: null,
        checkOutLocation: null,
        isLate: false,
        lateMinutes: 0,
        workingHours: 0,
        notes,
        createdAt: new Date(),
        updatedAt: new Date(),
        user: emp
      };
    });

    if (requestedStatus === 'absent') {
      finalAttendances = mockAbsentRecords.filter(m => m.status === 'absent');
    } else if (requestedStatus === 'holiday') {
      finalAttendances = mockAbsentRecords.filter(m => m.status === 'holiday' && m.notes !== 'Week Off');
    } else if (requestedStatus === 'week_off') {
      finalAttendances = mockAbsentRecords.filter(m => m.status === 'holiday' && m.notes === 'Week Off');
    } else if (requestedStatus === 'leave') {
      finalAttendances = [
        ...finalAttendances.filter((a: any) => a._hasLeave),
        ...mockAbsentRecords.filter(m => m.status === 'leave')
      ];
    } else {
      finalAttendances = [...finalAttendances, ...mockAbsentRecords];
    }
  } else if (mockStatuses.includes(requestedStatus) && !isDateFiltered) {
    if (requestedStatus !== 'all') {
      finalAttendances = [];
    }
  }

  // re-sort by date and then by name if date is same
  finalAttendances.sort((a, b) => {
    const d1 = new Date(a.date).getTime();
    const d2 = new Date(b.date).getTime();
    if (d1 !== d2 && !isNaN(d1) && !isNaN(d2)) {
      return d2 - d1;
    }
    const nameA = (a.user?.name || '').toString().toLowerCase();
    const nameB = (b.user?.name || '').toString().toLowerCase();
    if (nameA < nameB) return -1;
    if (nameA > nameB) return 1;
    return 0;
  });

  return finalAttendances;
};

export const getAttendances = asyncHandler(async (req: AuthRequest, res: Response) => {
  const finalAttendances = await getAttendancesData(req);
  res.json({ success: true, count: finalAttendances.length, data: finalAttendances });
});

export const getAttendanceStats = asyncHandler(async (req: AuthRequest, res: Response) => {
  // Pass 'all' to fetch all records and mock statuses for the date
  const finalAttendances = await getAttendancesData(req, 'all');
  
  let present = 0, absent = 0, late = 0, half_day = 0, leave = 0;
  
  finalAttendances.forEach(a => {
    if (a.status === 'present') present++;
    if (a.status === 'absent') absent++;
    if (a.status === 'late' || a.isLate) {
      late++;
      if (a.status !== 'present') present++; // Count late as present too if not already counted
    }
    if (a.status === 'half_day' || (a.notes && a.notes.includes('Half Day'))) half_day++;
    if (a.status === 'leave' || a._hasLeave) leave++;
  });
  
  res.json({ 
    success: true, 
    data: { 
      present, 
      absent, 
      late, 
      half_day, 
      leave,
      total: finalAttendances.length
    } 
  });
});

export const getAttendance = asyncHandler(async (req: AuthRequest, res: Response) => {
  const attendance = await prisma.attendance.findUnique({ where: { id: req.params.id }, include: { user: true } });
  if (!attendance || attendance.organizationId !== req.user.organizationId || !(await isUserInScope(req, attendance.employeeId))) {
    res.status(404).json({ success: false, message: 'Attendance record not found' });
    return;
  }
  res.json({ success: true, data: attendance });
});

export const getAttendanceById = asyncHandler(async (req: AuthRequest, res: Response) => {
  const attendance = await prisma.attendance.findUnique({ where: { id: req.params.id }, include: { user: true } });
  if (!attendance || attendance.organizationId !== req.user.organizationId || !(await isUserInScope(req, attendance.employeeId))) {
    res.status(404).json({ success: false, message: 'Attendance record not found' });
    return;
  }
  res.json({ success: true, data: attendance });
});

/** HR correcting a day takes back the leave that was recorded automatically for it. */
const clearAutoLeaveIfWorked = async (record: { employeeId: string; date: Date; status: string }) => {
  if (record.status === 'present' || record.status === 'late') await cancelAutoPunchOutLeave(record.employeeId, record.date);
  if (record.status !== 'absent') await cancelAbsenceLeaves(record.employeeId, record.date);
};

/**
 * Turns a date sent by the client into the server's midnight for that calendar day.
 * A plain "YYYY-MM-DD" (or an ISO value at exactly 00:00:00.000Z, which is how a date-only
 * input becomes an ISO string) means that calendar day. Any other instant uses the server's own day.
 */
const toServerDayStart = (value: unknown, tz: string = 'Asia/Kolkata'): Date | null => {
  if (!value) return null;
  const text = String(value);
  if (tz !== 'Asia/Kolkata') {
    const d0 = new Date(text);
    if (isNaN(d0.getTime())) return null;
    return dayRangeFor(text, tz).start;
  }
  const m = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.000)?Z)?$/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
  const d = new Date(text);
  if (isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  return d;
};

export const createAttendance = asyncHandler(async (req: PageRequest, res: Response) => {
  const orgId = req.user.organizationId || req.body.organizationId;
  if (!orgId) {
    res.status(400).json({ success: false, message: 'Organization ID is required.' });
    return;
  }

  const data = { ...req.body, organizationId: orgId };
  if (!data.employeeId || !data.date) {
    res.status(400).json({ success: false, message: 'Employee ID and date are required.' });
    return;
  }
  delete data.branchId;
  if (refuseOwnRecord(req, res, data.employeeId, 'attendance')) return;
  if (req.user.organizationId && !(await isUserInScope(req, data.employeeId))) {
    res.status(403).json({ success: false, message: 'You can only mark attendance for employees in your branch.' });
    return;
  }

  const orgTz = await getOrgTimezone(orgId);
  const startOfDay = toServerDayStart(data.date, orgTz);
  if (!startOfDay) {
    res.status(400).json({ success: false, message: 'Invalid date.' });
    return;
  }
  // Store the same midnight the punch-in and the daily absent job use, never the raw client value
  data.date = startOfDay;
  const endOfDay = new Date(startOfDay.getTime() + 86400000 - 1);

  if (data.checkIn && data.checkOut && new Date(data.checkOut) <= new Date(data.checkIn)) {
    res.status(400).json({ success: false, message: 'Check-out must be after check-in.' });
    return;
  }

  // Check if an attendance record already exists for this employee on this day
  const existing = await prisma.attendance.findFirst({
    where: {
      employeeId: data.employeeId,
      date: {
        gte: startOfDay,
        lte: endOfDay
      }
    }
  });

  if (data.checkIn) {
    const settings = await prisma.hRSettings.findFirst({ where: { organizationId: orgId } });
    const officeHours = effectiveOfficeHours(settings);
    const lateCalc = await calculateLateMinutes(new Date(data.checkIn), data.employeeId, orgId, officeHours);
    if (data.isLate === undefined) {
      data.isLate = lateCalc.isLate;
    }
    if (data.lateMinutes === undefined) {
      data.lateMinutes = lateCalc.lateMinutes;
    }
    if (data.isLate) {
      if (!data.status || data.status === 'present') data.status = 'late';
    } else {
      if (data.status === 'late') data.status = 'present';
    }
  }

  if (data.checkOut && data.earlyExitMinutes === undefined) {
    const settings = await prisma.hRSettings.findFirst({ where: { organizationId: orgId } });
    const officeHours = effectiveOfficeHours(settings);
    const earlyCalc = await calculateEarlyExitMinutes(new Date(data.checkOut), data.employeeId, orgId, officeHours);
    if (data.isEarlyExit === undefined) {
      data.isEarlyExit = earlyCalc.isEarlyExit;
    }
    if (data.earlyExitMinutes === undefined) {
      data.earlyExitMinutes = earlyCalc.earlyExitMinutes;
    }
  }

  if (data.checkIn && data.checkOut && !data.workingHours) {
    const cin = new Date(data.checkIn).getTime();
    const cout = new Date(data.checkOut).getTime();
    if (cout > cin) {
      data.workingHours = Number(((cout - cin) / 3600000).toFixed(2));
    }
  }

  let attendance;
  if (existing) {
    attendance = await prisma.attendance.update({
      where: { id: existing.id },
      data: {
        ...data,
        date: existing.date
      }
    });
    await clearAutoLeaveIfWorked(attendance);
    res.status(200).json({ success: true, data: attendance, message: 'Existing attendance record updated.' });
    return;
  }

  try {
    attendance = await prisma.attendance.create({ data });
    res.status(201).json({ success: true, data: attendance });
  } catch (err: any) {
    if (err.code === 'P2002') {
      const fallbackExisting = await prisma.attendance.findFirst({
        where: {
          employeeId: data.employeeId,
          date: startOfDay
        }
      });
      if (fallbackExisting) {
        attendance = await prisma.attendance.update({
          where: { id: fallbackExisting.id },
          data: {
            ...data,
            date: fallbackExisting.date
          }
        });
        await clearAutoLeaveIfWorked(attendance);
        res.status(200).json({ success: true, data: attendance, message: 'Existing attendance record updated.' });
        return;
      }
    }
    throw err;
  }
});
export const markAttendance = createAttendance;

export const updateAttendance = asyncHandler(async (req: PageRequest, res: Response) => {
  const attendance = await prisma.attendance.findUnique({ where: { id: req.params.id } });
  if (!attendance || attendance.organizationId !== req.user.organizationId || !(await isUserInScope(req, attendance.employeeId))) {
    res.status(404).json({ success: false, message: 'Attendance record not found' });
    return;
  }
  if (refuseOwnRecord(req, res, attendance.employeeId, 'attendance')) return;
  const { checkIn, checkOut, status, isLate, lateMinutes, isEarlyExit, earlyExitMinutes, workingHours, remarks } = req.body;
  const updateData: any = {};
  if (checkIn !== undefined) updateData.checkIn = checkIn ? new Date(checkIn) : null;
  if (checkOut !== undefined) updateData.checkOut = checkOut ? new Date(checkOut) : null;
  const finalIn = updateData.checkIn !== undefined ? updateData.checkIn : attendance.checkIn;
  const finalOut = updateData.checkOut !== undefined ? updateData.checkOut : attendance.checkOut;
  if (finalIn && finalOut && finalOut <= finalIn) {
    res.status(400).json({ success: false, message: 'Check-out must be after check-in.' });
    return;
  }
  if (status !== undefined) updateData.status = status;
  if (isLate !== undefined) updateData.isLate = isLate;
  if (lateMinutes !== undefined) updateData.lateMinutes = Number(lateMinutes);
  if (isEarlyExit !== undefined) updateData.isEarlyExit = isEarlyExit;
  if (earlyExitMinutes !== undefined) updateData.earlyExitMinutes = Number(earlyExitMinutes);
  if (workingHours !== undefined) updateData.workingHours = Number(workingHours);
  if (remarks !== undefined) updateData.remarks = remarks;

  if (updateData.checkIn) {
    const settings = await prisma.hRSettings.findFirst({ where: { organizationId: req.user.organizationId } });
    const officeHours = effectiveOfficeHours(settings);
    const lateCalc = await calculateLateMinutes(updateData.checkIn, attendance.employeeId, attendance.organizationId, officeHours);
    updateData.isLate = lateCalc.isLate;
    updateData.lateMinutes = lateCalc.lateMinutes;
    if (updateData.isLate) {
      if (!updateData.status || updateData.status === 'present') updateData.status = 'late';
    } else {
      if (updateData.status === 'late') updateData.status = 'present';
    }
  } else if (updateData.status === 'half_day' && updateData.lateMinutes === undefined && (attendance.lateMinutes || 0) >= 180) {
    // If status is updated to half_day and lateMinutes had unadjusted morning offset, normalize it
    updateData.lateMinutes = Math.max(0, (attendance.lateMinutes || 0) - 270);
    updateData.isLate = updateData.lateMinutes > 0;
  }

  if (updateData.checkOut && earlyExitMinutes === undefined) {
    const settings = await prisma.hRSettings.findFirst({ where: { organizationId: req.user.organizationId } });
    const officeHours = effectiveOfficeHours(settings);
    const earlyCalc = await calculateEarlyExitMinutes(updateData.checkOut, attendance.employeeId, attendance.organizationId, officeHours);
    updateData.isEarlyExit = earlyCalc.isEarlyExit;
    updateData.earlyExitMinutes = earlyCalc.earlyExitMinutes;
  }

  const updatedAttendance = await prisma.attendance.update({ where: { id: req.params.id }, data: updateData });
  await clearAutoLeaveIfWorked(updatedAttendance);
  res.json({ success: true, data: updatedAttendance });
});

export const deleteAttendance = asyncHandler(async (req: PageRequest, res: Response) => {
  const attendance = await prisma.attendance.findUnique({ where: { id: req.params.id } });
  if (!attendance || attendance.organizationId !== req.user.organizationId || !(await isUserInScope(req, attendance.employeeId))) {
    res.status(404).json({ success: false, message: 'Attendance record not found' });
    return;
  }
  if (refuseOwnRecord(req, res, attendance.employeeId, 'attendance')) return;
  await prisma.attendance.delete({ where: { id: req.params.id } });
  await cancelAbsenceLeaves(attendance.employeeId, attendance.date);
  res.json({ success: true, data: {} });
});

export const getHRSettings = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId || (req.query.organizationId as string);
  if (!orgId) {
    res.status(400).json({ success: false, message: 'Organization ID is required.' });
    return;
  }
  const settings = await prisma.hRSettings.findFirst({ where: { organizationId: orgId } });
  const savedTz = (settings?.officeHours as any)?.timezone;
  const responseData = settings ? {
    ...settings,
    requireLocationForCheckIn: settings.requireLocation,
    detectedTimezone: detectTimezoneFromSettings(settings),
    timezoneConfirmed: typeof savedTz === 'string' && savedTz.length > 0,
  } : null;
  res.json({ success: true, data: responseData });
});

export const createOrUpdateHRSettings = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId || req.body.organizationId;
  if (!orgId) {
    res.status(400).json({ success: false, message: 'Organization ID is required.' });
    return;
  }
  // The record's owner is never taken from the request
  const { requireLocationForCheckIn, id: _id, organizationId: _organizationId, detectedTimezone: _dt, timezoneConfirmed: _tc, ...rest } = req.body;
  const updateData: any = { ...rest };
  if (requireLocationForCheckIn !== undefined) {
    updateData.requireLocation = requireLocationForCheckIn;
  }
  if (updateData.officeHours) {
    const current = await prisma.hRSettings.findUnique({ where: { organizationId: orgId }, select: { officeHours: true } });
    const saved = (current?.officeHours as Record<string, unknown>) || {};
    const officeHours = { ...saved, ...updateData.officeHours };
    if (officeHours.timezone !== undefined && !(typeof officeHours.timezone === 'string' && isValidTimezone(officeHours.timezone))) {
      res.status(400).json({ success: false, message: 'Invalid time zone.' });
      return;
    }
    // The missed punch rules belong to the organisation admin; anyone else's save keeps what is stored
    if (!['org_admin', 'superadmin'].includes(req.user.role)) {
      officeHours.autoPunchOutAsHalfDay = saved.autoPunchOutAsHalfDay === true;
      officeHours.absentAsUnpaidLeave = saved.absentAsUnpaidLeave === true;
    }
    updateData.officeHours = officeHours;
  }
  const settings = await prisma.hRSettings.upsert({
    where: { organizationId: orgId },
    update: updateData,
    // A save may carry only one section, and Prisma checks `create` even when the record exists
    create: { officeHours: {}, latePolicy: {}, location: {}, biometric: {}, ...updateData, organizationId: orgId }
  });
  const responseData = settings ? {
    ...settings,
    requireLocationForCheckIn: settings.requireLocation
  } : null;
  res.json({ success: true, data: responseData });
});

export const biometricSync = asyncHandler(async (req: AuthRequest, res: Response) => {
  res.json({ success: true, message: 'Biometric sync triggered' });
});

export const getActivityReport = asyncHandler(async (req: PageRequest, res: Response) => {
  const where: any = { organizationId: req.user.organizationId };
  
  const userFilters: any = { 
    role: { not: 'student' },
    organizationId: req.user.organizationId,
    status: { not: 'resigned' }
  };

  if (req.ownBranchOnly) {
    // Someone given this report sees their own branch, or every branch if they have none
    if (req.user.branchId) userFilters.branchId = req.user.branchId;
  } else if (['superadmin', 'org_admin', 'ceo', 'hr_admin', 'hr_sub_admin', 'general_manager'].includes(req.user.role)) {
    // See all users — limited to their branch when HR is assigned one (or a global admin picks one)
    const scopedBranchId = getScopedBranchId(req);
    if (scopedBranchId) userFilters.branchId = scopedBranchId;
  } else if (req.user.role === 'branch_manager' && req.user.branchId) {
    userFilters.branchId = req.user.branchId;
  } else if (req.user.role === 'center_admin') {
    userFilters.OR = [];
    if (req.user.branchId) userFilters.OR.push({ branchId: req.user.branchId });
    if (req.user.studyCenterId) userFilters.OR.push({ studyCenterId: req.user.studyCenterId });
    if (userFilters.OR.length === 0) delete userFilters.OR;
  } else {
    userFilters.OR = [
      { reportingTo: req.user.id },
      { id: req.user.id }
    ];
    if (req.user.departmentId) {
      userFilters.OR.push({ departmentId: req.user.departmentId });
    }
  }

  where.user = userFilters;
  
  const orgTz = await getOrgTimezone(req.user.organizationId);
  const { start, end } = dayRangeFor(req.query.date ? String(req.query.date) : new Date(), orgTz);
  
  const users = await prisma.user.findMany({
    where: userFilters,
    include: {
      department: true,
      attendances: {
        where: { date: { gte: start, lte: end } }
      },
      assignedTasks: {
        where: { createdAt: { gte: start, lte: end } }
      }
    }
  });

  // Real platform usage (heartbeats) and ERM actions (audit log) for the chosen day, in the organisation's time
  const dayKey = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : localDateKey(new Date(), orgTz);
  const dayStart = dayRangeFor(dayKey, orgTz).start;
  const dayEnd = new Date(dayRangeFor(dayKey, orgTz).end.getTime() + 1);
  const userIds = users.map((u) => u.id);
  const [usageRows, auditRows] = await Promise.all([
    prisma.usageDay.findMany({ where: { organizationId: req.user.organizationId, date: dayKey, userId: { in: userIds } } }),
    prisma.auditLog.groupBy({
      by: ['actorId', 'module'],
      where: { organizationId: req.user.organizationId, actorId: { in: userIds }, timestamp: { gte: dayStart, lt: dayEnd }, action: { in: ['create', 'update', 'delete'] } },
      _count: { _all: true },
    }),
  ]);
  const usageByUser = new Map(usageRows.map((r) => [r.userId, r]));
  const ermByUser = new Map<string, Record<string, number>>();
  for (const r of auditRows) {
    if (!r.actorId) continue;
    const m = ermByUser.get(r.actorId) || {};
    m[r.module || 'other'] = (m[r.module || 'other'] || 0) + r._count._all;
    ermByUser.set(r.actorId, m);
  }

  const data = users.map(user => {
    const attendance = user.attendances[0] || null;
    const tasks = user.assignedTasks || [];
    const u = usageByUser.get(user.id);
    const erm = ermByUser.get(user.id) || {};
    const usage = u ? {
      tracked: true,
      activeHours: u.activeSec / 3600, idleHours: u.idleSec / 3600, awayHours: u.awaySec / 3600,
      leaves: u.leaves, firstSeen: u.firstSeen, lastSeen: u.lastSeen,
      pages: Object.entries((u.pages as Record<string, number>) || {}).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([page, sec]) => ({ page, hours: sec / 3600 })),
      segments: Array.isArray(u.segments) ? u.segments : [],
    } : { tracked: false };
    
    return {
      userId: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      designation: user.designation,
      department: user.department?.name || 'Unassigned',
      departmentId: user.departmentId,
      attendance: attendance ? {
        status: attendance.status,
        checkIn: attendance.checkIn,
        checkOut: attendance.checkOut,
        isLate: attendance.isLate,
        lateMinutes: attendance.lateMinutes,
        workingHours: attendance.workingHours
      } : null,
      // hours the person was actually working in the platform; null-ish when nothing was tracked that day
      productiveHours: u ? u.activeSec / 3600 : 0,
      scheduledHours: 8,
      timeWasted: u ? (u.idleSec + u.awaySec) / 3600 : null,
      breakMinutes: 60,
      erpActions: Object.values(erm).reduce((x, y) => x + y, 0),
      ermActivity: erm,
      usage,
      tasks: {
        total: tasks.length,
        completedToday: tasks.filter((t: any) => t.status === 'completed').length,
        inProgress: tasks.filter((t: any) => t.status === 'in_progress').length,
        overdue: tasks.filter((t: any) => t.status === 'overdue').length,
        list: tasks
      }
    };
  });

  const departmentsMap: Record<string, any> = {};
  data.forEach(emp => {
    const dId = emp.departmentId || 'unassigned';
    if (!departmentsMap[dId]) {
      departmentsMap[dId] = {
        departmentId: dId,
        name: emp.department,
        totalEmployees: 0,
        present: 0,
        absent: 0,
        late: 0,
        avgProductiveHours: 0,
        totalErmActions: 0,
        totalTasksCompleted: 0
      };
    }
    const d = departmentsMap[dId];
    d.totalEmployees++;
    if (emp.attendance?.status === 'present') d.present++;
    if (emp.attendance?.status === 'absent') d.absent++;
    if (emp.attendance?.status === 'late') d.late++;
    d.totalTasksCompleted += emp.tasks.completedToday;
    d.totalErmActions += emp.erpActions;
    d.avgProductiveHours += emp.productiveHours;
  });

  Object.values(departmentsMap).forEach(d => {
    if (d.totalEmployees > 0) d.avgProductiveHours /= d.totalEmployees;
  });

  res.json({ 
    success: true, 
    data, 
    departments: Object.values(departmentsMap),
    scheduledHours: 8,
    breakMinutes: 60
  });
});

export const getMyAttendance = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!req.user.organizationId) {
    res.json({ success: true, data: [] });
    return;
  }
  
  const where: any = { employeeId: req.user.id };
  let isDateFiltered = false;
  let targetDate = new Date();
  const orgTz = await getOrgTimezone(req.user.organizationId);
  
  if (req.query.date) {
    isDateFiltered = true;
    const { start, end } = dayRangeFor(String(req.query.date), orgTz);
    targetDate = start;
    where.date = { gte: start, lte: end };
  }
  
  const mockStatuses = ['absent', 'week_off', 'holiday', 'all'];
  let requestedStatus = req.query.status as string;
  
  if (requestedStatus === 'paid_leave') requestedStatus = 'leave';
  
  // Default to today if filtering by a mock status without a date
  if (!isDateFiltered && requestedStatus && mockStatuses.includes(requestedStatus) && requestedStatus !== 'all') {
    isDateFiltered = true;
    targetDate = new Date();
    const { start, end } = localDayRange(targetDate, orgTz);
    where.date = { gte: start, lte: end };
  }

  if (requestedStatus && !mockStatuses.includes(requestedStatus)) {
    where.status = requestedStatus;
  }
  
  const attendances = await prisma.attendance.findMany({ 
    where, 
    orderBy: { date: 'desc' },
    include: { user: true }
  });
  
  let finalAttendances: any[] = [...attendances];

  // Generate mock record if single date filtered and no attendance exists
  if (isDateFiltered && (!requestedStatus || mockStatuses.includes(requestedStatus))) {
    if (attendances.length === 0) {
      const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      const todayName = localClock(targetDate, orgTz).weekday;

      const settings = await prisma.hRSettings.findUnique({
        where: { organizationId: req.user.organizationId }
      });
      
      let workingDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
      if (settings && settings.officeHours) {
        const officeHours = settings.officeHours as any;
        if (officeHours.workingDays && Array.isArray(officeHours.workingDays)) {
          workingDays = officeHours.workingDays;
        }
      }
      
      const isWorkingDay = workingDays.some(d => d.toLowerCase() === todayName.toLowerCase());
      
      const { start: startOfDay, end: endOfDay } = localDayRange(targetDate, orgTz);
      
      const holiday = await prisma.holiday.findFirst({
        where: {
          organizationId: req.user.organizationId,
          date: { gte: startOfDay, lte: endOfDay }
        }
      });

      const isHolidayOrWeekOff = !isWorkingDay || !!holiday;
      const computedStatus = isHolidayOrWeekOff ? 'holiday' : 'absent';

      const mockRecord = {
        id: `${computedStatus}-${req.user.id}-${targetDate.getTime()}`,
        employeeId: req.user.id,
        organizationId: req.user.organizationId,
        date: targetDate,
        status: computedStatus,
        checkIn: null,
        checkOut: null,
        checkInLocation: null,
        checkOutLocation: null,
        isLate: false,
        lateMinutes: 0,
        workingHours: 0,
        notes: holiday ? holiday.name : (!isWorkingDay ? 'Week Off' : null),
        createdAt: new Date(),
        updatedAt: new Date(),
        user: req.user
      };

      if (requestedStatus === 'absent' && mockRecord.status === 'absent') {
        finalAttendances.push(mockRecord);
      } else if (requestedStatus === 'holiday' && mockRecord.status === 'holiday' && mockRecord.notes !== 'Week Off') {
        finalAttendances.push(mockRecord);
      } else if (requestedStatus === 'week_off' && mockRecord.status === 'holiday' && mockRecord.notes === 'Week Off') {
        finalAttendances.push(mockRecord);
      } else if (!requestedStatus || requestedStatus === 'all') {
        finalAttendances.push(mockRecord);
      }
    }
  } else if (mockStatuses.includes(requestedStatus) && !isDateFiltered) {
    // If they ask for a mock status without a date, we can't efficiently generate history of absents, so return empty or what we have.
    // For now, if we didn't add anything to where.status and they explicitly want a mock status, finalAttendances should be empty
    // unless they requested 'all'
    if (requestedStatus !== 'all') {
       finalAttendances = []; 
    }
  }

  res.json({ success: true, count: finalAttendances.length, data: finalAttendances });
});

export const getMyAttendanceSummary = asyncHandler(async (req: AuthRequest, res: Response) => {
  res.json({ success: true, data: {} });
});

export const getAttendanceByUserId = asyncHandler(async (req: PageRequest, res: Response) => {
  const { userId } = req.params;
  
  // Authorization check
  const isSelf = req.user.id === userId;
  const isPrivileged = ['hr_admin', 'hr_sub_admin', 'superadmin', 'org_admin', 'ceo', 'general_manager', 'sales_admin', 'sales_sub_admin', 'sub_department_manager', 'branch_manager', 'center_admin'].includes(req.user.role);
  
  if (!isSelf && (!(isPrivileged || req.ownBranchOnly) || !(await isUserInScope(req, userId)))) {
    res.status(403).json({ success: false, message: "Not authorized to view this user's attendance" });
    return;
  }

  const { startDate, endDate } = req.query;
  const where: any = {
    employeeId: userId,
  };

  if (req.user.organizationId) {
    where.organizationId = req.user.organizationId;
  }

  if (startDate || endDate) {
    const orgTz = await getOrgTimezone(req.user.organizationId);
    where.date = {};
    if (startDate) {
      where.date.gte = dayRangeFor(String(startDate), orgTz).start;
    }
    if (endDate) {
      where.date.lte = dayRangeFor(String(endDate), orgTz).end;
    }
  }

  const attendances = await prisma.attendance.findMany({
    where,
    orderBy: { date: 'desc' }
  });

  res.status(200).json({ success: true, count: attendances.length, data: attendances });
});

export const getMonthlyAttendanceSummary = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { userId } = req.params;
  
  // Authorization check
  const isSelf = req.user.id === userId;
  const isPrivileged = ['hr_admin', 'hr_sub_admin', 'superadmin', 'org_admin', 'ceo', 'general_manager', 'sales_admin', 'sales_sub_admin', 'sub_department_manager', 'branch_manager', 'center_admin'].includes(req.user.role);
  
  if (!isSelf && (!isPrivileged || !(await isUserInScope(req, userId)))) {
    res.status(403).json({ success: false, message: "Not authorized to view this user's attendance" });
    return;
  }

  const { month, year } = req.query;
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const targetYear = year ? parseInt(year as string, 10) : currentYear;
  const targetMonth = month ? parseInt(month as string, 10) : currentMonth;

  // Calculate start and end dates for the month
  const startDate = new Date(targetYear, targetMonth - 1, 1);
  const endDate = new Date(targetYear, targetMonth, 0, 23, 59, 59, 999);

  const where: any = {
    employeeId: userId,
    date: {
      gte: startDate,
      lte: endDate
    }
  };

  if (req.user.organizationId) {
    where.organizationId = req.user.organizationId;
  }

  // Fetch the user information (for avatar/image)
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      avatar: true,
      role: true,
    }
  });

  const attendances = await prisma.attendance.findMany({
    where,
    orderBy: { date: 'asc' }
  });

  const stats = {
    present: 0,
    absent: 0,
    halfDay: 0,
    late: 0,
    leaves: 0
  };

  attendances.forEach(record => {
    if (record.status === 'present') stats.present++;
    else if (record.status === 'absent') stats.absent++;
    else if (record.status === 'half_day') stats.halfDay++;
    else if (record.status === 'leave') stats.leaves++;
    
    if (record.isLate) stats.late++;
  });

  res.status(200).json({ 
    success: true, 
    data: {
      user,
      stats,
      attendanceData: attendances
    } 
  });
});

// ==========================================
// OFFLINE PUNCH API IMPLEMENTATION
// ==========================================

export const getPunchConfig = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!req.user.organizationId) {
    res.status(400).json({ success: false, message: 'Only available for tenant organization employees.' });
    return;
  }

  const settings = await prisma.hRSettings.findFirst({
    where: { organizationId: req.user.organizationId }
  });

  res.status(200).json({
    success: true,
    data: {
      requireSelfie: req.user.requireSelfiePunchIn || false,
      allowAnywhere: req.user.allowAnywherePunchIn || false,
      requireLocation: settings?.requireLocation || false,
      defaultLocation: settings?.location || null,
      locations: settings?.locations || [],
      officeHours: settings?.officeHours || null,
    }
  });
});

export const syncOfflinePunches = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!req.user.organizationId) {
    res.status(400).json({ success: false, message: 'Only available for tenant organization employees.' });
    return;
  }

  const { punches } = req.body;
  
  if (!Array.isArray(punches)) {
    res.status(400).json({ success: false, message: 'Punches must be an array.' });
    return;
  }

  const settings = await prisma.hRSettings.findFirst({
    where: { organizationId: req.user.organizationId }
  });

  const processedPunches = [];
  const errors = [];

  for (const punch of punches) {
    try {
      const { type, timestamp, latitude, longitude, address, photo } = punch;
      const punchTime = new Date(timestamp);
      
      let photoUrl: string | undefined;
      if (photo) {
        const buffer = await stampPunchPhoto(photo, {
          employeeName: req.user.name || 'Employee', employeeId: req.user.id, type: type === 'out' ? 'out' : 'in',
          at: punchTime, timezone: await getOrgTimezone(req.user.organizationId),
          address, latitude, longitude, offline: { syncedAt: new Date() },
        });
        const fileName = `selfie-${type}-${req.user.id}-${Date.now()}.jpg`;
        
        // This is async inside a loop but needed for S3
        const command = new PutObjectCommand({
          Bucket: process.env.AWS_S3_BUCKET_NAME || 'pype-erm-uploads',
          Key: fileName,
          Body: buffer,
          ContentType: 'image/jpeg'
        });
        await s3.send(command);
        photoUrl = `/api/v1/uploads/${fileName}`;
      } else if (req.user.requireSelfiePunchIn) {
        errors.push({ punch, error: 'Selfie required but not provided.' });
        continue;
      }

      const { start: punchStart, end: punchEnd } = localDayRange(punchTime, await getOrgTimezone(req.user.organizationId));

      // Late Calculation
      let isLate = false;
      let lateMinutes = 0;
      let status: 'present' | 'late' = 'present';

      const hasLateComingLeave = await prisma.leaveRequest.findFirst({
        where: {
          employeeId: req.user.id,
          status: { in: ['approved', 'dept_approved'] },
          type: 'late_coming',
          startDate: { lte: punchEnd },
          endDate: { gte: punchStart }
        }
      });

      if (type === 'in' && !hasLateComingLeave) {
        const officeHours = effectiveOfficeHours(settings);
        const lateCalc = await calculateLateMinutes(punchTime, req.user.id, req.user.organizationId, officeHours);
        isLate = lateCalc.isLate;
        lateMinutes = lateCalc.lateMinutes;
        if (isLate) status = 'late';
      }

      const existing = await prisma.attendance.findFirst({
        where: {
          employeeId: req.user.id,
          date: { gte: punchStart, lte: punchEnd }
        }
      });

      if (type === 'in') {
        if (!existing) {
          const attendance = await prisma.attendance.create({
            data: {
              employeeId: req.user.id,
              organizationId: req.user.organizationId,
              date: punchStart,
              checkIn: punchTime,
              checkInLocation: latitude ? { latitude, longitude, address } : undefined,
              checkInPhoto: photoUrl,
              status,
              isLate,
              lateMinutes
            }
          });
          processedPunches.push(attendance);
        } else if (!existing.checkIn) {
          // Overwrite auto-absent or auto-present generated by cron
          const attendance = await prisma.attendance.update({
            where: { id: existing.id },
            data: {
              checkIn: punchTime,
              checkInLocation: latitude ? { latitude, longitude, address } : undefined,
              checkInPhoto: photoUrl,
              status,
              isLate,
              lateMinutes,
              notes: existing.notes ? existing.notes + '\nUpdated by offline sync' : 'Updated by offline sync'
            }
          });
          processedPunches.push(attendance);
        } else {
          errors.push({ punch, error: 'Already checked in for this date.' });
        }
      } else if (type === 'out') {
        if (!existing) {
           errors.push({ punch, error: 'Cannot check out without a check in.' });
        } else if (existing.checkOut && !existing.notes?.includes('Auto-punched out')) {
           errors.push({ punch, error: 'Already checked out for this date.' });
        } else {
          let workingHours = 0;
          if (existing.checkIn) {
            const diffMs = punchTime.getTime() - existing.checkIn.getTime();
            workingHours = parseFloat((diffMs / (1000 * 60 * 60)).toFixed(2));
          }

          let isEarlyExit = false;
          let earlyExitMinutes = 0;
          const officeHours = effectiveOfficeHours(settings);
          const earlyCalc = await calculateEarlyExitMinutes(punchTime, req.user.id, req.user.organizationId, officeHours);
          isEarlyExit = earlyCalc.isEarlyExit;
          earlyExitMinutes = earlyCalc.earlyExitMinutes;

          // If previous checkout was an auto punch-out as Half Day, restore attendance status and refund the deducted leave
          let updatedStatus = existing.status;
          if (existing.status === 'half_day' && existing.notes?.includes('Auto-punched out as Half Day')) {
            updatedStatus = existing.isLate ? 'late' : 'present';

            try {
              await cancelAutoPunchOutLeave(req.user.id, existing.date);
            } catch (leaveRefundErr) {
              console.error('Failed to refund auto-deducted leave on offline sync:', leaveRefundErr);
            }
          }

          const attendance = await prisma.attendance.update({
            where: { id: existing.id },
            data: {
              status: updatedStatus,
              checkOut: punchTime,
              checkOutLocation: latitude ? { latitude, longitude, address } : undefined,
              checkOutPhoto: photoUrl,
              workingHours,
              isEarlyExit,
              earlyExitMinutes,
              notes: existing.notes ? existing.notes + '\nCheck-out updated by offline sync' : 'Check-out updated by offline sync'
            }
          });
          processedPunches.push(attendance);
        }
      }

    } catch (err) {
      errors.push({ punch, error: err instanceof Error ? err.message : String(err) });
    }
  }

  res.status(200).json({
    success: true,
    message: `Synced ${processedPunches.length} punches. ${errors.length} errors.`,
    data: {
      processed: processedPunches,
      errors
    }
  });
});

export const importAttendance = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!req.file) {
    res.status(400).json({ success: false, message: 'No CSV file provided.' });
    return;
  }

  const results: any[] = [];
  const orgId = req.user.organizationId;
  if (!orgId) {
    res.status(403).json({ success: false, message: 'Organization context missing.' });
    return;
  }

  // Parse CSV buffer
  const bufferStream = new Readable();
  bufferStream.push(req.file.buffer);
  bufferStream.push(null);

  bufferStream
    .pipe(csv({ mapHeaders: ({ header }) => header.trim().toLowerCase() }))
    .on('data', (data) => results.push(data))
    .on('end', async () => {
      let imported = 0;
      let failed = 0;
      const errors = [];
      const csvTz = await getOrgTimezone(orgId);

      for (const row of results) {
        try {
          const email = row.email?.trim();
          const dateStr = row.date?.trim();
          const status = row.status?.trim()?.toLowerCase() || 'present';
          
          if (!email || !dateStr) {
            failed++;
            errors.push(`Row missing email or date: ${JSON.stringify(row)}`);
            continue;
          }

          const user = await prisma.user.findFirst({
            where: { email, organizationId: orgId, ...(getScopedBranchId(req) ? { branchId: getScopedBranchId(req)! } : {}) }
          });

          if (!user) {
            failed++;
            errors.push(`User not found: ${email}`);
            continue;
          }

          const date = dayRangeFor(dateStr, csvTz).start;
          // CSV times are wall-clock times in the organisation's timezone
          const parseWall = (t: string) => {
            const d = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
            const h = String(t).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
            if (!d || !h) return null;
            return zonedTimeToInstant(+d[1], +d[2], +d[3], +h[1], +h[2], +(h[3] || 0), csvTz);
          };
          let checkIn = row.checkin ? parseWall(row.checkin) : null;
          let checkOut = row.checkout ? parseWall(row.checkout) : null;

          const existing = await prisma.attendance.findFirst({
            where: {
              employeeId: user.id,
              date: { gte: date, lte: new Date(date.getTime() + 86399999) }
            }
          });

          if (existing) {
             await prisma.attendance.update({
               where: { id: existing.id },
               data: {
                 status,
                 checkIn: checkIn || existing.checkIn,
                 checkOut: checkOut || existing.checkOut
               }
             });
          } else {
             await prisma.attendance.create({
               data: {
                 employeeId: user.id,
                 organizationId: orgId,
                 date,
                 status,
                 checkIn,
                 checkOut
               }
             });
          }
          imported++;
        } catch (err: any) {
          failed++;
          errors.push(`Error processing row ${JSON.stringify(row)}: ${err.message}`);
        }
      }

      res.status(200).json({
        success: true,
        message: `Import complete. Imported: ${imported}, Failed: ${failed}.`,
        errors
      });
    });
});

export const exportAttendance = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { startDate, endDate, employeeId } = req.query;
  const where: any = {};
  
  if (req.user.organizationId) {
    where.organizationId = req.user.organizationId;
  }
  
  if (employeeId && employeeId !== 'all') {
    where.employeeId = employeeId;
  }

  // Staff attendance only: students share this table and must never be in the report
  const scopedBranchId = getScopedBranchId(req);
  where.user = { role: { not: 'student' }, ...(scopedBranchId ? { branchId: scopedBranchId } : {}) };
  
  if (startDate || endDate) {
    const orgTz = await getOrgTimezone(req.user.organizationId);
    where.date = {};
    if (startDate) {
      where.date.gte = dayRangeFor(String(startDate), orgTz).start;
    }
    if (endDate) {
      where.date.lte = dayRangeFor(String(endDate), orgTz).end;
    }
  }

  const attendances = await prisma.attendance.findMany({
    where,
    include: {
      user: {
        select: { name: true, email: true }
      }
    },
    orderBy: [{ date: 'asc' }, { employeeId: 'asc' }]
  });

  // Sanitize any half-day late minutes in exported records (guaranteed 0 late minutes)
  const sanitizedAttendances = attendances.map((att: any) => {
    if (att.status === 'half_day' || (att.notes && att.notes.toLowerCase().includes('half day'))) {
      return {
        ...att,
        lateMinutes: 0,
        isLate: false
      };
    }
    return att;
  });

  res.status(200).json({ success: true, count: sanitizedAttendances.length, data: sanitizedAttendances });
});
