// Recalculates late / early-exit values of attendance saved while every organisation was
// assumed to be on India time. Dry run by default; pass --apply to write.
//   npx tsx src/scripts/fixTimezoneAttendance.ts [--apply] [--org <organizationId>]
// Before writing, the old values are saved to a JSON file so the change can be undone.
import fs from 'fs';
import prisma from '../lib/prisma.js';
import { calculateLateMinutes, calculateEarlyExitMinutes } from '../controllers/attendanceController.js';
import { effectiveOfficeHours, resolveTimezone, DEFAULT_TIMEZONE } from '../utils/orgTime.js';

const apply = process.argv.includes('--apply');
const onlyOrg = process.argv.includes('--org') ? process.argv[process.argv.indexOf('--org') + 1] : null;

async function main() {
  const all = await prisma.hRSettings.findMany({ where: onlyOrg ? { organizationId: onlyOrg } : {} });
  const orgs = all
    .map(s => ({ s, officeHours: effectiveOfficeHours(s) }))
    .filter(o => resolveTimezone(o.officeHours) !== DEFAULT_TIMEZONE);

  console.log(`${apply ? 'APPLY' : 'DRY RUN'}: ${orgs.length} organisation(s) not on ${DEFAULT_TIMEZONE}`);
  const changes: any[] = [];

  for (const { s, officeHours } of orgs) {
    const org = await prisma.organization.findUnique({ where: { id: s.organizationId }, select: { name: true } });
    const tz = resolveTimezone(officeHours);
    const rows = await prisma.attendance.findMany({
      where: { organizationId: s.organizationId, checkIn: { not: null } },
      select: { id: true, employeeId: true, date: true, status: true, checkIn: true, checkOut: true, isLate: true, lateMinutes: true, isEarlyExit: true, earlyExitMinutes: true, notes: true },
    });
    let n = 0;
    for (const r of rows) {
      const notes = (r.notes || '').toLowerCase();
      if (r.status === 'half_day' || notes.includes('half day') || notes.includes('late coming approved')) continue;
      const patch: any = {};
      // Late: only rows currently marked late can be wrong (the old shift only ever added minutes)
      if (r.isLate || r.status === 'late') {
        const c = await calculateLateMinutes(r.checkIn!, r.employeeId, s.organizationId, officeHours);
        if (c.isLate !== r.isLate || c.lateMinutes !== r.lateMinutes) {
          patch.isLate = c.isLate; patch.lateMinutes = c.lateMinutes;
          if (r.status === 'late' && !c.isLate) patch.status = 'present';
        }
      }
      if (r.checkOut) {
        const c = await calculateEarlyExitMinutes(r.checkOut, r.employeeId, s.organizationId, officeHours);
        if (c.isEarlyExit !== r.isEarlyExit || c.earlyExitMinutes !== r.earlyExitMinutes) {
          patch.isEarlyExit = c.isEarlyExit; patch.earlyExitMinutes = c.earlyExitMinutes;
        }
      }
      if (Object.keys(patch).length) {
        n++;
        changes.push({ id: r.id, org: org?.name, tz, before: { status: r.status, isLate: r.isLate, lateMinutes: r.lateMinutes, isEarlyExit: r.isEarlyExit, earlyExitMinutes: r.earlyExitMinutes }, after: patch });
      }
    }
    console.log(`- ${org?.name} (${s.organizationId}) tz=${tz}: ${rows.length} records with check-in, ${n} would change`);
  }

  console.log('Sample:', JSON.stringify(changes.slice(0, 5), null, 1));
  if (!apply) { console.log('Dry run only. Re-run with --apply to write.'); return; }

  const backup = `attendance-timezone-backup-${Date.now()}.json`;
  fs.writeFileSync(backup, JSON.stringify(changes, null, 1));
  console.log(`Old values saved to ${backup}`);
  for (const c of changes) await prisma.attendance.update({ where: { id: c.id }, data: c.after });
  console.log(`Updated ${changes.length} records.`);
}

main().catch(e => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
