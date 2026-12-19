/**
 * D10-T7: payroll register CSV export ka REAL Postgres par test (spec §3.4).
 *
 * Do companies (A/B), departments, employees aur payroll rows seed karke controller
 * ko direct call kiya jata hai: CSV columns/values/totals, status/department filters,
 * owned-only scope, 403 without scope aur cross-tenant isolation.
 */
import prisma from '../../../src/prisma/client';
import { exportPayrollRegister } from '../../../src/controllers/reports/payroll-register.controller';
import { disconnectPrisma } from '../helpers';
import { cleanupFactories, companyFactory, employeeFactory, userFactory } from '../factories';

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    return res;
};

const mockReq = (query: Record<string, any>, user: any, userId = 'user-1') => ({
    userId,
    user,
    query: { month: '12', year: '2026', ...query },
}) as any;

const userWithPayrollRead = (companyId: string, level: string | null) => ({
    id: 'user-1',
    companyId,
    roles: level
        ? [{ role: { name: 'Employee', permissions: [{ module: 'Payroll', readLevel: level }] } }]
        : [],
});

const csvLines = (res: any): string[] => {
    const body = (res.send as jest.Mock).mock.calls[0][0] as string;
    expect(body.startsWith('\uFEFF')).toBe(true);
    return body.slice(1).split('\n');
};

describe('payroll register export (real Postgres)', () => {
    let companyA: Awaited<ReturnType<typeof companyFactory>>;
    let companyB: Awaited<ReturnType<typeof companyFactory>>;
    let userA: Awaited<ReturnType<typeof userFactory>>;
    let departmentA: { id: string; name: string };
    let employeeA1: Awaited<ReturnType<typeof employeeFactory>>;
    let employeeA2: Awaited<ReturnType<typeof employeeFactory>>;
    let employeeB: Awaited<ReturnType<typeof employeeFactory>>;

    beforeAll(async () => {
        companyA = await companyFactory({ name: 'Payroll Register Co A' });
        companyB = await companyFactory({ name: 'Payroll Register Co B' });
        userA = await userFactory({ companyId: companyA.id });

        departmentA = await prisma.department.create({
            data: { companyId: companyA.id, name: 'Engineering Register' },
        });

        employeeA1 = await employeeFactory({
            companyId: companyA.id,
            userId: userA.id,
            departmentId: departmentA.id,
            firstName: 'Asha',
            lastName: 'Rao',
            createdById: userA.id,
        });
        employeeA2 = await employeeFactory({
            companyId: companyA.id,
            firstName: 'Bobby',
            lastName: 'Khan',
        });
        employeeB = await employeeFactory({
            companyId: companyB.id,
            firstName: 'Zara',
            lastName: 'Shaikh',
        });

        await prisma.payroll.create({
            data: {
                employeeId: employeeA1.id,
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
            },
        });
        await prisma.payroll.create({
            data: {
                employeeId: employeeA2.id,
                month: 12,
                year: 2026,
                basicSalary: 10000.5,
                allowances: 2500.25,
                grossSalary: 12500.75,
                deductions: 500.5,
                netSalary: 12000.25,
                employerTotal: 900,
                status: 'paid',
                processedAt: null,
            },
        });
        // Company B ka payroll: kabhi bhi A ke response me nahi aana chahiye.
        await prisma.payroll.create({
            data: {
                employeeId: employeeB.id,
                month: 12,
                year: 2026,
                basicSalary: 99999,
                allowances: 0,
                grossSalary: 99999,
                deductions: 0,
                netSalary: 99999,
                employerTotal: 0,
                status: 'processed',
            },
        });
    });

    afterAll(async () => {
        await cleanupFactories();
        await disconnectPrisma();
    });

    it('all scope: A ke dono employees, exact columns/values, totals row, B absent, filename', async () => {
        const res = mockRes();
        await exportPayrollRegister(mockReq({}, userWithPayrollRead(companyA.id, 'all')), res);

        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
        expect(res.setHeader).toHaveBeenCalledWith(
            'Content-Disposition',
            expect.stringContaining('filename="payroll-register_2026-12.csv"')
        );

        const lines = csvLines(res);
        expect(lines).toHaveLength(4); // header + 2 employees + totals

        expect(lines[0]).toBe(
            '"Employee ID","Employee Name","Department","Month","Year","Basic","Allowances","Gross",' +
            '"Deductions","Net","Employer Contributions","Status","Processed At"'
        );
        // firstName asc: Asha phir Bobby.
        expect(lines[1]).toBe(
            `"${employeeA1.employeeId}","Asha Rao","${departmentA.name}","12","2026","20000","5000","25000",` +
            '"2000","23000","1800","processed","2026-12-05"'
        );
        expect(lines[2]).toBe(
            `"${employeeA2.employeeId}","Bobby Khan","","12","2026","10000.5","2500.25","12500.75",` +
            '"500.5","12000.25","900","paid",""'
        );
        expect(lines[3]).toBe(
            '"TOTAL","","","","","30000.5","7500.25","37500.75","2500.5","35000.25","2700","",""'
        );

        const body = (res.send as jest.Mock).mock.calls[0][0] as string;
        expect(body).not.toContain(employeeB.employeeId);
        expect(body).not.toContain('99999');
    });

    it('status filter: paid → sirf Bobby row, totals usi row ke', async () => {
        const res = mockRes();
        await exportPayrollRegister(
            mockReq({ status: 'paid' }, userWithPayrollRead(companyA.id, 'all')),
            res
        );

        const lines = csvLines(res);
        expect(lines).toHaveLength(3);
        expect(lines[1]).toContain('"Bobby Khan"');
        expect(lines[1]).toContain('"paid"');
        expect(lines[2]).toBe(
            '"TOTAL","","","","","10000.5","2500.25","12500.75","500.5","12000.25","900","",""'
        );
    });

    it('department filter: sirf us department ke employees', async () => {
        const res = mockRes();
        await exportPayrollRegister(
            mockReq({ departmentId: departmentA.id }, userWithPayrollRead(companyA.id, 'all')),
            res
        );

        const lines = csvLines(res);
        expect(lines).toHaveLength(3);
        expect(lines[1]).toContain('"Asha Rao"');
        expect(lines.join('\n')).not.toContain('Bobby Khan');
    });

    it('owned-only scope: sirf caller ka payroll row', async () => {
        const res = mockRes();
        await exportPayrollRegister(
            mockReq({}, userWithPayrollRead(companyA.id, 'owned'), userA.id),
            res
        );

        const lines = csvLines(res);
        expect(lines).toHaveLength(3);
        expect(lines[1]).toContain('"Asha Rao"');
        expect(lines.join('\n')).not.toContain('Bobby Khan');
    });

    it('Payroll.read scope na ho → 403 Access denied', async () => {
        const res = mockRes();
        await exportPayrollRegister(
            mockReq({}, userWithPayrollRead(companyA.id, null)),
            res
        );

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ error: 'Access denied' });
        expect(res.send).not.toHaveBeenCalled();
    });

    it('invalid status → 400 exact message', async () => {
        const res = mockRes();
        await exportPayrollRegister(
            mockReq({ status: 'approved' }, userWithPayrollRead(companyA.id, 'all')),
            res
        );

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'status must be one of draft, processed, paid, all' });
    });
});
