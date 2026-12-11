-- Agrupación operativa, independiente de inscripciones y acreditaciones.
CREATE TABLE "matrix_book_student_years" (
    "studentId" TEXT NOT NULL,
    "careerId" TEXT NOT NULL,
    "yearLevels" INTEGER[] NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "matrix_book_student_years_pkey" PRIMARY KEY ("studentId", "careerId"),
    CONSTRAINT "matrix_book_student_years_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "matrix_book_student_years_careerId_fkey" FOREIGN KEY ("careerId") REFERENCES "careers"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "matrix_book_student_years_careerId_idx" ON "matrix_book_student_years"("careerId");
