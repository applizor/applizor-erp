import prisma from '@/prisma/client';
import { Form16Error, Form16Service } from '@/services/form16.service';
import { PDFService } from '@/services/pdf.service';
import { notifyUserEvent } from '@/services/notification-preference.service';

// D7-T11: Form-16 service - country gate, Part A/B snapshot mapping, skip reasons,
// certificate numbering + P2002 retry, issued immutability, self-service issued-only.
// Frozen contract: spec docs/superpowers/specs/2026-12-20-hrms-payroll-depth.md §4.5.

jest.mock('@/prisma/client', () => {
    const mock: any = {
        $transaction: jest.fn(),
        company: { findUnique: jest.fn() },
        country: { findUnique: jest.fn() },
        employee: { findUnique: jest.fn(), findMany: jest.fn(), findFirst: jest.fn() },
        payroll: { findMany: jest.fn() },
        taxDeclaration: { findMany: jest.fn() },
        form16Statement: {
            findUnique: jest.fn(),
            findFirst: jest.fn(),
            findMany: jest.fn(),
            count: jest.fn(),
            upsert: jest.fn(),
            updateMany: jest.fn(),
        },
    };
    mock.$transaction.mockImplementation(async (arg: any) =>
        typeof arg === 'function' ? arg(mock) : Promise.all(arg)
    );
    return { __esModule: true, default: mock };
});

jest.mock('@/services/pdf.service', () => ({
    PDFService: { generateGenericPDF: jest.fn() },
}));

jest.mock('@/services/notification-preference.service', () => ({
    notifyUserEvent: jest.fn().mockResolvedValue(undefined),
}));

const db = prisma as any;

const companyRow = {
    id: 'comp-1',
    name: 'Acme Corp',
    legalName: 'Acme Corp Pvt Ltd',
    address: '1 MG Road',
    city: 'Pune',
    state: 'Maharashtra',
    country: 'India',
    tan: 'TAN123',
    pan: 'PAN123',
    pdfMarginTop: 100,
    pdfMarginBottom: 60,
    pdfMarginLeft: 30,
    pdfMarginRight: 30,
};

const employeeRow = {
    id: 'emp-1',
    firstName: 'Asha',
    lastName: 'Rao',
    employeeId: 'EMP001',
    panNumber: 'ABCDE1234F',
    permanentAddress: 'Flat 1, Pune',
    currentAddress: null,
    userId: 'user-emp',
    position: { title: 'Engineer' },
};

const payrollRows = [
    { employeeId: 'emp-1', month: 4, year: 2025, grossSalary: 400000, deductionsBreakdown: { TDS: 5000, PF: 1200 } },
    { employeeId: 'emp-1', month: 5, year: 2025, grossSalary: 400000, deductionsBreakdown: { 'Income Tax': 5000 } },
    { employeeId: 'emp-1', month: 1, year: 2026, grossSalary: 400000, deductionsBreakdown: { TDS: 7000 } },
];

const declarationRow = {
    employeeId: 'emp-1',
    regime: 'old',
    totalAmount: 150000,
    investments: [
        { status: 'approved', approvedAmount: 100000 },
        { status: 'approved', approvedAmount: 50000 },
        { status: 'pending', approvedAmount: null },
    ],
};

const statementRow = (overrides: Record<string, any> = {}) => ({
    id: 'stmt-1',
    employeeId: 'emp-1',
    financialYear: '2025-26',
    certificateNo: null,
    status: 'generated',
    partA: {
        employerName: 'Acme Corp',
        financialYear: '2025-26',
        assessmentYear: '2026-27',
        quarters: { Q1: 10000, Q2: 0, Q3: 0, Q4: 7000 },
        totalTds: 17000,
    },
    partB: { regime: 'old', totalTax: 62400, tdsDeducted: 17000 },
    employee: { id: 'emp-1', firstName: 'Asha', lastName: 'Rao', employeeId: 'EMP001' },
    ...overrides,
});

beforeEach(() => {
    jest.clearAllMocks();
    // jest.config resetMocks:true - implementations har test se pehle dobara lagti hain.
    (db.$transaction as jest.Mock).mockImplementation(async (arg: any) =>
        typeof arg === 'function' ? arg(db) : Promise.all(arg)
    );
    // Ek hi company.findUnique teen alag selects ke liye (country, fiscal, snapshot).
    (db.company.findUnique as jest.Mock).mockImplementation(async (args: any) => {
        const select = args?.select || {};
        if (select.countryId) return { countryId: 'country-in' };
        if (select.fiscalYearStartMonth) return { fiscalYearStartMonth: 4, fiscalYearStartDay: 1 };
        return companyRow;
    });
    (db.country.findUnique as jest.Mock).mockResolvedValue({ code: 'IN' });
    (db.employee.findMany as jest.Mock).mockResolvedValue([employeeRow]);
    (db.employee.findFirst as jest.Mock).mockResolvedValue(employeeRow);
    (db.employee.findUnique as jest.Mock).mockResolvedValue({ id: 'emp-1' });
    (db.payroll.findMany as jest.Mock).mockResolvedValue(payrollRows);
    (db.taxDeclaration.findMany as jest.Mock).mockResolvedValue([declarationRow]);
    (db.form16Statement.findUnique as jest.Mock).mockResolvedValue(null);
    (db.form16Statement.findFirst as jest.Mock).mockResolvedValue(statementRow());
    (db.form16Statement.findMany as jest.Mock).mockResolvedValue([]);
    (db.form16Statement.count as jest.Mock).mockResolvedValue(0);
    (db.form16Statement.upsert as jest.Mock).mockResolvedValue(statementRow());
    (db.form16Statement.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
    (PDFService.generateGenericPDF as jest.Mock).mockResolvedValue(Buffer.from('%PDF-1.4'));
    (notifyUserEvent as jest.Mock).mockResolvedValue(undefined);
});

describe('D7-T11 Form-16 helpers', () => {
    it('parseFinancialYear consecutive years validate karta hai', () => {
        expect(Form16Service.parseFinancialYear('2025-26')).toBe(2025);
        expect(() => Form16Service.parseFinancialYear('2025-27')).toThrow(
            expect.objectContaining({ statusCode: 400, message: 'Invalid financial year' })
        );
        expect(() => Form16Service.parseFinancialYear('abc')).toThrow(
            expect.objectContaining({ statusCode: 400 })
        );
    });

    it('assessmentYear + quarterOf frozen mapping', () => {
        expect(Form16Service.assessmentYear(2025)).toBe('2026-27');
        expect(Form16Service.assessmentYear(1999)).toBe('2000-01');
        expect(Form16Service.quarterOf(4)).toBe('Q1');
        expect(Form16Service.quarterOf(6)).toBe('Q1');
        expect(Form16Service.quarterOf(7)).toBe('Q2');
        expect(Form16Service.quarterOf(10)).toBe('Q3');
        expect(Form16Service.quarterOf(1)).toBe('Q4');
        expect(Form16Service.quarterOf(3)).toBe('Q4');
        expect(Form16Service.quarterOf(13)).toBeNull();
    });
});

describe('D7-T11 country gate', () => {
    it('non-IN company par generate 501 deta hai', async () => {
        (db.country.findUnique as jest.Mock).mockResolvedValue({ code: 'US' });

        await expect(
            Form16Service.generate('comp-1', 'user-1', { financialYear: '2025-26' })
        ).rejects.toMatchObject({
            statusCode: 501,
            message: 'Form-16 is only available for Indian payroll',
        });
        expect(db.form16Statement.upsert).not.toHaveBeenCalled();
    });

    it('country null ho to IN default (gate pass)', async () => {
        (db.company.findUnique as jest.Mock).mockImplementation(async (args: any) =>
            args?.select?.countryId ? { countryId: null } : companyRow
        );

        expect(await Form16Service.getCountryCode('comp-1')).toBe('IN');
    });
});

describe('D7-T11 generate', () => {
    it('FY ke processed|paid payroll se Part A/B snapshot upsert karta hai', async () => {
        const result = await Form16Service.generate('comp-1', 'user-1', { financialYear: '2025-26' });

        expect(result).toEqual({ generated: 1, skipped: [] });
        expect(db.payroll.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                employeeId: { in: ['emp-1'] },
                status: { in: ['processed', 'paid'] },
                OR: [
                    { year: 2025, month: { gte: 4 } },
                    { year: 2026, month: { lt: 4 } },
                ],
            }),
        }));

        const upsertArgs = (db.form16Statement.upsert as jest.Mock).mock.calls[0][0];
        expect(upsertArgs.where).toEqual({ employeeId_financialYear: { employeeId: 'emp-1', financialYear: '2025-26' } });

        const create = upsertArgs.create;
        expect(create).toEqual(expect.objectContaining({
            companyId: 'comp-1',
            employeeId: 'emp-1',
            financialYear: '2025-26',
            status: 'generated',
            regime: 'old',
            grossSalary: 1200000,
            totalTds: 17000,
            totalTax: 62400,
        }));
        expect(create.partA).toEqual(expect.objectContaining({
            employerName: 'Acme Corp',
            employerLegalName: 'Acme Corp Pvt Ltd',
            employerTan: 'TAN123',
            employerPan: 'PAN123',
            employeeName: 'Asha Rao',
            employeePan: 'ABCDE1234F',
            employeeAddress: 'Flat 1, Pune',
            employeeCode: 'EMP001',
            designation: 'Engineer',
            financialYear: '2025-26',
            assessmentYear: '2026-27',
            quarters: { Q1: 10000, Q2: 0, Q3: 0, Q4: 7000 },
            totalTds: 17000,
        }));
        expect(create.partB).toEqual(expect.objectContaining({
            regime: 'old',
            salary17_1: 1200000,
            perquisites17_2: 0,
            profitsInLieu17_3: 0,
            standardDeduction: 50000,
            investmentsDeclared: 150000,
            investmentsConsidered: 150000,
            taxableIncome: 1000000,
            surchargeRate: 0,
            totalTax: 62400,
            tdsDeducted: 17000,
            balancePayable: 45400,
        }));
        expect(create.partB.taxBeforeRebate).toBeCloseTo(60000, 6);
        expect(upsertArgs.update).toEqual(expect.objectContaining({ status: 'generated', generatedById: 'user-1' }));
    });

    it('new regime me investments considered 0 hote hain', async () => {
        (db.taxDeclaration.findMany as jest.Mock).mockResolvedValue([
            { ...declarationRow, regime: 'new' },
        ]);

        await Form16Service.generate('comp-1', 'user-1', { financialYear: '2025-26' });

        const create = (db.form16Statement.upsert as jest.Mock).mock.calls[0][0].create;
        expect(create.partB.investmentsDeclared).toBe(150000);
        expect(create.partB.investmentsConsidered).toBe(0);
        expect(create.partB.standardDeduction).toBe(75000);
    });

    it('issued statement skip hota hai (immutable snapshot), upsert nahi chalta', async () => {
        (db.form16Statement.findUnique as jest.Mock).mockResolvedValue({ id: 'stmt-1', status: 'issued' });

        const result = await Form16Service.generate('comp-1', 'user-1', { financialYear: '2025-26' });

        expect(result).toEqual({
            generated: 0,
            skipped: [{ employeeId: 'emp-1', employeeCode: 'EMP001', reason: 'issued' }],
        });
        expect(db.form16Statement.upsert).not.toHaveBeenCalled();
    });

    it('payroll na hone par no_payroll skip', async () => {
        (db.payroll.findMany as jest.Mock).mockResolvedValue([]);

        const result = await Form16Service.generate('comp-1', 'user-1', {
            financialYear: '2025-26',
            employeeIds: ['emp-1'],
        });

        expect(result).toEqual({
            generated: 0,
            skipped: [{ employeeId: 'emp-1', employeeCode: 'EMP001', reason: 'no_payroll' }],
        });
    });

    it('dusri company ka employeeId 404 deta hai', async () => {
        (db.employee.findMany as jest.Mock).mockResolvedValue([]);

        await expect(
            Form16Service.generate('comp-1', 'user-1', { financialYear: '2025-26', employeeIds: ['emp-x'] })
        ).rejects.toMatchObject({ statusCode: 404, message: 'Employee not found' });
    });

    it('employeeIds array na ho to 400', async () => {
        await expect(
            Form16Service.generate('comp-1', 'user-1', { financialYear: '2025-26', employeeIds: 'emp-1' })
        ).rejects.toMatchObject({ statusCode: 400, message: 'employeeIds must be an array' });
    });

    it('invalid financial year 400 deta hai', async () => {
        await expect(
            Form16Service.generate('comp-1', 'user-1', { financialYear: '2025-27' })
        ).rejects.toMatchObject({ statusCode: 400, message: 'Invalid financial year' });
    });
});

describe('D7-T11 list + preflight', () => {
    it('list default current FY leta hai aur pagination deta hai', async () => {
        jest.useFakeTimers({ now: new Date(2026, 11, 20) }); // Dec 2026
        try {
            const result = await Form16Service.listStatements('comp-1', {}, {});

            // Dec 2026 -> FY 2026-27 (Apr-Mar fiscal).
            expect(db.form16Statement.findMany).toHaveBeenCalledWith(expect.objectContaining({
                where: { companyId: 'comp-1', financialYear: '2026-27', AND: [] },
                skip: 0,
                take: 20,
            }));
            expect(result.pagination).toEqual({ page: 1, limit: 20, total: 0, totalPages: 0 });
        } finally {
            jest.useRealTimers();
        }
    });

    it('list scope filter AND me merge hota hai', async () => {
        await Form16Service.listStatements('comp-1', { employee: { userId: 'user-1' } }, { financialYear: '2025-26', page: '2', limit: '5' });

        expect(db.form16Statement.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'comp-1', financialYear: '2025-26', AND: [{ employee: { userId: 'user-1' } }] },
            skip: 5,
            take: 5,
        }));
    });

    it('preflight missing identifiers report karta hai', async () => {
        (db.company.findUnique as jest.Mock).mockImplementation(async (args: any) =>
            args?.select?.countryId ? { countryId: 'country-in' } : { name: 'Acme', address: null, tan: null, pan: 'PAN123' }
        );
        (db.employee.findMany as jest.Mock).mockResolvedValue([
            { id: 'emp-1', firstName: 'Asha', lastName: 'Rao', panNumber: null },
            { id: 'emp-2', firstName: 'Ravi', lastName: 'K', panNumber: 'PAN2' },
        ]);
        (db.payroll.findMany as jest.Mock).mockResolvedValue([{ employeeId: 'emp-2' }]);
        (db.taxDeclaration.findMany as jest.Mock).mockResolvedValue([{ employeeId: 'emp-2' }]);

        const report = await Form16Service.preflight('comp-1', { financialYear: '2025-26' });

        expect(report.country).toBe('IN');
        expect(report.formType).toBe('form16');
        expect(report.companyMissing).toEqual(['tan', 'address']);
        expect(report.employees).toEqual([
            { id: 'emp-1', name: 'Asha Rao', missing: ['pan', 'approvedDeclaration', 'noPayroll'] },
            { id: 'emp-2', name: 'Ravi K', missing: [] },
        ]);
    });
});

describe('D7-T11 issue', () => {
    it('certificate number assign karke issued karta hai + notification', async () => {
        (db.form16Statement.findFirst as jest.Mock).mockResolvedValue({ id: 'stmt-1', status: 'generated' });
        (db.form16Statement.findUnique as jest.Mock).mockResolvedValue(statementRow({ status: 'issued', certificateNo: 'F16-2025-26-0001' }));

        const issued = await Form16Service.issueStatement('comp-1', 'user-1', 'emp-1', '2025-26');

        expect(db.form16Statement.updateMany).toHaveBeenCalledWith({
            where: { id: 'stmt-1', status: 'generated' },
            data: expect.objectContaining({ certificateNo: 'F16-2025-26-0001', status: 'issued', issuedAt: expect.any(Date) }),
        });
        expect(issued.status).toBe('issued');
        expect(notifyUserEvent).toHaveBeenCalledWith('user-emp', 'form16_ready', expect.objectContaining({
            title: 'Form-16 ready',
            link: '/payroll/my-payslips',
        }));
    });

    it('P2002 par retry karta hai (max 3)', async () => {
        const p2002 = Object.assign(new Error('unique'), { code: 'P2002' });
        db.$transaction.mockRejectedValueOnce(p2002);
        (db.form16Statement.findFirst as jest.Mock).mockResolvedValue({ id: 'stmt-1', status: 'generated' });
        (db.form16Statement.findUnique as jest.Mock).mockResolvedValue(statementRow({ status: 'issued' }));

        await Form16Service.issueStatement('comp-1', 'user-1', 'emp-1', '2025-26');

        expect(db.$transaction).toHaveBeenCalledTimes(2);
    });

    it('already issued 409, missing statement 404', async () => {
        (db.form16Statement.findFirst as jest.Mock).mockResolvedValue({ id: 'stmt-1', status: 'issued' });
        await expect(
            Form16Service.issueStatement('comp-1', 'user-1', 'emp-1', '2025-26')
        ).rejects.toMatchObject({ statusCode: 409, message: 'Statement already issued' });

        (db.form16Statement.findFirst as jest.Mock).mockResolvedValue(null);
        await expect(
            Form16Service.issueStatement('comp-1', 'user-1', 'emp-1', '2025-26')
        ).rejects.toMatchObject({ statusCode: 404, message: 'Form-16 statement not found' });
    });
});

describe('D7-T11 self-service + PDF', () => {
    it('mine downloadable sirf issued par true karta hai; bina employee [] deta hai', async () => {
        (db.form16Statement.findMany as jest.Mock).mockResolvedValue([
            { id: 's1', status: 'issued' },
            { id: 's2', status: 'generated' },
        ]);

        const mine = await Form16Service.getMine('comp-1', 'user-1');
        expect(mine).toEqual([
            expect.objectContaining({ id: 's1', downloadable: true }),
            expect.objectContaining({ id: 's2', downloadable: false }),
        ]);

        (db.employee.findUnique as jest.Mock).mockResolvedValue(null);
        expect(await Form16Service.getMine('comp-1', 'user-1')).toEqual([]);
    });

    it('self PDF sirf issued par milta hai, warna 404 message', async () => {
        (db.form16Statement.findFirst as jest.Mock).mockResolvedValue(statementRow({ status: 'generated' }));

        await expect(
            Form16Service.getMyStatementPdf('comp-1', 'user-1', '2025-26')
        ).rejects.toMatchObject({
            statusCode: 404,
            message: 'Form-16 for 2025-26 has not been issued yet',
        });

        (db.form16Statement.findFirst as jest.Mock).mockResolvedValue(statementRow({ status: 'issued' }));
        const buffer = await Form16Service.getMyStatementPdf('comp-1', 'user-1', '2025-26');
        expect(buffer).toEqual(Buffer.from('%PDF-1.4'));

        const [html, data] = (PDFService.generateGenericPDF as jest.Mock).mock.calls[0];
        expect(html).toContain('PART A');
        expect(html).toContain('PART B');
        expect(html).toContain('@page');
        expect(data.company.id).toBe('comp-1');
    });

    it('HR PDF generated statement par bhi banta hai aur scope pass hota hai', async () => {
        const buffer = await Form16Service.getStatementPdf('comp-1', 'emp-1', '2025-26', { generatedById: 'user-1' });

        expect(buffer).toEqual(Buffer.from('%PDF-1.4'));
        expect(db.form16Statement.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'comp-1', employeeId: 'emp-1', financialYear: '2025-26', generatedById: 'user-1' },
        }));
    });

    it('detail cross-company employee par 404 deta hai', async () => {
        (db.employee.findFirst as jest.Mock).mockResolvedValue(null);

        await expect(
            Form16Service.getStatement('comp-1', 'emp-other', '2025-26')
        ).rejects.toMatchObject({ statusCode: 404, message: 'Employee not found' });
    });

    it('detail statement na mile to 404 deta hai', async () => {
        (db.form16Statement.findFirst as jest.Mock).mockResolvedValue(null);

        await expect(
            Form16Service.getStatement('comp-1', 'emp-1', '2025-26')
        ).rejects.toMatchObject({ statusCode: 404, message: 'Form-16 statement not found' });
    });

    it('invalid FY param 400 deta hai', async () => {
        await expect(
            Form16Service.getStatement('comp-1', 'emp-1', '2025-27')
        ).rejects.toMatchObject({ statusCode: 400, message: 'Invalid financial year' });
    });
});
