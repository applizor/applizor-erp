import prisma from '@/prisma/client';
import { PayrollService } from '@/services/payroll.service';

// B1b-4b/5: TDS FY filter, slabs (old continuity, new ₹75k std deduction,
// 87A marginal relief, surcharge). Har expected value yahin compute/documented hai.
jest.mock('@/prisma/client', () => ({
    statutoryConfig: { findUnique: jest.fn() },
    taxDeclaration: { findFirst: jest.fn() },
    payroll: { findMany: jest.fn() },
    company: { findUnique: jest.fn() },
    country: { findUnique: jest.fn() },
    statutoryRule: { findMany: jest.fn() },
}));

const NEW_STD = 75000;
const OLD_STD = 50000;

/**
 * calculateTDS annual gross (= monthlyGross*12) se chalta hai. Test taxable income
 * target karta hai: monthlyGross = (taxable + stdDeduction) / 12.
 * MC-HYBRID-A: fiscal window ab Company fiscal config se aati hai (IN default Apr-Mar).
 * March 2027 = FY 2026-27 ka aakhri month, isliye remainingMonths=1 aur return value poora
 * annual tax hai (pehle calendar `12 - month + 1` se Dec par 1 hota tha).
 */
const tdsForTaxable = async (taxable: number, regime: 'new' | 'old') => {
    const std = regime === 'new' ? NEW_STD : OLD_STD;
    const monthlyGross = (taxable + std) / 12;
    return PayrollService.calculateTDS('emp-1', 'comp-1', monthlyGross, 3, 2027);
};

const CURRENT_FY = '2026-27';

const approvedDeclaration = (overrides: Record<string, any>) => ({
    regime: 'new',
    totalAmount: 0,
    financialYear: CURRENT_FY,
    ...overrides,
});

describe('B1b payroll TDS', () => {
    beforeEach(() => {
        (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({ tdsEnabled: true });
        (prisma.taxDeclaration.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.payroll.findMany as jest.Mock).mockResolvedValue([]);
        // MC-1: country resolve IN par (Indian slab calculation hi chalti hai).
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ countryId: 'country-in' });
        (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'IN' });
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([]);
    });

    describe('old-regime slab continuity (±₹1 at 9L/12L/15L)', () => {
        beforeEach(() => {
            (prisma.taxDeclaration.findFirst as jest.Mock).mockResolvedValue(
                approvedDeclaration({ regime: 'old' }),
            );
        });

        it.each([900000, 1200000, 1500000])('%i boundary par cliff nahi', async (boundary) => {
            const below = await tdsForTaxable(boundary - 1, 'old');
            const above = await tdsForTaxable(boundary + 1, 'old');

            expect(Math.abs(above - below)).toBeLessThanOrEqual(1);
        });

        it('9L par continuous value 45000*1.04 = 46800 hai', async () => {
            // 3L@5% = 15000; 6L@10% = +30000; 9L@15% base = 45000
            const tds = await tdsForTaxable(900000, 'old');
            expect([46799, 46800, 46801]).toContain(tds);
        });
    });

    describe('new-regime expected values (taxable basis)', () => {
        it('₹8L taxable new = 20,800 (20000 + 4% cess)', async () => {
            // taxable 8L: (8L-4L)*5% = 20000; cess 4%
            expect(await tdsForTaxable(800000, 'new')).toBe(20800);
        });

        it('₹12L taxable new = 62,400 (60000 + 4% cess)', async () => {
            // taxable 12L: 20000 + (12L-8L)*10% = 60000; cess 4%
            expect(await tdsForTaxable(1200000, 'new')).toBe(62400);
        });

        it('₹7,00,001 par marginal relief: tax = 1 (na ki 15,600)', async () => {
            // slab tax = (700001-400000)*5% = 15000.05; rebate nahi (7L se zyada);
            // marginal relief = min(15000.05, 700001-700000) = 1; cess floor(1.04) = 1
            expect(await tdsForTaxable(700001, 'new')).toBe(1);
        });

        it('₹60L new par surcharge 10% included: (1380000*1.10)*1.04 = 15,78,720', async () => {
            // taxable 60L: (60L-24L)*30% + 300000 = 13,80,000
            // surcharge 10% (>50L): 1,38,000 -> 15,18,000; cess 4% -> 15,78,720
            expect(await tdsForTaxable(6000000, 'new')).toBe(1578720);
        });
    });

    describe('standard deduction', () => {
        it('new regime ₹75,000 (old ₹50,000) use karta hai', async () => {
            // annualGross 9,60,000 (monthly 80,000)
            const grossMonthly = 80000;
            // new: taxable = 960000-75000 = 885000 -> 20000 + 85000*10% = 28500 -> cess 29640
            expect(await PayrollService.calculateTDS('emp-1', 'comp-1', grossMonthly, 3, 2027)).toBe(29640);
            // old: taxable = 960000-50000 = 910000 -> 45000 + 10000*15% = 46500 -> cess 48360
            (prisma.taxDeclaration.findFirst as jest.Mock).mockResolvedValue(
                approvedDeclaration({ regime: 'old' }),
            );
            expect(await PayrollService.calculateTDS('emp-1', 'comp-1', grossMonthly, 3, 2027)).toBe(48360);
        });
    });

    describe('declaration FY filter', () => {
        it('sirf current FY ki approved declaration use hoti hai (purana FY ignore)', async () => {
            const oldDecl = approvedDeclaration({ regime: 'old', totalAmount: 200000, financialYear: '2025-26' });
            const newDecl = approvedDeclaration({ regime: 'new', totalAmount: 0 });
            (prisma.taxDeclaration.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
                where.financialYear === CURRENT_FY ? newDecl : oldDecl);

            // annualGross 15L: new -> taxable 1425000 -> 60000 + 225000*15% = 93750 -> cess 97500
            // agar purani (old) declaration lagti: taxable = 15L-50k-2L = 1250000 -> 90000 + 50000*20% = 100000 -> cess 104000
            const tds = await PayrollService.calculateTDS('emp-1', 'comp-1', 125000, 3, 2027);

            expect(tds).toBe(97500);
            expect(prisma.taxDeclaration.findFirst).toHaveBeenCalledWith(
                expect.objectContaining({ where: expect.objectContaining({ financialYear: CURRENT_FY, status: 'approved' }) }),
            );
        });
    });
});
