import { PayrollService } from '@/services/payroll.service';
import prisma from '@/prisma/client';

// PM-5a item 1: statutoryCode code-first identification; name matching sirf legacy fallback.
jest.mock('@/prisma/client', () => ({
    company: { findUnique: jest.fn() },
    country: { findFirst: jest.fn() },
    statutoryRule: { findMany: jest.fn() },
    statutoryConfig: { findUnique: jest.fn(), create: jest.fn(), upsert: jest.fn() },
    salaryTemplate: { findUnique: jest.fn() },
}));

describe('PM-5a: statutoryCode helpers', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({
            pfEnabled: true, esiEnabled: true, professionalTaxEnabled: true, tdsEnabled: true,
        });
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ countryId: 'country-in' });
        (prisma.country.findFirst as jest.Mock).mockResolvedValue({ id: 'country-in', code: 'IN' });
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([]);
    });

    it('statutoryCode normalize hota hai (case/whitespace insensitive)', () => {
        expect(PayrollService.normalizeStatutoryCode('  ESI ')).toBe('esi');
        expect(PayrollService.normalizeStatutoryCode('')).toBeNull();
        expect(PayrollService.normalizeStatutoryCode(null)).toBeNull();
        expect(PayrollService.normalizeStatutoryCode(undefined)).toBeNull();
    });

    it('explicit statutoryCode name se jeetta hai', () => {
        expect(PayrollService.resolveStatutoryCode({ name: 'Employee State Insurance', statutoryCode: 'ESI' })).toBe('esi');
        expect(PayrollService.resolveStatutoryCode({ name: 'State Health Levy', statutoryCode: 'esi' })).toBe('esi');
    });

    it('statutoryCode null ho to legacy name matching fallback chalta hai', () => {
        expect(PayrollService.resolveStatutoryCode({ name: 'Provident Fund Deduction', statutoryCode: null })).toBe('pf');
        expect(PayrollService.resolveStatutoryCode({ name: 'Professional Tax', statutoryCode: null })).toBe('pt');
        expect(PayrollService.resolveStatutoryCode({ name: 'Loan EMI', statutoryCode: null })).toBeNull();
    });

    it('"Employee State Insurance" naam legacy matcher se NAHI pakda jata (isi liye code chahiye)', () => {
        expect(PayrollService.isESI('Employee State Insurance')).toBe(false);
        expect(PayrollService.isStatutoryDeductionComponent({ name: 'Employee State Insurance', statutoryCode: 'esi' })).toBe(true);
    });

    it('renamed component bhi statutoryCode se statutory hai', () => {
        expect(PayrollService.isStatutoryDeductionComponent({ name: 'State Health Levy', statutoryCode: 'esi' })).toBe(true);
    });

    it('bina code legacy name fallback + string form backward compatible', () => {
        expect(PayrollService.isStatutoryDeductionComponent({ name: 'Loan EMI', statutoryCode: null })).toBe(false);
        expect(PayrollService.isStatutoryDeductionComponent({ name: 'Provident Fund', statutoryCode: null })).toBe(true);
        expect(PayrollService.isStatutoryDeductionComponent('TDS')).toBe(true);
    });

    it('custom statutoryCode active rule list me ho to statutory, warna fixed deduction rehta hai', () => {
        expect(PayrollService.isStatutoryDeductionComponent(
            { name: 'Labour Welfare Fund', statutoryCode: 'lwf' }, new Set(['LWF'])
        )).toBe(true);
        expect(PayrollService.isStatutoryDeductionComponent(
            { name: 'Labour Welfare Fund', statutoryCode: 'lwf' }, new Set(['PF'])
        )).toBe(false);
    });

    it('calculateStatutoryDeductions declared code se bucket value exact code se leta hai', async () => {
        (prisma.statutoryRule.findMany as jest.Mock).mockResolvedValue([
            {
                id: 'rule-esi', countryId: 'country-in', companyId: null, code: 'ESI',
                name: 'Employee State Insurance', category: 'health', ruleType: 'percentage',
                employeeRate: 0.75, employerRate: 3.25, wageCeiling: 21000,
                effectiveFrom: new Date('2024-04-01'), effectiveTo: null, isActive: true,
            },
        ]);

        const result = await PayrollService.calculateStatutoryDeductions(
            'company-1', 10000, 20000, 'Maharashtra', 5, 2026,
            { components: [{ name: 'State Health Levy', statutoryCode: 'esi' }] }
        );

        expect(result.esi.employee).toBe(150);
        expect(result.esi.employer).toBe(650);
    });
});
