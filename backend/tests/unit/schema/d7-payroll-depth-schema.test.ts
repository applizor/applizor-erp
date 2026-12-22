import fs from 'fs';
import path from 'path';

// D7-T04: schema + migration artifact guard (no DB required).
const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
const migrationDir = path.join(process.cwd(), 'prisma/migrations/20261220090000_payroll_depth_d7');
const migration = fs.readFileSync(path.join(migrationDir, 'migration.sql'), 'utf8');

function modelBlock(name: string): string {
    const match = schema.match(new RegExp(`model ${name} \\{[\\s\\S]*?\\n\\}`));
    return match ? match[0] : '';
}

const D7_MODELS = [
    'EmployeeLoan',
    'LoanInstallment',
    'SalaryRevision',
    'Arrears',
    'EmployeeBonus',
    'FnFSettlement',
    'Form16Statement',
];

describe('D7-T04: payroll depth schema + migration 20261220090000_payroll_depth_d7', () => {
    it('defines all seven D7 models', () => {
        for (const model of D7_MODELS) {
            expect(schema).toMatch(new RegExp(`model ${model} \\{`));
            expect(modelBlock(model)).not.toBe('');
        }
    });

    it('EmployeeLoan matches spec §3.1 (money decimals, date, defaults, indexes, relations)', () => {
        const block = modelBlock('EmployeeLoan');
        expect(block).toMatch(/companyId\s+String/);
        expect(block).toMatch(/employeeId\s+String/);
        expect(block).toMatch(/loanNumber\s+String/);
        expect(block).toMatch(/type\s+String\s+@default\("loan"\)/);
        expect(block).toMatch(/principal\s+Decimal\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/annualRate\s+Decimal\s+@default\(0\)\s+@db\.Decimal\(5, 2\)/);
        expect(block).toMatch(/tenureMonths\s+Int/);
        expect(block).toMatch(/emiAmount\s+Decimal\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/outstandingPrincipal\s+Decimal\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/disbursedOn\s+DateTime\s+@db\.Date/);
        expect(block).toMatch(/firstEmiMonth\s+Int/);
        expect(block).toMatch(/firstEmiYear\s+Int/);
        expect(block).toMatch(/status\s+String\s+@default\("pending"\)/);
        expect(block).toMatch(/company\s+Company\s+@relation\(fields: \[companyId\], references: \[id\], onDelete: Cascade\)/);
        expect(block).toMatch(/employee\s+Employee\s+@relation\(fields: \[employeeId\], references: \[id\], onDelete: Cascade\)/);
        expect(block).toMatch(/installments\s+LoanInstallment\[\]/);
        expect(block).toMatch(/@@unique\(\[companyId, loanNumber\]\)/);
        expect(block).toMatch(/@@index\(\[companyId, status\]\)/);
        expect(block).toMatch(/@@index\(\[employeeId, status\]\)/);
    });

    it('LoanInstallment matches spec §3.1 (unique per loan+no, due index, payroll SetNull)', () => {
        const block = modelBlock('LoanInstallment');
        expect(block).toMatch(/installmentNo\s+Int/);
        expect(block).toMatch(/dueMonth\s+Int/);
        expect(block).toMatch(/dueYear\s+Int/);
        expect(block).toMatch(/principalDue\s+Decimal\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/interestDue\s+Decimal\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/totalDue\s+Decimal\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/status\s+String\s+@default\("pending"\)/);
        expect(block).toMatch(/payrollId\s+String\?/);
        expect(block).toMatch(/loan\s+EmployeeLoan\s+@relation\(fields: \[loanId\], references: \[id\], onDelete: Cascade\)/);
        expect(block).toMatch(/payroll\s+Payroll\?\s+@relation\(fields: \[payrollId\], references: \[id\], onDelete: SetNull\)/);
        expect(block).toMatch(/@@unique\(\[loanId, installmentNo\]\)/);
        expect(block).toMatch(/@@index\(\[dueYear, dueMonth, status\]\)/);
        expect(block).toMatch(/@@index\(\[payrollId\]\)/);
    });

    it('SalaryRevision matches spec §3.2 (effective date, CTC snapshot, index, arrears relation)', () => {
        const block = modelBlock('SalaryRevision');
        expect(block).toMatch(/effectiveDate\s+DateTime\s+@db\.Date/);
        expect(block).toMatch(/previousCtc\s+Decimal\?\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/newCtc\s+Decimal\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/previousMonthlyGross\s+Decimal\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/newMonthlyGross\s+Decimal\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/status\s+String\s+@default\("applied"\)/);
        expect(block).toMatch(/arrears\s+Arrears\[\]/);
        expect(block).toMatch(/@@index\(\[companyId, employeeId, effectiveDate\]\)/);
    });

    it('Arrears matches spec §3.2 (signed amount, adjustedAmount, unique revision period)', () => {
        const block = modelBlock('Arrears');
        expect(block).toMatch(/amount\s+Decimal\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/adjustedAmount\s+Decimal\s+@default\(0\)\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/status\s+String\s+@default\("pending"\)/);
        expect(block).toMatch(/revision\s+SalaryRevision\?\s+@relation\(fields: \[revisionId\], references: \[id\], onDelete: SetNull\)/);
        expect(block).toMatch(/payroll\s+Payroll\?\s+@relation\(fields: \[payrollId\], references: \[id\], onDelete: SetNull\)/);
        expect(block).toMatch(/@@unique\(\[revisionId, month, year\]\)/);
        expect(block).toMatch(/@@index\(\[companyId, status\]\)/);
        expect(block).toMatch(/@@index\(\[employeeId, status\]\)/);
    });

    it('EmployeeBonus matches spec §3.2 (taxable default true, period index)', () => {
        const block = modelBlock('EmployeeBonus');
        expect(block).toMatch(/type\s+String\s+@default\("other"\)/);
        expect(block).toMatch(/amount\s+Decimal\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/taxable\s+Boolean\s+@default\(true\)/);
        expect(block).toMatch(/status\s+String\s+@default\("pending"\)/);
        expect(block).toMatch(/@@index\(\[companyId, status, year, month\]\)/);
        expect(block).toMatch(/@@index\(\[employeeId, status\]\)/);
    });

    it('FnFSettlement matches spec §3.3 (money lines default 0, JSON snapshot, exit SetNull)', () => {
        const block = modelBlock('FnFSettlement');
        expect(block).toMatch(/lastWorkingDay\s+DateTime\s+@db\.Date/);
        expect(block).toMatch(/status\s+String\s+@default\("draft"\)/);
        for (const field of [
            'gratuity',
            'leaveEncashment',
            'arrearsAmount',
            'bonusAmount',
            'otherEarnings',
            'noticeRecovery',
            'loanRecovery',
            'tds',
            'otherDeductions',
            'grossPayable',
            'totalDeductions',
            'netPayable',
        ]) {
            expect(block).toMatch(new RegExp(`${field}\\s+Decimal\\s+@default\\(0\\)\\s+@db\\.Decimal\\(12, 2\\)`));
        }
        expect(block).toMatch(/lines\s+Json\?/);
        expect(block).toMatch(/exitDetail\s+ExitDetail\?\s+@relation\(fields: \[exitDetailId\], references: \[id\], onDelete: SetNull\)/);
        expect(block).toMatch(/@@index\(\[companyId, status\]\)/);
        expect(block).toMatch(/@@index\(\[employeeId\]\)/);
    });

    it('Form16Statement matches spec §3.3 (unique employee+FY, unique certificate, FY index)', () => {
        const block = modelBlock('Form16Statement');
        expect(block).toMatch(/financialYear\s+String/);
        expect(block).toMatch(/certificateNo\s+String\?/);
        expect(block).toMatch(/regime\s+String\s+@default\("new"\)/);
        expect(block).toMatch(/status\s+String\s+@default\("generated"\)/);
        expect(block).toMatch(/grossSalary\s+Decimal\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/totalTds\s+Decimal\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/totalTax\s+Decimal\s+@db\.Decimal\(12, 2\)/);
        expect(block).toMatch(/partA\s+Json\?/);
        expect(block).toMatch(/partB\s+Json\?/);
        expect(block).toMatch(/@@unique\(\[employeeId, financialYear\]\)/);
        expect(block).toMatch(/@@unique\(\[companyId, certificateNo\]\)/);
        expect(block).toMatch(/@@index\(\[companyId, financialYear\]\)/);
    });

    it('back-relations are declared on Company, Employee, Payroll and ExitDetail (§3.4)', () => {
        const backRelations = [
            'employeeLoans\\s+EmployeeLoan\\[\\]',
            'salaryRevisions\\s+SalaryRevision\\[\\]',
            'arrears\\s+Arrears\\[\\]',
            'employeeBonuses\\s+EmployeeBonus\\[\\]',
            'fnfSettlements\\s+FnFSettlement\\[\\]',
            'form16Statements\\s+Form16Statement\\[\\]',
        ];
        for (const relation of backRelations) {
            expect(modelBlock('Company')).toMatch(new RegExp(relation));
            expect(modelBlock('Employee')).toMatch(new RegExp(relation));
        }
        expect(modelBlock('Payroll')).toMatch(/loanInstallments\s+LoanInstallment\[\]/);
        expect(modelBlock('Payroll')).toMatch(/arrears\s+Arrears\[\]/);
        expect(modelBlock('Payroll')).toMatch(/bonuses\s+EmployeeBonus\[\]/);
        expect(modelBlock('ExitDetail')).toMatch(/fnfSettlements\s+FnFSettlement\[\]/);
    });

    it('migration creates all seven tables with indexes and foreign keys', () => {
        for (const model of D7_MODELS) {
            expect(migration).toContain(`CREATE TABLE "${model}"`);
            expect(migration).toContain(`CONSTRAINT "${model}_pkey" PRIMARY KEY ("id")`);
        }
        expect(migration).toContain('CREATE UNIQUE INDEX "EmployeeLoan_companyId_loanNumber_key" ON "EmployeeLoan"("companyId", "loanNumber")');
        expect(migration).toContain('CREATE INDEX "LoanInstallment_dueYear_dueMonth_status_idx"');
        expect(migration).toContain('CREATE UNIQUE INDEX "Arrears_revisionId_month_year_key"');
        expect(migration).toContain('CREATE UNIQUE INDEX "Form16Statement_employeeId_financialYear_key"');
        expect(migration).toContain('CONSTRAINT "EmployeeLoan_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE');
        expect(migration).toContain('CONSTRAINT "LoanInstallment_payrollId_fkey" FOREIGN KEY ("payrollId") REFERENCES "Payroll"("id") ON DELETE SET NULL');
        expect(migration).toContain('CONSTRAINT "Arrears_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "SalaryRevision"("id") ON DELETE SET NULL');
        expect(migration).toContain('CONSTRAINT "FnFSettlement_exitDetailId_fkey" FOREIGN KEY ("exitDetailId") REFERENCES "ExitDetail"("id") ON DELETE SET NULL');
        expect(migration).toContain('CONSTRAINT "Form16Statement_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE');
    });

    it('migration is additive and renames an existing SalaryComponent named exactly "Loan EMI"', () => {
        expect(migration).toContain(`UPDATE "SalaryComponent" SET "name" = 'Loan EMI (Legacy)' WHERE "name" = 'Loan EMI';`);
        // No existing table is altered or dropped by this migration.
        expect(migration).not.toMatch(/ALTER TABLE "(?!EmployeeLoan|LoanInstallment|SalaryRevision|Arrears|EmployeeBonus|FnFSettlement|Form16Statement")/);
        expect(migration).not.toMatch(/DROP TABLE|DROP INDEX|DROP CONSTRAINT/);
    });
});
