// Saves each organisation's effective timezone into HRSettings.officeHours.timezone so it
// no longer depends on the office location. Organisations that already have one are left alone.
//   npx tsx src/scripts/pinOrgTimezones.ts [--apply]
import fs from 'fs';
import prisma from '../lib/prisma.js';
import { effectiveOfficeHours, resolveTimezone } from '../utils/orgTime.js';

const apply = process.argv.includes('--apply');

async function main() {
  const all = await prisma.hRSettings.findMany();
  const todo: any[] = [];
  for (const s of all) {
    const oh = (s.officeHours as any) || {};
    if (typeof oh.timezone === 'string' && oh.timezone) continue;
    todo.push({ id: s.id, organizationId: s.organizationId, officeHours: oh, timezone: resolveTimezone(effectiveOfficeHours(s)) });
  }
  const byTz: Record<string, number> = {};
  todo.forEach(t => { byTz[t.timezone] = (byTz[t.timezone] || 0) + 1; });
  console.log(`${apply ? 'APPLY' : 'DRY RUN'}: ${all.length} settings rows, ${all.length - todo.length} already pinned, ${todo.length} to pin`, byTz);
  if (!apply) return;
  const backup = `hrsettings-officehours-backup-${Date.now()}.json`;
  fs.writeFileSync(backup, JSON.stringify(todo.map(t => ({ id: t.id, officeHours: t.officeHours })), null, 1));
  console.log(`Old officeHours saved to ${backup}`);
  for (const t of todo) {
    await prisma.hRSettings.update({ where: { id: t.id }, data: { officeHours: { ...t.officeHours, timezone: t.timezone } } });
  }
  console.log(`Pinned ${todo.length} organisations.`);
}
main().catch(e => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
