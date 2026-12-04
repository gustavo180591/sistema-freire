-- Condición manual de planilla, independiente del estado académico oficial.
CREATE TYPE "CourseSheetCondition" AS ENUM ('PENDIENTE', 'LIBRE', 'REGULAR', 'PROMOCION', 'RECURSA', 'ABANDONO');
ALTER TABLE "subject_enrollments" ADD COLUMN "sheetCondition" "CourseSheetCondition";
