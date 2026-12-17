-- MC-HYBRID-A: fiscal year config, employee statutory profile, rule eligibility.
--
-- Company.fiscalYearStartMonth/Day: country default, tenant editable. Existing rows
-- country-wise backfill (IN 4/1, GB 4/6, US/AE/SG 1/1); baaki sab 4/1 default.
-- Employee.nationality/residencyStatus/residencyStartDate: nullable statutory context.
-- StatutoryRule.eligibility: { nationalities?: string[], minAge?: number,
--   maxAge?: number, residencyStatuses?: string[] } - data-driven rule matching.

-- AlterTable
ALTER TABLE "Company"
  ADD COLUMN "fiscalYearStartMonth" INTEGER NOT NULL DEFAULT 4,
  ADD COLUMN "fiscalYearStartDay" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Employee"
  ADD COLUMN "nationality" TEXT,
  ADD COLUMN "residencyStatus" TEXT,
  ADD COLUMN "residencyStartDate" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "statutory_rules" ADD COLUMN "eligibility" JSONB;

-- Country-wise fiscal backfill (Country table = "countries").
UPDATE "Company" AS c
SET "fiscalYearStartMonth" = CASE co."code"
      WHEN 'GB' THEN 4
      WHEN 'US' THEN 1
      WHEN 'AE' THEN 1
      WHEN 'SG' THEN 1
      ELSE 4
    END,
    "fiscalYearStartDay" = CASE co."code"
      WHEN 'GB' THEN 6
      ELSE 1
    END
FROM "countries" AS co
WHERE c."countryId" = co."id";
