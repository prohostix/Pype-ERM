-- Student ID cards: a per-university switch and the number issued to each student.
-- Additive and safe to run before deploying the new code.
ALTER TABLE "University" ADD COLUMN IF NOT EXISTS "idCardEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Student" ADD COLUMN IF NOT EXISTS "idCardNo" TEXT;
ALTER TABLE "Student" ADD COLUMN IF NOT EXISTS "idCardIssuedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "Student_organizationId_idCardNo_key" ON "Student"("organizationId", "idCardNo");
