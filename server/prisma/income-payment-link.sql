-- Links an income entry to the student payment it was made from. Adds one nullable column and its unique index; changes no existing data.
-- Applied to the live database on 2026-12-19. Do not run again there.

-- AlterTable
ALTER TABLE "IncomeEntry" ADD COLUMN "paymentId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "IncomeEntry_paymentId_key" ON "IncomeEntry"("paymentId");
