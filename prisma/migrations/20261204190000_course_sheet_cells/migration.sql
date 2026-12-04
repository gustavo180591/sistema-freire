-- Persistencia exclusiva de columnas de planilla sin Evaluation asociada.
-- No cambia registros existentes en grades ni resultados de cursada.
CREATE TABLE "course_sheet_cells" (
  "id" TEXT NOT NULL,
  "subjectEnrollmentId" TEXT NOT NULL,
  "slot" TEXT NOT NULL,
  "status" "GradeStatus" NOT NULL DEFAULT 'PENDING',
  "value" DECIMAL(5,2),
  "createdByUserId" TEXT NOT NULL,
  "updatedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "course_sheet_cells_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "course_sheet_cells_subjectEnrollmentId_slot_key"
  ON "course_sheet_cells"("subjectEnrollmentId", "slot");
CREATE INDEX "course_sheet_cells_subjectEnrollmentId_idx"
  ON "course_sheet_cells"("subjectEnrollmentId");
ALTER TABLE "course_sheet_cells" ADD CONSTRAINT "course_sheet_cells_subjectEnrollmentId_fkey"
  FOREIGN KEY ("subjectEnrollmentId") REFERENCES "subject_enrollments"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
