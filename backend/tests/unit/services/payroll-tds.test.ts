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

// D7-T08: TDS computation ka pure breakdown extraction + tax-label sum helper.
describe('D7-T08 India TDS breakdown', () => {
    /** taxable income target se annualGross nikalta hai (calculateTDS wahi conversion karta hai). */
    const breakdownForTaxable = (taxable: number, regime: 'new' | 'old', investments = 0) => {
        const std = regime === 'new' ? NEW_STD : OLD_STD;
        const annualGross = taxable + std + (regime === 'old' ? Math.min(investments, 200000) : 0);
        return PayrollService.computeIndiaTdsBreakdown({ regime, annualGross, annualInvestments: investments });
    };

    describe('computeIndiaTdsBreakdown (pure)', () => {
        it('new regime ₹8L taxable: slab 20000 + 4% cess', () => {
            const b = breakdownForTaxable(800000, 'new');
            expect(b.taxableIncome).toBe(800000);
            expect(b.taxBeforeRebate).toBeCloseTo(20000, 6);
            expect(b.rebate).toBe(0);
            expect(b.surchargeRate).toBe(0);
            expect(b.surcharge).toBe(0);
            expect(b.cess).toBeCloseTo(800, 6);
            expect(b.totalTax).toBe(20800);
        });

        it('new regime ₹12L taxable: 60000 + 4% cess', () => {
            const b = breakdownForTaxable(1200000, 'new');
            expect(b.taxBeforeRebate).toBeCloseTo(60000, 6);
            expect(b.cess).toBeCloseTo(2400, 6);
            expect(b.totalTax).toBe(62400);
        });

        it('old regime ₹9L taxable: continuity base 45000, cess 1800', () => {
            const b = breakdownForTaxable(900000, 'old');
            expect(b.taxBeforeRebate).toBeCloseTo(45000, 6);
            expect(b.surchargeRate).toBe(0);
            expect(b.cess).toBeCloseTo(1800, 6);
            expect(b.totalTax).toBe(46800);
        });

        it('87A rebate: new ₹7L taxable → slab 15000 pura rebate, tax 0', () => {
            const b = breakdownForTaxable(700000, 'new');
            expect(b.taxBeforeRebate).toBeCloseTo(15000, 6);
            expect(b.rebate).toBeCloseTo(15000, 6);
            expect(b.totalTax).toBe(0);
        });

        it('87A rebate: old ₹5L taxable → slab 10000 pura rebate, tax 0', () => {
            const b = breakdownForTaxable(500000, 'old');
            expect(b.taxBeforeRebate).toBeCloseTo(10000, 6);
            expect(b.rebate).toBeCloseTo(10000, 6);
            expect(b.totalTax).toBe(0);
        });

        it('marginal relief: ₹7,00,001 taxable par rebate = slab − 1, tax 1', () => {
            // slab = 300001*5% = 15000.05; 87A nahi (7L se zyada); relief se tax = 1
            const b = breakdownForTaxable(700001, 'new');
            expect(b.taxBeforeRebate).toBeCloseTo(15000.05, 6);
            expect(b.rebate).toBeCloseTo(14999.05, 6);
            expect(b.totalTax).toBe(1);
        });

        it('surcharge 10%: new ₹60L taxable', () => {
            const b = breakdownForTaxable(6000000, 'new');
            expect(b.taxBeforeRebate).toBeCloseTo(1380000, 6);
            expect(b.surchargeRate).toBe(0.10);
            expect(b.surcharge).toBeCloseTo(138000, 6);
            expect(b.cess).toBeCloseTo(60720, 6);
            expect(b.totalTax).toBe(1578720);
        });

        it('surcharge rate thresholds (new 25% cap, old 37% above 5cr)', () => {
            expect(breakdownForTaxable(5000000, 'new').surchargeRate).toBe(0);
            expect(breakdownForTaxable(5000001, 'new').surchargeRate).toBe(0.10);
            expect(breakdownForTaxable(10000001, 'new').surchargeRate).toBe(0.15);
            expect(breakdownForTaxable(20000001, 'new').surchargeRate).toBe(0.25);
            expect(breakdownForTaxable(50000001, 'new').surchargeRate).toBe(0.25);
            expect(breakdownForTaxable(50000001, 'old').surchargeRate).toBe(0.37);
        });

        it('old regime investment 2L par cap hota hai', () => {
            const capped = breakdownForTaxable(950000, 'old', 500000);
            expect(capped.taxableIncome).toBe(950000);
            expect(capped).toEqual(breakdownForTaxable(950000, 'old', 200000));
        });

        it('chain exact: taxBeforeRebate − rebate + surcharge + cess = totalTax', () => {
            const cases: Array<[number, 'new' | 'old']> = [
                [450000, 'new'], [700000, 'new'], [700001, 'new'], [800000, 'new'],
                [1200000, 'new'], [6000000, 'new'], [50000001, 'new'],
                [500000, 'old'], [900000, 'old'], [10000001, 'old'], [50000001, 'old'],
            ];
            for (const [taxable, regime] of cases) {
                const b = breakdownForTaxable(taxable, regime);
                expect(b.taxBeforeRebate - b.rebate + b.surcharge + b.cess).toBeCloseTo(b.totalTax, 6);
            }
        });

        it('regime missing → new regime default', () => {
            expect(PayrollService.computeIndiaTdsBreakdown({ annualGross: 875000 }))
                .toEqual(PayrollService.computeIndiaTdsBreakdown({ regime: 'new', annualGross: 875000 }));
        });
    });

    describe('calculateTDS delegation', () => {
        beforeEach(() => {
            (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({ tdsEnabled: true });
            (prisma.taxDeclaration.findFirst as jest.Mock).mockResolvedValue(null);
            (prisma.payroll.findMany as jest.Mock).mockResolvedValue([]);
            (prisma.company.findUnique as jest.Mock).mockResolvedValue({ countryId: 'country-in' });
            (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'IN' });
            (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([]);
        });

        it('March (remainingMonths=1) par monthly TDS = breakdown.totalTax', async () => {
            const tds = await PayrollService.calculateTDS('emp-1', 'comp-1', 80000, 3, 2027);
            const b = PayrollService.computeIndiaTdsBreakdown({ regime: 'new', annualGross: 960000 });
            expect(tds).toBe(b.totalTax); // 29640
        });

        it('YTD deducted tax subtract hota hai aur non-tax labels ignore hote hain', async () => {
            // June 2026: remainingMonths=10; annualGross = 80000 + 10*80000 = 8,80,000
            // taxable 805000 → slab 20500 → totalTax 21320; YTD TDS 1000 (PT 200 count nahi hota)
            // monthly = floor((21320 − 1000) / 10) = 2032
            (prisma.payroll.findMany as jest.Mock).mockResolvedValue([
                { grossSalary: 80000, deductionsBreakdown: { TDS: 1000, 'Professional Tax': 200 } },
            ]);
            expect(await PayrollService.calculateTDS('emp-1', 'comp-1', 80000, 6, 2026)).toBe(2032);
        });

        it('extraTaxableIncome (D7-T09) annual projection me add hota hai', async () => {
            const base = await PayrollService.calculateTDS('emp-1', 'comp-1', 80000, 3, 2027);
            const withArrears = await PayrollService.calculateTDS('emp-1', 'comp-1', 80000, 3, 2027, {
                extraTaxableIncome: 200000,
            });
            const expected = PayrollService.computeIndiaTdsBreakdown({ regime: 'new', annualGross: 960000 + 200000 });
            expect(withArrears).toBe(expected.totalTax);
            expect(withArrears).toBeGreaterThan(base);
        });

        it('negative extraTaxableIncome taxable income kam karta hai (0 par clamp)', async () => {
            const withRecovery = await PayrollService.calculateTDS('emp-1', 'comp-1', 80000, 3, 2027, {
                extraTaxableIncome: -100000,
            });
            const expected = PayrollService.computeIndiaTdsBreakdown({ regime: 'new', annualGross: 960000 - 100000 });
            expect(withRecovery).toBe(expected.totalTax);
        });
    });

    describe('sumTaxFromBreakdown', () => {
        it('tax labels sum karta hai (case-insensitive), baaki deductions ignore', () => {
            expect(PayrollService.sumTaxFromBreakdown({
                TDS: 100,
                'Income Tax': 200,
                PAYE: 50,
                'Federal Tax': 25,
                'Tax Deducted': 10,
                'Professional Tax': 999,
                'Provident Fund': 500,
            })).toBe(385);
            expect(PayrollService.sumTaxFromBreakdown({ tds: 10, 'income tax': 5 })).toBe(15);
        });

        it('null / undefined / empty → 0', () => {
            expect(PayrollService.sumTaxFromBreakdown(null)).toBe(0);
            expect(PayrollService.sumTaxFromBreakdown(undefined)).toBe(0);
            expect(PayrollService.sumTaxFromBreakdown({})).toBe(0);
        });

        it('numeric strings chalti hain, null value 0 hoti hai', () => {
            expect(PayrollService.sumTaxFromBreakdown({ TDS: '250.5', 'Income Tax': null })).toBe(250.5);
        });
    });
});
