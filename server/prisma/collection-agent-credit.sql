-- Collection agent credit: who followed a payment up, and who marked a schedule paid.
-- Adds nullable columns and one index; changes no existing data. Applied to the live database on 2026-12-03. Do not run again there.

-- AlterTable
ALTER TABLE "PaymentEntry" ADD COLUMN "collectedBy" TEXT;
ALTER TABLE "PaymentSchedule" ADD COLUMN "paidMarkedBy" TEXT;

-- CreateIndex
CREATE INDEX "PaymentEntry_organizationId_receivedAt_idx" ON "PaymentEntry"("organizationId", "receivedAt");
