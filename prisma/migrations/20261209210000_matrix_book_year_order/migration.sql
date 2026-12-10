-- Orden de presentacion por alumno, plan y año. No modifica acreditaciones.
CREATE TABLE "matrix_book_year_orders" (
    "studentId" TEXT NOT NULL,
    "studyPlanId" TEXT NOT NULL,
    "yearLevel" INTEGER NOT NULL,
    "subjectIds" TEXT[] NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "matrix_book_year_orders_pkey" PRIMARY KEY ("studentId", "studyPlanId", "yearLevel"),
    CONSTRAINT "matrix_book_year_orders_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "matrix_book_year_orders_studyPlanId_fkey" FOREIGN KEY ("studyPlanId") REFERENCES "study_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "matrix_book_year_orders_studyPlanId_idx" ON "matrix_book_year_orders"("studyPlanId");
