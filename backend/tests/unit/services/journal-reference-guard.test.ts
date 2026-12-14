import { updateJournalEntry } from '@/services/accounting.service';
import prisma from '@/prisma/client';

const mockTx = {
    journalEntry: {
        findFirst: jest.fn(),
        update: jest.fn(),
    },
    journalEntryLine: { deleteMany: jest.fn() },
    ledgerAccount: {
        findMany: jest.fn(),
        update: jest.fn(),
    },
    auditLog: { create: jest.fn() },
};

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        company: { findUnique: jest.fn() },
        $transaction: jest.fn(),
    },
}));

const baseEntry = {
    id: 'entry-1',
    companyId: 'company-1',
    date: new Date('2026-01-15'),
    description: 'Manual entry',
    reference: 'REF-001',
    status: 'draft',
    lines: [],
};

const entryData = (reference: string) => ({
    date: new Date('2026-01-15'),
    description: 'Manual entry',
    reference,
    lines: [
        { accountId: 'acc-asset', debit: 100 },
        { accountId: 'acc-liability', credit: 100 },
    ],
});

describe('updateJournalEntry reference guard', () => {
    beforeEach(() => {
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(mockTx));
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ accountingLockDate: null });

        mockTx.journalEntry.findFirst.mockResolvedValue(baseEntry);
        mockTx.journalEntry.update.mockResolvedValue({ ...baseEntry, lines: [] });
        mockTx.journalEntryLine.deleteMany.mockResolvedValue({ count: 0 });
        mockTx.ledgerAccount.findMany.mockResolvedValue([
            { id: 'acc-asset', type: 'asset' },
            { id: 'acc-liability', type: 'liability' },
        ]);
        mockTx.ledgerAccount.update.mockResolvedValue({});
        mockTx.auditLog.create.mockResolvedValue({});
    });

    it('rejects changing a manual entry reference to a system-generated reference', async () => {
        await expect(
            updateJournalEntry('entry-1', 'company-1', entryData('INV-2026-00001'), 'user-1')
        ).rejects.toThrow('Cannot change reference to a system-generated reference');

        expect(mockTx.journalEntry.update).not.toHaveBeenCalled();
    });

    it('allows keeping the same (non system) reference', async () => {
        await updateJournalEntry('entry-1', 'company-1', entryData('REF-001'), 'user-1');

        expect(mockTx.journalEntry.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: 'entry-1' },
                data: expect.objectContaining({ reference: 'REF-001' }),
            })
        );
    });
});
