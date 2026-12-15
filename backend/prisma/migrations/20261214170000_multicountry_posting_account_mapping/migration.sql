-- MC-2: role-based posting account mapping.
--
-- Har company ka role -> LedgerAccount mapping. Posting code ab role se account
-- resolve karta hai (Debtor, Tax Payable, Bank, Sales...); mapping na mile to
-- legacy DEFAULT_ACCOUNTS code fallback chalta hai taaki existing tenants na tootein.

-- CreateTable
CREATE TABLE "PostingAccountMapping" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "ledgerAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PostingAccountMapping_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PostingAccountMapping_companyId_idx" ON "PostingAccountMapping"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "PostingAccountMapping_companyId_role_key" ON "PostingAccountMapping"("companyId", "role");

-- AddForeignKey
ALTER TABLE "PostingAccountMapping" ADD CONSTRAINT "PostingAccountMapping_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostingAccountMapping" ADD CONSTRAINT "PostingAccountMapping_ledgerAccountId_fkey" FOREIGN KEY ("ledgerAccountId") REFERENCES "LedgerAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "coa_template_entries" ADD COLUMN "role" TEXT;

-- Backfill: existing companies ke standard accounts ko role se map karo.
-- Sirf wahi rows banati hain jahan us company me woh code exist karta hai.
-- Same role ke do codes mile to chhota priority jeetta hai (2300 TDS Payable > 2203 alt,
-- 2430 Net Salary Payable > 2100);
-- DISTINCT ON pehle ek row per (companyId, role) rakhta hai, ON CONFLICT purani mappings ko chhod deta hai.
INSERT INTO "PostingAccountMapping" ("id", "companyId", "role", "ledgerAccountId", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, picked."companyId", picked."role", picked."ledgerAccountId", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (
    SELECT DISTINCT ON (la."companyId", m."role")
        la."companyId", m."role", la."id" AS "ledgerAccountId"
    FROM (VALUES
        ('1000', 'cash', 0),
        ('1001', 'bank', 0),
        ('1200', 'debtor', 0),
        ('2000', 'creditor', 0),
        ('2100', 'salary_payable', 1),
        ('2430', 'salary_payable', 0),
        ('2200', 'tax_output_cgst', 0),
        ('2201', 'tax_output_sgst', 0),
        ('2202', 'tax_output_igst', 0),
        ('1300', 'tax_input_cgst', 0),
        ('1301', 'tax_input_sgst', 0),
        ('1302', 'tax_input_igst', 0),
        ('4000', 'sales', 0),
        ('4100', 'service_income', 0),
        ('5000', 'salary_expense', 0),
        ('5010', 'employer_statutory_expense', 0),
        ('5201', 'discount_allowed', 0),
        ('2400', 'pf_payable', 0),
        ('2410', 'esi_payable', 0),
        ('2420', 'pt_payable', 0),
        ('2300', 'tds_payable', 0),
        ('2203', 'tds_payable', 1)
    ) AS m(code, role, priority)
    JOIN "LedgerAccount" la ON la."code" = m.code
    ORDER BY la."companyId", m."role", m.priority, m.code
) picked
ON CONFLICT ("companyId", "role") DO NOTHING;
