import prisma from '@/prisma/client';
import { postSubscriptionRevenueToPlatform } from '@/services/platform-accounting.service';
import { createJournalEntry, ensureAccount } from '@/services/accounting.service';
import { CurrencyService } from '@/services/currency.service';
import { runWithoutCompanyContext } from '@/utils/context';

// PM-6 item 6: platform subscription revenue idempotent (unique reference) +
// plan currency se platform company currency me convert before posting.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        company: { findFirst: jest.fn() },
        journalEntry: { findFirst: jest.fn() },
    },
}));
jest.mock('@/utils/context', () => ({
    runWithoutCompanyContext: jest.fn(async (fn: any) => fn()),
}));
jest.mock('@/services/accounting.service', () => ({
    createJournalEntry: jest.fn(),
    ensureAccount: jest.fn(),
    getJournalEntries: jest.fn(),
    getProfitAndLoss: jest.fn(),
    getTrialBalance: jest.fn(),
}));
jest.mock('@/services/currency.service', () => ({
    CurrencyService: { convert: jest.fn() },
}));

const input = {
    tenantCompanyId: 'tenant-1',
    tenantName: 'Acme',
    amount: 100,
    currency: 'USD',
    gateway: 'cashfree',
    orderId: 'order-1',
    planName: 'Pro',
    planCode: 'pro_monthly',
};

const p2002 = () => Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });

beforeEach(() => {
    (runWithoutCompanyContext as jest.Mock).mockImplementation(async (fn: any) => fn());
    (prisma.company.findFirst as jest.Mock).mockResolvedValue({
        id: 'platform-1',
        name: 'Applizor Platform',
        currency: 'INR',
        isPlatform: true,
    });
    (prisma.journalEntry.findFirst as jest.Mock).mockResolvedValue(null);
    (ensureAccount as jest.Mock).mockImplementation(async (_companyId: string, code: string) => ({ id: `acc-${code}` }));
    (CurrencyService.convert as jest.Mock).mockResolvedValue({ convertedAmount: 8300, rate: 83 });
    (createJournalEntry as jest.Mock).mockResolvedValue({ id: 'je-1', reference: 'SUB-order-1' });
});

describe('postSubscriptionRevenueToPlatform', () => {
    it('amount ko plan currency se platform company currency me convert karke post karta hai', async () => {
        const result = await postSubscriptionRevenueToPlatform(input);

        expect(CurrencyService.convert).toHaveBeenCalledWith(100, 'USD', 'INR');
        expect(createJournalEntry).toHaveBeenCalledTimes(1);
        const lines = (createJournalEntry as jest.Mock).mock.calls[0][4];
        expect(lines).toEqual([
            { accountId: 'acc-1000', debit: 8300 },
            { accountId: 'acc-4000', credit: 8300 },
        ]);
        expect(result).toEqual(expect.objectContaining({ skipped: false }));
    });

    it('already posted reference par dobara post nahi karta', async () => {
        (prisma.journalEntry.findFirst as jest.Mock).mockResolvedValue({ id: 'je-existing' });

        const result = await postSubscriptionRevenueToPlatform(input);

        expect(result).toEqual(expect.objectContaining({ skipped: true, reason: 'already_posted' }));
        expect(createJournalEntry).not.toHaveBeenCalled();
        expect(CurrencyService.convert).not.toHaveBeenCalled();
    });

    it('concurrent double-post race me P2002 unique violation catch hota hai (ek hi journal)', async () => {
        (prisma.journalEntry.findFirst as jest.Mock)
            .mockResolvedValueOnce(null) // pehla call
            .mockResolvedValueOnce(null) // race: dusra call bhi null dekhta hai
            .mockResolvedValueOnce({ id: 'je-winner' }); // catch ke andar lookup
        (createJournalEntry as jest.Mock)
            .mockResolvedValueOnce({ id: 'je-1' })
            .mockRejectedValueOnce(p2002());

        const first = await postSubscriptionRevenueToPlatform(input);
        const second = await postSubscriptionRevenueToPlatform(input);

        expect(first).toEqual(expect.objectContaining({ skipped: false }));
        expect(second).toEqual(expect.objectContaining({ skipped: true, reason: 'already_posted', entry: { id: 'je-winner' } }));
    });
});
