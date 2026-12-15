import { postInvoiceToLedger } from '@/services/accounting.service';

// MC-2: invoice tax posting hardcoded CGST/SGST/IGST accounts ki jagah role mapping se.
// US template company: VAT -> tax_output_default (Sales Tax Payable), IN CGST account nahi.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        company: { findUnique: jest.fn().mockResolvedValue({ accountingLockDate: null }) },
    },
}));

const invoice = (overrides: any = {}) => ({
    id: 'inv-1',
    companyId: 'comp-us',
    invoiceNumber: 'INV-2026-00001',
    status: 'sent',
    invoiceDate: new Date('2026-12-14'),
    subtotal: 95,
    tax: 5,
    total: 100,
    discount: 0,
    client: { name: 'Client' },
    items: [{ appliedTaxes: [{ name: 'VAT 5', amount: 5 }] }],
    ...overrides,
});

const buildTx = (inv: any, mappings: Record<string, any> = {}) => ({
    invoice: { findFirst: jest.fn().mockResolvedValue(inv) },
    journalEntry: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({
            id: 'je-1',
            lines: data.lines.create.map((l: any) => ({
                ...l,
                account: { id: l.accountId, type: 'asset' },
            })),
        })),
    },
    postingAccountMapping: {
        findUnique: jest.fn().mockImplementation(async ({ where }: any) => {
            const role = where.companyId_role.role;
            return mappings[role]
                ? { id: `map-${role}`, companyId: where.companyId_role.companyId, role, ledgerAccount: mappings[role] }
                : null;
        }),
    },
    ledgerAccount: {
        upsert: jest.fn().mockImplementation(async ({ create }: any) => ({
            id: `acc-${create.code}`,
            code: create.code,
            type: create.type,
        })),
        findMany: jest.fn().mockImplementation(async ({ where }: any) =>
            where.id.in.map((id: string) => ({ id, type: 'asset' }))),
        update: jest.fn(),
    },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
});

const postedLines = (tx: any) => tx.journalEntry.create.mock.calls[0][0].data.lines.create;

describe('MC-2 invoice posting role mapping', () => {
    it('US template: VAT tax_output_default par jata hai, CGST account par nahi', async () => {
        const tx = buildTx(invoice(), {
            tax_output_default: { id: 'acc-us-sales-tax', code: '2200', type: 'liability' },
            tax_output_cgst: { id: 'acc-in-output-cgst', code: '2200', type: 'liability' },
        });

        await postInvoiceToLedger('inv-1', 'comp-us', tx);

        const lines = postedLines(tx);
        expect(lines.some((l: any) => l.accountId === 'acc-us-sales-tax')).toBe(true);
        expect(lines.some((l: any) => l.accountId === 'acc-in-output-cgst')).toBe(false);
    });

    it('CGST/SGST naam specific roles par jate hain', async () => {
        const tx = buildTx(invoice({
            subtotal: 84.75,
            total: 100,
            items: [{ appliedTaxes: [
                { name: 'CGST 9', amount: 7.63 },
                { name: 'SGST 9', amount: 7.62 },
            ] }],
        }), {
            tax_output_cgst: { id: 'acc-cgst', code: '2200', type: 'liability' },
            tax_output_sgst: { id: 'acc-sgst', code: '2201', type: 'liability' },
        });

        await postInvoiceToLedger('inv-1', 'comp-in', tx);

        const lines = postedLines(tx);
        expect(lines.find((l: any) => l.accountId === 'acc-cgst').credit).toBeCloseTo(7.63, 2);
        expect(lines.find((l: any) => l.accountId === 'acc-sgst').credit).toBeCloseTo(7.62, 2);
    });

    it('unknown tax naam (Service Tax) tax_output_default par jata hai', async () => {
        const tx = buildTx(invoice({
            items: [{ appliedTaxes: [{ name: 'Service Tax 5', amount: 5 }] }],
        }), {
            tax_output_default: { id: 'acc-default-tax', code: '2200', type: 'liability' },
        });

        await postInvoiceToLedger('inv-1', 'comp-us', tx);

        const lines = postedLines(tx);
        expect(lines.some((l: any) => l.accountId === 'acc-default-tax')).toBe(true);
    });

    it('debtor/sales/discount roles se resolve hote hain', async () => {
        const tx = buildTx(invoice({
            subtotal: 100,
            total: 108,
            discount: 5,
            items: [{ appliedTaxes: [{ name: 'VAT 13', amount: 13 }] }],
        }), {
            debtor: { id: 'acc-us-ar', code: '1010', type: 'asset' },
            sales: { id: 'acc-us-revenue', code: '4000', type: 'income' },
            discount_allowed: { id: 'acc-us-discount', code: '5900', type: 'expense' },
            tax_output_default: { id: 'acc-us-vat', code: '2200', type: 'liability' },
        });

        await postInvoiceToLedger('inv-1', 'comp-us', tx);

        const lines = postedLines(tx);
        expect(lines.find((l: any) => l.accountId === 'acc-us-ar').debit).toBeCloseTo(108, 2);
        expect(lines.find((l: any) => l.accountId === 'acc-us-revenue').credit).toBeCloseTo(100, 2);
        expect(lines.find((l: any) => l.accountId === 'acc-us-discount').debit).toBeCloseTo(5, 2);
    });
});
