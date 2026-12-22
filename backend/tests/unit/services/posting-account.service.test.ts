import prisma from '@/prisma/client';
import {
    POSTING_ROLES,
    getPostingAccount,
    setPostingAccount,
    seedDefaultPostingMappings,
} from '@/services/posting-account.service';

// MC-2: role-based posting account mapping. Mapping hit -> mapped account;
// miss -> legacy DEFAULT_ACCOUNTS code fallback so existing tenants na tootein.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        postingAccountMapping: {
            findUnique: jest.fn(),
            findMany: jest.fn(),
            createMany: jest.fn(),
            upsert: jest.fn(),
        },
        ledgerAccount: {
            findMany: jest.fn(),
            findFirst: jest.fn(),
            upsert: jest.fn(),
        },
        company: { findUnique: jest.fn() },
        coaTemplate: { findFirst: jest.fn() },
        statutoryConfig: { findUnique: jest.fn() },
    },
}));

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.postingAccountMapping.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.postingAccountMapping.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.postingAccountMapping.createMany as jest.Mock).mockResolvedValue({ count: 0 });
    (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.ledgerAccount.upsert as jest.Mock).mockImplementation(async ({ create }: any) => ({
        id: `acc-${create.code}`,
        ...create,
    }));
});

describe('getPostingAccount', () => {
    it('mapping hit par mapped LedgerAccount return karta hai (fallback nahi)', async () => {
        (prisma.postingAccountMapping.findUnique as jest.Mock).mockResolvedValue({
            id: 'map-1',
            companyId: 'c1',
            role: POSTING_ROLES.DEBTOR,
            ledgerAccount: { id: 'acc-us-1010', code: '1010', type: 'asset' },
        });

        const acc = await getPostingAccount('c1', POSTING_ROLES.DEBTOR);

        expect(acc.id).toBe('acc-us-1010');
        expect(prisma.postingAccountMapping.findUnique).toHaveBeenCalledWith({
            where: { companyId_role: { companyId: 'c1', role: 'debtor' } },
            include: { ledgerAccount: true },
        });
        expect(prisma.ledgerAccount.upsert).not.toHaveBeenCalled();
    });

    it('mapping na mile to legacy DEFAULT_ACCOUNTS code se ensureAccount fallback', async () => {
        const acc = await getPostingAccount('c1', POSTING_ROLES.BANK);

        expect(acc.id).toBe('acc-1001');
        expect(prisma.ledgerAccount.upsert).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId_code: { companyId: 'c1', code: '1001' } },
            create: expect.objectContaining({ companyId: 'c1', code: '1001', type: 'asset' }),
        }));
    });

    it('mapping row ho par account delete ho chuka ho to bhi fallback', async () => {
        (prisma.postingAccountMapping.findUnique as jest.Mock).mockResolvedValue({
            id: 'map-1',
            ledgerAccount: null,
        });

        const acc = await getPostingAccount('c1', POSTING_ROLES.SALES);

        expect(acc.id).toBe('acc-4000');
        expect(prisma.ledgerAccount.upsert).toHaveBeenCalled();
    });

    it('unknown role par throw (kisi bhi account par silently post nahi)', async () => {
        await expect(getPostingAccount('c1', 'not_a_role')).rejects.toThrow(/Unknown posting role/);
        expect(prisma.postingAccountMapping.findUnique).not.toHaveBeenCalled();
    });
});

// D7: loan aur interest posting roles (loans/advances + FnF settlement).
describe('D7 posting roles', () => {
    it('LOAN_RECEIVABLE legacy 1250 Employee Loans Receivable (asset) se resolve hota hai', async () => {
        const acc = await getPostingAccount('c1', POSTING_ROLES.LOAN_RECEIVABLE);

        expect(acc.id).toBe('acc-1250');
        expect(prisma.ledgerAccount.upsert).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId_code: { companyId: 'c1', code: '1250' } },
            create: expect.objectContaining({
                companyId: 'c1', code: '1250', name: 'Employee Loans Receivable', type: 'asset',
            }),
        }));
    });

    it('INTEREST_INCOME legacy 4200 Interest Income (income) se resolve hota hai', async () => {
        const acc = await getPostingAccount('c1', POSTING_ROLES.INTEREST_INCOME);

        expect(acc.id).toBe('acc-4200');
        expect(prisma.ledgerAccount.upsert).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId_code: { companyId: 'c1', code: '4200' } },
            create: expect.objectContaining({
                companyId: 'c1', code: '4200', name: 'Interest Income', type: 'income',
            }),
        }));
    });

    it('mapping hit par naye roles bhi mapped account use karte hain (legacy fallback nahi)', async () => {
        (prisma.postingAccountMapping.findUnique as jest.Mock).mockResolvedValue({
            id: 'map-loan',
            companyId: 'c1',
            role: POSTING_ROLES.LOAN_RECEIVABLE,
            ledgerAccount: { id: 'acc-custom-loan', code: '1260', type: 'asset' },
        });

        const acc = await getPostingAccount('c1', POSTING_ROLES.LOAN_RECEIVABLE);

        expect(acc.id).toBe('acc-custom-loan');
        expect(prisma.ledgerAccount.upsert).not.toHaveBeenCalled();
    });
});

describe('setPostingAccount', () => {
    it('unknown role reject karta hai', async () => {
        await expect(setPostingAccount('c1', 'not_a_role', 'acc-1')).rejects.toThrow(/Unknown posting role/);
        expect(prisma.postingAccountMapping.upsert).not.toHaveBeenCalled();
    });

    it('dusri company ka ledger account reject karta hai', async () => {
        (prisma.ledgerAccount.findFirst as jest.Mock).mockResolvedValue(null);

        await expect(setPostingAccount('c1', POSTING_ROLES.DEBTOR, 'acc-foreign'))
            .rejects.toThrow(/not found/i);
        expect(prisma.postingAccountMapping.upsert).not.toHaveBeenCalled();
    });

    it('valid account par company+role mapping upsert karta hai', async () => {
        (prisma.ledgerAccount.findFirst as jest.Mock).mockResolvedValue({ id: 'acc-ar', companyId: 'c1' });
        (prisma.postingAccountMapping.upsert as jest.Mock).mockResolvedValue({ id: 'map-1' });

        await setPostingAccount('c1', POSTING_ROLES.DEBTOR, 'acc-ar');

        expect(prisma.postingAccountMapping.upsert).toHaveBeenCalledWith({
            where: { companyId_role: { companyId: 'c1', role: 'debtor' } },
            update: { ledgerAccountId: 'acc-ar' },
            create: { companyId: 'c1', role: 'debtor', ledgerAccountId: 'acc-ar' },
        });
    });
});

describe('seedDefaultPostingMappings', () => {
    it('template roles pehle apply hote hain, baaki roles code heuristic se fill hote hain', async () => {
        (prisma.ledgerAccount.findMany as jest.Mock).mockResolvedValue([
            { id: 'a1000', code: '1000' },
            { id: 'a1010', code: '1010' },
            { id: 'a1200', code: '1200' },
            { id: 'a2200', code: '2200' },
            { id: 'a4000', code: '4000' },
        ]);
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ countryId: 'us' });
        (prisma.coaTemplate.findFirst as jest.Mock).mockResolvedValue({
            entries: [
                { code: '1010', role: 'debtor' },
                { code: '2200', role: 'tax_output_default' },
                { code: '1000', role: null },
            ],
        });
        (prisma.postingAccountMapping.createMany as jest.Mock).mockResolvedValue({ count: 4 });

        const result = await seedDefaultPostingMappings('c-us');

        expect(result.created).toBeGreaterThan(0);
        const rows = (prisma.postingAccountMapping.createMany as jest.Mock).mock.calls[0][0].data;

        // Template role wins: debtor -> 1010 (US Accounts Receivable), NOT 1200 (Prepaid).
        expect(rows).toEqual(expect.arrayContaining([
            { companyId: 'c-us', role: 'debtor', ledgerAccountId: 'a1010' },
            { companyId: 'c-us', role: 'tax_output_default', ledgerAccountId: 'a2200' },
        ]));
        expect(rows.filter((r: any) => r.role === 'debtor')).toHaveLength(1);
        // Code heuristic fills the rest.
        expect(rows).toEqual(expect.arrayContaining([
            { companyId: 'c-us', role: 'cash', ledgerAccountId: 'a1000' },
            { companyId: 'c-us', role: 'sales', ledgerAccountId: 'a4000' },
        ]));
    });

    it('2430 Net Salary Payable exist kare to salary_payable 2430 par jata hai (2100 nahi)', async () => {
        (prisma.ledgerAccount.findMany as jest.Mock).mockResolvedValue([
            { id: 'a2100', code: '2100' },
            { id: 'a2430', code: '2430' },
        ]);
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ countryId: null });
        (prisma.coaTemplate.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue(null);
        (prisma.postingAccountMapping.createMany as jest.Mock).mockResolvedValue({ count: 1 });

        await seedDefaultPostingMappings('c1');

        const rows = (prisma.postingAccountMapping.createMany as jest.Mock).mock.calls[0][0].data;
        expect(rows).toEqual(expect.arrayContaining([
            { companyId: 'c1', role: 'salary_payable', ledgerAccountId: 'a2430' },
        ]));
        expect(rows.filter((r: any) => r.role === 'salary_payable')).toHaveLength(1);
    });

    it('StatutoryConfig ke account selectors pehle seed hote hain, baaki roles heuristic se', async () => {
        (prisma.ledgerAccount.findMany as jest.Mock).mockResolvedValue([
            { id: 'a2400', code: '2400' },
            { id: 'a2300', code: '2300' },
            { id: 'a-custom-salary', code: '9998' },
            { id: 'a-custom-tds', code: '9999' },
        ]);
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ countryId: null });
        (prisma.coaTemplate.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({
            salaryPayableAccountId: 'a-custom-salary',
            pfPayableAccountId: null,
            ptPayableAccountId: null,
            tdsPayableAccountId: 'a-custom-tds',
        });
        (prisma.postingAccountMapping.createMany as jest.Mock).mockResolvedValue({ count: 3 });

        await seedDefaultPostingMappings('c1');

        const rows = (prisma.postingAccountMapping.createMany as jest.Mock).mock.calls[0][0].data;
        // Config selectors honored (custom accounts, code heuristic nahi).
        expect(rows).toEqual(expect.arrayContaining([
            { companyId: 'c1', role: 'salary_payable', ledgerAccountId: 'a-custom-salary' },
            { companyId: 'c1', role: 'tds_payable', ledgerAccountId: 'a-custom-tds' },
        ]));
        // Unset role heuristic se.
        expect(rows).toEqual(expect.arrayContaining([
            { companyId: 'c1', role: 'pf_payable', ledgerAccountId: 'a2400' },
        ]));
        expect(rows.filter((r: any) => r.role === 'salary_payable')).toHaveLength(1);
    });

    it('existing mappings ko overwrite nahi karta', async () => {
        (prisma.ledgerAccount.findMany as jest.Mock).mockResolvedValue([
            { id: 'a1200', code: '1200' },
        ]);
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ countryId: null });
        (prisma.coaTemplate.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.postingAccountMapping.findMany as jest.Mock).mockResolvedValue([{ role: 'debtor' }]);

        await seedDefaultPostingMappings('c1');

        expect(prisma.postingAccountMapping.createMany).not.toHaveBeenCalled();
    });

    it('koi ledger account na ho to kuch nahi karta', async () => {
        (prisma.ledgerAccount.findMany as jest.Mock).mockResolvedValue([]);

        const result = await seedDefaultPostingMappings('c1');

        expect(result.created).toBe(0);
        expect(prisma.postingAccountMapping.createMany).not.toHaveBeenCalled();
    });
});
