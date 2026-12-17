import fs from 'fs';
import path from 'path';

// PM-5a item 1: schema + migration artifact guard (no DB required).
const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
const seed = fs.readFileSync(path.join(process.cwd(), 'prisma/seed.ts'), 'utf8');
const migrationPath = path.join(
    process.cwd(),
    'prisma/migrations/20261217000000_salary_component_statutory_code/migration.sql'
);
const migration = fs.existsSync(migrationPath) ? fs.readFileSync(migrationPath, 'utf8') : '';

describe('PM-5a item 1: SalaryComponent.statutoryCode schema + migration', () => {
    it('SalaryComponent model me statutoryCode String? hai', () => {
        expect(schema).toMatch(/model SalaryComponent \{[\s\S]*?statutoryCode\s+String\?/);
    });

    it('migration SalaryComponent.statutoryCode column add karti hai', () => {
        expect(migration).toContain('ALTER TABLE "SalaryComponent" ADD COLUMN "statutoryCode" TEXT');
    });

    it('seed default components statutory codes map karta hai', () => {
        expect(seed).toMatch(/name: 'Provident Fund Deduction'[^}]*statutoryCode: 'pf'/);
        expect(seed).toMatch(/name: 'Employee State Insurance'[^}]*statutoryCode: 'esi'/);
        expect(seed).toMatch(/name: 'Professional Tax'[^}]*statutoryCode: 'pt'/);
        // Basic/HRA/Special Allowance statutory nahi hain (null/omitted).
        expect(seed).not.toMatch(/name: 'Basic Salary'[^}]*statutoryCode: '(pf|esi|pt|tds)'/);
    });
});
