-- D10: JournalEntry (companyId, date) composite index for tenant + date range
-- report queries (day book, cash flow, account statement, GSTR-3B).
-- Additive only: no data migration, no column changes, no backfill.
-- Rollback: DROP INDEX IF EXISTS "JournalEntry_companyId_date_idx";

CREATE INDEX "JournalEntry_companyId_date_idx" ON "JournalEntry"("companyId", "date");
