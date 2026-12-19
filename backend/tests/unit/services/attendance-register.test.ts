/**
 * D10-T6: attendance register service + muster extraction.
 *
 * Locks in:
 *  - buildMusterMatrix behaviour (golden JSON regression for /all-attendance?month&year)
 *  - register CSV codes/summary/paid-days/cap (spec §3.3)
 *  - register controller RBAC/scope/validation/filename
 */
import prisma from '@/prisma/client';
import {
    AttendanceRegisterError,
    attendanceRegisterFilename,
    buildAttendanceRegisterCsv,
    buildMusterMatrix,
    MusterCell,
    MusterResult,
    MusterRow,
    parseRegisterMonthYear,
} from '@/services/attendance-register.service';
import {
    getAllAttendance,
    getAttendanceRegisterReport,
} from '@/controllers/attendance.controller';
import { PermissionService } from '@/services/permission.service';
import { sendCsv, toCsv } from '@/utils/report';

jest.mock('@/prisma/client', () => ({
    employee: { findUnique: jest.fn(), findMany: jest.fn() },
    attendance: { findMany: jest.fn() },
    leaveRequest: { findMany: jest.fn() },
    holiday: { findMany: jest.fn() },
    company: { findUnique: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        getPermissionScope: jest.fn(),
        hasBasicPermission: jest.fn().mockReturnValue(true),
    },
}));

const TZ = 'Asia/Kolkata';

const mockJsonRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const mockCsvRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn();
    res.send = jest.fn().mockReturnValue(res);
    return res;
};

const req = (query: any = {}) => ({
    userId: 'user-1',
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    query: { month: '1', year: '2026', ...query },
}) as any;

const baseEmployee = {
    id: 'emp-1',
    employeeId: 'EMP-1',
    firstName: 'Asha',
    lastName: 'Rao',
    department: { name: 'Engineering' },
    dateOfJoining: new Date(Date.UTC(2020, 0, 1)),
    exitDate: null,
    status: 'active',
    exitDetail: null,
};

// Jan 2026: 1st Thursday. Cells deliberately cover har code path.
const attendanceLogs = () => [
    { employeeId: 'emp-1', date: new Date(Date.UTC(2026, 0, 2)), status: 'present', checkIn: new Date(Date.UTC(2026, 0, 2, 4)), checkOut: null },
    { employeeId: 'emp-1', date: new Date(Date.UTC(2026, 0, 3)), status: 'late', checkIn: null, checkOut: null },
    { employeeId: 'emp-1', date: new Date(Date.UTC(2026, 0, 4)), status: 'half-day', checkIn: null, checkOut: null },
    { employeeId: 'emp-1', date: new Date(Date.UTC(2026, 0, 5)), status: 'absent', checkIn: null, checkOut: null },
    { employeeId: 'emp-1', date: new Date(Date.UTC(2026, 0, 6)), status: 'present', checkIn: null, checkOut: null },
    { employeeId: 'emp-1', date: new Date(Date.UTC(2026, 0, 10)), status: 'on-leave', checkIn: null, checkOut: null },
];

const leaveRequests = () => [
    // Present cell par leave: sirf annotation, status present hi rehta hai.
    { employeeId: 'emp-1', startDate: new Date(Date.UTC(2026, 0, 6)), endDate: new Date(Date.UTC(2026, 0, 6)), leaveType: { name: 'CL', isPaid: true }, durationType: 'full' },
    // Khaali cell par paid full-day leave.
    { employeeId: 'emp-1', startDate: new Date(Date.UTC(2026, 0, 7)), endDate: new Date(Date.UTC(2026, 0, 7)), leaveType: { name: 'SL', isPaid: true }, durationType: 'full' },
    // Khaali cell par unpaid half-day leave.
    { employeeId: 'emp-1', startDate: new Date(Date.UTC(2026, 0, 8)), endDate: new Date(Date.UTC(2026, 0, 8)), leaveType: { name: 'LOP', isPaid: false }, durationType: 'half' },
];

const holidayRows = () => [
    { date: new Date(Date.UTC(2026, 0, 5)), name: 'Holi' }, // manual absent overwrite nahi hota
    { date: new Date(Date.UTC(2026, 0, 9)), name: 'Founders Day' }, // khaali cell par holiday
];

beforeEach(() => {
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true, owned: true, added: false });
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([baseEmployee]);
    (prisma.attendance.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.leaveRequest.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.holiday.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ timezone: TZ, offDays: 'Saturday, Sunday' });
});

describe('buildMusterMatrix (muster extraction)', () => {
    it('invalid month/year par legacy 400 message deta hai aur koi query nahi karta', async () => {
        await expect(
            buildMusterMatrix({ companyId: 'comp-1', month: '13', year: '2026', timeZone: TZ })
        ).rejects.toThrow('Invalid month or year');
        await expect(
            buildMusterMatrix({ companyId: 'comp-1', month: '1', year: 'abc', timeZone: TZ })
        ).rejects.toThrow(AttendanceRegisterError);
        expect(prisma.employee.findMany).not.toHaveBeenCalled();
    });

    it('attendance + leave + holiday overlays ko legacy precedence se merge karta hai', async () => {
        (prisma.attendance.findMany as jest.Mock).mockResolvedValue(attendanceLogs());
        (prisma.leaveRequest.findMany as jest.Mock).mockResolvedValue(leaveRequests());
        (prisma.holiday.findMany as jest.Mock).mockResolvedValue(holidayRows());

        const muster = await buildMusterMatrix({ companyId: 'comp-1', month: '1', year: '2026', timeZone: TZ, offDays: 'Saturday, Sunday' });
        const cells = muster.matrix[0].attendance;

        expect(muster.meta).toEqual({ month: '1', year: '2026', daysInMonth: 31, offDays: 'Saturday, Sunday' });
        expect(cells[2]).toMatchObject({ status: 'present', isLate: false, isHalfDay: false });
        expect(cells[3]).toMatchObject({ status: 'late', isLate: true });
        expect(cells[4]).toMatchObject({ status: 'half-day', isHalfDay: true });
        // Holiday manual absent ko overwrite nahi karta.
        expect(cells[5]).toMatchObject({ status: 'absent' });
        // Leave present ko overwrite nahi karti - sirf annotation.
        expect(cells[6]).toMatchObject({ status: 'present', onLeaveButPresent: true, leaveType: 'CL', durationType: 'full' });
        expect(cells[7]).toMatchObject({ status: 'leave', isPaid: true, isLeave: true, durationType: 'full' });
        expect(cells[8]).toMatchObject({ status: 'leave', isPaid: false, isLeave: true, durationType: 'half' });
        // Khaali cell par holiday.
        expect(cells[9]).toMatchObject({ status: 'holiday', holidayName: 'Founders Day', isHoliday: true });
        expect(cells[10]).toMatchObject({ status: 'on-leave' });
    });

    it('scope restriction aur department filter employee query me jaate hain', async () => {
        await buildMusterMatrix({
            companyId: 'comp-1',
            month: '1',
            year: '2026',
            departmentId: 'dept-1',
            scopeEmployeeId: 'emp-1',
            timeZone: TZ,
        });
        expect((prisma.employee.findMany as jest.Mock).mock.calls[0][0].where).toMatchObject({
            companyId: 'comp-1',
            id: 'emp-1',
            departmentId: 'dept-1',
        });

        (prisma.employee.findMany as jest.Mock).mockClear();
        await buildMusterMatrix({ companyId: 'comp-1', month: '1', year: '2026', departmentId: 'all', timeZone: TZ });
        expect((prisma.employee.findMany as jest.Mock).mock.calls[0][0].where.departmentId).toBeUndefined();
    });
});

describe('/all-attendance?month&year golden regression (extraction ke baad JSON unchanged)', () => {
    it('exact JSON payload return karta hai', async () => {
        (prisma.attendance.findMany as jest.Mock).mockResolvedValue(attendanceLogs());
        (prisma.leaveRequest.findMany as jest.Mock).mockResolvedValue(leaveRequests());
        (prisma.holiday.findMany as jest.Mock).mockResolvedValue(holidayRows());

        const res = mockJsonRes();
        await getAllAttendance(req(), res);

        expect(res.json).toHaveBeenCalledTimes(1);
        expect(res.json.mock.calls[0][0]).toEqual({
            meta: { month: '1', year: '2026', daysInMonth: 31, offDays: 'Saturday, Sunday' },
            matrix: [
                {
                    employee: baseEmployee,
                    attendance: {
                        2: {
                            status: 'present',
                            checkIn: new Date(Date.UTC(2026, 0, 2, 4)),
                            checkOut: null,
                            isLate: false,
                            isHalfDay: false,
                        },
                        3: { status: 'late', checkIn: null, checkOut: null, isLate: true, isHalfDay: false },
                        4: { status: 'half-day', checkIn: null, checkOut: null, isLate: false, isHalfDay: true },
                        5: { status: 'absent', checkIn: null, checkOut: null, isLate: false, isHalfDay: false },
                        6: {
                            status: 'present',
                            checkIn: null,
                            checkOut: null,
                            isLate: false,
                            isHalfDay: false,
                            onLeaveButPresent: true,
                            leaveType: 'CL',
                            durationType: 'full',
                        },
                        7: { status: 'leave', leaveType: 'SL', isLeave: true, isPaid: true, durationType: 'full' },
                        8: { status: 'leave', leaveType: 'LOP', isLeave: true, isPaid: false, durationType: 'half' },
                        9: { status: 'holiday', holidayName: 'Founders Day', isHoliday: true },
                        10: { status: 'on-leave', checkIn: null, checkOut: null, isLate: false, isHalfDay: false },
                    },
                },
            ],
            holidays: holidayRows(),
        });
    });

    it('invalid month/year 400 deta hai (legacy message)', async () => {
        const res = mockJsonRes();
        await getAllAttendance(req({ month: '0' }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Invalid month or year' });
    });
});

describe('parseRegisterMonthYear', () => {
    it.each([
        [undefined, '2026', 'month and year are required'],
        ['1', undefined, 'month and year are required'],
        ['', '2026', 'month and year are required'],
        ['0', '2026', 'Invalid month or year'],
        ['13', '2026', 'Invalid month or year'],
        ['abc', '2026', 'Invalid month or year'],
        ['1', '1999', 'Invalid month or year'],
        ['1', '2101', 'Invalid month or year'],
        ['1.5', '2026', 'Invalid month or year'],
    ])('month=%p year=%p → %p', (month, year, message) => {
        expect(() => parseRegisterMonthYear(month as any, year as any)).toThrow(message);
    });

    it('valid string/number inputs accept karta hai', () => {
        expect(parseRegisterMonthYear('12', '2026')).toEqual({ month: 12, year: 2026 });
        expect(parseRegisterMonthYear(2, 2026)).toEqual({ month: 2, year: 2026 });
    });
});

// ── CSV fixture helpers ───────────────────────────────────────────────────────

const makeRow = (employee: Partial<MusterRow['employee']>, attendance: Record<number, MusterCell>): MusterRow => ({
    employee: { ...baseEmployee, ...employee },
    attendance,
});

const csvFixture = (overrides: Partial<MusterResult> = {}): MusterResult => ({
    meta: { month: 1, year: 2026, daysInMonth: 31, offDays: 'Saturday, Sunday' },
    matrix: [
        makeRow(
            {},
            {
                1: { status: 'present' },
                2: { status: 'late' },
                3: { status: 'half-day' },
                4: { status: 'leave', isPaid: true, durationType: 'full' },
                5: { status: 'leave', isPaid: false, durationType: 'half' },
                6: { status: 'holiday' },
                7: { status: 'absent' },
                8: { status: 'on-leave' },
            }
        ),
    ],
    holidays: [],
    ...overrides,
});

// Jan 19 2026 10:00 IST: summary window 1..19.
const NOW_JAN_19 = new Date('2026-01-19T04:30:00.000Z');

const registerHeaders = () => [
    'Employee ID',
    'Employee Name',
    'Department',
    ...Array.from({ length: 31 }, (_, i) => String(i + 1)),
    'Present',
    'Half Days',
    'Paid Leave',
    'Unpaid Leave',
    'Holidays',
    'Week Offs',
    'Absent',
    'Paid Days',
];

describe('buildAttendanceRegisterCsv', () => {
    it('exact headers deta hai aur day codes spec §3.3 ke mutabik map karta hai', () => {
        const { headers, rows } = buildAttendanceRegisterCsv(csvFixture(), { timeZone: TZ, now: NOW_JAN_19 });
        expect(headers).toEqual(registerHeaders());

        const row = rows[0];
        expect(row.slice(0, 3)).toEqual(['EMP-1', 'Asha Rao', 'Engineering']);
        const code = (day: number) => row[3 + day - 1];
        expect(code(1)).toBe('P');
        expect(code(2)).toBe('L');
        expect(code(3)).toBe('HD');
        expect(code(4)).toBe('OL');
        expect(code(5)).toBe('OL');
        expect(code(6)).toBe('H');
        expect(code(7)).toBe('A');
        expect(code(8)).toBe('X'); // unknown status
        expect(code(9)).toBe('-'); // Friday, koi cell nahi
        expect(code(10)).toBe('WO'); // Saturday
        expect(code(11)).toBe('WO'); // Sunday
    });

    it('summary counts sirf aaj tak ke din ginta hai aur Paid Days 2dp deta hai', () => {
        const { rows } = buildAttendanceRegisterCsv(csvFixture(), { timeZone: TZ, now: NOW_JAN_19 });
        const summary = rows[0].slice(3 + 31);
        // Present = P + L = 2, Half Days = 1, Paid Leave = 1, Unpaid Leave = 0.5,
        // Holidays = 1, Week Offs = 10/11/17/18 = 4, Absent = 1.
        // Paid Days = 2 + 0.5 + 1 + 1 + 4 = 8.5.
        expect(summary).toEqual([2, 1, 1, 0.5, 1, 4, 1, 8.5]);
    });

    it('future month me summary zero rehti hai (future days count nahi)', () => {
        const february = csvFixture({
            meta: { month: 2, year: 2026, daysInMonth: 28, offDays: '' },
        });
        const { rows } = buildAttendanceRegisterCsv(february, { timeZone: TZ, now: NOW_JAN_19 });
        expect(rows[0].slice(3 + 28)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    });

    it('past month ke saare din count hote hain', () => {
        const december = csvFixture({
            meta: { month: 12, year: 2025, daysInMonth: 31, offDays: '' },
        });
        const { rows } = buildAttendanceRegisterCsv(december, { timeZone: TZ, now: NOW_JAN_19 });
        // Day 1 present + day 2 late = Present 2 (baaki summary fixture jaisi).
        expect(rows[0].slice(3 + 31)[0]).toBe(2);
    });

    it('employee name jo formula se shuru hota hai escape hota hai aur CSV BOM ke saath aata hai', () => {
        const muster = csvFixture({ matrix: [makeRow({ firstName: '=SUM(A1)', lastName: 'Rao' }, {})] });
        const { headers, rows } = buildAttendanceRegisterCsv(muster, { timeZone: TZ, now: NOW_JAN_19 });
        const csv = toCsv(headers, rows);
        expect(csv.startsWith('\uFEFF')).toBe(true);
        expect(csv).toContain(`"'=SUM(A1) Rao"`);
    });

    it('row cap par truncate karta hai aur X-Export-Truncated set karta hai', () => {
        const matrix = Array.from({ length: 5001 }, (_, i) =>
            makeRow({ id: `emp-${i}`, employeeId: `EMP-${i}` }, {})
        );
        const muster: MusterResult = {
            meta: { month: 1, year: 2026, daysInMonth: 1, offDays: '' },
            matrix,
            holidays: [],
        };
        const { headers, rows } = buildAttendanceRegisterCsv(muster, { timeZone: TZ, now: NOW_JAN_19 });
        expect(rows).toHaveLength(5001);

        const res = mockCsvRes();
        sendCsv(res, { filename: 'attendance-register_2026-01.csv', headers, rows });
        expect(res.setHeader).toHaveBeenCalledWith('X-Export-Truncated', 'true');
        expect((res.send.mock.calls[0][0] as string).split('\n')).toHaveLength(1 + 5000);

        const small = mockCsvRes();
        sendCsv(small, { filename: 'attendance-register_2026-01.csv', headers, rows: rows.slice(0, 2) });
        expect(small.setHeader).not.toHaveBeenCalledWith('X-Export-Truncated', 'true');
    });
});

describe('getAttendanceRegisterReport (controller)', () => {
    it('koi scope nahi → 403 Access denied', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: false, added: false });
        const res = mockCsvRes();
        await getAttendanceRegisterReport(req(), res);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ error: 'Access denied' });
    });

    it('month/year missing ya invalid → exact 400 messages', async () => {
        const missing = mockCsvRes();
        await getAttendanceRegisterReport(req({ month: undefined }), missing);
        expect(missing.status).toHaveBeenCalledWith(400);
        expect(missing.json).toHaveBeenCalledWith({ error: 'month and year are required' });

        const invalid = mockCsvRes();
        await getAttendanceRegisterReport(req({ year: '1999' }), invalid);
        expect(invalid.status).toHaveBeenCalledWith(400);
        expect(invalid.json).toHaveBeenCalledWith({ error: 'Invalid month or year' });
    });

    it('all scope par CSV filename/BOM/header ke saath bhejta hai', async () => {
        (prisma.attendance.findMany as jest.Mock).mockResolvedValue([
            { employeeId: 'emp-1', date: new Date(Date.UTC(2026, 0, 5)), status: 'present', checkIn: null, checkOut: null },
        ]);
        const res = mockCsvRes();
        await getAttendanceRegisterReport(req(), res);

        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
        const disposition = (res.setHeader as jest.Mock).mock.calls.find(([h]) => h === 'Content-Disposition')[1];
        expect(disposition).toContain('attendance-register_2026-01.csv');
        expect(res.setHeader).not.toHaveBeenCalledWith('X-Export-Truncated', 'true');

        const csv = res.send.mock.calls[0][0] as string;
        expect(csv.startsWith('\uFEFF')).toBe(true);
        expect(csv.split('\n')[0]).toContain('"Employee ID","Employee Name","Department","1"');
        expect(csv).toContain('"EMP-1"');
    });

    it('owned-only user ko sirf apna employee row milta hai', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: true, added: false });
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ id: 'emp-1' });

        const res = mockCsvRes();
        await getAttendanceRegisterReport(req(), res);

        expect((prisma.employee.findMany as jest.Mock).mock.calls[0][0].where.id).toBe('emp-1');
        expect((res.send.mock.calls[0][0] as string).split('\n')).toHaveLength(2); // header + 1 row
    });

    it('added-only scope muster jaisa hi empty set deta hai (header-only CSV)', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: false, added: true });
        const res = mockCsvRes();
        await getAttendanceRegisterReport(req(), res);
        expect(prisma.employee.findMany).not.toHaveBeenCalled();
        expect((res.send.mock.calls[0][0] as string).split('\n')).toHaveLength(1);
    });

    it('departmentId filter employee query me jaata hai; all = no filter', async () => {
        let res = mockCsvRes();
        await getAttendanceRegisterReport(req({ departmentId: 'dept-9' }), res);
        expect((prisma.employee.findMany as jest.Mock).mock.calls[0][0].where.departmentId).toBe('dept-9');

        (prisma.employee.findMany as jest.Mock).mockClear();
        res = mockCsvRes();
        await getAttendanceRegisterReport(req({ departmentId: 'all' }), res);
        expect((prisma.employee.findMany as jest.Mock).mock.calls[0][0].where.departmentId).toBeUndefined();
    });

    it('filename helper YYYY-MM format deta hai', () => {
        expect(attendanceRegisterFilename(1, 2026)).toBe('attendance-register_2026-01.csv');
        expect(attendanceRegisterFilename(12, 2026)).toBe('attendance-register_2026-12.csv');
    });
});
