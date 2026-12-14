-- Composite indexes for the hot tenant-scoped query patterns (audit perf #7).
-- Keep names in Prisma's default {table}_{columns}_idx format so future
-- `prisma migrate dev` runs do not detect drift.

-- Invoice: tenant slices, client drill-down, date ranges, overdue reminders.
CREATE INDEX "Invoice_companyId_status_idx" ON "Invoice"("companyId", "status");
CREATE INDEX "Invoice_companyId_clientId_idx" ON "Invoice"("companyId", "clientId");
CREATE INDEX "Invoice_companyId_invoiceDate_idx" ON "Invoice"("companyId", "invoiceDate");
CREATE INDEX "Invoice_status_dueDate_idx" ON "Invoice"("status", "dueDate");

-- Task: project boards, per-assignee lists, stuck-task sweep (status + updatedAt).
CREATE INDEX "Task_projectId_status_idx" ON "Task"("projectId", "status");
CREATE INDEX "Task_projectId_assignedToId_idx" ON "Task"("projectId", "assignedToId");
CREATE INDEX "Task_status_updatedAt_idx" ON "Task"("status", "updatedAt");

-- Employee: department/position filters, probation confirmation sweep.
CREATE INDEX "Employee_departmentId_idx" ON "Employee"("departmentId");
CREATE INDEX "Employee_positionId_idx" ON "Employee"("positionId");
CREATE INDEX "Employee_probationEndDate_probationProcessed_idx" ON "Employee"("probationEndDate", "probationProcessed");

-- AuditLog / Notification: tenant ledgers and per-user feeds ordered by time.
CREATE INDEX "AuditLog_companyId_createdAt_idx" ON "AuditLog"("companyId", "createdAt");
CREATE INDEX "notifications_userId_createdAt_idx" ON "notifications"("userId", "createdAt");

-- EmailLog: outbox sweep (status + attempts), tenant email history by time.
CREATE INDEX "email_logs_status_attempts_idx" ON "email_logs"("status", "attempts");
CREATE INDEX "email_logs_companyId_sentAt_idx" ON "email_logs"("companyId", "sentAt");

-- Quotation: reminder sweep and expiry sweep.
CREATE INDEX "Quotation_status_nextReminderAt_idx" ON "Quotation"("status", "nextReminderAt");
CREATE INDEX "Quotation_status_validUntil_idx" ON "Quotation"("status", "validUntil");

-- Contract: signature reminder sweep.
CREATE INDEX "Contract_status_sentAt_idx" ON "Contract"("status", "sentAt");

-- Document: reverse lookups from task / invoice.
CREATE INDEX "Document_taskId_idx" ON "Document"("taskId");
CREATE INDEX "Document_invoiceId_idx" ON "Document"("invoiceId");
