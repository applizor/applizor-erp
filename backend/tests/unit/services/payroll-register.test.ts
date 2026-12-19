import prisma from '@/prisma/client';
import { exportPayrollRegister } from '@/controllers/reports/payroll-register.controller';
import {
    buildPayrollRegisterWhere,
    getPayrollRegister,
    PAYROLL_REGISTER_HEADERS,
    PayrollRegisterQuery,
} from '@/services/payroll-register.service';

// D10-T7: payroll register export (spec §3.4) - where/scope/rows/totals + CSV contract.

jest.mock('@/prisma/client', () => ({
    payroll: { findMany: jest.fn() },
    employee: { findUnique: jest.fn() },
}));

const payrollFixture = (overrides: Record<string, any> = {}) => ({
    id: 'pay-1',
    employeeId: 'emp-1',
    month: 12,
    year: 2026,
    basicSalary: 20000,
    allowances: 5000,
    grossSalary: 25000,
    deductions: 2000,
    netSalary: 23000,
    employerTotal: 1800,
    status: 'processed',
    processedAt: new Date('2026-12-05T10:30:00.000Z'),
    employee: {
        employeeId: 'EMP-001',
        firstName: 'Asha',
        lastName: 'Rao',
        department: { name: 'Engineering' },
    },
    ...overrides,
});

const baseQuery = (overrides: Partial<PayrollRegisterQuery> = {}): PayrollRegisterQuery => ({
    companyId: 'comp-1',
    month: 12,
    year: 2026,
    departmentId: null,
    status: 'all',
    scope: { all: true, owned: true, added: true },
    currentEmployeeId: 'emp-self',
    currentUserId: 'user-1',
    ...overrides,
});

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    return res;
};

const userWithPayrollRead = (level: string | null) => ({
    id: 'user-1',
    companyId: 'comp-1',
    roles: level
        ? [{ role: { name: 'Employee', permissions: [{ module: 'Payroll', readLevel: level }] } }]
        : [],
});

const mockReq = (query: Record<string, any> = {}, user = userWithPayrollRead('all')) => ({
    userId: 'user-1',
    user,
    query: { month: '12', year: '2026', ...query },
}) as any;

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.payroll.findMany as jest.Mock).mockResolvedValue([payrollFixture()]);
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ id: 'emp-self' });
});

describe('buildPayrollRegisterWhere', () => {
    it('tenant filter hamesha employee.companyId se aata hai, status=all par status filter nahi', () => {
        const where = buildPayrollRegisterWhere(baseQuery());

        expect(where).toEqual({
            month: 12,
            year: 2026,
            employee: { companyId: 'comp-1' },
        });
    });

    it('status filter sirf non-all par lagta hai aur department filter employee relation me jata hai', () => {
        const where = buildPayrollRegisterWhere(baseQuery({ status: 'draft', departmentId: 'dep-1' }));

        expect(where).toEqual({
            month: 12,
            year: 2026,
            status: 'draft',
            employee: { companyId: 'comp-1', departmentId: 'dep-1' },
        });
    });

    it('owned scope → caller ka employee row; added scope → createdById', () => {
        expect(buildPayrollRegisterWhere(baseQuery({ scope: { all: false, owned: true, added: false } })))
            .toMatchObject({ OR: [{ employeeId: 'emp-self' }] });

        expect(buildPayrollRegisterWhere(baseQuery({ scope: { all: false, owned: false, added: true } })))
            .toMatchObject({ OR: [{ employee: { createdById: 'user-1' } }] });

        expect(buildPayrollRegisterWhere(baseQuery({ scope: { all: false, owned: true, added: true } })))
            .toMatchObject({ OR: [{ employeeId: 'emp-self' }, { employee: { createdById: 'user-1' } }] });
    });

    it('owned scope bina employee record → null (koi row possible nahi)', () => {
        const where = buildPayrollRegisterWhere(
            baseQuery({ scope: { all: false, owned: true, added: false }, currentEmployeeId: null })
        );

        expect(where).toBeNull();
    });
});

describe('getPayrollRegister rows', () => {
    it('exact 13 headers hain', () => {
        expect(PAYROLL_REGISTER_HEADERS).toEqual([
            'Employee ID', 'Employee Name', 'Department', 'Month', 'Year', 'Basic', 'Allowances',
            'Gross', 'Deductions', 'Net', 'Employer Contributions', 'Status', 'Processed At',
        ]);
    });

    it('payroll fields se row banti hai aur aakhir me 13-field totals row aati hai', async () => {
        (prisma.payroll.findMany as jest.Mock).mockResolvedValue([
            payrollFixture(),
            payrollFixture({
                id: 'pay-2',
                employeeId: 'emp-2',
                basicSalary: 10000,
                allowances: 2500,
                grossSalary: 12500,
                deductions: 500,
                netSalary: 12000,
                employerTotal: 900,
                status: 'paid',
                processedAt: null,
                employee: { employeeId: 'EMP-002', firstName: 'Bobby', lastName: 'Khan', department: null },
            }),
        ]);

        const { rows } = await getPayrollRegister(baseQuery());

        expect(rows).toHaveLength(3);
        expect(rows[0]).toEqual([
            'EMP-001', 'Asha Rao', 'Engineering', 12, 2026,
            20000, 5000, 25000, 2000, 23000, 1800, 'processed', '2026-12-05',
        ]);
        expect(rows[1]).toEqual([
            'EMP-002', 'Bobby Khan', '', 12, 2026,
            10000, 2500, 12500, 500, 12000, 900, 'paid', '',
        ]);
        expect(rows[2]).toEqual([
            'TOTAL', '', '', '', '',
            30000, 7500, 37500, 2500, 35000, 2700, '', '',
        ]);
        expect(rows[2]).toHaveLength(13);
    });

    it('totals ek hi baar round hote hain (per-row rounding drift nahi)', async () => {
        (prisma.payroll.findMany as jest.Mock).mockResolvedValue([
            payrollFixture({ basicSalary: 0.1 }),
            payrollFixture({ basicSalary: 0.2 }),
        ]);

        const { rows } = await getPayrollRegister(baseQuery());

        // 0.1 + 0.2 = 0.30000000000000004 → round2 → 0.3
        expect(rows[2][5]).toBe(0.3);
    });

    it('owned-only scope without employee record par query hi nahi chalti, sirf totals row', async () => {
        const { rows } = await getPayrollRegister(
            baseQuery({ scope: { all: false, owned: true, added: false }, currentEmployeeId: null })
        );

        expect(prisma.payroll.findMany).not.toHaveBeenCalled();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toHaveLength(13);
        expect(rows[0][0]).toBe('TOTAL');
    });

    it('employee name formula marker se shuru ho to CSV me escape hota hai', async () => {
        (prisma.payroll.findMany as jest.Mock).mockResolvedValue([
            payrollFixture({
                employee: { employeeId: 'EMP-1', firstName: '=HYPERLINK("x")', lastName: 'Rao', department: null },
            }),
        ]);

        const res = mockRes();
        await exportPayrollRegister(mockReq(), res);

        const body = (res.send as jest.Mock).mock.calls[0][0] as string;
        expect(body).toContain('"\'=HYPERLINK(""x"") Rao"');
    });
});

describe('exportPayrollRegister controller', () => {
    it('month/year missing par exact message', async () => {
        const res = mockRes();
        await exportPayrollRegister(mockReq({ month: undefined }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'month and year are required' });
    });

    it('invalid month/year par exact message', async () => {
        const res = mockRes();
        await exportPayrollRegister(mockReq({ month: '13' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Invalid month or year' });

        const res2 = mockRes();
        await exportPayrollRegister(mockReq({ year: '1999' }), res2);
        expect(res2.json).toHaveBeenCalledWith({ error: 'Invalid month or year' });
    });

    it('invalid status par exact message', async () => {
        const res = mockRes();
        await exportPayrollRegister(mockReq({ status: 'approved' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'status must be one of draft, processed, paid, all' });
    });

    it('Payroll.read scope na ho to 403 Access denied', async () => {
        const res = mockRes();
        await exportPayrollRegister(mockReq({}, userWithPayrollRead(null)), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ error: 'Access denied' });
        expect(prisma.payroll.findMany).not.toHaveBeenCalled();
    });

    it('success par CSV headers, filename, BOM aur totals row aate hain', async () => {
        const res = mockRes();
        await exportPayrollRegister(mockReq(), res);

        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
        expect(res.setHeader).toHaveBeenCalledWith(
            'Content-Disposition',
            expect.stringContaining('filename="payroll-register_2026-12.csv"')
        );
        expect(res.setHeader).not.toHaveBeenCalledWith('X-Export-Truncated', expect.anything());

        const body = (res.send as jest.Mock).mock.calls[0][0] as string;
        const lines = body.split('\n');
        expect(body.startsWith('\uFEFF')).toBe(true);
        expect(lines[0]).toBe(
            '\uFEFF"Employee ID","Employee Name","Department","Month","Year","Basic","Allowances","Gross",' +
            '"Deductions","Net","Employer Contributions","Status","Processed At"'
        );
        expect(lines[1]).toBe(
            '"EMP-001","Asha Rao","Engineering","12","2026","20000","5000","25000","2000","23000","1800",' +
            '"processed","2026-12-05"'
        );
        expect(lines[2]).toBe('"TOTAL","","","","","20000","5000","25000","2000","23000","1800","",""');
    });

    it('controller tenant + scope filter service ko pass karta hai (owned → employee lookup)', async () => {
        const res = mockRes();
        await exportPayrollRegister(mockReq({ departmentId: 'all' }, userWithPayrollRead('owned')), res);

        expect(prisma.employee.findUnique).toHaveBeenCalledWith({ where: { userId: 'user-1' }, select: { id: true } });
        const where = (prisma.payroll.findMany as jest.Mock).mock.calls[0][0].where;
        expect(where.employee).toEqual({ companyId: 'comp-1' }); // 'all' department = no filter
        expect(where.OR).toEqual([{ employeeId: 'emp-self' }]);
    });

    it('4999 employees + totals row = 5000 rows par truncation header nahi', async () => {
        (prisma.payroll.findMany as jest.Mock).mockResolvedValue(
            Array.from({ length: 4999 }, (_, i) => payrollFixture({ employeeId: `emp-${i}` }))
        );

        const res = mockRes();
        await exportPayrollRegister(mockReq(), res);

        expect(res.setHeader).not.toHaveBeenCalledWith('X-Export-Truncated', expect.anything());
        const body = (res.send as jest.Mock).mock.calls[0][0] as string;
        expect(body.split('\n')).toHaveLength(1 + 5000); // header + 4999 rows + totals
    });

    it('5000 employees + totals row cap se zyada → truncate + X-Export-Truncated: true', async () => {
        (prisma.payroll.findMany as jest.Mock).mockResolvedValue(
            Array.from({ length: 5000 }, (_, i) => payrollFixture({ employeeId: `emp-${i}` }))
        );

        const res = mockRes();
        await exportPayrollRegister(mockReq(), res);

        expect(res.setHeader).toHaveBeenCalledWith('X-Export-Truncated', 'true');
        const body = (res.send as jest.Mock).mock.calls[0][0] as string;
        expect(body.split('\n')).toHaveLength(1 + 5000); // header + capped 5000 data rows
    });
});
