-- AlterTable
ALTER TABLE "Exam" ADD COLUMN     "publishedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ExamPaper" ADD COLUMN     "internalMaxMarks" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ExamMarkChange" (
    "id" TEXT NOT NULL,
    "paperId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "examMarks" DOUBLE PRECISION,
    "internalMarks" DOUBLE PRECISION,
    "reason" TEXT NOT NULL,
    "changedBy" TEXT NOT NULL,
    "changedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExamMarkChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExamMarkChange_paperId_studentId_createdAt_idx" ON "ExamMarkChange"("paperId", "studentId", "createdAt");

-- AddForeignKey
ALTER TABLE "ExamMarkChange" ADD CONSTRAINT "ExamMarkChange_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "ExamPaper"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExamMarkChange" ADD CONSTRAINT "ExamMarkChange_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

