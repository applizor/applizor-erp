-- MC-1 QA fix: legacy India PF/retirement rows ko basic wage base par laao.
--
-- Pehli MC-1 migration (20261214150000) ne sab existing rows ko 'gross' default diya tha.
-- PF basic salary par lagta hai - 'gross' rehne se min(gross, ceiling) hota tha
-- (basic 10,000 / gross 50,000 / ceiling 15,000 -> 1,800), sahi 1,200 ke bajaye.
-- Applied migration ko edit nahi karte - ye follow-up corrective migration hai.
UPDATE "statutory_rules" SET "wageBaseType" = 'basic'
WHERE "countryId" IN (SELECT "id" FROM "countries" WHERE "code" = 'IN')
  AND (LOWER("code") IN ('pf','epf') OR "category" = 'retirement');
