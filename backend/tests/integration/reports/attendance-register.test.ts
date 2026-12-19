/**
 * D10-T6: attendance register CSV export - REAL Postgres par.
 *
 * Tenant isolation (A/B), owned-only scope, department filter, 403 aur
 * muster matrix ke codes real attendance/leave/holiday rows se verify hote hain.
 * Month future me liya hai taaki shared test DB ke doosre data se collide na ho
 * (codes month-independent hain; sirf summary "aaj" tak ginti hai).
 */
import { getAttendanceRegisterReport } from '@/controllers/attendance.controller';
import { disconnectPrisma, prisma, uniqueSuffix } from '../helpers';
import { cleanupFactories, companyFactory, employeeFactory, userFactory } from '../factories';

const YEAR = 2031;
const MONTH = 3;
const day = (d: number) => new Date(Date.UTC(YEAR, MONTH - 1, d));

const mockCsvRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn();
    res.send = jest.fn().mockReturnValue(res);
    return res;
};

const reqFor = (user: any, query: any = {}) =>
    ({ user, query: { month: String(MONTH), year: String(YEAR), ...query } }) as any;

/** Plain req.user with roles - PermissionService isse scope nikaalta hai. */
const userWithRead = (id: string, companyId: string, readLevel?: string) => ({
    id,
    companyId,
    roles: readLevel
        ? [{ role: { name: 'Manager', permissions: [{ module: 'Attendance', readLevel }] } }]
        : [],
});

const csvOf = (res: any): string => res.send.mock.calls[0][0] as string;
const dataLines = (res: any): string[] => csvOf(res).split('\n').slice(1);
const rowParts = (res: any, employeeCode: string): string[] => {
    const line = dataLines(res).find((l) => l.startsWith(`"${employeeCode}"`));
    if (!line) throw new Error(`Row nahi mili: ${employeeCode}`);
    return line.split(',');
};
// Day column: 3 fixed columns ke baad, har cell apne quotes ke saath.
const dayCode = (parts: string[], d: number): string => parts[3 + d - 1];

describe('attendance register export (real Postgres)', () => {
    let companyA: any;
    let companyB: any;
    let userA: any;
    let userB: any;
    let deptA: any;
    let deptB: any;
    let empA1: any;
    let empA2: any;
    let empA3: any;
    let empB1: any;
    const leaveTypeIds: string[] = [];

    beforeAll(async () => {
        companyA = await companyFactory({ name: `Att Co A ${uniqueSuffix()}` });
        companyB = await companyFactory({ name: `Att Co B ${uniqueSuffix()}` });
        userA = await userFactory({ companyId: companyA.id });
        userB = await userFactory({ companyId: companyB.id });

        deptA = await prisma.department.create({ data: { companyId: companyA.id, name: `Eng ${uniqueSuffix()}` } });
        deptB = await prisma.department.create({ data: { companyId: companyB.id, name: `Ops ${uniqueSuffix()}` } });

        // A1 caller ka apna employee hai (owned scope); baaki sirf all-scope se dikhte hain.
        const suffix = uniqueSuffix();
        empA1 = await employeeFactory({
            companyId: companyA.id,
            userId: userA.id,
            departmentId: deptA.id,
            employeeId: `A1-${suffix}`,
            firstName: 'Asha',
            lastName: 'Rao',
            dateOfJoining: day(1),
        });
        empA2 = await employeeFactory({
            companyId: companyA.id,
            departmentId: deptA.id,
            employeeId: `A2-${suffix}`,
            firstName: 'Bhaven',
            lastName: 'Patel',
            dateOfJoining: day(1),
        });
        empA3 = await employeeFactory({
            companyId: companyA.id,
            employeeId: `A3-${suffix}`,
            firstName: 'Chetna',
            lastName: 'Shah',
            dateOfJoining: day(1),
        });
        empB1 = await employeeFactory({
            companyId: companyB.id,
            userId: userB.id,
            departmentId: deptB.id,
            employeeId: `B1-${suffix}`,
            firstName: 'Dev',
            lastName: 'Bhatt',
            dateOfJoining: day(1),
        });

        const paidLeave = await prisma.leaveType.create({ data: { name: `CL-${suffix}`, isPaid: true } });
        const unpaidLeave = await prisma.leaveType.create({ data: { name: `LOP-${suffix}`, isPaid: false } });
        leaveTypeIds.push(paidLeave.id, unpaidLeave.id);

        // A1: har code path (P/L/HD/A/OL/H) + present par leave overlay.
        for (const [d, status] of [
            [4, 'present'],
            [5, 'late'],
            [6, 'half-day'],
            [7, 'absent'],
            [12, 'present'],
        ] as Array<[number, string]>) {
            await prisma.attendance.create({ data: { employeeId: empA1.id, date: day(d), status } });
        }
        await prisma.leaveRequest.create({
            data: { employeeId: empA1.id, leaveTypeId: paidLeave.id, startDate: day(8), endDate: day(8), days: 1, status: 'approved', durationType: 'full' },
        });
        await prisma.leaveRequest.create({
            data: { employeeId: empA1.id, leaveTypeId: unpaidLeave.id, startDate: day(9), endDate: day(9), days: 0.5, status: 'approved', durationType: 'first_half' },
        });
        await prisma.leaveRequest.create({
            data: { employeeId: empA1.id, leaveTypeId: paidLeave.id, startDate: day(12), endDate: day(12), days: 1, status: 'approved', durationType: 'full' },
        });
        await prisma.attendance.create({ data: { employeeId: empA2.id, date: day(4), status: 'present' } });
        await prisma.attendance.create({ data: { employeeId: empB1.id, date: day(4), status: 'present' } });
        await prisma.holiday.create({ data: { companyId: companyA.id, name: `Founders ${suffix}`, date: day(11) } });
    });

    afterAll(async () => {
        // Holiday company delete par null ho jata, leaveType RESTRICT hai - explicit cleanup.
        await prisma.holiday.deleteMany({ where: { companyId: companyA.id } });
        await cleanupFactories();
        await prisma.leaveType.deleteMany({ where: { id: { in: leaveTypeIds } } });
        await disconnectPrisma();
    });

    it('all scope: company A ke employees aate hain, company B kabhi nahi', async () => {
        const res = mockCsvRes();
        await getAttendanceRegisterReport(reqFor(userWithRead(userA.id, companyA.id, 'all')), res);

        const csv = csvOf(res);
        expect(csv.startsWith('\uFEFF')).toBe(true);
        expect(csv).toContain(`"${empA1.employeeId}"`);
        expect(csv).toContain(`"${empA2.employeeId}"`);
        expect(csv).toContain(`"${empA3.employeeId}"`);
        expect(csv).not.toContain(`"${empB1.employeeId}"`);
    });

    it('muster codes: P/L/HD/A/OL/H aur present+leave overlay P hi rehta hai', async () => {
        const res = mockCsvRes();
        await getAttendanceRegisterReport(reqFor(userWithRead(userA.id, companyA.id, 'all')), res);

        const parts = rowParts(res, empA1.employeeId);
        expect(dayCode(parts, 4)).toBe('"P"');
        expect(dayCode(parts, 5)).toBe('"L"');
        expect(dayCode(parts, 6)).toBe('"HD"');
        expect(dayCode(parts, 7)).toBe('"A"');
        expect(dayCode(parts, 8)).toBe('"OL"'); // paid leave
        expect(dayCode(parts, 9)).toBe('"OL"'); // unpaid half leave
        expect(dayCode(parts, 11)).toBe('"H"'); // holiday overlay
        expect(dayCode(parts, 12)).toBe('"P"'); // on-leave-but-present
    });

    it('owned-only scope: sirf caller ka employee row', async () => {
        const res = mockCsvRes();
        await getAttendanceRegisterReport(reqFor(userWithRead(userA.id, companyA.id, 'owned')), res);

        expect(dataLines(res)).toHaveLength(1);
        expect(dataLines(res)[0]).toContain(`"${empA1.employeeId}"`);
    });

    it('department filter sirf us department ke employees deta hai', async () => {
        const res = mockCsvRes();
        await getAttendanceRegisterReport(
            reqFor(userWithRead(userA.id, companyA.id, 'all'), { departmentId: deptA.id }),
            res
        );

        const csv = csvOf(res);
        expect(csv).toContain(`"${empA1.employeeId}"`);
        expect(csv).toContain(`"${empA2.employeeId}"`);
        expect(csv).not.toContain(`"${empA3.employeeId}"`);
        expect(csv).not.toContain(`"${empB1.employeeId}"`);
    });

    it('company B user ko sirf B ka data dikhta hai (reverse isolation)', async () => {
        const res = mockCsvRes();
        await getAttendanceRegisterReport(reqFor(userWithRead(userB.id, companyB.id, 'all')), res);

        const csv = csvOf(res);
        expect(csv).toContain(`"${empB1.employeeId}"`);
        expect(csv).not.toContain(`"${empA1.employeeId}"`);
        expect(csv).not.toContain(`"${empA2.employeeId}"`);
    });

    it('koi scope nahi → 403 Access denied', async () => {
        const res = mockCsvRes();
        await getAttendanceRegisterReport(reqFor(userWithRead(userA.id, companyA.id)), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ error: 'Access denied' });
        expect(res.send).not.toHaveBeenCalled();
    });
});
