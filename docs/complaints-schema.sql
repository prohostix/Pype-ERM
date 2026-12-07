-- Complaint escalation. Additive only: no existing column or row is changed.
-- Apply BEFORE deploying the server code that uses it.
BEGIN;

ALTER TABLE "Complaint"
  ADD COLUMN "confidential" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "escalatedToId" TEXT,
  ADD COLUMN "escalatedById" TEXT,
  ADD COLUMN "escalatedAt" TIMESTAMP(3);

CREATE INDEX "Complaint_escalatedToId_idx" ON "Complaint"("escalatedToId");

CREATE TABLE "ComplaintEvent" (
  "id" TEXT NOT NULL,
  "complaintId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "note" TEXT,
  "toUserId" TEXT,
  "internal" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ComplaintEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ComplaintEvent_complaintId_idx" ON "ComplaintEvent"("complaintId");
CREATE INDEX "ComplaintEvent_toUserId_idx" ON "ComplaintEvent"("toUserId");

ALTER TABLE "ComplaintEvent"
  ADD CONSTRAINT "ComplaintEvent_complaintId_fkey"
  FOREIGN KEY ("complaintId") REFERENCES "Complaint"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
