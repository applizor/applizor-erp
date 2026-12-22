/**
 * D7-T07: revisions / arrears / bonus REAL Postgres par (applizor_erp_test).
 *
 * PayrollAdjustmentService ke through end-to-end: revision apply (structure
 * replace + Employee.salary sync + arrears generation), manual arrear + cancel
 * rules, bonus create + statutory preview, aur company scoping. Koi mock nahi -
 * asli extended Prisma client.
 */
import { asCompany, disconnectPrisma, prisma } from './helpers';
import { cleanupFactories, companyFactory, employeeFactory, userFactory } from './factories';
import { PayrollAdjustmentService } from '../../src/services/payroll-adjustment.service';

describe('payroll adjustments: revisions, arrears, bonus (real Postgres)', () => {
    let company: Awaited<ReturnType<typeof companyFactory>>;
    let otherCompany: Awaited<ReturnType<typeof companyFactory>>;
    let user: Awaited<ReturnType<typeof userFactory>>;
    let employee: Awaited<ReturnType<typeof employeeFactory>>;
    let basic: { id: string };
    let hra: { id: string };
    let revisionId: string;

    beforeAll(async () => {
        company = await companyFactory({ name: 'Adjustment Integration Co' });
        otherCompany = await companyFactory({ name: 'Other Tenant Co' });
        user = await userFactory({ companyId: company.id });
        employee = await employeeFactory({ companyId: company.id });

        basic = await prisma.salaryComponent.create({
            data: { companyId: company.id, name: 'Basic', type: 'earning' },
        });
        hra = await prisma.salaryComponent.create({
            data: { companyId: company.id, name: 'HRA', type: 'earning' },
        });

        // Purani structure: earnings 10000 + 2000 = 12000 monthly gross.
        await prisma.employeeSalaryStructure.create({
            data: {
                employeeId: employee.id,
                ctc: 60000,
                netSalary: 55000,
                effectiveDate: new Date('2026-01-01'),
                components: {
                    create: [
                        { componentId: basic.id, monthlyAmount: 10000 },
                        { componentId: hra.id, monthlyAmount: 2000 },
                    ],
                },
            },
        });

        // Processed payrolls: Mar (effective se pehle), Apr, May; Jun draft (ignore).
        const payrollBase = { employeeId: employee.id, basicSalary: 10000, netSalary: 9000 };
        await prisma.payroll.create({
            data: {
                ...payrollBase, month: 3, year: 2026, grossSalary: 12000, status: 'processed',
                earningsBreakdown: { Basic: 10000, HRA: 2000 },
            },
        });
        await prisma.payroll.create({
            data: {
                ...payrollBase, month: 4, year: 2026, grossSalary: 12000, status: 'paid',
                earningsBreakdown: { Basic: 10000, HRA: 2000 },
            },
        });
        await prisma.payroll.create({
            data: {
                ...payrollBase, month: 5, year: 2026, grossSalary: 6000, status: 'processed',
                earningsBreakdown: { Basic: 5000, HRA: 1000 },
            },
        });
        await prisma.payroll.create({
            data: {
                ...payrollBase, month: 6, year: 2026, grossSalary: 12000, status: 'draft',
                earningsBreakdown: { Basic: 10000, HRA: 2000 },
            },
        });
    });

    afterAll(async () => {
        await prisma.auditLog.deleteMany({ where: { companyId: company.id } });
        await cleanupFactories();
        await disconnectPrisma();
    });

    it('applies the revision atomically: structure replaced, salary synced, revision + arrears rows', async () => {
        const result = await asCompany(company.id, user.id, () =>
            PayrollAdjustmentService.applyRevision(company.id, user.id, {
                employeeId: employee.id,
                effectiveDate: '2026-04-15',
                ctc: 50000,
                netSalary: 45000,
                components: [
                    { componentId: basic.id, monthlyAmount: 12000 },
                    { componentId: hra.id, monthlyAmount: 3000 },
                ],
                notes: 'integration revision',
            })
        );

        revisionId = result.revision.id;
        expect(result.revision.status).toBe('applied');
        expect(Number(result.revision.previousMonthlyGross)).toBe(12000);
        expect(Number(result.revision.newMonthlyGross)).toBe(15000);

        // Structure: components replaced, header updated.
        const structure = await prisma.employeeSalaryStructure.findUnique({
            where: { employeeId: employee.id },
            include: { components: true },
        });
        expect(Number(structure!.ctc)).toBe(50000);
        expect(structure!.components).toHaveLength(2);
        expect(
            structure!.components
                .map((row) => ({ id: row.componentId, amount: Number(row.monthlyAmount) }))
                .sort((a, b) => a.id.localeCompare(b.id))
        ).toEqual(
            [
                { id: basic.id, amount: 12000 },
                { id: hra.id, amount: 3000 },
            ].sort((a, b) => a.id.localeCompare(b.id))
        );

        // Employee.salary quick-access sync.
        const employeeAfter = await prisma.employee.findUnique({ where: { id: employee.id } });
        expect(Number(employeeAfter!.salary)).toBe(50000);

        // Arrears: Apr (ratio 1 -> 3000) + May (ratio 0.5 -> 1500); Mar effective se pehle, Jun draft.
        expect(result.arrearsCreated).toBe(2);
        expect(result.totalArrears).toBe(4500);
        const arrears = await prisma.arrears.findMany({
            where: { revisionId },
            orderBy: [{ year: 'asc' }, { month: 'asc' }],
        });
        expect(arrears.map((row) => ({ month: row.month, amount: Number(row.amount) }))).toEqual([
            { month: 4, amount: 3000 },
            { month: 5, amount: 1500 },
        ]);
        expect(arrears[0].reason).toBe('Salary revision effective 2026-04-15');
        expect(arrears[0].status).toBe('pending');
    });

    it('manual arrear can be cancelled while pending; included arrear is rejected', async () => {
        const manual = await asCompany(company.id, user.id, () =>
            PayrollAdjustmentService.createManualArrear(company.id, user.id, {
                employeeId: employee.id,
                month: 6,
                year: 2026,
                amount: -500,
                reason: 'Manual recovery',
            })
        );
        expect(manual.revisionId).toBeNull();
        expect(Number(manual.amount)).toBe(-500);

        const cancelled = await asCompany(company.id, () =>
            PayrollAdjustmentService.cancelArrear(company.id, manual.id)
        );
        expect(cancelled!.status).toBe('cancelled');

        // Included arrear (payroll claim ke baad) cancel nahi hota.
        const included = await prisma.arrears.create({
            data: {
                companyId: company.id,
                employeeId: employee.id,
                month: 7,
                year: 2026,
                amount: 100,
                status: 'included',
            },
        });
        await expect(
            asCompany(company.id, () => PayrollAdjustmentService.cancelArrear(company.id, included.id))
        ).rejects.toMatchObject({ statusCode: 409, message: 'Arrears already included in payroll' });
    });

    it('bonus create persists and statutory preview suggests from eligible months only', async () => {
        const bonus = await asCompany(company.id, user.id, () =>
            PayrollAdjustmentService.createBonus(company.id, user.id, {
                employeeId: employee.id,
                type: 'statutory',
                amount: 2000,
                month: 5,
                year: 2026,
            })
        );
        expect(bonus.taxable).toBe(true);

        // FY 2026-27 (Apr-Mar): Apr gross 12000 (basic 10000) + May gross 6000 (basic 5000) eligible.
        const preview = await asCompany(company.id, () =>
            PayrollAdjustmentService.statutoryBonusPreview(company.id, {
                employeeId: employee.id,
                financialYear: '2026-27',
                rate: 10,
            })
        );
        expect(preview).toEqual({
            eligible: true,
            rate: 10,
            eligibleMonths: 2,
            eligibleBasic: 15000,
            suggestedAmount: 1500,
        });

        // Preview kuch persist nahi karta.
        const bonusCount = await prisma.employeeBonus.count({ where: { employeeId: employee.id } });
        expect(bonusCount).toBe(1);
    });

    it('cross-tenant revision id returns 404', async () => {
        await expect(
            asCompany(otherCompany.id, () =>
                PayrollAdjustmentService.getRevision(otherCompany.id, revisionId)
            )
        ).rejects.toMatchObject({ statusCode: 404, message: 'Revision not found' });
    });
});
