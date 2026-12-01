/**
 * Disable student logins that have no student profile (left behind by past deletions).
 *   npx tsx scripts/block-orphan-student-logins.ts           preview only, changes nothing
 *   npx tsx scripts/block-orphan-student-logins.ts --apply   set them to inactive
 * Logins that still have an enrollment under their email are listed but never changed.
 */
import 'dotenv/config';
import fs from 'node:fs';
import prisma from '../src/lib/prisma.js';

const apply = process.argv.includes('--apply');

const users = await prisma.user.findMany({
  where: { role: 'student', status: 'active' },
  select: { id: true, email: true, name: true, lastLogin: true, createdAt: true },
});
const lower = (value?: string | null) => (value || '').trim().toLowerCase();
const profiles = new Set((await prisma.student.findMany({ select: { email: true } })).map((s) => lower(s.email)));
const orphans = users.filter((u) => !profiles.has(lower(u.email)));

const enrollments = await prisma.enrollment.findMany({
  where: { studentEmail: { in: orphans.map((u) => u.email), mode: 'insensitive' } },
  select: { studentEmail: true, status: true },
});
const rows = orphans.map((u) => ({
  ...u,
  enrollments: enrollments.filter((e) => lower(e.studentEmail) === lower(u.email)).map((e) => e.status).join(','),
}));
const toBlock = rows.filter((r) => !r.enrollments);
const toReview = rows.filter((r) => r.enrollments);

console.log(`Active student logins: ${users.length}. Without a profile: ${rows.length}.`);
console.log(`\nWill be blocked (no profile, no enrollment): ${toBlock.length}`);
console.table(toBlock.map(({ id, ...r }) => r));
console.log(`\nLeft alone, check by hand (has an enrollment): ${toReview.length}`);
console.table(toReview.map(({ id, ...r }) => r));

if (apply && toBlock.length) {
  const file = `backups/blocked-student-logins-${Date.now()}.json`;
  fs.writeFileSync(file, JSON.stringify(toBlock, null, 2));
  const { count } = await prisma.user.updateMany({
    where: { id: { in: toBlock.map((r) => r.id) }, role: 'student', status: 'active' },
    data: { status: 'inactive' },
  });
  console.log(`\nBlocked ${count}. The list is saved in server/${file}`);
} else {
  console.log('\nPreview only. Nothing was changed.');
}
await prisma.$disconnect();
