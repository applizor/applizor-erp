import { postInvoiceToLedger } from '@/services/accounting.service';

// B2b-1 items 1/2: the ledger plug must be exactly the invoice discount.
// A residual that does not match invoice.discount is a billing error and must
// throw instead of silently becoming a Discount Allowed expense.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        company: { findUnique: jest.fn().mockResolvedValue({ accountingLockDate: null }) },
    },
}));

const invoice = (overrides: any = {}) => ({
    id: 'inv-1',
    companyId: 'comp-1',
    invoiceNumber: 'INV-2026-00001',
    status: 'sent',
    invoiceDate: new Date('2026-12-12'),
    subtotal: 84.75,
    tax: 15.25,
    total: 100,
    discount: 0,
    client: { name: 'Client' },
    items: [{
        appliedTaxes: [
            { name: 'CGST 9', amount: 7.63 },
            { name: 'SGST 9', amount: 7.62 },
        ],
    }],
    ...overrides,
});

const buildTx = (inv: any) => ({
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

describe('B2b-1 invoice ledger posting integrity', () => {
    it('inclusive invoice (84.75 + 15.25 = 100) ka plug 0 hai, koi Discount line nahi', async () => {
        const tx = buildTx(invoice());

        await postInvoiceToLedger('inv-1', 'comp-1', tx);

        const lines = tx.journalEntry.create.mock.calls[0][0].data.lines.create;
        expect(lines.some((l: any) => l.accountId === 'acc-5201')).toBe(false);
        const debit = lines.reduce((s: number, l: any) => s + Number(l.debit || 0), 0);
        const credit = lines.reduce((s: number, l: any) => s + Number(l.credit || 0), 0);
        expect(debit).toBeCloseTo(credit, 2);
        expect(debit).toBeCloseTo(100, 2);
    });

    it('mismatched total par posting throw karti hai (silent discount nahi)', async () => {
        const tx = buildTx(invoice({ total: 95 }));

        await expect(postInvoiceToLedger('inv-1', 'comp-1', tx))
            .rejects.toThrow(/Invoice totals inconsistent/);
        expect(tx.journalEntry.create).not.toHaveBeenCalled();
    });

    it('consistent discount par Discount line invoice.discount ke barabar hoti hai', async () => {
        const tx = buildTx(invoice({
            subtotal: 100,
            total: 113,
            discount: 5,
            items: [{ appliedTaxes: [{ name: 'CGST 9', amount: 9 }, { name: 'SGST 9', amount: 9 }] }],
        }));

        await postInvoiceToLedger('inv-1', 'comp-1', tx);

        const lines = tx.journalEntry.create.mock.calls[0][0].data.lines.create;
        const discountLine = lines.find((l: any) => l.accountId === 'acc-5201');
        expect(discountLine).toBeDefined();
        expect(Number(discountLine.debit)).toBeCloseTo(5, 2);
        const debit = lines.reduce((s: number, l: any) => s + Number(l.debit || 0), 0);
        const credit = lines.reduce((s: number, l: any) => s + Number(l.credit || 0), 0);
        expect(debit).toBeCloseTo(credit, 2);
    });

    it('discount mismatch par bhi throw (plug masking nahi)', async () => {
        const tx = buildTx(invoice({
            subtotal: 100,
            total: 113,
            discount: 3,
            items: [{ appliedTaxes: [{ name: 'CGST 9', amount: 9 }, { name: 'SGST 9', amount: 9 }] }],
        }));

        await expect(postInvoiceToLedger('inv-1', 'comp-1', tx))
            .rejects.toThrow(/Invoice totals inconsistent/);
        expect(tx.journalEntry.create).not.toHaveBeenCalled();
    });
});
