import prisma from '@/prisma/client';
import { getAllAttendance, isEmployeeActiveInMonth } from '@/controllers/attendance.controller';
import { PermissionService } from '@/services/permission.service';

// HRMS item 5: muster me mahine ke dauraan active employees include hote hain
// (exited bhi agar us month me active the) aur overlay precedence status field par hai.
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

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const req = (query: any = {}) => ({
    userId: 'user-1',
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    query: { month: '1', year: '2026', ...query },
}) as any;

const emp = {
    id: 'emp-1',
    employeeId: 'EMP-1',
    firstName: 'Asha',
    lastName: 'Rao',
    department: null,
    dateOfJoining: new Date(Date.UTC(2020, 0, 1)),
    exitDate: null,
    status: 'active',
    exitDetail: null,
};

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true, owned: true, added: false });
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([emp]);
    (prisma.attendance.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.leaveRequest.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.holiday.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ timezone: 'Asia/Kolkata', offDays: 'Saturday, Sunday' });
});

const cellFor = (res: any, day: number) => {
    const payload = (res.json as jest.Mock).mock.calls[0][0];
    return payload.matrix[0].attendance[day];
};

describe('muster roll (HRMS item 5)', () => {
    it('employee query joining window se leti hai (status: active hardcode nahi)', async () => {
        const res = mockRes();
        await getAllAttendance(req(), res);

        const where = (prisma.employee.findMany as jest.Mock).mock.calls[0][0].where;
        expect(where.companyId).toBe('comp-1');
        // Feb 1 2026 00:00 IST = 2026-01-31T18:30Z
        expect(where.dateOfJoining).toEqual({ lt: new Date('2026-01-31T18:30:00.000Z') });
        expect(where.status).toBeUndefined();
    });

    it('manual absent ko holiday overwrite nahi karta', async () => {
        (prisma.attendance.findMany as jest.Mock).mockResolvedValue([
            { employeeId: 'emp-1', date: new Date(Date.UTC(2026, 0, 5)), status: 'absent', checkIn: null, checkOut: null },
        ]);
        (prisma.holiday.findMany as jest.Mock).mockResolvedValue([{ date: new Date(Date.UTC(2026, 0, 5)), name: 'Holi' }]);

        const res = mockRes();
        await getAllAttendance(req(), res);

        expect(cellFor(res, 5).status).toBe('absent');
    });

    it('manual present ko leave overwrite nahi karta (sirf annotation)', async () => {
        (prisma.attendance.findMany as jest.Mock).mockResolvedValue([
            { employeeId: 'emp-1', date: new Date(Date.UTC(2026, 0, 6)), status: 'present', checkIn: new Date(Date.UTC(2026, 0, 6, 3, 30)), checkOut: null },
        ]);
        (prisma.leaveRequest.findMany as jest.Mock).mockResolvedValue([
            {
                employeeId: 'emp-1',
                startDate: new Date(Date.UTC(2026, 0, 6)),
                endDate: new Date(Date.UTC(2026, 0, 6)),
                leaveType: { name: 'CL', isPaid: true },
                durationType: 'full',
            },
        ]);

        const res = mockRes();
        await getAllAttendance(req(), res);

        const cell = cellFor(res, 6);
        expect(cell.status).toBe('present');
        expect(cell.onLeaveButPresent).toBe(true);
    });
});

describe('isEmployeeActiveInMonth (QA fix 1)', () => {
    const tz = 'Asia/Kolkata';

    it('resigned + exitDate null + lastWorkingDay month ke andar → include', () => {
        expect(isEmployeeActiveInMonth(
            { status: 'resigned', exitDate: null, exitDetail: { lastWorkingDay: new Date(Date.UTC(2026, 0, 10)) } },
            '2026-01-01', tz
        )).toBe(true);
    });

    it('resigned + exitDate null + lastWorkingDay month se bahar → exclude', () => {
        expect(isEmployeeActiveInMonth(
            { status: 'resigned', exitDate: null, exitDetail: { lastWorkingDay: new Date(Date.UTC(2025, 11, 20)) } },
            '2026-01-01', tz
        )).toBe(false);
    });

    it('inactive bina exit date → exclude; active → include', () => {
        expect(isEmployeeActiveInMonth({ status: 'inactive', exitDate: null, exitDetail: null }, '2026-01-01', tz)).toBe(false);
        expect(isEmployeeActiveInMonth({ status: 'active', exitDate: null, exitDetail: null }, '2026-01-01', tz)).toBe(true);
    });
});
