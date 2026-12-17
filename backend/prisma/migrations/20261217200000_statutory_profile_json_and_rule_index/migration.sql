-- MC-HYBRID-B QA fix: statutory profile JSON columns + multi-band statutory rules.

-- Company.taxRegistrations: per-country registration keys (free-form JSON object).
ALTER TABLE "Company" ADD COLUMN "taxRegistrations" JSONB;

-- Employee.statutoryIdentifiers: per-country identifiers (values encrypted at app layer).
ALTER TABLE "Employee" ADD COLUMN "statutoryIdentifiers" JSONB;

-- StatutoryRule multi-band support: purani migration (20260701000000_add_statutory_rules)
-- ne (countryId, code, effectiveFrom) par UNIQUE index banaya tha. SG CPF age bands jaise
-- rows same code+date par different eligibility ke saath insert nahi ho sakte the (P2002).
-- Schema ka plain composite index hi chahiye; unique constraint hata do.
DROP INDEX IF EXISTS "statutory_rules_countryId_code_effectiveFrom_key";
CREATE INDEX IF NOT EXISTS "statutory_rules_countryId_code_effectiveFrom_idx" ON "statutory_rules"("countryId", "code", "effectiveFrom");
