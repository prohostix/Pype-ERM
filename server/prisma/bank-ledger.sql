-- Bank ledger. Adds three columns to OrgBankAccount and one new table; changes no existing data.
-- Applied to the live database on 2026-12-02. Do not run again there.

-- AlterTable
ALTER TABLE "OrgBankAccount"
    ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'bank',
    ADD COLUMN "openingBalance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    ADD COLUMN "openingDate" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "BankLedgerEntry" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "entryDate" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT,
    "transferId" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedAt" TIMESTAMP(3),
    "reversedBy" TEXT,
    "reverseReason" TEXT,

    CONSTRAINT "BankLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BankLedgerEntry_accountId_entryDate_id_idx" ON "BankLedgerEntry"("accountId", "entryDate", "id");
CREATE INDEX "BankLedgerEntry_organizationId_sourceType_sourceId_idx" ON "BankLedgerEntry"("organizationId", "sourceType", "sourceId");

-- AddForeignKey
ALTER TABLE "BankLedgerEntry" ADD CONSTRAINT "BankLedgerEntry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BankLedgerEntry" ADD CONSTRAINT "BankLedgerEntry_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "OrgBankAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
