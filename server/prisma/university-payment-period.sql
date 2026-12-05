-- University payments: which year or semester of the fee structure a payment is for.
-- Adds one nullable column; changes no existing data. Applied to the live database on 2026-12-05. Do not run again there.

-- AlterTable
ALTER TABLE "UniversityPayment" ADD COLUMN "periodIndex" INTEGER;
