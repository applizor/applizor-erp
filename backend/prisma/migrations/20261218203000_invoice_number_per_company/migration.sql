-- Invoice numbers are unique per tenant (company), not globally.
-- The compound unique index "Invoice_companyId_invoiceNumber_key" already exists;
-- the legacy global unique index prevented two companies from using the same number.
DROP INDEX IF EXISTS "Invoice_invoiceNumber_key";
