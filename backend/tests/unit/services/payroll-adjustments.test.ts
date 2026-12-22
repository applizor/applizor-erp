import prisma from '@/prisma/client';
import { PayrollService } from '@/services/payroll.service';
import { upsertSalaryStructure } from '@/services/salary-structure.service';
import { PayrollAdjustmentService } from '@/services/payroll-adjustment.service';
import { createComponent, updateComponent } from '@/controllers/salary-component.controller';

// D7-T07: revisions/arrears/bonus service + reserved-label guard.
// Frozen contract: spec §4.2/§4.3 (revision tx steps, ratio clamp, round2, skip
// < 0.01, manual arrear, bonus preview math, cancel rules, company scoping).

jest.mock('@/prisma/client', () => {
    const mock: any = {
        $transaction: jest.fn(),
        employee: { findFirst: jest.fn() },
        company: { findUnique: jest.fn() },
        payroll: { findMany: jest.fn() },
        salaryTemplate: { findFirst: jest.fn() },
        salaryComponent: { findMany: jest.fn(), create: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
        employeeSalaryStructure: { findUnique: jest.fn() },
        salaryRevision: { create: jest.fn(), findMany: jest.fn(), count: jest.fn(), findFirst: jest.fn() },
        arrears: {
            create: jest.fn(),
            findMany: jest.fn(),
            count: jest.fn(),
            findFirst: jest.fn(),
            updateMany: jest.fn(),
        },
        employeeBonus: {
            create: jest.fn(),
            findMany: jest.fn(),
            count: jest.fn(),
            findFirst: jest.fn(),
            updateMany: jest.fn(),
        },
    };
    mock.$transaction.mockImplementation(async (arg: any) =>
        typeof arg === 'function' ? arg(mock) : Promise.all(arg)
    );
    return { __esModule: true, default: mock };
});

jest.mock('@/services/payroll.service', () => ({
    PayrollService: {
        calculateStructureFromTemplate: jest.fn(),
        isBasic: jest.fn((name: string) =>
            ['BASIC', 'BASIC SALARY', 'BASE SALARY', 'BASIC PAY'].includes(String(name).toUpperCase())
        ),
    },
}));

jest.mock('@/services/salary-structure.service', () => ({
    upsertSalaryStructure: jest.fn(),
}));

const db = prisma as any;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const oldStructure = (overrides: Record<string, any> = {}) => ({
    id: 'struct-1',
    employeeId: 'emp-1',
    ctc: 60000,
    netSalary: 55000,
    components: [
        { monthlyAmount: 10000, component: { id: 'comp-basic', name: 'Basic', type: 'earning' } },
        { monthlyAmount: 2000, component: { id: 'comp-hra', name: 'HRA', type: 'earning' } },
        { monthlyAmount: 500, component: { id: 'comp-pf', name: 'PF', type: 'deduction' } },
    ],
    ...overrides,
});

const payrollRow = (month: number, year: number, gross: number) => ({
    id: `pay-${year}-${month}`,
    month,
    year,
    grossSalary: gross,
});

const revisionBody = (overrides: Record<string, any> = {}) => ({
    employeeId: 'emp-1',
    effectiveDate: '2026-04-15',
    ctc: 50000,
    netSalary: 45000,
    components: [
        { componentId: 'comp-basic', monthlyAmount: 15000 },
        { componentId: 'comp-hra', monthlyAmount: 3000 },
        { componentId: 'comp-pf', monthlyAmount: 600 },
    ],
    ...overrides,
});

beforeEach(() => {
    db.$transaction.mockImplementation(async (arg: any) =>
        typeof arg === 'function' ? arg(db) : Promise.all(arg)
    );
    db.employee.findFirst.mockResolvedValue({ id: 'emp-1', firstName: 'Asha', lastName: 'Rao' });
    db.employeeSalaryStructure.findUnique.mockResolvedValue(oldStructure());
    db.salaryComponent.findMany.mockResolvedValue([
        { id: 'comp-basic', type: 'earning' },
        { id: 'comp-hra', type: 'earning' },
        { id: 'comp-pf', type: 'deduction' },
    ]);
    db.salaryRevision.create.mockImplementation(async ({ data }: any) => ({ id: 'rev-1', ...data }));
    db.arrears.create.mockImplementation(async ({ data }: any) => ({ id: `ar-${data.month}`, ...data }));
    db.payroll.findMany.mockResolvedValue([]);
    db.company.findUnique.mockResolvedValue({ fiscalYearStartMonth: 4, fiscalYearStartDay: 1 });
    (upsertSalaryStructure as jest.Mock).mockResolvedValue({ id: 'struct-1' });
    (PayrollService.calculateStructureFromTemplate as jest.Mock).mockResolvedValue({});
    // resetMocks module factory ke jest.fn() implementations bhi reset karta hai.
    (PayrollService.isBasic as jest.Mock).mockImplementation((name: string) =>
        ['BASIC', 'BASIC SALARY', 'BASE SALARY', 'BASIC PAY'].includes(String(name).toUpperCase())
    );
});

describe('PayrollAdjustmentService.applyRevision (D7-T07)', () => {
    it('structure apply karta hai, revision snapshot banata hai aur range ke arrears generate karta hai', async () => {
        db.payroll.findMany.mockResolvedValue([
            payrollRow(3, 2026, 10000), // effective se pehle - skip
            payrollRow(4, 2026, 12000), // ratio 1 -> 18000-12000 = 6000
            payrollRow(5, 2026, 6000),  // ratio 0.5 -> 9000-6000 = 3000
            payrollRow(6, 2026, 12000), // ratio 1 -> 6000
            payrollRow(7, 2026, 12000), // latest processed month -> 6000
        ]);

        const result = await PayrollAdjustmentService.applyRevision('comp-1', 'user-1', revisionBody());

        // Structure same transaction me shared helper se apply hota hai.
        expect(upsertSalaryStructure).toHaveBeenCalledTimes(1);
        const [helperInput, helperTx] = (upsertSalaryStructure as jest.Mock).mock.calls[0];
        expect(helperTx).toBe(db);
        expect(helperInput).toMatchObject({
            employeeId: 'emp-1',
            ctc: 50000,
            netSalary: 45000,
            templateId: null,
            components: [
                { componentId: 'comp-basic', monthlyAmount: 15000 },
                { componentId: 'comp-hra', monthlyAmount: 3000 },
                { componentId: 'comp-pf', monthlyAmount: 600 },
            ],
        });
        expect(helperInput.effectiveDate).toEqual(new Date('2026-04-15'));

        // Snapshot: old structure ke earning components (12000), sirf processed|paid rows.
        expect(db.salaryRevision.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                companyId: 'comp-1',
                employeeId: 'emp-1',
                previousCtc: 60000,
                newCtc: 50000,
                previousMonthlyGross: 12000,
                newMonthlyGross: 18000,
                templateId: null,
                status: 'applied',
                createdById: 'user-1',
            }),
        });
        expect(db.payroll.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { employeeId: 'emp-1', status: { in: ['processed', 'paid'] } },
        }));

        expect(result.arrearsCreated).toBe(4);
        expect(result.totalArrears).toBe(21000);
        expect(db.arrears.create).toHaveBeenCalledTimes(4);
        expect(db.arrears.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                companyId: 'comp-1',
                employeeId: 'emp-1',
                revisionId: 'rev-1',
                month: 4,
                year: 2026,
                amount: 6000,
                reason: 'Salary revision effective 2026-04-15',
            }),
        });
    });

    it('ratio ko 0..1 me clamp karta hai aur |amount| < 0.01 rows skip karta hai', async () => {
        db.payroll.findMany.mockResolvedValue([
            payrollRow(4, 2026, 24000), // unclamped ratio 2 hota; clamp 1 -> 18000-24000 = -6000
            payrollRow(5, 2026, 18000), // ratio 1 -> 0 -> skip
        ]);

        const result = await PayrollAdjustmentService.applyRevision('comp-1', 'user-1', revisionBody());

        expect(db.arrears.create).toHaveBeenCalledTimes(1);
        expect(db.arrears.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ month: 4, amount: -6000 }),
        });
        expect(result.arrearsCreated).toBe(1);
        expect(result.totalArrears).toBe(-6000);
    });

    it('old structure na ho to ratio 0 (amount = -gross) aur previousCtc null', async () => {
        db.employeeSalaryStructure.findUnique.mockResolvedValue(null);
        db.payroll.findMany.mockResolvedValue([payrollRow(4, 2026, 10000)]);

        await PayrollAdjustmentService.applyRevision('comp-1', 'user-1', revisionBody());

        expect(db.salaryRevision.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ previousCtc: null, previousMonthlyGross: 0 }),
        });
        expect(db.arrears.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ amount: -10000 }),
        });
    });

    it('templateId path: calculateStructureFromTemplate se amounts aate hain, template company-scoped hota hai', async () => {
        db.salaryTemplate.findFirst.mockResolvedValue({ id: 'tpl-1' });
        (PayrollService.calculateStructureFromTemplate as jest.Mock).mockResolvedValue({
            'comp-basic': 20000,
            'comp-hra': 4000,
            'comp-pf': 800,
        });

        await PayrollAdjustmentService.applyRevision(
            'comp-1',
            'user-1',
            revisionBody({ components: undefined, templateId: 'tpl-1' })
        );

        expect(db.salaryTemplate.findFirst).toHaveBeenCalledWith({
            where: { id: 'tpl-1', companyId: 'comp-1' },
            select: { id: true },
        });
        expect(PayrollService.calculateStructureFromTemplate).toHaveBeenCalledWith('comp-1', 'tpl-1', 50000);
        expect(db.salaryRevision.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ newMonthlyGross: 24000, templateId: 'tpl-1' }),
        });
    });

    it('templateId aur components dono/koi bhi nahi -> 400 exact message', async () => {
        for (const body of [
            revisionBody({ components: undefined }),
            revisionBody({ templateId: 'tpl-1' }),
        ]) {
            await expect(
                PayrollAdjustmentService.applyRevision('comp-1', 'user-1', body)
            ).rejects.toMatchObject({ statusCode: 400, message: 'Provide templateId or components' });
        }
        expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('dusri company ka employee -> 404', async () => {
        db.employee.findFirst.mockResolvedValue(null);

        await expect(
            PayrollAdjustmentService.applyRevision('comp-1', 'user-1', revisionBody())
        ).rejects.toMatchObject({ statusCode: 404, message: 'Employee not found' });
    });

    it('effectiveDate missing -> 400', async () => {
        await expect(
            PayrollAdjustmentService.applyRevision('comp-1', 'user-1', revisionBody({ effectiveDate: undefined }))
        ).rejects.toMatchObject({ statusCode: 400, message: 'Effective date is required' });
    });
});

describe('manual arrears + cancel rules (D7-T07)', () => {
    it('manual arrear revisionId null ke saath create hota hai (signed amount)', async () => {
        db.arrears.create.mockResolvedValue({ id: 'ar-1' });

        await PayrollAdjustmentService.createManualArrear('comp-1', 'user-1', {
            employeeId: 'emp-1',
            month: 5,
            year: 2026,
            amount: -1500.5,
            reason: 'Excess leave recovery',
        });

        expect(db.employee.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'emp-1', companyId: 'comp-1' },
        }));
        expect(db.arrears.create).toHaveBeenCalledWith({
            data: {
                companyId: 'comp-1',
                employeeId: 'emp-1',
                revisionId: null,
                month: 5,
                year: 2026,
                amount: -1500.5,
                reason: 'Excess leave recovery',
                createdById: 'user-1',
            },
        });
    });

    it('manual arrear amount 0 -> 400, invalid month -> 400', async () => {
        await expect(
            PayrollAdjustmentService.createManualArrear('comp-1', 'user-1', {
                employeeId: 'emp-1', month: 5, year: 2026, amount: 0, reason: 'x',
            })
        ).rejects.toMatchObject({ statusCode: 400, message: 'Amount must not be zero' });

        await expect(
            PayrollAdjustmentService.createManualArrear('comp-1', 'user-1', {
                employeeId: 'emp-1', month: 13, year: 2026, amount: 100, reason: 'x',
            })
        ).rejects.toMatchObject({ statusCode: 400, message: 'Month must be between 1 and 12' });
    });

    it('pending arrear cancel hota hai (conditional updateMany)', async () => {
        db.arrears.findFirst
            .mockResolvedValueOnce({ id: 'ar-1', status: 'pending' })
            .mockResolvedValueOnce({ id: 'ar-1', status: 'cancelled' });
        db.arrears.updateMany.mockResolvedValue({ count: 1 });

        const result = await PayrollAdjustmentService.cancelArrear('comp-1', 'ar-1');

        expect(db.arrears.updateMany).toHaveBeenCalledWith({
            where: { id: 'ar-1', companyId: 'comp-1', status: 'pending' },
            data: { status: 'cancelled' },
        });
        expect(result).toMatchObject({ status: 'cancelled' });
    });

    it('included arrear cancel -> 409 exact message', async () => {
        db.arrears.findFirst.mockResolvedValue({ id: 'ar-1', status: 'included' });

        await expect(
            PayrollAdjustmentService.cancelArrear('comp-1', 'ar-1')
        ).rejects.toMatchObject({ statusCode: 409, message: 'Arrears already included in payroll' });
        expect(db.arrears.updateMany).not.toHaveBeenCalled();
    });

    it('cross-tenant arrear -> 404', async () => {
        db.arrears.findFirst.mockResolvedValue(null);

        await expect(
            PayrollAdjustmentService.cancelArrear('comp-1', 'ar-other')
        ).rejects.toMatchObject({ statusCode: 404, message: 'Arrears not found' });
    });
});

describe('bonus create / preview / cancel (D7-T07)', () => {
    it('bonus default type other aur taxable true ke saath create hota hai', async () => {
        db.employeeBonus.create.mockResolvedValue({ id: 'bon-1' });

        await PayrollAdjustmentService.createBonus('comp-1', 'user-1', {
            employeeId: 'emp-1',
            amount: 5000,
            month: 3,
            year: 2026,
        });

        expect(db.employeeBonus.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                companyId: 'comp-1',
                employeeId: 'emp-1',
                type: 'other',
                amount: 5000,
                month: 3,
                year: 2026,
                taxable: true,
                createdById: 'user-1',
            }),
        });
    });

    it('bonus amount <= 0 aur invalid type -> 400', async () => {
        await expect(
            PayrollAdjustmentService.createBonus('comp-1', 'user-1', {
                employeeId: 'emp-1', amount: 0, month: 3, year: 2026,
            })
        ).rejects.toMatchObject({ statusCode: 400, message: 'Amount must not be zero' });

        await expect(
            PayrollAdjustmentService.createBonus('comp-1', 'user-1', {
                employeeId: 'emp-1', amount: 100, month: 3, year: 2026, type: 'bogus',
            })
        ).rejects.toMatchObject({ statusCode: 400 });
    });

    it('statutory preview: eligible months ka basic sum karke suggestion deta hai, kuch persist nahi karta', async () => {
        db.payroll.findMany.mockResolvedValue([
            { month: 4, year: 2025, grossSalary: 20000, earningsBreakdown: { Basic: 10000, HRA: 4000 } },
            { month: 5, year: 2025, grossSalary: 25000, earningsBreakdown: { Basic: 12000 } }, // ceiling se zyada
            { month: 6, year: 2025, grossSalary: 21000, earningsBreakdown: { 'Basic Salary': 5000 } }, // boundary eligible
        ]);

        const preview = await PayrollAdjustmentService.statutoryBonusPreview('comp-1', {
            employeeId: 'emp-1',
            financialYear: '2025-26',
            rate: 10,
        });

        expect(db.payroll.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                employeeId: 'emp-1',
                status: { in: ['processed', 'paid'] },
                OR: [
                    { year: 2025, month: { gte: 4 } },
                    { year: 2026, month: { lt: 4 } },
                ],
            }),
        }));
        expect(preview).toEqual({
            eligible: true,
            rate: 10,
            eligibleMonths: 2,
            eligibleBasic: 15000,
            suggestedAmount: 1500,
        });
        expect(db.employeeBonus.create).not.toHaveBeenCalled();
    });

    it('statutory preview: rate bounds aur financialYear validation exact messages', async () => {
        await expect(
            PayrollAdjustmentService.statutoryBonusPreview('comp-1', {
                employeeId: 'emp-1', financialYear: '2025-26', rate: 21,
            })
        ).rejects.toMatchObject({ statusCode: 400, message: 'Bonus rate must be between 8.33 and 20' });

        await expect(
            PayrollAdjustmentService.statutoryBonusPreview('comp-1', {
                employeeId: 'emp-1', financialYear: '2025-27',
            })
        ).rejects.toMatchObject({ statusCode: 400, message: 'Invalid financial year' });
    });

    it('pending bonus cancel hota hai; included bonus -> 409', async () => {
        db.employeeBonus.findFirst
            .mockResolvedValueOnce({ id: 'bon-1', status: 'pending' })
            .mockResolvedValueOnce({ id: 'bon-1', status: 'cancelled' });
        db.employeeBonus.updateMany.mockResolvedValue({ count: 1 });

        await PayrollAdjustmentService.cancelBonus('comp-1', 'bon-1');
        expect(db.employeeBonus.updateMany).toHaveBeenCalledWith({
            where: { id: 'bon-1', companyId: 'comp-1', status: 'pending' },
            data: { status: 'cancelled' },
        });

        db.employeeBonus.findFirst.mockResolvedValueOnce({ id: 'bon-2', status: 'included' });
        await expect(
            PayrollAdjustmentService.cancelBonus('comp-1', 'bon-2')
        ).rejects.toMatchObject({ statusCode: 409, message: 'Bonus already included in payroll' });
    });
});

describe('lists + detail scoping (D7-T07)', () => {
    it('arrears list pagination shape aur filters deta hai', async () => {
        db.arrears.findMany.mockResolvedValue([{ id: 'ar-1' }]);
        db.arrears.count.mockResolvedValue(45);

        const result = await PayrollAdjustmentService.listArrears(
            'comp-1',
            {},
            { page: '2', limit: '20', year: '2026', status: 'pending', employeeId: 'emp-1' }
        );

        expect(db.arrears.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: {
                companyId: 'comp-1',
                AND: [{ employeeId: 'emp-1' }, { status: 'pending' }, { year: 2026 }],
            },
            skip: 20,
            take: 20,
        }));
        expect(result.pagination).toEqual({ page: 2, limit: 20, total: 45, totalPages: 3 });
    });

    it('limit 100 par cap hota hai', async () => {
        db.employeeBonus.findMany.mockResolvedValue([]);
        db.employeeBonus.count.mockResolvedValue(0);

        const result = await PayrollAdjustmentService.listBonuses('comp-1', {}, { limit: '500' });

        expect(result.pagination.limit).toBe(100);
    });

    it('cross-tenant revision detail -> 404', async () => {
        db.salaryRevision.findFirst.mockResolvedValue(null);

        await expect(
            PayrollAdjustmentService.getRevision('comp-1', 'rev-other')
        ).rejects.toMatchObject({ statusCode: 404, message: 'Revision not found' });
        expect(db.salaryRevision.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'rev-other', companyId: 'comp-1' },
        }));
    });
});

describe('reserved payroll labels (D7-D8)', () => {
    it('createComponent reserved name -> 400 exact message, koi DB write nahi', async () => {
        const res = mockRes();
        const req: any = { body: { name: 'Loan EMI', type: 'deduction' }, user: { companyId: 'comp-1' } };

        await createComponent(req, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'This name is reserved for automated payroll adjustments' });
        expect(db.salaryComponent.create).not.toHaveBeenCalled();
    });

    it('updateComponent rename reserved name par -> 400 exact message', async () => {
        db.salaryComponent.findFirst.mockResolvedValue({ id: 'sc-1', companyId: 'comp-1', name: 'Old' });
        const res = mockRes();
        const req: any = {
            params: { id: 'sc-1' },
            body: { name: 'Bonus' },
            user: { companyId: 'comp-1' },
        };

        await updateComponent(req, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'This name is reserved for automated payroll adjustments' });
        expect(db.salaryComponent.update).not.toHaveBeenCalled();
    });

    it('non-reserved name normal create hota hai', async () => {
        db.salaryComponent.create.mockResolvedValue({ id: 'sc-2', name: 'Special Allowance' });
        const res = mockRes();
        const req: any = {
            body: { name: 'Special Allowance', type: 'earning', calculationType: 'flat' },
            user: { companyId: 'comp-1' },
        };

        await createComponent(req, res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(db.salaryComponent.create).toHaveBeenCalled();
    });
});
