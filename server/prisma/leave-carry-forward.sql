-- Leave carried forward by HR (extra days with a start and an expiry date). Additive only.
CREATE TABLE IF NOT EXISTS "LeaveCarryForward" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "leaveType" TEXT NOT NULL,
  "days" DOUBLE PRECISION NOT NULL,
  "startDate" TIMESTAMP(3) NOT NULL,
  "expiresOn" TIMESTAMP(3) NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'active',
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LeaveCarryForward_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "LeaveCarryForward_userId_leaveType_idx" ON "LeaveCarryForward"("userId", "leaveType");
CREATE INDEX IF NOT EXISTS "LeaveCarryForward_organizationId_expiresOn_idx" ON "LeaveCarryForward"("organizationId", "expiresOn");
ALTER TABLE "LeaveCarryForward" ADD CONSTRAINT "LeaveCarryForward_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveCarryForward" ADD CONSTRAINT "LeaveCarryForward_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
