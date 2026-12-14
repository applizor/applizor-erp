-- Trigram GIN indexes backing the many `contains` / ILIKE search sites
-- (audit perf #7). pg_trgm is required for gin_trgm_ops.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Names / titles / identifiers searched with contains-insensitive.
CREATE INDEX "Employee_firstName_trgm_idx" ON "Employee" USING GIN ("firstName" gin_trgm_ops);
CREATE INDEX "Employee_lastName_trgm_idx" ON "Employee" USING GIN ("lastName" gin_trgm_ops);
CREATE INDEX "Client_name_trgm_idx" ON "Client" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "Lead_name_trgm_idx" ON "Lead" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "Project_name_trgm_idx" ON "Project" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "Task_title_trgm_idx" ON "Task" USING GIN ("title" gin_trgm_ops);
CREATE INDEX "Invoice_invoiceNumber_trgm_idx" ON "Invoice" USING GIN ("invoiceNumber" gin_trgm_ops);
CREATE INDEX "Document_name_trgm_idx" ON "Document" USING GIN ("name" gin_trgm_ops);
