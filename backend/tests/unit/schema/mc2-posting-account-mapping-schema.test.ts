import fs from 'fs';
import path from 'path';

// MC-2 item 1/5: schema + backfill migration artifact guard (no DB required).
const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
const migration = fs.readFileSync(
    path.join(
        process.cwd(),
        'prisma/migrations/20261214170000_multicountry_posting_account_mapping/migration.sql'
    ),
    'utf8'
);
const repointMigration = fs.readFileSync(
    path.join(
        process.cwd(),
        'prisma/migrations/20261214180000_multicountry_posting_salary_payable_repoint/migration.sql'
    ),
    'utf8'
);

describe('MC-2 posting account mapping schema + migration', () => {
    it('PostingAccountMapping model company/ledger FKs, unique aur index ke saath schema me hai', () => {
        expect(schema).toMatch(/model PostingAccountMapping \{/);
        expect(schema).toMatch(/company\s+Company\s+@relation\(fields: \[companyId\], references: \[id\], onDelete: Cascade\)/);
        expect(schema).toMatch(/ledgerAccount\s+LedgerAccount\s+@relation\(fields: \[ledgerAccountId\], references: \[id\], onDelete: Cascade\)/);
        expect(schema).toMatch(/@@unique\(\[companyId, role\]\)/);
        expect(schema).toMatch(/@@index\(\[companyId\]\)/);
    });

    it('CoaTemplateEntry.role optional schema me hai', () => {
        expect(schema).toMatch(/model CoaTemplateEntry \{[\s\S]*?role\s+String\?/);
    });

    it('migration table, indexes, FKs aur role column banati hai', () => {
        expect(migration).toContain('CREATE TABLE "PostingAccountMapping"');
        expect(migration).toContain('CREATE UNIQUE INDEX "PostingAccountMapping_companyId_role_key"');
        expect(migration).toContain('CREATE INDEX "PostingAccountMapping_companyId_idx"');
        expect(migration).toContain('PostingAccountMapping_companyId_fkey');
        expect(migration).toContain('PostingAccountMapping_ledgerAccountId_fkey');
        expect(migration).toContain('ALTER TABLE "coa_template_entries" ADD COLUMN "role" TEXT');
    });

    it('backfill sirf existing accounts par chalta hai aur standard code→role pairs map karta hai', () => {
        // Sirf wahi rows jahan LedgerAccount code exist kare.
        expect(migration).toMatch(/JOIN "LedgerAccount"/);
        expect(migration).toMatch(/ON CONFLICT \("companyId", "role"\) DO NOTHING/);

        const pairs = [...migration.matchAll(/\('(\d{4})',\s*'([a-z_]+)',\s*\d+\)/g)]
            .map((m) => `${m[1]}->${m[2]}`);

        const expected = [
            '1000->cash',
            '1001->bank',
            '1200->debtor',
            '2000->creditor',
            '2100->salary_payable',
            '2430->salary_payable',
            '2200->tax_output_cgst',
            '2201->tax_output_sgst',
            '2202->tax_output_igst',
            '2203->tds_payable',
            '2300->tds_payable',
            '2400->pf_payable',
            '2410->esi_payable',
            '2420->pt_payable',
            '1300->tax_input_cgst',
            '1301->tax_input_sgst',
            '1302->tax_input_igst',
            '4000->sales',
            '4100->service_income',
            '5000->salary_expense',
            '5010->employer_statutory_expense',
            '5201->discount_allowed',
        ];
        for (const pair of expected) {
            expect(pairs).toContain(pair);
        }
    });

    it('same role ke do codes par priority deterministically jeetta hai (2300 > 2203, 2430 > 2100)', () => {
        // DISTINCT ON (...) ORDER BY priority se pehle row select hoti hai.
        expect(migration).toMatch(/DISTINCT ON/);
        expect(migration).toMatch(/ORDER BY[^;]*priority/);
        const tds2300 = migration.match(/\('2300', 'tds_payable', (\d+)\)/);
        const tds2203 = migration.match(/\('2203', 'tds_payable', (\d+)\)/);
        expect(Number(tds2300![1])).toBeLessThan(Number(tds2203![1]));
        const salary2430 = migration.match(/\('2430', 'salary_payable', (\d+)\)/);
        const salary2100 = migration.match(/\('2100', 'salary_payable', (\d+)\)/);
        expect(Number(salary2430![1])).toBeLessThan(Number(salary2100![1]));
    });

    it('follow-up data migration salary_payable ko existing 2430 par repoint karti hai', () => {
        expect(repointMigration).toMatch(/UPDATE "PostingAccountMapping"/);
        expect(repointMigration).toMatch(/'salary_payable'/);
        expect(repointMigration).toMatch(/'2430'/);
        // Sirf jahan 2430 account exist karta hai (JOIN/EXISTS), warna chhodo.
        expect(repointMigration).toMatch(/FROM "LedgerAccount"/);
        expect(repointMigration).toMatch(/"code" = '2430'/);
    });
});
