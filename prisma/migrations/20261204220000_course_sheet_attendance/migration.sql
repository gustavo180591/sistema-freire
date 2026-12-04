-- Porcentaje declarado en planilla, independiente de la asistencia diaria oficial.
ALTER TABLE "subject_enrollments" ADD COLUMN "sheetAttendancePercent" DECIMAL(5,2);
ALTER TABLE "subject_enrollments" ADD CONSTRAINT "subject_enrollments_sheet_attendance_range" CHECK ("sheetAttendancePercent" BETWEEN 0 AND 100);
