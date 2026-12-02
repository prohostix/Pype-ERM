/**
 * Gives every organization a cash-in-hand account and, when it has no bank account at all,
 * a placeholder bank account (marked primary). Existing accounts are never changed.
 *
 *   npx tsx scripts/ensureDefaultBankAccounts.ts            (dry run: report only)
 *   npx tsx scripts/ensureDefaultBankAccounts.ts --apply    (writes)
 */
import prisma from '../src/lib/prisma.js';
import { ensureDefaultAccounts } from '../src/utils/bankLedger.js';

const apply = process.argv.includes('--apply');

const main = async () => {
  const orgs = await prisma.organization.findMany({ select: { id: true, name: true } });
  let needCash = 0;
  let needBank = 0;
  for (const org of orgs) {
    const accounts = await prisma.orgBankAccount.findMany({ where: { organizationId: org.id }, select: { kind: true } });
    const lacksCash = !accounts.some((a) => a.kind === 'cash');
    const lacksBank = !accounts.some((a) => a.kind === 'bank');
    if (lacksCash) needCash++;
    if (lacksBank) needBank++;
    if (!lacksCash && !lacksBank) continue;
    console.log(`${org.name}: ${[lacksCash && 'cash in hand', lacksBank && 'placeholder bank'].filter(Boolean).join(' + ')}`);
    if (apply) await ensureDefaultAccounts(prisma, org.id);
  }
  console.log(`${orgs.length} organizations. Missing cash in hand: ${needCash}. Missing a bank account: ${needBank}.`);
  console.log(apply ? 'Applied.' : 'Dry run only. Re-run with --apply to write.');
};

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
