-- University payments: payment mode, reference number and who recorded it, plus two indexes.
-- Adds nullable columns only; changes no existing data. Applied to the live database on 2026-12-03. Do not run again there.

-- AlterTable
ALTER TABLE "UniversityPayment"
    ADD COLUMN "paymentMode" TEXT,
    ADD COLUMN "referenceNo" TEXT,
    ADD COLUMN "recordedBy" TEXT;

-- CreateIndex
CREATE INDEX "UniversityPayment_organizationId_datePaid_idx" ON "UniversityPayment"("organizationId", "datePaid");
CREATE INDEX "UniversityPayment_studentId_idx" ON "UniversityPayment"("studentId");
