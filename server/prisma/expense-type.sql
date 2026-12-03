-- Expense claims: expense type (Direct, Indirect, Deposits/Advances). Nullable column only; changes no existing data.
-- Applied to the live database on 2026-12-03. Do not run again there.

-- AlterTable
ALTER TABLE "ExpenseClaim" ADD COLUMN "expenseType" TEXT;
