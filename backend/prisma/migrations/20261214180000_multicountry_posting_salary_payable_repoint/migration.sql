-- MC-2 fix (QA): salary_payable mapping galat account par thi.
--
-- Original backfill ne code 2100 ko salary_payable banaya, lekin IN template me 2100
-- "Capital Account" hai (Salaries Payable nahi). Jahan company ke paas 2430
-- "Net Salary Payable" account exist karta hai, wahan mapping ko 2430 par repoint karo.
-- 2430 na ho to row chhodo (existing behaviour unchanged).

UPDATE "PostingAccountMapping" m
SET "ledgerAccountId" = la."id",
    "updatedAt" = CURRENT_TIMESTAMP
FROM "LedgerAccount" la
WHERE m."role" = 'salary_payable'
  AND la."companyId" = m."companyId"
  AND la."code" = '2430'
  AND m."ledgerAccountId" <> la."id";
