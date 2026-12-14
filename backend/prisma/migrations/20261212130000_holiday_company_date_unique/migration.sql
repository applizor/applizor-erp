-- HRMS: Holiday.date globally unique tha → do tenants ek hi date par alag holiday
-- nahi rakh sakte the. Ab (companyId, date) composite unique hai.
--
-- Dedupe plan (agar production data me pehle se duplicate (companyId, date) rows hain
-- to CREATE UNIQUE INDEX fail hoga; pehle ye chalao):
--   WITH ranked AS (
--     SELECT id,
--            ROW_NUMBER() OVER (
--              PARTITION BY "companyId", date
--              ORDER BY "updatedAt" DESC NULLS LAST, id
--            ) AS rn
--     FROM "Holiday"
--   )
--   DELETE FROM "Holiday" WHERE id IN (SELECT id FROM ranked WHERE rn > 1);
--
-- Note: Postgres unique index NULL companyId rows ko distinct manta hai, isliye
-- global holidays (companyId NULL) same date par duplicate ho sakti hain. Application
-- level create/update check (P2002 handling ke saath) isi gap ko cover karta hai.

DROP INDEX IF EXISTS "Holiday_date_key";

CREATE UNIQUE INDEX "Holiday_companyId_date_key" ON "Holiday"("companyId", "date");
