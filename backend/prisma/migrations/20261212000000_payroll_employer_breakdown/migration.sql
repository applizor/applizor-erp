-- F11/F12: Payroll employer contributions persist + unique(employeeId, month, year).
--
-- Dedupe audit (duplicates delete karne se PEHLE is SELECT ka count log karo):
--   SELECT count(*) FROM (
--     SELECT "employeeId", "month", "year" FROM "Payroll"
--     GROUP BY 1, 2, 3 HAVING count(*) > 1
--   ) d;
-- Har duplicate group me se sirf latest processedAt wali row rakhi jaati hai
-- (processedAt null ho to createdAt fallback, tie par bada id).
DELETE FROM "Payroll" p
USING "Payroll" q
WHERE p."employeeId" = q."employeeId"
  AND p."month" = q."month"
  AND p."year" = q."year"
  AND (
    COALESCE(p."processedAt", p."createdAt") < COALESCE(q."processedAt", q."createdAt")
    OR (
      COALESCE(p."processedAt", p."createdAt") = COALESCE(q."processedAt", q."createdAt")
      AND p."id" < q."id"
    )
  );

-- AlterTable
ALTER TABLE "Payroll" ADD COLUMN "employerBreakdown" JSONB,
ADD COLUMN "employerTotal" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- CreateIndex
CREATE UNIQUE INDEX "Payroll_employeeId_month_year_key" ON "Payroll"("employeeId", "month", "year");
