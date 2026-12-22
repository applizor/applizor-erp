import prisma from '@/prisma/client';
import { createJournalEntry } from '@/services/accounting.service';
import { getPostingAccount } from '@/services/posting-account.service';
import { notifyUserEvent } from '@/services/notification-preference.service';
import { PDFService } from '@/services/pdf.service';
import { FnfService } from '@/services/fnf.service';

// D7-T10: FnF settlement - frozen computation lines, preconditions, lifecycle,
// pay journal + closure side effects, company scoping, PDF.
jest.mock('@/prisma/client', () => {
    const mock: any = {
        $transaction: jest.fn(),
        employee: { findFirst: jest.fn(), update: jest.fn() },
        payroll: { findMany: jest.fn() },
        employeeLeaveBalance: { findMany: jest.fn() },
        arrears: { findMany: jest.fn(), updateMany: jest.fn() },
        employeeBonus: { findMany: jest.fn(), updateMany: jest.fn() },
        employeeLoan: { findMany: jest.fn(), updateMany: jest.fn() },
        loanInstallment: { count: jest.fn(), updateMany: jest.fn() },
        fnFSettlement: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
        exitDetail: { findFirst: jest.fn(), update: jest.fn() },
        journalEntry: { findFirst: jest.fn() },
        ledgerAccount: { findFirst: jest.fn() },
    };
    mock.$transaction.mockImplementation(async (arg: any) =>
        typeof arg === 'function' ? arg(mock) : Promise.all(arg)
    );
    return { __esModule: true, default: mock };
});
jest.mock('@/services/accounting.service', () => ({ createJournalEntry: jest.fn() }));
jest.mock('@/services/posting-account.service', () => ({
    getPostingAccount: jest.fn(),
    POSTING_ROLES: {
        BANK: 'bank',
        SALARY_EXPENSE: 'salary_expense',
        TDS_PAYABLE: 'tds_payable',
        LOAN_RECEIVABLE: 'loan_receivable',
    },
}));
jest.mock('@/services/notification-preference.service', () => ({ notifyUserEvent: jest.fn() }));
jest.mock('@/services/pdf.service', () => ({ PDFService: { generateGenericPDF: jest.fn() } }));

const db = prisma as any;

const employeeFixture = (overrides: Record<string, any> = {}) => ({
    id: 'emp-1',
    companyId: 'comp-1',
    firstName: 'Asha',
    lastName: 'Rao',
    employeeId: 'EMP-001',
    userId: 'user-emp',
    salary: 30000,
    dateOfJoining: new Date('2015-01-01'),
    exitDate: null,
    status: 'active',
    exitDetail: {
        id: 'exit-1',
        lastWorkingDay: new Date('2026-04-30'),
        resignationDate: new Date('2026-04-10'),
        clearanceDetails: null,
    },
    payrolls: [{ grossSalary: 60000 }],
    ...overrides,
});

const settlementFixture = (overrides: Record<string, any> = {}) => ({
    id: 'set-1',
    companyId: 'comp-1',
    employeeId: 'emp-1',
    exitDetailId: 'exit-1',
    lastWorkingDay: new Date('2026-04-30'),
    status: 'approved',
    gratuity: 0,
    leaveEncashment: 0,
    arrearsAmount: 0,
    bonusAmount: 0,
    otherEarnings: 0,
    noticeRecovery: 3000,
    loanRecovery: 10000,
    tds: 5000,
    otherDeductions: 2000,
    grossPayable: 100000,
    totalDeductions: 20000,
    netPayable: 80000,
    journalEntryId: null,
    lines: {
        earnings: [{ label: 'Gratuity', amount: 100000 }],
        deductions: [
            { label: 'Notice Recovery', amount: 3000 },
            { label: 'Loan Recovery', amount: 10000, ids: ['loan-1'] },
            { label: 'TDS', amount: 5000 },
            { label: 'Other Deductions', amount: 2000 },
        ],
        meta: { tenureYears: 11, lastGross: 60000, arrearsIds: [], bonusIds: [], loanIds: ['loan-1'] },
        grossPayable: 100000,
        totalDeductions: 20000,
        netPayable: 80000,
    },
    employee: {
        id: 'emp-1',
        firstName: 'Asha',
        lastName: 'Rao',
        employeeId: 'EMP-001',
        userId: 'user-emp',
    },
    ...overrides,
});

beforeEach(() => {
    db.$transaction.mockImplementation(async (arg: any) =>
        typeof arg === 'function' ? arg(db) : Promise.all(arg)
    );
    db.employee.findFirst.mockResolvedValue(employeeFixture());
    db.payroll.findMany.mockResolvedValue([]);
    db.employeeLeaveBalance.findMany.mockResolvedValue([]);
    db.arrears.findMany.mockResolvedValue([]);
    db.employeeBonus.findMany.mockResolvedValue([]);
    db.employeeLoan.findMany.mockResolvedValue([]);
    db.loanInstallment.count.mockResolvedValue(0);
    db.fnFSettlement.findFirst.mockResolvedValue(null);
    db.fnFSettlement.create.mockImplementation(async ({ data }: any) => ({ id: 'set-1', ...data }));
    db.fnFSettlement.update.mockImplementation(async ({ data }: any) => ({ id: 'set-1', ...data }));
    db.exitDetail.findFirst.mockResolvedValue({ id: 'exit-1', clearanceDetails: null });
    db.journalEntry.findFirst.mockResolvedValue(null);
    db.ledgerAccount.findFirst.mockResolvedValue({ id: 'bank-1', companyId: 'comp-1' });
    (getPostingAccount as jest.Mock).mockImplementation(async (_companyId: string, role: string) => ({
        id: `acct-${role}`,
        code: role,
    }));
    (createJournalEntry as jest.Mock).mockResolvedValue({ id: 'je-1' });
    (PDFService.generateGenericPDF as jest.Mock).mockResolvedValue(Buffer.from('pdf'));
});

describe('FnF computation (frozen §4.4)', () => {
    it('gratuity, leave encashment, arrears/bonus, loan recovery aur notice suggestion exactly calculate karta hai', async () => {
        db.employeeLeaveBalance.findMany.mockResolvedValue([
            { year: 2025, allocated: 20, carriedOver: 5, used: 3 }, // 22 days -> cap 30
        ]);
        db.arrears.findMany.mockResolvedValue([
            { id: 'ar-1', amount: 5000, adjustedAmount: 1000 },
            { id: 'ar-2', amount: -2000, adjustedAmount: 0 },
        ]);
        db.employeeBonus.findMany.mockResolvedValue([{ id: 'bon-1', amount: 3000 }]);
        db.employeeLoan.findMany.mockResolvedValue([{ id: 'loan-1', outstandingPrincipal: 15000 }]);

        const preview = await FnfService.preview('comp-1', { employeeId: 'emp-1' });

        // completedYears 2015-01-01 -> 2026-04-30 = 11; gratuity = floor(60000 × 15/26 × 11)
        expect(preview.gratuity).toBe(380769);
        // 22 days × (60000/30)
        expect(preview.leaveEncashment).toBe(44000);
        // (5000-1000) + (-2000) = 2000 signed
        expect(preview.arrearsAmount).toBe(2000);
        expect(preview.bonusAmount).toBe(3000);
        expect(preview.loanRecovery).toBe(15000);
        // 30 - 20 days = 10 din × 2000
        expect(preview.noticeRecovery).toBe(20000);
        expect(preview.grossPayable).toBe(429769);
        expect(preview.totalDeductions).toBe(35000);
        expect(preview.netPayable).toBe(394769);

        // Itemized snapshot: ids recovered included.
        expect(preview.lines.meta.arrearsIds).toEqual(['ar-1', 'ar-2']);
        expect(preview.lines.meta.bonusIds).toEqual(['bon-1']);
        expect(preview.lines.meta.loanIds).toEqual(['loan-1']);
        expect(preview.lines.earnings.map((line) => line.label)).toEqual([
            'Gratuity', 'Leave Encashment', 'Arrears', 'Bonus',
        ]);
    });

    it('lastGross latest paid payroll se, warna Employee.salary se, warna 0 se aata hai', async () => {
        db.employee.findFirst
            .mockResolvedValueOnce(employeeFixture({ payrolls: [] }))
            .mockResolvedValueOnce(employeeFixture({ payrolls: [], salary: null }));
        db.employeeLeaveBalance.findMany.mockResolvedValue([]);

        const withSalary = await FnfService.preview('comp-1', { employeeId: 'emp-1' });
        const withoutSalary = await FnfService.preview('comp-1', { employeeId: 'emp-1' });

        expect(withSalary.lines.meta.lastGross).toBe(30000);
        expect(withoutSalary.lines.meta.lastGross).toBe(0);
    });

    it('5 saal se kam tenure par gratuity 0 hoti hai', async () => {
        db.employee.findFirst.mockResolvedValue(employeeFixture({
            dateOfJoining: new Date('2024-01-01'),
        }));

        const preview = await FnfService.preview('comp-1', { employeeId: 'emp-1' });
        expect(preview.gratuity).toBe(0);
    });

    it('preview preconditions ko warnings deta hai (throw nahi) aur kuch persist nahi karta', async () => {
        db.employee.findFirst.mockResolvedValue(employeeFixture({ exitDetail: null }));
        db.exitDetail.findFirst.mockResolvedValue(null);
        db.payroll.findMany.mockResolvedValue([{ month: 3, year: 2026 }, { month: 4, year: 2026 }]);
        db.loanInstallment.count.mockResolvedValue(2);
        db.fnFSettlement.findFirst.mockResolvedValue({ id: 'set-active' });

        const preview = await FnfService.preview('comp-1', {
            employeeId: 'emp-1',
            lastWorkingDay: '2026-04-30',
        });

        expect(preview.warnings).toEqual([
            'No exit record for this employee',
            'Post or disburse pending payrolls first: 3/2026, 4/2026',
            'Run loan settlement first (POST /payroll/loans/settle)',
            'An active FnF settlement already exists',
        ]);
        expect(db.fnFSettlement.create).not.toHaveBeenCalled();
    });

    it('preview bina ExitDetail aur bina lastWorkingDay -> 400', async () => {
        db.employee.findFirst.mockResolvedValue(employeeFixture({ exitDetail: null }));

        await expect(
            FnfService.preview('comp-1', { employeeId: 'emp-1' })
        ).rejects.toMatchObject({ statusCode: 400, message: 'lastWorkingDay is required' });
    });

    it('dusri company ka employee -> 404', async () => {
        db.employee.findFirst.mockResolvedValue(null);

        await expect(
            FnfService.preview('comp-1', { employeeId: 'emp-other' })
        ).rejects.toMatchObject({ statusCode: 404, message: 'Employee not found' });
    });
});

describe('FnF create / update (draft snapshot)', () => {
    it('draft snapshot persist karta hai (exitDetailId, lines, computed totals)', async () => {
        db.employeeLeaveBalance.findMany.mockResolvedValue([]);

        const created = await FnfService.create('comp-1', 'user-1', {
            employeeId: 'emp-1',
            notes: 'final settlement',
        });

        expect(db.fnFSettlement.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                companyId: 'comp-1',
                employeeId: 'emp-1',
                exitDetailId: 'exit-1',
                status: 'draft',
                gratuity: 380769,
                createdById: 'user-1',
                notes: 'final settlement',
            }),
        });
        expect(created.status).toBe('draft');
    });

    it('ExitDetail missing + LWD diya -> strict 400 No exit record', async () => {
        db.employee.findFirst.mockResolvedValue(employeeFixture({ exitDetail: null }));
        db.exitDetail.findFirst.mockResolvedValue(null);

        await expect(
            FnfService.create('comp-1', 'user-1', { employeeId: 'emp-1', lastWorkingDay: '2026-04-30' })
        ).rejects.toMatchObject({ statusCode: 400, message: 'No exit record for this employee' });
    });

    it('processed payroll pending -> 409 exact period list', async () => {
        db.payroll.findMany.mockResolvedValue([{ month: 3, year: 2026 }, { month: 4, year: 2026 }]);

        await expect(
            FnfService.create('comp-1', 'user-1', { employeeId: 'emp-1' })
        ).rejects.toMatchObject({
            statusCode: 409,
            message: 'Post or disburse pending payrolls first: 3/2026, 4/2026',
        });
    });

    it('paid payroll par unsettled installments -> 409 loan settlement hint', async () => {
        db.loanInstallment.count.mockResolvedValue(2);

        await expect(
            FnfService.create('comp-1', 'user-1', { employeeId: 'emp-1' })
        ).rejects.toMatchObject({
            statusCode: 409,
            message: 'Run loan settlement first (POST /payroll/loans/settle)',
        });
    });

    it('draft par overrides apply hote hain aur totals recompute hote hain', async () => {
        db.fnFSettlement.findFirst.mockResolvedValue({
            id: 'set-1',
            companyId: 'comp-1',
            employeeId: 'emp-1',
            status: 'draft',
            gratuity: 100000,
            leaveEncashment: 0,
            arrearsAmount: 0,
            bonusAmount: 0,
            otherEarnings: 0,
            noticeRecovery: 0,
            loanRecovery: 0,
            tds: 0,
            otherDeductions: 0,
            lines: { meta: { tenureYears: 6, lastGross: 50000, arrearsIds: [], bonusIds: [], loanIds: [] } },
        });

        await FnfService.update('comp-1', 'set-1', { tds: 5000, otherDeductions: 1000 });

        expect(db.fnFSettlement.update).toHaveBeenCalledWith({
            where: { id: 'set-1' },
            data: expect.objectContaining({
                tds: 5000,
                otherDeductions: 1000,
                grossPayable: 100000,
                totalDeductions: 6000,
                netPayable: 94000,
            }),
        });
    });

    it('approved settlement editable nahi hai (409)', async () => {
        db.fnFSettlement.findFirst.mockResolvedValue({ id: 'set-1', status: 'approved' });

        await expect(
            FnfService.update('comp-1', 'set-1', { tds: 100 })
        ).rejects.toMatchObject({ statusCode: 409, message: 'Only draft settlements can be edited' });
    });
});

describe('FnF approve / cancel', () => {
    it('draft ko approve karta hai jab preconditions pass hon', async () => {
        db.fnFSettlement.findFirst
            .mockResolvedValueOnce({ id: 'set-1', companyId: 'comp-1', employeeId: 'emp-1', status: 'draft', netPayable: 1000, lastWorkingDay: new Date('2026-04-30') })
            .mockResolvedValueOnce(null); // active settlement check (self excluded)

        const approved = await FnfService.approve('comp-1', 'user-1', 'set-1');

        expect(db.fnFSettlement.update).toHaveBeenCalledWith({
            where: { id: 'set-1' },
            data: expect.objectContaining({ status: 'approved', approvedById: 'user-1' }),
        });
        expect(approved.status).toBe('approved');
    });

    it('negative net payable approve par 400 exact message', async () => {
        db.fnFSettlement.findFirst.mockResolvedValueOnce({
            id: 'set-1', companyId: 'comp-1', employeeId: 'emp-1', status: 'draft', netPayable: -5,
            lastWorkingDay: new Date('2026-04-30'),
        });

        await expect(
            FnfService.approve('comp-1', 'user-1', 'set-1')
        ).rejects.toMatchObject({ statusCode: 400, message: 'Net payable is negative; adjust deductions' });
    });

    it('draft/approved cancel hota hai; paid nahi (409)', async () => {
        db.fnFSettlement.findFirst.mockResolvedValueOnce({ id: 'set-1', status: 'approved' });
        await FnfService.cancel('comp-1', 'set-1');
        expect(db.fnFSettlement.update).toHaveBeenCalledWith({ where: { id: 'set-1' }, data: { status: 'cancelled' } });

        db.fnFSettlement.findFirst.mockResolvedValueOnce({ id: 'set-2', status: 'paid' });
        await expect(
            FnfService.cancel('comp-1', 'set-2')
        ).rejects.toMatchObject({ statusCode: 409 });
    });
});

describe('FnF pay (journal + closure)', () => {
    it('balanced journal post karta hai aur loans/arrears/bonus/exit/employee close karta hai', async () => {
        db.fnFSettlement.findFirst
            .mockResolvedValueOnce(settlementFixture())
            .mockResolvedValueOnce(settlementFixture({ status: 'paid' }));
        db.exitDetail.findFirst.mockResolvedValue({
            id: 'exit-1',
            clearanceDetails: {
                IT: { status: 'cleared' },
                HR: { status: 'cleared' },
                Finance: { status: 'cleared' },
                Admin: { status: 'cleared' },
            },
        });

        const result = await FnfService.pay('comp-1', 'user-1', 'set-1', { paymentDate: '2026-05-05' });

        // Dr 100000-3000-2000=95000; Cr TDS 5000 + Loan 10000 + Bank 80000 = 95000.
        expect(createJournalEntry).toHaveBeenCalledWith(
            'comp-1',
            new Date('2026-05-05'),
            'Full & Final Settlement - Asha Rao',
            'FNF-EMP-001-set-1',
            [
                { accountId: 'acct-salary_expense', debit: 95000, credit: 0 },
                { accountId: 'acct-tds_payable', debit: 0, credit: 5000 },
                { accountId: 'acct-loan_receivable', debit: 0, credit: 10000 },
                { accountId: 'acct-bank', debit: 0, credit: 80000 },
            ],
            true,
            'user-1',
            db
        );

        expect(db.fnFSettlement.update).toHaveBeenCalledWith({
            where: { id: 'set-1' },
            data: { status: 'paid', paidAt: expect.any(Date), journalEntryId: 'je-1' },
        });
        expect(db.employeeLoan.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { employeeId: 'emp-1', companyId: 'comp-1', status: 'active' },
        }));
        expect(db.loanInstallment.updateMany).toHaveBeenCalled();
        expect(db.arrears.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { employeeId: 'emp-1', companyId: 'comp-1', status: 'pending' },
            data: { status: 'settled' },
        }));
        expect(db.employeeBonus.updateMany).toHaveBeenCalled();
        expect(db.exitDetail.update).toHaveBeenCalledWith({
            where: { id: 'exit-1' },
            data: { fnfStatus: 'completed' },
        });
        expect(db.employee.update).toHaveBeenCalledWith({
            where: { id: 'emp-1' },
            data: { status: 'inactive', exitDate: new Date('2026-04-30') },
        });
        expect(notifyUserEvent).toHaveBeenCalledWith('user-emp', 'fnf_settlement', expect.any(Object));
        expect(result!.status).toBe('paid');
    });

    it('0 amounts wali lines journal se omit hoti hain', async () => {
        db.fnFSettlement.findFirst
            .mockResolvedValueOnce(settlementFixture({
                tds: 0,
                loanRecovery: 0,
                noticeRecovery: 0,
                otherDeductions: 0,
                grossPayable: 80000,
                totalDeductions: 0,
                netPayable: 80000,
            }))
            .mockResolvedValueOnce(settlementFixture({ status: 'paid' }));

        await FnfService.pay('comp-1', 'user-1', 'set-1', {});

        expect(createJournalEntry).toHaveBeenCalledWith(
            'comp-1',
            expect.any(Date),
            expect.any(String),
            'FNF-EMP-001-set-1',
            [
                { accountId: 'acct-salary_expense', debit: 80000, credit: 0 },
                { accountId: 'acct-bank', debit: 0, credit: 80000 },
            ],
            true,
            'user-1',
            db
        );
    });

    it('clearance pending -> 409 exact message', async () => {
        db.fnFSettlement.findFirst.mockResolvedValueOnce(settlementFixture());
        db.exitDetail.findFirst.mockResolvedValue({
            id: 'exit-1',
            clearanceDetails: { IT: { status: 'cleared' }, HR: { status: 'pending' } },
        });

        await expect(
            FnfService.pay('comp-1', 'user-1', 'set-1', {})
        ).rejects.toMatchObject({ statusCode: 409, message: 'Exit clearances are pending' });
    });

    it('existing journal reference -> 409 FnF already paid (idempotent)', async () => {
        db.fnFSettlement.findFirst.mockResolvedValueOnce(settlementFixture());
        db.journalEntry.findFirst.mockResolvedValue({ id: 'je-old' });

        await expect(
            FnfService.pay('comp-1', 'user-1', 'set-1', {})
        ).rejects.toMatchObject({ statusCode: 409, message: 'FnF already paid' });
        expect(createJournalEntry).not.toHaveBeenCalled();
    });

    it('non-approved settlement pay nahi hota (409)', async () => {
        db.fnFSettlement.findFirst.mockResolvedValueOnce(settlementFixture({ status: 'draft' }));

        await expect(
            FnfService.pay('comp-1', 'user-1', 'set-1', {})
        ).rejects.toMatchObject({ statusCode: 409, message: 'FnF settlement is not approved' });
    });

    it('bankAccountId dusri company ka ho to 404', async () => {
        db.fnFSettlement.findFirst.mockResolvedValueOnce(settlementFixture());
        db.ledgerAccount.findFirst.mockResolvedValue(null);

        await expect(
            FnfService.pay('comp-1', 'user-1', 'set-1', { bankAccountId: 'acct-other' })
        ).rejects.toMatchObject({ statusCode: 404, message: 'Bank account not found' });
    });
});

describe('FnF scoping + PDF', () => {
    it('cross-tenant settlement detail -> 404', async () => {
        db.fnFSettlement.findFirst.mockResolvedValue(null);

        await expect(
            FnfService.getById('comp-1', 'set-other')
        ).rejects.toMatchObject({ statusCode: 404, message: 'FnF settlement not found' });
        expect(db.fnFSettlement.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'set-other', companyId: 'comp-1' },
        }));
    });

    it('PDF generic engine se generate hota hai (company + employee context)', async () => {
        db.fnFSettlement.findFirst.mockResolvedValue(settlementFixture({
            company: { id: 'comp-1', name: 'Acme', address: 'Pune', currency: 'INR' },
            notes: 'thanks',
            employee: {
                id: 'emp-1', firstName: 'Asha', lastName: 'Rao', employeeId: 'EMP-001',
                dateOfJoining: new Date('2015-01-01'), position: null, department: null,
            },
        }));

        const pdf = await FnfService.generatePdf('comp-1', 'set-1');

        expect(pdf).toEqual(Buffer.from('pdf'));
        const [html, data] = (PDFService.generateGenericPDF as jest.Mock).mock.calls[0];
        expect(html).toContain('Full &amp; Final Settlement Statement');
        expect(html).toContain('Asha Rao');
        expect(data.company.name).toBe('Acme');
    });
});
