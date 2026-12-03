-- Re-registration, one record per semester a student has re-registered into. Additive only.
CREATE TABLE IF NOT EXISTS "StudentReregistration" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "semester" INTEGER NOT NULL,
  "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedBy" TEXT,
  CONSTRAINT "StudentReregistration_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "StudentReregistration_studentId_semester_key" ON "StudentReregistration"("studentId", "semester");
CREATE INDEX IF NOT EXISTS "StudentReregistration_organizationId_completedAt_idx" ON "StudentReregistration"("organizationId", "completedAt");
DO $$ BEGIN
  ALTER TABLE "StudentReregistration" ADD CONSTRAINT "StudentReregistration_studentId_fkey"
    FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
