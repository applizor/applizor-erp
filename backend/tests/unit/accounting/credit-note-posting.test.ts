import prisma from '@/prisma/client';
import { getPostingAccount } from '@/services/posting-account.service';
import { postCreditNoteToLedger } from '@/services/accounting.service';

// D4: credit note GL posting - double-entry balance, tax account mapping,
// idempotency aur inconsistent totals ka rejection.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        company: { findUnique: jest.fn() }
    }
}));

jest.mock('@/services/posting-account.service', () => ({
    getPostingAccount: jest.fn(),
    POSTING_ROLES: {
        SALES: 'sales',
        DEBTOR: 'debtor',
        TAX_OUTPUT_CGST: 'tax_output_cgst',
        TAX_OUTPUT_SGST: 'tax_output_sgst',
        TAX_OUTPUT_IGST: 'tax_output_igst',
        TAX_OUTPUT_DEFAULT: 'tax_output_default'
    }
}));

const ACCOUNTS = [
    { id: 'acc-sales', type: 'income' },
    { id: 'acc-debtor', type: 'asset' },
    { id: 'acc-cgst', type: 'liability' },
    { id: 'acc-sgst', type: 'liability' },
    { id: 'acc-default-tax', type: 'liability' }
];

const mockTx = {
    creditNote: { findUnique: jest.fn() },
    journalEntry: { findUnique: jest.fn(), create: jest.fn() },
    ledgerAccount: { findMany: jest.fn(), update: jest.fn() },
    auditLog: { create: jest.fn() }
};

const creditNoteRow = (overrides: any = {}) => ({
    id: 'cn-1',
    companyId: 'comp-1',
    creditNoteNumber: 'CN-2026-00001',
    creditNoteDate: new Date('2026-06-15'),
    amount: 400,
    taxAmount: 100,
    totalAmount: 500,
    taxBreakup: [{ name: 'CGST', amount: 50 }, { name: 'SGST', amount: 50 }],
    journalEntryId: null,
    invoice: { client: { name: 'Acme' } },
    client: null,
    ...overrides
});

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ accountingLockDate: null });
    mockTx.ledgerAccount.findMany.mockImplementation(async ({ where }: any) => {
        const ids: string[] = where?.id?.in || [];
        return ACCOUNTS.filter(a => ids.includes(a.id));
    });
    mockTx.journalEntry.create.mockImplementation(async ({ data }: any) => ({
        id: 'je-1',
        ...data,
        lines: data.lines.create.map((line: any) => ({
            ...line,
            account: ACCOUNTS.find(a => a.id === line.accountId)
        }))
    }));
    mockTx.auditLog.create.mockResolvedValue({});
    (getPostingAccount as jest.Mock).mockImplementation(async (_companyId: string, role: string) => {
        const map: Record<string, string> = {
            sales: 'acc-sales',
            debtor: 'acc-debtor',
            tax_output_cgst: 'acc-cgst',
            tax_output_sgst: 'acc-sgst',
            tax_output_default: 'acc-default-tax'
        };
        return { id: map[role], type: ACCOUNTS.find(a => a.id === map[role])?.type };
    });
});

describe('postCreditNoteToLedger', () => {
    it('posts a balanced journal: Dr Sales + Dr GST, Cr Debtors', async () => {
        mockTx.creditNote.findUnique.mockResolvedValue(creditNoteRow());

        await postCreditNoteToLedger('cn-1', 'user-1', mockTx);

        expect(mockTx.journalEntry.create).toHaveBeenCalledTimes(1);
        const entry = mockTx.journalEntry.create.mock.calls[0][0].data;
        expect(entry.reference).toBe('CN-2026-00001');
        expect(entry.status).toBe('posted');

        const lines = entry.lines.create;
        const debitSum = lines.reduce((s: number, l: any) => s + Number(l.debit || 0), 0);
        const creditSum = lines.reduce((s: number, l: any) => s + Number(l.credit || 0), 0);
        expect(debitSum).toBe(500);
        expect(creditSum).toBe(500);

        expect(lines).toEqual(expect.arrayContaining([
            expect.objectContaining({ accountId: 'acc-sales', debit: 400 }),
            expect.objectContaining({ accountId: 'acc-cgst', debit: 50 }),
            expect.objectContaining({ accountId: 'acc-sgst', debit: 50 }),
            expect.objectContaining({ accountId: 'acc-debtor', credit: 500 })
        ]));
    });

    it('rejects inconsistent totals (amount + tax != total)', async () => {
        mockTx.creditNote.findUnique.mockResolvedValue(creditNoteRow({ totalAmount: 480 }));
        await expect(postCreditNoteToLedger('cn-1', 'user-1', mockTx)).rejects.toThrow('totals inconsistent');
        expect(mockTx.journalEntry.create).not.toHaveBeenCalled();
    });

    it('rejects non-positive amount', async () => {
        mockTx.creditNote.findUnique.mockResolvedValue(creditNoteRow({ amount: 0, taxAmount: 500, totalAmount: 500 }));
        await expect(postCreditNoteToLedger('cn-1', 'user-1', mockTx)).rejects.toThrow('Invalid credit note amount');
    });

    it('routes tax without a breakup to the default output tax account', async () => {
        mockTx.creditNote.findUnique.mockResolvedValue(creditNoteRow({ taxBreakup: null }));

        await postCreditNoteToLedger('cn-1', 'user-1', mockTx);

        const lines = mockTx.journalEntry.create.mock.calls[0][0].data.lines.create;
        expect(lines).toEqual(expect.arrayContaining([
            expect.objectContaining({ accountId: 'acc-default-tax', debit: 100 })
        ]));
    });

    it('is idempotent when the journal is already linked', async () => {
        mockTx.creditNote.findUnique.mockResolvedValue(creditNoteRow({ journalEntryId: 'je-existing' }));
        mockTx.journalEntry.findUnique.mockResolvedValue({ id: 'je-existing' });

        const result = await postCreditNoteToLedger('cn-1', 'user-1', mockTx);

        expect(result).toEqual({ id: 'je-existing' });
        expect(mockTx.journalEntry.create).not.toHaveBeenCalled();
    });

    it('rejects a tax breakup that exceeds the tax amount', async () => {
        mockTx.creditNote.findUnique.mockResolvedValue(creditNoteRow({
            taxAmount: 50,
            totalAmount: 450,
            taxBreakup: [{ name: 'CGST', amount: 50 }, { name: 'SGST', amount: 50 }]
        }));
        await expect(postCreditNoteToLedger('cn-1', 'user-1', mockTx)).rejects.toThrow('exceeds tax amount');
    });
});
