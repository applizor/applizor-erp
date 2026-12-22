/**
 * D7-T10: FnF settlement REAL Postgres par (applizor_erp_test).
 *
 * FnfService ke through end-to-end: computation snapshot, draft -> approve ->
 * pay (balanced journal + loan/arrears/bonus/exit/employee closure), idempotent
 * re-pay guard, pending processed payroll block, aur company scoping.
 */
import { asCompany, disconnectPrisma, prisma } from './helpers';
import { cleanupFactories, companyFactory, employeeFactory, userFactory } from './factories';
import { FnfService } from '../../src/services/fnf.service';

describe('FnF settlement (real Postgres)', () => {
    let company: Awaited<ReturnType<typeof companyFactory>>;
    let otherCompany: Awaited<ReturnType<typeof companyFactory>>;
    let user: Awaited<ReturnType<typeof userFactory>>;
    let employee: Awaited<ReturnType<typeof employeeFactory>>;
    let blockedEmployee: Awaited<ReturnType<typeof employeeFactory>>;
    let settlementId: string;

    beforeAll(async () => {
        company = await companyFactory({ name: 'FnF Integration Co' });
        otherCompany = await companyFactory({ name: 'Other Tenant Co' });
        user = await userFactory({ companyId: company.id });
        employee = await employeeFactory({
            companyId: company.id,
            dateOfJoining: new Date('2015-01-01'),
        });
        blockedEmployee = await employeeFactory({
            companyId: company.id,
            dateOfJoining: new Date('2020-01-01'),
        });

        for (const emp of [employee, blockedEmployee]) {
            await prisma.exitDetail.create({
                data: {
                    employeeId: emp.id,
                    resignationDate: new Date('2026-04-10'),
                    lastWorkingDay: new Date('2026-04-30'),
                },
            });
        }

        // Latest paid payroll -> lastGross 60000; processed payroll blockedEmployee par.
        await prisma.payroll.create({
            data: {
                employeeId: employee.id,
                month: 4,
                year: 2026,
                basicSalary: 30000,
                grossSalary: 60000,
                netSalary: 55000,
                status: 'paid',
            },
        });
        await prisma.payroll.create({
            data: {
                employeeId: blockedEmployee.id,
                month: 3,
                year: 2026,
                basicSalary: 20000,
                grossSalary: 40000,
                netSalary: 38000,
                status: 'processed',
            },
        });

        await prisma.arrears.create({
            data: {
                companyId: company.id,
                employeeId: employee.id,
                month: 4,
                year: 2026,
                amount: 5000,
                reason: 'integration arrear',
            },
        });
        await prisma.employeeBonus.create({
            data: {
                companyId: company.id,
                employeeId: employee.id,
                type: 'performance',
                amount: 3000,
                month: 4,
                year: 2026,
            },
        });
    });

    afterAll(async () => {
        // JournalEntryLine -> LedgerAccount FK restrict: company cascade se pehle journals.
        await prisma.journalEntry.deleteMany({ where: { companyId: company.id } });
        await prisma.auditLog.deleteMany({ where: { companyId: company.id } });
        await cleanupFactories();
        await disconnectPrisma();
    });

    it('computes the frozen snapshot: gratuity, pending arrears/bonus, notice suggestion', async () => {
        const preview = await asCompany(company.id, user.id, () =>
            FnfService.preview(company.id, { employeeId: employee.id })
        );

        // 11 completed years × 60000 × 15/26
        expect(preview.gratuity).toBe(380769);
        expect(preview.leaveEncashment).toBe(0);
        expect(preview.arrearsAmount).toBe(5000);
        expect(preview.bonusAmount).toBe(3000);
        // 30 - 20 din notice = 10 × 2000
        expect(preview.noticeRecovery).toBe(20000);
        expect(preview.grossPayable).toBe(388769);
        expect(preview.totalDeductions).toBe(20000);
        expect(preview.netPayable).toBe(368769);
        expect(preview.warnings).toEqual([]);
    });

    it('blocks a draft while a processed payroll exists up to the last working day', async () => {
        await expect(
            asCompany(company.id, user.id, () =>
                FnfService.create(company.id, user.id, { employeeId: blockedEmployee.id })
            )
        ).rejects.toMatchObject({
            statusCode: 409,
            message: 'Post or disburse pending payrolls first: 3/2026',
        });
    });

    it('persists a draft, approves and pays with one balanced journal + closure side effects', async () => {
        const draft = await asCompany(company.id, user.id, () =>
            FnfService.create(company.id, user.id, { employeeId: employee.id, notes: 'integration' })
        );
        settlementId = draft.id;
        expect(draft.status).toBe('draft');
        expect(draft.exitDetailId).toBeTruthy();

        const approved = await asCompany(company.id, user.id, () =>
            FnfService.approve(company.id, user.id, settlementId)
        );
        expect(approved.status).toBe('approved');

        const paid = await asCompany(company.id, user.id, () =>
            FnfService.pay(company.id, user.id, settlementId, { paymentDate: '2026-05-05' })
        );
        expect(paid!.status).toBe('paid');
        expect(paid!.journalEntryId).toBeTruthy();

        const employeeRow = await prisma.employee.findUnique({ where: { id: employee.id } });
        const employeeCode = employeeRow!.employeeId;
        const entry = await prisma.journalEntry.findFirst({
            where: { companyId: company.id, reference: `FNF-${employeeCode}-${settlementId}` },
            include: { lines: true },
        });
        expect(entry).toBeTruthy();
        expect(entry!.status).toBe('posted');
        const debit = entry!.lines.reduce((sum, line) => sum + Number(line.debit), 0);
        const credit = entry!.lines.reduce((sum, line) => sum + Number(line.credit), 0);
        expect(debit).toBe(368769);
        expect(credit).toBe(368769);

        // Closure: exit complete, employee inactive with exitDate.
        const exitRow = await prisma.exitDetail.findUnique({ where: { employeeId: employee.id } });
        expect(exitRow!.fnfStatus).toBe('completed');
        expect(employeeRow!.status).toBe('inactive');
        expect(employeeRow!.exitDate).toEqual(new Date('2026-04-30'));

        // Arrears/bonus settle ho gaye.
        const arrears = await prisma.arrears.findMany({ where: { employeeId: employee.id } });
        expect(arrears.every((row) => row.status === 'settled')).toBe(true);
        const bonuses = await prisma.employeeBonus.findMany({ where: { employeeId: employee.id } });
        expect(bonuses.every((row) => row.status === 'settled')).toBe(true);
    });

    it('re-pay is rejected with 409 and never duplicates the journal', async () => {
        await expect(
            asCompany(company.id, user.id, () =>
                FnfService.pay(company.id, user.id, settlementId, {})
            )
        ).rejects.toMatchObject({ statusCode: 409, message: 'FnF settlement is not approved' });

        const journalCount = await prisma.journalEntry.count({
            where: { companyId: company.id, reference: { contains: settlementId } },
        });
        expect(journalCount).toBe(1);
    });

    it('cross-tenant settlement id returns 404', async () => {
        await expect(
            asCompany(otherCompany.id, () => FnfService.getById(otherCompany.id, settlementId))
        ).rejects.toMatchObject({ statusCode: 404, message: 'FnF settlement not found' });
    });
});
