import { createJournalEntry } from '@/services/accounting.service';
import prisma from '@/prisma/client';

interface JournalLineInput {
    accountId: string;
    debit?: number;
    credit?: number;
}

const KNOWN_ACCOUNTS = [{ id: 'acc-asset' }, { id: 'acc-liability' }];

const mockTx = {
    journalEntry: { create: jest.fn() },
    ledgerAccount: {
        update: jest.fn(),
        findMany: jest.fn(async ({ where }: any) => {
            const ids: string[] = where?.id?.in || [];
            return KNOWN_ACCOUNTS.filter((a) => ids.includes(a.id));
        }),
    },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
};

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        company: {
            findUnique: jest.fn().mockResolvedValue({ accountingLockDate: null }),
        },
        journalEntry: { create: jest.fn() },
        ledgerAccount: { update: jest.fn() },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
        $transaction: jest.fn((cb: any) => cb(mockTx)),
    },
}));

describe('AccountingService', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockTx.ledgerAccount.findMany.mockImplementation(async ({ where }: any) => {
            const ids: string[] = where?.id?.in || [];
            return KNOWN_ACCOUNTS.filter((a) => ids.includes(a.id));
        });
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ accountingLockDate: null });
    });

    describe('createJournalEntry', () => {
        const companyId = 'company-1';
        const date = new Date();
        const description = 'Test Entry';
        const reference = 'REF-001';

        it('should throw error if debits do not equal credits', async () => {
            const lines: JournalLineInput[] = [
                { accountId: 'acc-1', debit: 100, credit: 0 },
                { accountId: 'acc-2', debit: 0, credit: 50 },
            ];

            await expect(createJournalEntry(companyId, date, description, reference, lines))
                .rejects
                .toThrow('Unbalanced Journal Entry');
        });

        it('should create journal entry successfully when balanced', async () => {
            const lines: JournalLineInput[] = [
                { accountId: 'acc-asset', debit: 100, credit: 0 },
                { accountId: 'acc-liability', debit: 0, credit: 100 },
            ];

            const mockEntry = {
                id: 'entry-1',
                lines: [
                    { accountId: 'acc-asset', debit: 100, credit: 0, account: { id: 'acc-asset', type: 'asset' } },
                    { accountId: 'acc-liability', debit: 0, credit: 100, account: { id: 'acc-liability', type: 'liability' } }
                ]
            };

            (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(mockTx));
            mockTx.journalEntry.create.mockResolvedValue(mockEntry);

            await createJournalEntry(companyId, date, description, reference, lines, true);

            expect(prisma.$transaction).toHaveBeenCalled();
            expect(mockTx.journalEntry.create).toHaveBeenCalled();
            expect(mockTx.ledgerAccount.update).toHaveBeenCalledTimes(2);

            expect(mockTx.ledgerAccount.update).toHaveBeenCalledWith(expect.objectContaining({
                where: { id: 'acc-asset' },
                data: { balance: { increment: 100 } }
            }));

            expect(mockTx.ledgerAccount.update).toHaveBeenCalledWith(expect.objectContaining({
                where: { id: 'acc-liability' },
                data: { balance: { increment: 100 } }
            }));

            expect(mockTx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
                data: expect.objectContaining({
                    companyId,
                    module: 'ACCOUNTING',
                })
            }));
        });

        it('khaali reference NULL store hota hai taaki unique index do manual entries allow kare', async () => {
            const lines: JournalLineInput[] = [
                { accountId: 'acc-asset', debit: 100, credit: 0 },
                { accountId: 'acc-liability', debit: 0, credit: 100 },
            ];
            const mockEntry = {
                id: 'entry-empty-ref',
                lines: [
                    { accountId: 'acc-asset', debit: 100, credit: 0, account: { id: 'acc-asset', type: 'asset' } },
                    { accountId: 'acc-liability', debit: 0, credit: 100, account: { id: 'acc-liability', type: 'liability' } }
                ]
            };
            (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(mockTx));
            mockTx.journalEntry.create.mockResolvedValue(mockEntry);

            await createJournalEntry(companyId, date, description, '', lines, true);
            await createJournalEntry(companyId, date, description, '', lines, true);

            expect(mockTx.journalEntry.create).toHaveBeenCalledTimes(2);
            for (const call of mockTx.journalEntry.create.mock.calls) {
                expect(call[0].data.reference).toBeNull();
            }
        });

        it('should reject foreign account ids (accounts not in company)', async () => {
            const lines: JournalLineInput[] = [
                { accountId: 'acc-asset', debit: 100, credit: 0 },
                { accountId: 'acc-foreign', debit: 0, credit: 50 },
                { accountId: 'acc-liability', debit: 0, credit: 50 },
            ];

            (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(mockTx));
            mockTx.journalEntry.create.mockResolvedValue({ id: 'entry-foreign', lines: [] });

            await expect(createJournalEntry(companyId, date, description, reference, lines, true))
                .rejects
                .toThrow('One or more accounts are invalid for this company');
            expect(mockTx.journalEntry.create).not.toHaveBeenCalled();
        });

        it('should reject entries with fewer than 2 lines', async () => {
            const lines: JournalLineInput[] = [
                { accountId: 'acc-asset', debit: 100, credit: 100 },
            ];

            (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(mockTx));
            mockTx.journalEntry.create.mockResolvedValue({ id: 'entry-1line', lines: [] });

            await expect(createJournalEntry(companyId, date, description, reference, lines, false))
                .rejects
                .toThrow('Journal entry requires at least 2 lines');
        });

        it('should reject negative line amounts', async () => {
            const lines: JournalLineInput[] = [
                { accountId: 'acc-asset', debit: 150, credit: 0 },
                { accountId: 'acc-liability', debit: 0, credit: 100 },
                { accountId: 'acc-asset', debit: -50, credit: 0 },
            ];

            (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(mockTx));
            mockTx.journalEntry.create.mockResolvedValue({ id: 'entry-neg', lines: [] });

            await expect(createJournalEntry(companyId, date, description, reference, lines, false))
                .rejects
                .toThrow('Journal line amounts cannot be negative');
        });
    });
});
