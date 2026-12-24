CREATE TABLE IF NOT EXISTS "StudentBanner" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "imageUrl" TEXT NOT NULL,
  "linkUrl" TEXT,
  "academicCenterIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "startDate" TEXT,
  "endDate" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StudentBanner_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "StudentBanner_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "StudentBanner_organizationId_createdAt_idx" ON "StudentBanner"("organizationId", "createdAt");
