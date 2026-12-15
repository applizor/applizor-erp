import prisma from '@/prisma/client';
import { ComplianceService, EXPORTERS } from '@/services/compliance.service';

// MC-4: compliance exporters framework + IN EPFO/ESIC audit defects
// (recomputed-from-config contributions, NCP=0, no status filter, ESIC days raw-attendance-only).
jest.mock('@/prisma/client', () => ({
    payroll: { findMany: jest.fn() },
    attendance: { findMany: jest.fn() },
    holiday: { findMany: jest.fn() },
    leaveRequest: { findMany: jest.fn() },
    company: { findUnique: jest.fn() },
    statutoryConfig: { findUnique: jest.fn(), create: jest.fn() },
    country: { findUnique: jest.fn(), findFirst: jest.fn() },
}));

const MONTH = 2;
const YEAR = 2026;
const DAYS = 28; // Feb 2026

// Date-only rows production me UTC midnight hote hain; noon local test ko TZ-independent rakhta hai
// (formatLocalDate local getters use karta hai).
const day = (d: number) => new Date(YEAR, MONTH - 1, d, 12);

const attendanceForMonth = (absentDays: number[] = [], skipDays: number[] = [], employeeId = 'emp-1') => {
    const rows: any[] = [];
    for (let d = 1; d <= DAYS; d++) {
        if (skipDays.includes(d)) continue;
        rows.push({
            id: `att-${employeeId}-${d}`,
            employeeId,
            date: day(d),
            status: absentDays.includes(d) ? 'absent' : 'present',
        });
    }
    return rows;
};

const payrollFixture = (overrides: Record<string, any> = {}) => ({
    id: 'pr-1',
    employeeId: 'emp-1',
    month: MONTH,
    year: YEAR,
    basicSalary: 20000,
    grossSalary: 18000,
    status: 'paid',
    // Stored values deliberately alag hain config recompute se: 12% of capped 15000 = 1800, stored = 1234.
    deductionsBreakdown: { PF: 1234, ESI: 135 },
    employerBreakdown: { PF: 1600 },
    employee: {
        id: 'emp-1',
        firstName: 'Asha',
        lastName: 'Rao',
        skills: { uan: '100000000001', esiNumber: '3100000001' },
    },
    ...overrides,
});

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.payroll.findMany as jest.Mock).mockResolvedValue([payrollFixture()]);
    (prisma.attendance.findMany as jest.Mock).mockResolvedValue(attendanceForMonth([10, 11]));
    (prisma.holiday.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.leaveRequest.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ countryId: 'c-in', offDays: null });
    (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'IN' });
    (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({
        pfEnabled: true, esiEnabled: true, professionalTaxEnabled: true, tdsEnabled: true,
        pfEmployeeRate: 12, pfEmployerRate: 12, pfBasicLimit: 15000,
        esiEmployeeRate: 0.75, esiEmployerRate: 3.25, esiGrossLimit: 21000,
    });
});

describe('ComplianceService.generateEPFO_ECR (IN)', () => {
    it('UAN employee.skills se, pfWage stored basic capped, stored PF contributions, NCP = LOP days', async () => {
        const content = await ComplianceService.generateEPFO_ECR(MONTH, YEAR, 'comp-1');
        const cols = content.split('#~#');

        expect(cols[0]).toBe('100000000001'); // UAN
        expect(Number(cols[3])).toBe(15000); // pfWage = min(stored basic 20000, ceiling 15000)
        expect(Number(cols[6])).toBe(1234); // stored employee PF (config recompute 1800 hota)
        expect(Number(cols[9])).toBe(2); // NCP days = LOP days (2 absent), pehle hardcoded 0 tha
    });

    it('sirf non-draft payrolls file hoti hain (draft kabhi file nahi hota)', async () => {
        // Decision: draft = unpaid/unapproved, isliye GL posting/approval ke bina file me nahi.
        // Payroll process hote hi 'processed' (GL posting approve/disburse par), isliye filter = status != draft.
        await ComplianceService.generateEPFO_ECR(MONTH, YEAR, 'comp-1');
        expect(prisma.payroll.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ status: { not: 'draft' } }),
        }));
    });

    it('dedupe employee+month: duplicate payroll row se ek hi ECR line', async () => {
        (prisma.payroll.findMany as jest.Mock).mockResolvedValue([
            payrollFixture(),
            payrollFixture({ id: 'pr-dup' }),
        ]);
        const content = await ComplianceService.generateEPFO_ECR(MONTH, YEAR, 'comp-1');
        expect(content.split('\n')).toHaveLength(1);
    });
});

describe('ComplianceService.generateESIC_Return (IN)', () => {
    it('daysWorked = present days (holiday paid, raw attendance se nahi) aur gross > ceiling excluded', async () => {
        (prisma.payroll.findMany as jest.Mock).mockResolvedValue([
            payrollFixture(), // gross 18000 <= 21000
            payrollFixture({
                id: 'pr-2',
                employeeId: 'emp-2',
                grossSalary: 25000, // ceiling se upar -> exclude
                employee: { id: 'emp-2', firstName: 'Ravi', lastName: 'Kumar', skills: { uan: '100000000002', esiNumber: '3100000002' } },
            }),
        ]);
        // Day 15 par holiday hai aur koi attendance record nahi -> paid day.
        (prisma.holiday.findMany as jest.Mock).mockResolvedValue([{ date: day(15) }]);
        (prisma.attendance.findMany as jest.Mock).mockResolvedValue(attendanceForMonth([10, 11], [15]));

        const content = await ComplianceService.generateESIC_Return(MONTH, YEAR, 'comp-1');
        const lines = content.split('\n');

        expect(lines).toHaveLength(1); // emp-2 excluded
        const cols = lines[0].split(',');
        expect(cols[0]).toBe('3100000001');
        // 25 present records + 1 holiday = 26 present days; raw attendance count 25 hota.
        expect(Number(cols[2])).toBe(26);
        expect(Number(cols[3])).toBe(18000);
    });
});

describe('ComplianceService.exportCompliance registry (MC-4)', () => {
    it('unknown type → clear "not supported for your country" error', async () => {
        await expect(ComplianceService.exportCompliance('unknown_type', MONTH, YEAR, 'comp-1'))
            .rejects.toThrow("Compliance export 'unknown_type' is not supported for your country");
    });

    it('IN exporter non-IN company par unsupported; US hook "Phase later" bolta hai (jhootha data nahi)', async () => {
        (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'US' });

        await expect(ComplianceService.exportCompliance('epfo', MONTH, YEAR, 'comp-1'))
            .rejects.toThrow("Compliance export 'epfo' is not supported for your country");
        await expect(ComplianceService.exportCompliance('us_tax_withholding', MONTH, YEAR, 'comp-1'))
            .rejects.toThrow(/Phase later/);
    });

    it('registry country hooks: IN real exporters, US/GB/AE/SG stubs registered', () => {
        expect(ComplianceService.supportedTypes('IN')).toEqual(['epfo', 'esic']);
        expect(ComplianceService.supportedTypes('US')).toEqual(['us_tax_withholding']);
        expect(ComplianceService.supportedTypes('GB')).toEqual(['gb_rti']);
        expect(ComplianceService.supportedTypes('AE')).toEqual(['ae_wps']);
        expect(ComplianceService.supportedTypes('SG')).toEqual(['sg_ir8a']);
        expect(EXPORTERS.epfo.countryCodes).toEqual(['IN']);
    });
});
