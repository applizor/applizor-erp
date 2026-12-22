-- D7 payroll depth: loans/advances, salary revisions/arrears/bonus, FnF settlement, Form-16.
-- Additive only: seven new tables + indexes/FKs. One data fix (Loan EMI reserved label).

-- CreateTable
CREATE TABLE "EmployeeLoan" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "loanNumber" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'loan',
    "principal" DECIMAL(12,2) NOT NULL,
    "annualRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tenureMonths" INTEGER NOT NULL,
    "emiAmount" DECIMAL(12,2) NOT NULL,
    "outstandingPrincipal" DECIMAL(12,2) NOT NULL,
    "disbursedOn" DATE NOT NULL,
    "firstEmiMonth" INTEGER NOT NULL,
    "firstEmiYear" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reason" TEXT,
    "bankAccountId" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeLoan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoanInstallment" (
    "id" TEXT NOT NULL,
    "loanId" TEXT NOT NULL,
    "installmentNo" INTEGER NOT NULL,
    "dueMonth" INTEGER NOT NULL,
    "dueYear" INTEGER NOT NULL,
    "principalDue" DECIMAL(12,2) NOT NULL,
    "interestDue" DECIMAL(12,2) NOT NULL,
    "totalDue" DECIMAL(12,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "payrollId" TEXT,
    "paidAt" TIMESTAMP(3),

    CONSTRAINT "LoanInstallment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryRevision" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "effectiveDate" DATE NOT NULL,
    "previousCtc" DECIMAL(12,2),
    "newCtc" DECIMAL(12,2) NOT NULL,
    "previousMonthlyGross" DECIMAL(12,2) NOT NULL,
    "newMonthlyGross" DECIMAL(12,2) NOT NULL,
    "templateId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'applied',
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalaryRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Arrears" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "revisionId" TEXT,
    "month" INTEGER NOT NULL,
    "year" INTEGER NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "adjustedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "payrollId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Arrears_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeBonus" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'other',
    "amount" DECIMAL(12,2) NOT NULL,
    "month" INTEGER NOT NULL,
    "year" INTEGER NOT NULL,
    "reason" TEXT,
    "taxable" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "payrollId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeBonus_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FnFSettlement" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "exitDetailId" TEXT,
    "lastWorkingDay" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "gratuity" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "leaveEncashment" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "arrearsAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "bonusAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "otherEarnings" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "noticeRecovery" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "loanRecovery" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "tds" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "otherDeductions" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "grossPayable" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalDeductions" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "netPayable" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "lines" JSONB,
    "notes" TEXT,
    "journalEntryId" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FnFSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Form16Statement" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "financialYear" TEXT NOT NULL,
    "certificateNo" TEXT,
    "regime" TEXT NOT NULL DEFAULT 'new',
    "status" TEXT NOT NULL DEFAULT 'generated',
    "grossSalary" DECIMAL(12,2) NOT NULL,
    "totalTds" DECIMAL(12,2) NOT NULL,
    "totalTax" DECIMAL(12,2) NOT NULL,
    "partA" JSONB,
    "partB" JSONB,
    "generatedById" TEXT,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "issuedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Form16Statement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeLoan_companyId_loanNumber_key" ON "EmployeeLoan"("companyId", "loanNumber");

-- CreateIndex
CREATE INDEX "EmployeeLoan_companyId_status_idx" ON "EmployeeLoan"("companyId", "status");

-- CreateIndex
CREATE INDEX "EmployeeLoan_employeeId_status_idx" ON "EmployeeLoan"("employeeId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LoanInstallment_loanId_installmentNo_key" ON "LoanInstallment"("loanId", "installmentNo");

-- CreateIndex
CREATE INDEX "LoanInstallment_dueYear_dueMonth_status_idx" ON "LoanInstallment"("dueYear", "dueMonth", "status");

-- CreateIndex
CREATE INDEX "LoanInstallment_payrollId_idx" ON "LoanInstallment"("payrollId");

-- CreateIndex
CREATE INDEX "SalaryRevision_companyId_employeeId_effectiveDate_idx" ON "SalaryRevision"("companyId", "employeeId", "effectiveDate");

-- CreateIndex
CREATE UNIQUE INDEX "Arrears_revisionId_month_year_key" ON "Arrears"("revisionId", "month", "year");

-- CreateIndex
CREATE INDEX "Arrears_companyId_status_idx" ON "Arrears"("companyId", "status");

-- CreateIndex
CREATE INDEX "Arrears_employeeId_status_idx" ON "Arrears"("employeeId", "status");

-- CreateIndex
CREATE INDEX "EmployeeBonus_companyId_status_year_month_idx" ON "EmployeeBonus"("companyId", "status", "year", "month");

-- CreateIndex
CREATE INDEX "EmployeeBonus_employeeId_status_idx" ON "EmployeeBonus"("employeeId", "status");

-- CreateIndex
CREATE INDEX "FnFSettlement_companyId_status_idx" ON "FnFSettlement"("companyId", "status");

-- CreateIndex
CREATE INDEX "FnFSettlement_employeeId_idx" ON "FnFSettlement"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "Form16Statement_employeeId_financialYear_key" ON "Form16Statement"("employeeId", "financialYear");

-- CreateIndex
CREATE UNIQUE INDEX "Form16Statement_companyId_certificateNo_key" ON "Form16Statement"("companyId", "certificateNo");

-- CreateIndex
CREATE INDEX "Form16Statement_companyId_financialYear_idx" ON "Form16Statement"("companyId", "financialYear");

-- AddForeignKey
ALTER TABLE "EmployeeLoan" ADD CONSTRAINT "EmployeeLoan_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeLoan" ADD CONSTRAINT "EmployeeLoan_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanInstallment" ADD CONSTRAINT "LoanInstallment_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "EmployeeLoan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanInstallment" ADD CONSTRAINT "LoanInstallment_payrollId_fkey" FOREIGN KEY ("payrollId") REFERENCES "Payroll"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryRevision" ADD CONSTRAINT "SalaryRevision_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryRevision" ADD CONSTRAINT "SalaryRevision_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Arrears" ADD CONSTRAINT "Arrears_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Arrears" ADD CONSTRAINT "Arrears_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Arrears" ADD CONSTRAINT "Arrears_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "SalaryRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Arrears" ADD CONSTRAINT "Arrears_payrollId_fkey" FOREIGN KEY ("payrollId") REFERENCES "Payroll"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeBonus" ADD CONSTRAINT "EmployeeBonus_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeBonus" ADD CONSTRAINT "EmployeeBonus_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeBonus" ADD CONSTRAINT "EmployeeBonus_payrollId_fkey" FOREIGN KEY ("payrollId") REFERENCES "Payroll"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FnFSettlement" ADD CONSTRAINT "FnFSettlement_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FnFSettlement" ADD CONSTRAINT "FnFSettlement_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FnFSettlement" ADD CONSTRAINT "FnFSettlement_exitDetailId_fkey" FOREIGN KEY ("exitDetailId") REFERENCES "ExitDetail"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Form16Statement" ADD CONSTRAINT "Form16Statement_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Form16Statement" ADD CONSTRAINT "Form16Statement_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Data fix (spec §4.1 settlement): "Loan EMI" is reserved for automated loan deductions.
-- A pre-existing manual component with that exact name is renamed (not deleted) so it keeps working.
UPDATE "SalaryComponent" SET "name" = 'Loan EMI (Legacy)' WHERE "name" = 'Loan EMI';
