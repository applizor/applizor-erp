import prisma from '@/prisma/client';
import { CoaTemplateService } from '@/services/coa-template.service';

// MC-2 item 5: CoaTemplateEntry.role ho to applyTemplate PostingAccountMapping upsert karta hai.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        coaTemplate: { findUnique: jest.fn() },
        ledgerAccount: { findFirst: jest.fn(), create: jest.fn() },
        postingAccountMapping: { upsert: jest.fn() },
        company: { update: jest.fn() },
        country: { findUnique: jest.fn() },
    },
}));

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.country.findUnique as jest.Mock).mockResolvedValue({ id: 'in-id', code: 'IN' });
    (prisma.company.update as jest.Mock).mockResolvedValue({});
    (prisma.postingAccountMapping.upsert as jest.Mock).mockResolvedValue({ id: 'map-1' });
});

describe('MC-2 COA template roles', () => {
    it('entry.role ho to account create hone ke baad mapping upsert hoti hai', async () => {
        (prisma.coaTemplate.findUnique as jest.Mock).mockResolvedValue({
            id: 'tpl-us',
            countryId: 'us-id',
            entries: [
                { code: '1010', name: 'Accounts Receivable', type: 'asset', role: 'debtor' },
                { code: '2200', name: 'Sales Tax Payable', type: 'liability', role: 'tax_output_default' },
            ],
        });
        (prisma.ledgerAccount.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.ledgerAccount.create as jest.Mock)
            .mockImplementationOnce(async ({ data }: any) => ({ id: 'acc-1010', ...data }))
            .mockImplementationOnce(async ({ data }: any) => ({ id: 'acc-2200', ...data }));

        await CoaTemplateService.applyTemplate('tpl-us', 'comp-us');

        expect(prisma.postingAccountMapping.upsert).toHaveBeenCalledWith({
            where: { companyId_role: { companyId: 'comp-us', role: 'debtor' } },
            update: { ledgerAccountId: 'acc-1010' },
            create: { companyId: 'comp-us', role: 'debtor', ledgerAccountId: 'acc-1010' },
        });
        expect(prisma.postingAccountMapping.upsert).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId_role: { companyId: 'comp-us', role: 'tax_output_default' } },
        }));
    });

    it('entry.role na ho to mapping nahi banti; existing account skip par bhi role mapping hoti hai', async () => {
        (prisma.coaTemplate.findUnique as jest.Mock).mockResolvedValue({
            id: 'tpl-in',
            countryId: 'in-id',
            entries: [
                { code: '1000', name: 'Cash', type: 'asset', role: null },
                { code: '1200', name: 'Sundry Debtors', type: 'asset', role: 'debtor' },
            ],
        });
        (prisma.ledgerAccount.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
            where.code === '1200' ? { id: 'acc-existing-1200' } : { id: `acc-existing-${where.code}` });

        await CoaTemplateService.applyTemplate('tpl-in', 'comp-in');

        expect(prisma.ledgerAccount.create).not.toHaveBeenCalled();
        expect(prisma.postingAccountMapping.upsert).toHaveBeenCalledTimes(1);
        expect(prisma.postingAccountMapping.upsert).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId_role: { companyId: 'comp-in', role: 'debtor' } },
            update: { ledgerAccountId: 'acc-existing-1200' },
        }));
    });
});
